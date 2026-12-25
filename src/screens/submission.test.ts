import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseHwpx } from '../domain/hwpx';
import type { Card, PassedCheck } from '../domain/types';
import { recheck, reviewsFor, type Review } from '../domain/workspace';
import { matchesFilter, statusOf } from './Overview';
import Report from './Report';
import { limitReasons, submissionSummary, submissionTotals } from './submission';

describe('점검 제한 필터와 제출 전 점검', () => {
  let clear: Review;
  let error: Card;

  beforeAll(async () => {
    const name = '전과목_2학년_2학기.hwpx';
    const bytes = new Uint8Array(readFileSync('public/samples/v2/' + name)).buffer;
    const doc = await parseHwpx(bytes, name, 'plan');
    const reviews = reviewsFor({ id: 'sample', name, kind: 'hwpx', bytes, doc });
    error = reviews.flatMap(r => r.result.cards).find(c => c.severity === 'red')!;
    const base = reviews.find(r => statusOf(r) === 'pass' && r.ex.plan.every(a => a.weightPercent !== undefined && !a.incomplete))!;
    // 아래는 화면의 집계·표시 검증용으로 점검 근거를 항목별로 바꾼 시험 자료다.
    const passed: PassedCheck[] = (['J4', 'J5', 'J12-weight', 'J12', 'J14', 'J15'] as const)
      .map(rule => ({ rule, label: rule, detail: '시험용' }));
    clear = { ...base, result: { cards: [], passed } };
  });

  it.each(['red', 'orange', 'gray'] as const)('%s 지적이 있어도 제한 필터와 해당 사유에 포함한다', severity => {
    const r: Review = { ...clear, result: { ...clear.result, cards: [{ ...error, severity }],
      pending: ['논술형 비율', '정기시험 논술형 비율'] } };
    expect(matchesFilter(r, 'noplan')).toBe(true);
    expect(matchesFilter(r, 'noplan', '논술형 비율 확인')).toBe(true);
    expect(matchesFilter(r, 'noplan', 'PDF')).toBe(false);
    expect(matchesFilter(r, 'pass')).toBe(false);
    expect(limitReasons(r)).toEqual(['논술형 비율 확인', '정기시험 확인']);
    expect(statusOf(r)).toBe({ red: 'fix', orange: 'guide', gray: 'check' }[severity]);
    expect(submissionSummary(r).status).toBe(severity === 'red' ? 'fix' : 'check');
  });

  it('제출 전 세 상태는 한 교과당 한 번만 세며, 제한은 별도 집계한다', () => {
    const partial = { ...clear, ex: { ...clear.ex, plan: [] } };
    const fix = { ...partial, result: { ...partial.result, cards: [error] } };
    expect(submissionTotals([clear, partial, fix])).toEqual({ clear: 1, check: 1, fix: 1, limited: 2 });
    expect(limitReasons(clear)).toEqual([]);
    expect(limitReasons(partial)).toContain('평가 요약표 미확인');
    const report = renderToStaticMarkup(createElement(Report, {
      reviews: [clear, { ...partial, id: 'partial' }, { ...fix, id: 'fix' }], cover: true, onBack: () => {}, calendarMin: 5,
    }));
    expect(report).toContain('수정 필요 1개 교과 · 추가 확인 필요 1개 교과 · 확인된 오류 없음 1개 교과');
    expect(report).toContain('위 교과 중 점검 제한 2개');
    expect(report).toContain('제출 전 점검 · 추가 확인 필요');
    expect(report).toContain('미확인');
  });

  it('지적이 없어도 대조 근거가 없는 항목은 미확인으로 남긴다', () => {
    const r: Review = { ...clear, result: { cards: [], passed: clear.result.passed.filter(p => p.rule !== 'J5') } };
    const summary = submissionSummary(r);
    expect(summary.status).toBe('check');
    expect(summary.items.find(i => i.label === '고시 원문')?.state).toBe('unknown');
    expect(summary.items.find(i => i.label === '성취기준 코드')?.state).toBe('clear');
  });

  it.each(['free', 'pass-fail', 'unknown'] as const)('%s 교과의 수치 항목을 통과로 표시하지 않는다', gradingMode => {
    const r = { ...clear, ex: { ...clear.ex, context: { ...clear.ex.context!, gradingMode } } };
    const summary = submissionSummary(r);
    expect(summary.status).toBe('check');
    const scores = summary.items.filter(i => /반영비율|만점/.test(i.label));
    expect(scores).toHaveLength(2);
    expect(scores.every(i => i.state === (gradingMode === 'unknown' ? 'unknown' : 'exempt'))).toBe(true);
  });

  it('만점과 비율을 따로 대조하고 지적이 있으면 같은 규칙의 통과보다 우선한다', () => {
    const card: Card = { ...error, rule: 'J12', key: 'J12-public-ratio:수행' };
    const summary = submissionSummary({ ...clear, result: { ...clear.result, cards: [card] } });
    expect(summary.items.find(i => i.label.includes('반영비율'))?.state).toBe('fix');
    expect(summary.items.find(i => i.label.includes('만점'))?.state).toBe('clear');
  });

  it('교사가 직접 지정한 조건을 보고서에 남긴다', () => {
    const r = recheck(clear, { curriculum: '2022', grade: 2 });
    const report = renderToStaticMarkup(createElement(Report, { reviews: [r], onBack: () => {}, calendarMin: 5 }));
    expect(report).toContain('직접 지정');
    expect(report).toContain('2학년 · 2022');
  });
});
