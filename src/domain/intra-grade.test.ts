import { describe, expect, it } from 'vitest';
import { detectContext, gradesByTable } from './context';
import { lookupStandard } from './standards';
import type { ParsedDocument, ParsedTable } from './types';
import { reviewsFor } from './workspace';

const table = (title = '1) 단원명', rows = [['성취기준']]): ParsedTable => ({ title, rows, spans: [] });
const doc = (tables: ParsedTable[], paragraphs: ParsedDocument['paragraphs'] = []): ParsedDocument =>
  ({ title: '', fileName: '2026학년도 과학.hwpx', doc: 'plan', tables, paragraphs });

describe('교과 안에서 바뀌는 적용 학년', () => {
  it('표 제목에 단원명만 남더라도 앞의 학년 소제목을 찾아 다음 학년까지 적용한다', () => {
    const d = doc([table(), table(), table('3학년 계획을 참고한다.'), table(), table()], [
      { before: 1, text: '1. 1학년 성취기준별 성취수준' },
      { before: 1, text: '가. 성취기준' },
      { before: 2, text: '3학년 계획을 참고한다.' },
      { before: 3, text: '나. 2학년 2학기 ※ 변경 가능' },
      { before: 4, text: '3. 3학년 성취기준에 따른 평가기준' },
    ]);
    expect(detectContext(d)).toMatchObject({ grades: [1, 2, 3], curriculum: 'mixed' });
    expect(gradesByTable(d, 0, 5)).toEqual({ 1: 1, 2: 1, 3: 2, 4: 3 });
    expect(gradesByTable(d, 2, 4)).toEqual({ 3: 2 });
  });

  it('공통 표지에서 세부 학년을 구분하고 복수·상충 표지 뒤에는 이전 학년을 넘기지 않는다', () => {
    const common = '[2022 개정 교육과정(2026학년도 1,2학년)]';
    const d = doc([table(), table(), table(), table(), table(), table()], [
      { before: 0, text: common }, { before: 0, text: '1) 1학년' },
      { before: 1, text: '2) 2학년' },
      { before: 2, text: '[2015 개정 교육과정(2026학년도 3학년)] 성취기준별 성취수준' },
      { before: 3, text: common },
      { before: 4, text: '1) 1학년' }, { before: 4, text: '2) 2학년' },
    ]);
    expect(gradesByTable(d, 0, 6)).toEqual({ 0: 1, 1: 2, 2: 3 });
  });

  it('숫자로만 적힌 학년 머리글과 학기 숫자를 구분한다', () => {
    const d = doc([table('', [['학교명', '학년', '과목', '학기'], ['예시중', '3', '과학', '2']]), table()]);
    expect(gradesByTable(d, 0, 2)).toEqual({ 0: 3, 1: 3 });
  });

  it('학년별 한 문장의 원문은 그대로 인정하되 상충하는 단독 문장은 자동 수정하지 않는다', () => {
    const code = '[9과04-01]';
    const lesson = (cur: '2015' | '2022') => table('교수학습', [
      ['월', '주', '성취기준'], ['10', '1', code + ' ' + lookupStandard(code, cur)!.text],
    ]);
    const d = doc([lesson('2022'), lesson('2015'), lesson('2015')], [
      { before: 0, text: '가. 1학년 2학기' }, { before: 2, text: '다. 3학년 2학기' },
    ]);
    const r = reviewsFor({ id: 'mixed', name: d.fileName, kind: 'hwpx', doc: d, bytes: new ArrayBuffer(0) })[0];
    const cards = r.result.cards.filter((c) => c.rule === 'J5');
    expect(cards).toHaveLength(1);
    expect(cards[0].locations.map((loc) => loc.table)).toEqual([1]);
    expect(cards[0].severity).toBe('gray');
    expect(cards[0].replace).toBeUndefined();
  });
});
