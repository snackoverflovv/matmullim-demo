import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runChecks } from './rules';
import { lookupStandard } from './standards';
import { parseHwpx } from './hwpx';
import { reviewsFor } from './workspace';
import { coverageText, reviewCoverage } from './coverage';
import type { Assessment, CheckInput } from './types';

const ref = { doc: 'plan' as const, table: 0, row: 0, col: 0 };
const base: CheckInput = {
  format: 'public', context: { subject: '정보', grades: [2], year: 2026, curriculum: '2022', curriculumBasis: 'year-grade' },
  plan: [], rubric: [], pairs: {}, links: [], planStandards: [],
};
const area = (name: string, method: string, weightPercent?: number): Assessment =>
  ({ id: name, name, method, weightPercent, source: ref, elements: [] });
const essay = (total: number) => [{ table: 0, total, ref, raw: total + '%' }];

describe('근거가 확인된 점검만 통과 처리', () => {
  const code = '[9정02-01]';
  it('이전 교육과정 한 문장만 있으면 수정이나 통과를 단정하지 않는다', () => {
    const text = lookupStandard(code, '2015')!.text;
    const r = runChecks({ ...base, codeTexts: [{ code, text, ref }] });
    expect(r.cards.find((c) => c.rule === 'J5')).toMatchObject({ severity: 'gray', locations: [ref] });
    expect(r.passed.some((p) => p.rule === 'J5')).toBe(false);
  });
  it('원문과 같은 단일 문장은 실제 대조 후 통과한다', () => {
    const text = lookupStandard(code, '2022')!.text;
    const r = runChecks({ ...base, codeTexts: [{ code, text, ref }] });
    expect(r.passed.some((p) => p.rule === 'J5')).toBe(true);
  });
  it('문장 한 군데만 달라도 원문과 일치한다고 표시하지 않는다', () => {
    const text = lookupStandard(code, '2022')!.text.replace('데이터', '정보');
    const r = runChecks({ ...base, codeTexts: [{ code, text, ref }] });
    expect(r.passed.some((p) => p.rule === 'J5')).toBe(false);
  });
  it.each([10, 39.9, undefined])('정기시험 60, 수행 %s에서 비율 판정을 보류한다', (weight) => {
    const r = runChecks({ ...base, plan: [area('1차', '정기시험', 60), area('활동', '수행평가', weight)] });
    expect(r.passed.filter((p) => ['J13', 'J18', 'J19'].includes(p.rule))).toEqual([]);
    expect(r.pending?.join(' ')).toContain('논술형');
    if (weight === 10) expect(r.cards.find((c) => c.rule === 'J12')?.title).toContain('70%');
  });
  it('학기 논술형 비율이 없으면 하한 충족으로 처리하지 않는다', () => {
    const r = runChecks({ ...base, plan: [area('1차', '지필', 50), area('활동', '수행평가', 50)] });
    expect(r.passed.some((p) => p.rule === 'J13')).toBe(false);
    expect(r.pending?.join(' ')).toContain('학기 논술형');
  });
  it('수정하면 보류가 해제되고 실제 1회 비율 초과를 알린다', () => {
    const r = runChecks({ ...base, essay: essay(30), plan: [area('1차(논술형)', '정기시험', 60), area('활동', '수행평가', 40)] });
    expect(r.cards.some((c) => c.key.startsWith('J18-one'))).toBe(true);
    expect(r.passed.some((p) => p.rule === 'J13')).toBe(true);
    expect(r.pending).toBeUndefined();
  });
  it('체육의 논술형 20%와 일반 교과의 30%를 구별한다', () => {
    const input = { ...base, plan: [area('내용', '수행평가', 100)], essay: essay(20) };
    const arts = runChecks({ ...input, context: { ...base.context!, subject: '체육' } });
    expect(arts.passed.some((p) => p.rule === 'J13')).toBe(true);
    expect(runChecks(input).cards.some((c) => c.rule === 'J13')).toBe(true);
  });
  it('실제 합본 예시에서 학기 논술형 30%라도 시험 논술형 0%는 별도로 지적한다', async () => {
    const name = '전과목_2학년_2학기.hwpx';
    const bytes = new Uint8Array(readFileSync('public/samples/v2/' + name)).buffer;
    const doc = await parseHwpx(bytes, name, 'plan');
    const rows = doc.tables.find((t) => t.rows.some((r) => r.includes('정기시험') && r.includes('수행평가')))!.rows;
    rows[4][1] = '100점(40%)';
    rows[4][2] = '0점(0%)';
    rows[5][1] = '0%';
    rows[5][5] = '30%';
    const source = { name, id: name, kind: 'hwpx' as const, doc, bytes };
    const check = () => reviewsFor(source)[0];
    const before = check();
    expect(before.result.cards.map((c) => c.rule)).toEqual(['J19']);
    rows[4][1] = '100점(60%)';
    rows[4][3] = '5점(5%)';
    rows[4][4] = '5점(5%)';
    rows[5].fill('');
    const after = check();
    expect(reviewCoverage(after)).toBe('partial');
    expect(coverageText(after)).toContain('확인 필요');
    expect(after.result.passed.some((p) => ['J13','J18','J19'].includes(p.rule))).toBe(false);
  });
});
