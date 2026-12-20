import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseHwpx } from './hwpx';
import type { ParsedDocument } from './types';
import { reviewsFor } from './workspace';

function fixture(ratio: string, note = '', heading = '2026학년도 2학년 2학기 정보과 평가 계획'): ParsedDocument {
  return {
    doc: 'plan', fileName: '시험용.hwpx', title: heading,
    paragraphs: [{ before: 1, text: note }],
    tables: [
      { title: '', rows: [[heading]], spans: [] },
      { title: '평가의 종류와 반영비율', spans: [], rows: [
        ['평가 종류', '정기시험', '수행평가', '수행평가', '합계'],
        ['영역', '1차', '토론', '논술형 글쓰기', ''],
        ['영역 만점(반영비율)', '100점(40%)', '30점(30%)', '30점(30%)', '100%'],
        ['논술형 평가 반영비율', ratio, '-', '30%', '30%'],
      ] },
    ],
  };
}

const firstResult = (doc: ParsedDocument) =>
  reviewsFor({ name: doc.fileName, kind: 'hwpx', id: 'test', bytes: new ArrayBuffer(0), doc })[0].result;

function check(doc: ParsedDocument) {
  const { cards, passed } = firstResult(doc);
  return {
    alerts: cards.filter((c) => c.rule === 'J19'),
    passed: passed.filter((p) => p.rule === 'J19'),
  };
}

describe('J19 정기시험 논술형 포함 여부', () => {
  it('학기 전체 30%가 수행평가에만 있고 시험에 0%를 명시하면 원문 위치를 알린다', () => {
    const { alerts, passed } = check(fixture('0%'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 'orange', locations: [{ table: 1, row: 3, col: 1 }] });
    expect(alerts[0].fix).toContain('학교가 정한');
    expect(passed).toHaveLength(0);
  });

  it('논술형이 있는 시험에 일률적인 30%를 요구하지 않는다', () => {
    const doc = fixture('2.5%');
    doc.tables[1].rows[3][4] = '32.5%';
    const { alerts, passed } = check(doc);
    expect(alerts).toHaveLength(0);
    expect(passed[0].detail).toContain('학교별 최소 비율은 별도 확인');
  });

  it.each(['', '-', '미정', '0~10%', '•'])('확정하지 못한 %j을 0%로 취급하지 않는다', (ratio) => {
    const doc = fixture(ratio);
    expect(check(doc)).toEqual({ alerts: [], passed: [] });
    expect(firstResult(doc).pending).toContainEqual(expect.stringContaining('정기시험 논술형 비율'));
  });

  it('한 시험의 0%와 다른 회차의 공란을 전체 0%로 단정하지 않는다', () => {
    const doc = fixture('0%');
    const rows = doc.tables[1].rows;
    rows[0][2] = '정기시험';
    rows[1][2] = '2차';
    rows[2][2] = '100점(30%)';
    expect(check(doc)).toEqual({ alerts: [], passed: [] });
  });

  it('논술형 비율 칸에 정기시험과 수행평가가 함께 병합되면 분리해 판정하지 않는다', () => {
    const doc = fixture('0%');
    doc.tables[1].spans.push({ row: 3, col: 1, rowSpan: 1, colSpan: 2 });
    expect(check(doc)).toEqual({ alerts: [], passed: [] });
  });

  it('수행평가만 실시하는 계획서와 합계가 불완전한 계획서는 판정하지 않는다', () => {
    const doc = fixture('0%');
    doc.tables[1].rows[2][1] = '100점(60%)';
    expect(check(doc)).toEqual({ alerts: [], passed: [] });
    doc.tables[1].rows[2][1] = '0점(0%)';
    doc.tables[1].rows[2][2] = '70점(70%)';
    expect(check(doc)).toEqual({ alerts: [], passed: [] });
  });

  it.each(['2026학년도 1학년 자유학기', '2027학년도 2학년', '서울특별시교육청 2026학년도 2학년'])('%s에는 적용하지 않는다', (heading) => {
    expect(check(fixture('0%', '', heading + ' 정보과 평가 계획'))).toEqual({ alerts: [], passed: [] });
  });

  it('구술평가 대체 근거가 있으면 교사가 의결 범위를 확인한다', () => {
    const { alerts } = check(fixture('0%', '학업성적관리위원회 심의를 거쳐 논술형 평가를 구술 평가로 대체한다.'));
    expect(alerts[0]).toMatchObject({ severity: 'gray', fix: expect.stringContaining('심의') });
  });

  it('전 교과 HWPX 국어의 병합 칸과 시험 내 배점을 함께 대조한다', async () => {
    const name = '전과목_2학년_2학기.hwpx';
    const doc = await parseHwpx(readFileSync('public/samples/v2/' + name), name, 'plan');
    const table = doc.tables.find((t) => t.rows[0]?.includes('정기시험'))!;
    expect(check(doc).passed).toHaveLength(1);
    table.rows[5][1] = '0%';
    table.rows[5][5] = '30%';
    expect(check(doc).alerts[0].severity).toBe('gray');
    table.rows[4][1] = '100점(40%)';
    table.rows[4][2] = '0점(0%)';
    const { alerts } = check(doc);
    expect(alerts[0]).toMatchObject({ severity: 'orange', locations: [{ row: 5, col: 1 }] });
    table.rows.splice(5, 1);
    table.spans = table.spans.filter((s) => s.row !== 5).map((s) => s.row < 5 ? s : { ...s, row: s.row - 1 });
    expect(check(doc).alerts[0]).toMatchObject({ severity: 'orange', locations: [{ row: 4, col: 2 }] });
  });
});
