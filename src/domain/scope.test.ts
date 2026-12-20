import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectContext } from './context';
import { coverageText, reviewCoverage } from './coverage';
import { parseHwpx } from './hwpx';
import { pdfPagesToDoc } from './pdf-text';
import { packForContext, scopeLabel } from './rulepacks';
import type { ParsedDocument } from './types';
import { reviewsFor } from './workspace';

const source = '정보_2학년_2학기_점검전.hwpx';
const bytes = new Uint8Array(readFileSync('public/samples/v2/' + source)).buffer;
const review = (doc: ParsedDocument) => reviewsFor({ doc, name: doc.fileName, id: 'scope', kind: 'hwpx', bytes })[0];
const header = (title: string, fileName = '계획서.hwpx'): ParsedDocument => ({
  title, fileName, doc: 'plan', tables: [{ title: '', rows: [[title]], spans: [] }],
});

describe('학교급과 지역, 학년도 판별', () => {
  it('같은 예시의 파일명에 과거 학년도·학년·학기가 있어도 본문 기준을 적용하고 차이를 알린다', async () => {
    const original = review(await parseHwpx(bytes, source, 'plan'));
    const renamed = review(await parseHwpx(bytes, '2025학년도_3학년_1학기_정보.hwpx', 'plan'));
    expect(renamed.ex.context).toMatchObject({ year: 2026, grades: [2], semester: 2, curriculum: '2022' });
    expect(renamed.result.cards.map((c) => c.key)).toEqual(original.result.cards.map((c) => c.key));
    expect(coverageText(renamed)).toContain('파일명은 2025학년도, 본문은 2026학년도');
    expect(coverageText(renamed)).toContain('본문의 2학기');
    expect(coverageText(renamed)).toContain('본문의 2학년');
    expect(reviewCoverage(renamed)).toBe('partial');
    expect(original.ex.context?.scopeWarnings).toBeUndefined();
    expect(scopeLabel(original.ex.context)).toContain('지역 미표기');
  });

  it('지역명이 생략돼도 정상 예시의 점검 범위를 줄이지 않고 기본값을 밝힌다', async () => {
    const clean = '정보_2학년_2학기_수정본.hwpx';
    const r = review(await parseHwpx(readFileSync('public/samples/v2/' + clean), clean, 'plan'));
    expect(reviewCoverage(r)).toBe('full');
    expect(scopeLabel(r.ex.context)).toBe('경기 2026 중학교 (지역 미표기)');
  });

  it('2022 개정이나 교육부 고시 번호로 학년도를 정하지 않는다', () => {
    const ctx = detectContext(header('2022 개정 교육과정, 교육부 고시 제2015-74호, 2학년', '정보_2022_개정.hwpx'));
    expect(ctx.year).toBeUndefined();
    expect(ctx.grades).toEqual([2]);
    expect(packForContext(ctx)).toBeUndefined();
    expect(detectContext(header('정보과 교수·학습 운영 계획', '2026학년도_1학년_2학기.hwpx'))).toMatchObject({ year: 2026, semester: 2, grades: [1] });
    expect(detectContext(header('2022학년도 계획서')).grades).toEqual([]);
  });

  it('별도 학년도 머리글과 긴 PDF 첫 쪽도 파일명보다 먼저 읽는다', () => {
    const d = header('정보과 운영 계획', '2025학년도.hwpx');
    d.tables[0].rows = [['학년도', '학년', '학기', '교과'], ['2026', '2', '1', '정보']];
    expect(detectContext(d)).toMatchObject({ year: 2026, grades: [2], semester: 1 });
    const pdf = pdfPagesToDoc(['2026학년도 2학년 1학기 정보과 평가 운영 계획 ' + '교수학습 '.repeat(55)], '2025학년도.pdf', 'plan');
    expect(detectContext(pdf)).toMatchObject({ year: 2026, grades: [2], semester: 1 });
  });

  it('2027학년도에는 중3도 2022 개정이며 경기 2026 지침에 따른 지적을 남기지 않는다', async () => {
    const doc = await parseHwpx(bytes, source, 'plan');
    const r = review(JSON.parse(JSON.stringify(doc).replaceAll('2026학년도', '2027학년도')));
    expect(detectContext(header('2027학년도 중학교 3학년 평가계획')).curriculum).toBe('2022');
    expect(r.result.cards.some((c) => c.rule === 'J4')).toBe(true);
    expect([...r.result.cards, ...r.result.passed].some((c) => ['J7','J13','J14','J15','J16','J17','J18','J19','J20'].includes(c.rule))).toBe(false);
    expect(coverageText(r)).toContain('2027학년도 지역 지침은 지원하지 않아요');
    expect(scopeLabel(r.ex.context)).toBe('지역 지침 미적용');
  });

  it('다른 지역의 중학교는 성취기준·숫자 점검만 유지한다', async () => {
    const doc = await parseHwpx(bytes, source, 'plan');
    doc.title = '서울특별시교육청 ' + doc.title;
    const r = review(doc);
    expect(packForContext(r.ex.context)).toBeUndefined();
    expect(coverageText(r)).toContain('서울 지역');
    expect(r.result.cards.some((c) => c.rule === 'J5')).toBe(true);
    expect(r.result.cards.some((c) => c.rule === 'J12')).toBe(true);
    expect(r.result.cards.some((c) => c.rule === 'J7' || c.rule === 'J13')).toBe(false);
  });

  it.each(['초등학교', '고등학교', '특수학교'])('지원하지 않는 학교급은 점검할 항목이 없을 때도 알린다 (%s)', (school) => {
    const r = review(header('경기도교육청 2026학년도 ' + school + ' 2학년 평가계획'));
    expect(packForContext(r.ex.context)).toBeUndefined();
    expect(coverageText(r)).toContain(school + ' 문서에는 중학교 성취기준과 지역 지침을 적용하지 않았어요');
  });

  it('경기 중학교의 자유학기 제목과 예외 설명을 구별한다', () => {
    const ctx = detectContext(header('경기도교육청 2026학년도 중학교 1학년 자유학기 평가 운영 계획'));
    expect(ctx.freeSemester).toBe(true);
    expect(scopeLabel(ctx)).toBe('경기 2026 중학교');
    expect(detectContext(header('2026학년도 평가 계획 (자유학기 제외)')).freeSemester).toBe(false);
  });
});
