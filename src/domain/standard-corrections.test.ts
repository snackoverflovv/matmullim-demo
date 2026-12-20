import { describe, expect, it } from 'vitest';
import { repeatedPlaces } from '../screens/locLabel';
import { cardsCsv } from './school';
import { lookupStandard } from './standards';
import type { ParsedDocument } from './types';
import { applyQuickFix, reviewsFor } from './workspace';

function review(subject: string, grade: number, cells: string[]) {
  const title = `2026학년도 2학기 ${grade}학년 ${subject}과 교수·학습 및 평가 운영 계획`;
  const doc: ParsedDocument = {
    doc: 'plan', title, fileName: title + '.hwpx',
    tables: [
      { title: '', rows: [[title]], spans: [] },
      { title: '교수·학습 운영 계획', rows: [['월', '주', '성취기준'], ...cells.map((s, i) => ['10', String(i + 1), s])], spans: [] },
    ],
  };
  return reviewsFor({ id: 'sample', name: doc.fileName, doc, bytes: new ArrayBuffer(0), kind: 'hwpx' })[0];
}

describe('성취기준 원문과 자동 수정', () => {
  it.each(['〔9과13-03]', '9과13-03]', '［9과13-03］', '〔[9과13-03]'])('기호를 포함한 %s 전체를 한 번만 바꾼다', (raw) => {
    const r = review('과학', 2, [raw, raw]);
    const card = r.result.cards.find((c) => c.key.startsWith('J4-bracket:'))!;
    expect(card.replace).toEqual({ from: raw, to: '[9과13-03]' });
    const fixed = applyQuickFix(r, card);
    expect(fixed.edits).toHaveLength(2);
    expect(fixed.doc.tables[1].rows.slice(1).map((row) => row[2])).toEqual(['[9과13-03]', '[9과13-03]']);
    expect(fixed.result.cards.some((c) => c.key === card.key)).toBe(false);
    expect(applyQuickFix(fixed, card)).toBe(fixed);
    expect(r.doc.tables[1].rows[1][2]).toBe(raw);
  });

  it('이미 완전한 코드와 같은 번호가 섞인 한 칸에서는 모호한 자동 수정을 끈다', () => {
    const r = review('과학', 2, ['[9과13-03]\n9과13-03]']);
    const card = r.result.cards.find((c) => c.key.startsWith('J4-bracket:'))!;
    expect(card.replace).toBeUndefined();
    expect(applyQuickFix(r, card)).toBe(r);
  });

  it('한 괄호 안에 나열하거나 띄어 쓴 코드는 여는 괄호 누락으로 처리하지 않는다', () => {
    const r = review('과학', 2, ['[9과13-02, 9과13-03]', '[ 9과13-03 ]']);
    expect(r.input.malformed).toEqual([]);
  });

  it('가운뎃점·마침표의 다른 표기는 무시하고 내용이 달라지면 표시한다', () => {
    const code = '[9국05-05]';
    const sentence = lookupStandard(code, '2015')!.text;
    const all = ['·', '․', 'ㆍ', '⋅'].map((sep) => code + ' ' + sentence.replace('·', sep).replace(/\.$/, '。'));
    const r = review('국어', 3, all);
    expect(r.result.passed.some((c) => c.rule === 'J5')).toBe(true);
    const changed = review('국어', 3, [...all, all[1].replace('사회', '경제')]);
    expect(changed.result.cards.find((c) => c.rule === 'J5')?.locations.map((l) => l.row)).toEqual([5]);
  });

  it('반복되는 문장의 위치를 주차별로 모두 연결해 두 칸만 고친다', () => {
    const code = '[9영02-03]';
    const good = code + ' ' + lookupStandard(code, '2022')!.text;
    const wrong = code + ' ' + lookupStandard('[9영02-10]', '2022')!.text;
    const r = review('영어', 2, [wrong, wrong, ...Array(6).fill(good)]);
    const c = r.result.cards.find((card) => card.key === 'J5-swap:' + code)!;
    expect(c.locations.map((l) => l.row)).toEqual([1, 2]);
    expect(repeatedPlaces(r.doc, c)).toBe('2곳 · 10월 1주 / 10월 2주');
    expect(cardsCsv([r])).toContain('표 2/2/3 · 표 2/3/3');
    const fixed = applyQuickFix(r, c);
    expect(fixed.edits.map((e) => e.row)).toEqual([1, 2]);
    expect(fixed.doc.tables[1].rows.slice(1).every((row) => row[2] === good)).toBe(true);
    expect(fixed.result.cards.some((card) => card.rule === 'J5')).toBe(false);
  });
});
