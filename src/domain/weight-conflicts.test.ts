import { describe, expect, it } from 'vitest';
import { reviewsFor } from './workspace';
import type { ParsedTable } from './types';

// 공개본의 다양한 요약표 모양만 살린 가상 문서. 학교·교사 정보는 넣지 않는다.
function review(t: ParsedTable) {
  const title = '2026학년도 2학기 2학년 정보과 교수·학습 및 평가 운영 계획';
  return reviewsFor({
    id: 'test', name: '가상.hwpx', kind: 'hwpx', bytes: new ArrayBuffer(0),
    doc: { doc: 'plan', title, fileName: '가상.hwpx', tables: [t] },
  })[0];
}

function summary(): ParsedTable {
  return {
    title: '평가의 종류와 반영비율',
    spans: [{ row: 0, col: 2, colSpan: 2, rowSpan: 1 }, { row: 1, col: 2, colSpan: 2, rowSpan: 1 }],
    rows: [
      ['평가 유형', '정기시험', '수행평가', '', '합계'],
      ['반영 비율', '40%', '60%', '', '100%'],
      ['평가 영역', '1차', '프로그래밍', '논술', ''],
      ['영역 만점 (배점비율)', '100점 (40%)', '30점 (30%)', '30점 (30%)', '100%'],
      ['논술형 반영비율', '2,4%', '-', '30%', '32.4%'],
    ],
  };
}

describe('학교별 표와 반영비율의 일관성', () => {
  it('배점비율과 소수 쉼표를 읽고, 같은 평가의 병합 칸을 한 번만 더한다', () => {
    const r = review(summary());
    expect(r.ex.plan.map((a) => a.weightPercent)).toEqual([40, 30, 30]);
    expect(r.ex.essay?.[0].total).toBe(32.4);
    expect(r.input.examEssay?.rows[0][0].value).toBe(2.4);
    expect(r.ex.weightConflicts).toEqual([]);
  });

  it.each([['40%', '100%', '140%'], ['50%', '50%', '정기시험 상단 50%']])(
    '상단 %s + %s가 세부 40% + 60%와 다르면 합계 통과나 자동 수정을 제시하지 않는다',
    (written, performance, hint) => {
      const table = summary();
      table.rows[1][1] = written;
      table.rows[1][2] = performance;
      const { result } = review(table);
      const warning = result.cards.find((c) => c.key.startsWith('J12-cross-weight'));
      expect(warning?.title).toContain(hint);
      expect(warning?.replace).toBeUndefined();
      expect(result.passed.some((p) => p.rule === 'J12-weight' || p.rule === 'J13')).toBe(false);
    },
  );

  it('수행평가만 있는 표도 상단과 세부를 비교한다', () => {
    const t = summary();
    t.rows[0][1] = '수행평가';
    t.rows[0][2] = '';
    t.rows[1] = ['반영비율', '50%', '', '', '100%'];
    t.spans = [0, 1].map((row) => ({ row, col: 1, colSpan: 3, rowSpan: 1 }));
    expect(review(t).ex.weightConflicts?.[0].title).toContain('상단 50%');
  });

  it('요약표 별도 합계 숫자만 틀린 경우를 잡는다', () => {
    const t = summary();
    t.rows[3][4] = '95%';
    expect(review(t).ex.weightConflicts?.[0].title).toContain('기재 합계 95%');
  });

  it('평가 종류 옆에 쓴 비율과, 같은 종류를 반복한 일반 칸도 대조한다', () => {
    const t = summary();
    t.rows[0] = ['평가 종류(반영비율)', '정기시험(30%)', '수행평가(70%)', '', '합계'];
    t.rows.splice(1, 1);
    t.spans.pop();
    expect(review(t).ex.weightConflicts?.[0].title).toContain('정기시험 상단 30%');
    const plain = summary();
    plain.spans = [];
    plain.rows[0][3] = '수행평가';
    plain.rows[1][2] = '100%';
    expect(review(plain).ex.weightConflicts?.[0].title).toContain('140%');
  });

  it('논술 하한을 충족해도 세부 합과 합계가 다르면 표시한다', () => {
    const t = summary();
    t.rows[4] = ['논술형 평가 반영 비율', '10%', '10%', '30%', '30%'];
    const r = review(t);
    const conflict = r.result.cards.find((c) => c.key.startsWith('J12-cross-essay'));
    expect(conflict?.title).toContain('50%');
    expect(conflict?.locations[0]).toMatchObject({ row: 4, col: 4 });
    expect(r.result.passed.some((p) => p.rule === 'J13')).toBe(false);
    t.rows[4][4] = '50%';
    expect(review(t).ex.weightConflicts).toHaveLength(0);
    t.rows[4][2] = '미정';
    expect(review(t).ex.weightConflicts).toHaveLength(0);
  });

  it('영역별 만점과 반영비율이 별도인 표에서 한 회차의 병합 비율을 한 번만 읽는다', () => {
    const table: ParsedTable = {
      title: '',
      rows: [
        ['', '정기시험', '', '수행평가', '', '합계'],
        ['반영비율', '40%', '', '60%', '', '100%'],
        ['평가 영역', '1차', '', '토론', '프로젝트', '-'],
        ['', '선택형', '논술형', '논술형', '실습', '-'],
        ['영역별 만점', '90점', '10점', '30점', '30점', '-'],
        ['반영비율', '40%', '', '30%', '30%', '100%'],
        ['논술형 반영비율', '·', '4%', '30%', '·', '34%'],
      ],
      spans: [[0,1], [0,3], [1,1], [1,3], [2,1], [5,1]].map(([row,col]) => ({row,col,rowSpan:1,colSpan:2})),
    };
    const r = review(table);
    expect(r.ex.plan.map((a) => a.weightPercent)).toEqual([40,30,30]);
    expect(r.ex.plan[0]).toMatchObject({ name: '1차', maxScore: 100 });
    expect(r.ex.essay?.[0].total).toBe(34);
    expect(r.result.passed.some((p) => p.rule === 'J19')).toBe(true);
    table.rows[6] = ['논술형 반영비율', '0%', '0%', '30%', '·', '30%'];
    expect(review(table).result.cards.some((c) => c.rule === 'J19')).toBe(true);
  });
});
