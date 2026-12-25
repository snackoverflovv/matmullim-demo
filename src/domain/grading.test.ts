import { describe, expect, it } from 'vitest';
import { coverageText, gradingMode, reviewCoverage } from './coverage';
import { reviewsFor } from './workspace';
import type { ParsedTable } from './types';

function review(t: ParsedTable, heading = '2학년 수학과', body = '') {
  const title = '2026학년도 중학교 ' + heading + ' 교수·학습 및 평가 운영 계획';
  return reviewsFor({
    id: 'test', kind: 'hwpx', name: '시험용.hwpx', bytes: new ArrayBuffer(0),
    doc: { doc: 'plan', fileName: '시험용.hwpx', title, tables: [t], paragraphs: [{ before: 1, text: body }] },
  })[0];
}

// 공시 양식에서 시기·영역과 만점·논술형 비율을 구분한 예. 학교 자료는 포함하지 않는다.
function exam(mark = '·'): ParsedTable {
  return {
    title: '평가의 종류와 반영비율',
    spans: [
      { row: 0, col: 1, colSpan: 2, rowSpan: 1 },
      { row: 1, col: 1, colSpan: 2, rowSpan: 1 },
    ],
    rows: [
      ['평가 종류', '정기시험', '', '수행평가', '수행평가', '합계'],
      ['반영 비율', '50%', '', '25%', '25%', '100%'],
      ['시기/영역', '1차', '2차', '논술', '발표', ''],
      ['영역 만점(반영비율)', mark, '100점(50%)', '25점(25%)', '25점(25%)', '100%'],
      ['논술형 평가 반영비율', '·', '5%', '25%', '·', '30%'],
      ['평가 시기', '·', '7월 1주', '5월 1주', '6월 1주', ''],
      ['성취기준', '·', '', '', '', ''],
    ],
  };
}

describe('미실시 기호와 누락의 구분', () => {
  it.each(['·', '・', '‧', '•', '-', '미실시', '해당 없음'])('%s, 실시 근거 없음, 나머지 합계 100%%일 때만 빼고 계산한다', (mark) => {
    const r = review(exam(mark));
    expect(r.ex.plan.map((a) => a.name)).toEqual(['2차', '논술', '발표']);
    expect(r.result.passed.map((p) => p.rule)).toEqual(expect.arrayContaining(['J12-weight', 'J13', 'J18', 'J19']));
  });

  it.each([[3, 1, ''], [3, 1, '미정'], [3, 4, '25점(20%)'], [5, 1, '9월 4주'], [4, 1, '5%'], [6, 1, '[9수01-01]'], [2, 1, '1차(25%)']] as const)(
    '실시 증거가 있거나 불명확한 칸 [%s, %s] %s는 합계를 보류한다', (row, col, text) => {
      const t = exam();
      t.rows[row][col] = text;
      const r = review(t);
      expect(r.ex.plan.every((a) => a.incomplete)).toBe(true);
      expect(r.result.pending?.join(' ')).toContain('미실시');
      expect(r.result.passed.some((p) => ['J12-weight', 'J13', 'J18', 'J19'].includes(p.rule))).toBe(false);
    },
  );

  it('회차 내 100점 선택형과 대시가 있는 논술형은 같은 일정을 공유할 수 있다', () => {
    const t = exam('-');
    t.rows[2][1] = '2차';
    t.rows[5][1] = '7월 1주';
    t.spans.push({ row: 5, col: 1, rowSpan: 1, colSpan: 2 });
    expect(review(t).ex.plan.some((a) => a.incomplete)).toBe(false);
    t.rows[3][2] = '90점(50%)';
    expect(review(t).ex.plan.some((a) => a.incomplete)).toBe(true);
  });

  it('정기시험에만 따로 쓴 상단 비율이 양수이면 생략하지 않는다', () => {
    const t = exam();
    t.spans.pop();
    t.rows[1][1] = '10%';
    t.rows[1][2] = '40%';
    expect(review(t).ex.plan.some((a) => a.incomplete)).toBe(true);
  });
});

describe('점수 점검의 적용 대상', () => {
  const qualitative: ParsedTable = {
    title: '', spans: [],
    rows: [['평가 종류', '수행평가'], ['반영 비율', '100%'], ['평가 시기', '4월 1주']],
  };

  it('1학년 수행평가 100%만으로 자유학기를 추정하지 않는다', () => {
    const r = review(qualitative, '1학년 1학기 수학과', '자유학기제의 취지에 맞게 참여를 독려한다.');
    expect(gradingMode(r)).toBe('unknown');
    expect(coverageText(r)).toContain('성적 산출 방식 확인 필요');
    expect(reviewCoverage(r)).not.toBe('full');
  });

  it('진로 교과명만 적힌 자료와 실제 이수 자료를 구분한다', () => {
    const t = { title: '', rows: [['평가 계획']], spans: [] };
    expect(gradingMode(review(t, '1학년 진로와 직업'))).toBe('unknown');
    const r = review({ ...t, rows: [['이수 여부', '성취도'], ['이수', 'P'], ['미이수', 'F']] }, '1학년 진로와 직업');
    expect(gradingMode(r)).toBe('pass-fail');
    expect(coverageText(r)).toContain('해당 없음');
    expect(gradingMode(review(t, '1학년 진로와 직업', '이수 여부는 “P”로 표시한다.'))).toBe('pass-fail');
    expect(gradingMode(review(t, '1학년 정보과', '성적을 산출하지 않는다.'))).toBe('pass-fail');
  });

  it('자유학기 제목과 지침 예외 문장을 구별하고 점수 점검을 통과로 처리하지 않는다', () => {
    const r = review(exam(), '1학년 자유학기 정보과');
    expect(gradingMode(r)).toBe('free');
    expect(coverageText(r)).toContain('자유학기');
    expect(r.result.passed.some((p) => ['J12-weight', 'J13', 'J18', 'J19'].includes(p.rule))).toBe(false);
    expect(gradingMode(review(exam(), '2학년 정보과 (자유학기 제외)'))).toBe('standard');
  });
});
