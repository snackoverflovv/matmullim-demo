import { describe, expect, it } from 'vitest';
import { detectContext, splitSections } from './context';
import { reviewsFor } from './workspace';
import type { ParsedDocument, ParsedTable } from './types';

const table = (...rows: string[][]): ParsedTable => ({ title: '', rows, spans: [] });
const title = (subject: string) => table(['2026학년도 2학기 ' + subject + '과 교수학습 운영 및 평가 계획']);
const doc = (tables: ParsedTable[], paragraphs: ParsedDocument['paragraphs'] = []): ParsedDocument =>
  ({ title: '', doc: 'plan', fileName: '2026학년도_2학기.hwpx', tables, paragraphs });
const cover = (grade: number, before: number) =>
  ['2026학년도 2학기', '교수학습 운영 및 평가 계획', grade + '학년', '1. 국어', '2. 역사']
    .map((text) => ({ before, text }));
const contexts = (d: ParsedDocument) =>
  splitSections(d).map((s) => detectContext(d, s.from, s.to, s.subject, s.grades));

describe('학년별 합본과 학교 개설 과목', () => {
  it('학년 표지 다음의 모든 교과에 같은 학년을 적용하고 표지가 바뀌면 갱신한다', () => {
    const d = doc(
      [title('국어'), title('역사'), title('국어'), title('역사'), title('국어'), title('역사')],
      [...cover(1, 0), ...cover(2, 2), { before: 3, text: '3학년 평가 계획을 참고한다.' }, ...cover(3, 4)],
    );
    const result = contexts(d);
    expect(result.map((c) => c.grades)).toEqual([[1], [1], [2], [2], [3], [3]]);
    expect(result.map((c) => c.curriculum)).toEqual(['2022', '2022', '2022', '2022', '2015', '2015']);
  });

  it('표지와 다른 명시적 학년은 머리글을 따른다. 같은 교과라도 새 표지에서 구간을 나눈다', () => {
    const d = doc([title('국어'), title('국어'), title('역사'), table(['학년', '과목'], ['2학년', '역사'])],
      [...cover(1, 0), ...cover(3, 1)]);
    expect(contexts(d).map((c) => c.grades)).toEqual([[1], [3], [2]]);
  });

  it('괄호로 감싼 학년과 띄어 쓴 과목명을 읽는다', () => {
    const d = doc([title('(진로와 직업)'), table(['2026학년도 제 ( 3 )학년 ( 2 )학기 (진로와 직업)과'])]);
    expect(contexts(d)[0]).toMatchObject({ subject: '진로와 직업', grades: [3], curriculum: '2015' });
  });

  it('표준 목록 밖 과목의 평가표를 앞 과목에 합치지 않고 성취기준 대조 한계를 밝힌다', () => {
    const d = doc([
      title('(기술·가정)'), table(['학년', '과목'], ['2학년', '기술·가정']),
      title('(데이터 분석과 인공지능)'), table(['학년', '과목'], ['2학년', '데이터 분석과 인공지능']),
      table(['평가 종류', '수행평가'], ['반영 비율', '100%'], ['횟수 / 영역', '프로젝트 수행하기'],
        ['만점(반영비율)', '100점(100%)'], ['성취기준', '[9데인04-01]']),
      title('체육'),
    ]);
    const rs = reviewsFor({ id: 'section', name: d.fileName, kind: 'hwpx', bytes: new ArrayBuffer(0), doc: d });
    expect(rs.map((r) => r.section.subject)).toEqual(['기술·가정', '데이터 분석과 인공지능', '체육']);
    expect(rs[0].ex.plan).toHaveLength(0);
    expect(rs[1].ex.plan.map((a) => a.source.table)).toEqual([4]);
    expect(rs[1].ex.context?.scopeWarnings?.[0]).toContain('성취기준');
  });

  it('교과명 일부만 같은 학교 개설 과목을 구별한다', () => {
    const d = doc([title('한문'), table(['2026학년도 2학기 2학년 진로와 공동체 1 교수·학습 및 평가 운영 계획']),
      table(['학년', '과목'], ['2학년', '진로와 공동체 1']), title('앱프로그래밍기초')]);
    expect(splitSections(d).map((s) => [s.from, s.subject])).toEqual([[0, '한문'], [1, '진로와 공동체 1'], [3, '앱프로그래밍기초']]);
  });
});
