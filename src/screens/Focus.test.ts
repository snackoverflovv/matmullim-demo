import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseHwpx } from '../domain/hwpx';
import { pdfPagesToDoc } from '../domain/pdf-text';
import { applyQuickFix, reviewsFor, type Review } from '../domain/workspace';
import Focus, { cardPriority } from './Focus';

function screen(review: Review, demo = true) {
  const noop = () => {};
  return renderToStaticMarkup(createElement(Focus, {
    review, fromPoster: demo, onQuickFix: noop, onWhole: noop, onUpload: noop,
    onRestart: demo ? noop : undefined, onCompare: noop,
    onShareFile: async () => 'cancelled' as const, onShareText: async () => 'cancelled' as const,
  })).replace(/<[^>]*>/g, '');
}

let info: Review;
beforeAll(async () => {
  const name = '정보_2학년_2학기_점검전.hwpx';
  const bytes = new Uint8Array(readFileSync('public/samples/v2/' + name)).buffer;
  const doc = await parseHwpx(bytes, name, 'plan');
  [info] = reviewsFor({ id: 'demo', name, kind: 'hwpx', bytes, doc });
});

describe('휴대폰 점검 카드', () => {
  it('실제 예시의 첫 세 카드를 고친 뒤에는 수정 결과와 다음 행동을 안내한다', () => {
    const first = [...info.initial].sort((a, b) => cardPriority(a) - cardPriority(b));
    expect(screen(info)).toContain('다시 체험');
    expect(screen(info)).toContain('1 / 8');
    let review = info;
    const titles = ['2022 개정 원문을 반영했어요', '성취기준 코드를 [9정03-03]로 고쳤어요', '반영비율 합계를 100%로 고쳤어요'];
    for (const [i, title] of titles.entries()) {
      const card = review.result.cards.find((c) => c.key === first[i].key)!;
      review = applyQuickFix(review, card);
      // 해당 카드만 첫 자리에 놓아 각 수정 직후의 본문을 검사한다.
      const text = screen({ ...review, initial: [card] });
      expect(text).toContain(title);
      expect(text).toContain(`남은 지적 ${7 - i}건`);
      expect(text).not.toContain(card.title);
      expect(text).not.toContain(card.fix!);
      expect(text).toContain('주소 보내기');
    }
    expect(screen(review)).toContain('고친 것 3');
    expect(screen(review)).toContain('남은 지적 5건');
  });

  it('같은 키의 오류가 다시 계산되면 최신 제목과 안내를 사용한다', () => {
    const cards = info.result.cards.map((c) => c.rule === 'J5' ? { ...c, title: '새 오류 제목', fix: '새 수정 안내' } : c);
    const text = screen({ ...info, result: { ...info.result, cards } });
    expect(text).toContain('새 오류 제목');
    expect(text).toContain('새 수정 안내');
  });

  it('읽을 수 없는 PDF와 부분 점검 문서를 모두 통과로 표시하지 않는다', () => {
    const doc = pdfPagesToDoc([''], '빈 문서.pdf', 'plan');
    const [empty] = reviewsFor({ id: 'empty', name: doc.fileName, kind: 'pdf', bytes: new ArrayBuffer(0), doc });
    const text = screen(empty, false);
    expect(text).toContain('다른 파일 올리기');
    expect(text).not.toContain('모두 통과');
    expect(text).not.toContain('다시 체험');
    const partial = { ...info, source: { ...info.source, kind: 'pdf' as const } };
    expect(screen(partial, false)).toContain('PDF에서 읽은 글자만');
    const clean = screen({ ...partial, initial: [], result: { ...partial.result, cards: [] } });
    expect(clean).toContain('일부 항목만 점검했어요');
    expect(clean).not.toContain('모두 통과');
  });
});
