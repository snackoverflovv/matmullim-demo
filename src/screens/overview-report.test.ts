import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseHwpx } from '../domain/hwpx';
import { pdfPagesToDoc } from '../domain/pdf-text';
import { reviewsFor, type Review } from '../domain/workspace';
import Overview, { statusOf } from './Overview';
import Report from './Report';
import { Header } from '../ui/layout';

const noop = () => {};
function renderScreens(reviews: Review[], min: number, view: 'list' | 'calendar') {
  const overview = renderToStaticMarkup(createElement(Overview, {
    reviews, order: reviews.map((r) => r.id), stats: null, notice: null, view,
    calendarMin: min, onCalendarMinChange: noop, onView: noop, onDismissNotice: noop,
    onOpen: noop, onReport: noop, onAdd: noop, onDownloadText: noop,
  }));
  const report = renderToStaticMarkup(createElement(Report, { reviews, cover: true, calendarMin: min, onBack: noop }));
  return { overview, report };
}

describe('전체 현황과 인쇄용 보고서', () => {
  let reviews: Review[];
  beforeAll(async () => {
    const name = '전과목_2학년_2학기.hwpx';
    const bytes = new Uint8Array(readFileSync('public/samples/v2/' + name)).buffer;
    const doc = await parseHwpx(bytes, name, 'plan');
    reviews = reviewsFor({ id: 'all', name, kind: 'hwpx', bytes, doc });
  });

  it('첫 화면에서 아직 열 수 없는 단계도 순서대로 안내한다', () => {
    const html = renderToStaticMarkup(createElement(Header, {
      step: 'upload', onStep: noop,
      enabled: { upload: true, overview: false, review: false, map: false, report: false, compare: true },
    }));
    const nav = html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
    expect(nav.match(/<button/g)).toHaveLength(5);
    expect(nav.match(/disabled=""/g)).toHaveLength(4);
    expect(nav.replace(/<[^>]*>/g, '').replace(/\s+/g, '')).toBe('1올리기2전체현황3점검4성취기준연결5보고서');
  });

  it('예시 12개 교과의 네 가지 집계 수치를 함께 보여 준다', () => {
    const { overview } = renderScreens(reviews, 5, 'list');
    const text = overview.replace(/<[^>]*>/g, '').replace(/\s+/g, '');
    expect(text).toContain('점검한교과12개확인된오류3건지침과다름1건오류없는교과8개');
  });

  it.each([
    { min: 5, weeks: ['9월 4주', '10월 4주'] },
    { min: 4, weeks: ['9월 3주', '9월 4주', '10월 4주', '11월 3주'] },
    { min: 3, weeks: ['8월 4주', '9월 3주', '9월 4주', '10월 4주', '11월 2주', '11월 3주', '12월 1주'] },
  ])('$min개 교과 이상일 때 화면과 인쇄용 보고서의 주 목록이 같다', ({ min, weeks }) => {
    const { overview, report } = renderScreens(reviews, min, 'calendar');
    expect(overview).toContain(`${min}개 교과 이상 수행평가가 몰린 주 ${weeks.length}곳`);
    expect(report).toContain(`같은 주에 ${min}개 교과 이상 수행평가가 있는 주`);
    expect([...overview.matchAll(/(\d+월 \d주) · \d+개 교과/g)].map((m) => m[1])).toEqual(weeks);
    expect([...report.matchAll(/(\d+월 \d주)\(\d+개 교과\)/g)].map((m) => m[1])).toEqual(weeks);
  });

  it('2027학년도에는 전 과목 달력과 보고서에 경기 2026 지침을 적용하지 않는다', async () => {
    const name = '전과목_2학년_2학기.hwpx';
    const bytes = new Uint8Array(readFileSync('public/samples/v2/' + name)).buffer;
    const original = await parseHwpx(bytes, name, 'plan');
    const doc = JSON.parse(JSON.stringify(original).replaceAll('2026학년도', '2027학년도'));
    const next = reviewsFor({ id: 'next', name, kind: 'hwpx', bytes, doc });
    expect(next).toHaveLength(12);
    expect(next.every(r => r.ex.context?.year === 2027)).toBe(true);
    const { overview, report } = renderScreens(next, 5, 'calendar');
    expect(overview).toContain('지역 지침을 적용하지 않았어요');
    expect(report).toContain('지역 지침 미적용');
    expect(overview + report).not.toContain('경기도교육청 「2026학년도');
  });

  it('빈 PDF를 점검 제한으로 표시하고 통과 문구를 생략한다', () => {
    const name = '스캔본.pdf';
    const doc = pdfPagesToDoc([''], name, 'plan');
    const empty = reviewsFor({ id: name, name, kind: 'pdf', bytes: new ArrayBuffer(0), doc });
    const { overview, report } = renderScreens(empty, 5, 'list');
    expect(statusOf(empty[0])).toBe('noplan');
    expect(overview).toContain('점검 범위가 제한돼요');
    expect(overview).not.toContain('확인된 오류가 없어요');
    expect(report).toContain('점검 제한');
    expect(report).toContain('PDF에서 글자를 읽지 못했어요');
    expect(report).not.toMatch(/통과한 점검 0가지|지적 사항이 없습니다/);
  });

  it('점검 범위가 제한되면 통과로 집계하지 않고 발견한 오류와 지침 차이는 유지한다', () => {
    const limited = (r: Review): Review => ({ ...r, ex: { ...r.ex, plan: [] } });
    const passed = reviews.find((r) => statusOf(r) === 'pass' && !r.result.cards.length)!;
    expect(statusOf(limited(passed))).toBe('noplan');
    const { report } = renderScreens([limited(passed)], 5, 'list');
    expect(report).toContain('점검한 범위에서 지적 사항이 없습니다.');
    expect(report).toContain('평가 요약표를 읽지 못해');
    for (const status of ['fix', 'guide']) {
      const r = reviews.find((r) => statusOf(r) === status)!;
      expect(statusOf(limited(r))).toBe(status);
    }
    expect(reviews.filter((r) => statusOf(r) === 'pass')).toHaveLength(8);
  });
});
