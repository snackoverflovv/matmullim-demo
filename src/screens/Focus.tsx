// 휴대폰 점검 화면: 지적을 한 장씩. 무엇이 문제인지 → 내 문서의 그 문장(교정지) → 근거 → 고치기.
// 포스터 QR로 들어온 사람이 30초 안에 "무엇을, 왜, 어떻게"를 보고 직접 한 번 고쳐 보게 하는 화면이다.
import { useEffect, useMemo, useRef, useState } from 'react';
import { scopeLabel } from '../domain/rulepacks';
import { coverageText, reviewCoverage } from '../domain/coverage';
import { curriculumLabel } from '../domain/standards';
import type { Card, RuleId, Severity } from '../domain/types';
import { counts, type Review as R } from '../domain/workspace';
import { SEVERITY } from '../ui/helpers';
import { Icon } from '../ui/primitives';
import { BasisLine, placeOf, Proof } from './Proof';
import { repeatedPlaces } from './locLabel';

const ORDER: Severity[] = ['red', 'orange', 'gray', 'yellow'];
/** 재점검 중에는 유지되는 최초 카드 배열에만 위치를 연결한다. 예시를 다시 열면 첫 카드부터 시작한다. */
const POS = new WeakMap<Card[], { at: number; done: boolean }>();
const FIRST: RuleId[] = ['J5', 'J4', 'J12', 'J13', 'J7', 'J14', 'J16'];
/** 지적 순서: 심각한 순, 같은 심각도에서는 바로 고칠 수 있는 것과 보면 바로 아는 것(문장·코드)을 먼저 */
export const cardPriority = (c: Card) => ORDER.indexOf(c.severity) * 100 + (c.replace ? 0 : 50) + (FIRST.indexOf(c.rule) < 0 ? 9 : FIRST.indexOf(c.rule));

/** 지적 종류를 교사가 쓰는 말로 */
export const TOPIC: Record<RuleId, string> = {
  J4: '성취기준 코드',
  J5: '성취기준 문장',
  J6: '성취기준과 평가 연결',
  J7: '채점기준 표현',
  J12: '만점과 반영비율',
  J13: '논술형·수행평가 비율',
  J14: '결시자 처리기준',
  J15: '평가 시기',
  J16: 'AI 활용 수행평가',
  J17: '계획에 넣을 내용',
  J18: '정기시험',
  J19: '정기시험 논술형 문항',
  J20: '수행평가 운영 방식',
  S5: '제안',
};

type Props = {
  review: R;
  /** 포스터 QR로 들어온 예시 문서 */
  fromPoster: boolean;
  onQuickFix: (card: Card) => void;
  /** 표 전체로 보기 (기존 문서 화면) */
  onWhole: () => void;
  onUpload: () => void;
  onRestart?: () => void;
  onBack?: () => void;
  onCompare: (code?: string) => void;
  /** 공유 창으로 고친 파일 보내기 (못 하면 내려받기) */
  onShareFile: () => Promise<'shared' | 'downloaded' | 'cancelled'>;
  /** 점검 결과를 글로 보내기 */
  onShareText: () => Promise<'shared' | 'copied' | 'cancelled'>;
};

/** 최초 지적이 사라져도 직접 수정으로 다른 값이 들어갔다면 제안한 값이 반영됐다고 단정하지 않는다. */
function resolvedInfo(review: R, card: Card) {
  const fallback = { title: `${TOPIC[card.rule]} 관련 지적이 해소됐어요`, next: '문서 전체 보기에서 수정한 내용을 확인하세요.', showProof: false };
  const to = card.replace?.to;
  if (!to || !review.edits.some((e) => e.cardKey === card.key && e.to === to && review.doc.tables[e.table]?.rows[e.row]?.[e.col]?.includes(to))) return fallback;
  if (card.rule === 'J5') {
    const cur = review.ex.context?.curriculum;
    const label = cur === '2015' || cur === '2022' ? curriculumLabel(cur) : '고시';
    return { title: `${label} 원문을 반영했어요`, next: '평가 요소가 새 성취기준과 맞는지 확인하세요.', showProof: true };
  }
  if (card.rule === 'J4') {
    return { title: `성취기준 코드를 ${to}로 고쳤어요`, next: '수정한 코드와 성취기준 문장이 서로 맞는지 확인하세요.', showProof: true };
  }
  if (card.rule === 'J12') {
    const rows = review.input.plan.filter((a) => a.source.table === card.locations[0]?.table);
    const sum = rows.reduce((n, a) => n + (a.weightPercent ?? 0), 0);
    if (rows.every((a) => !a.incomplete && a.weightPercent !== undefined) && Math.abs(sum - 100) < 1e-9) {
      return { title: '반영비율 합계를 100%로 고쳤어요', next: '각 평가 영역의 반영비율이 계획대로인지 확인하세요.', showProof: true };
    }
  }
  return fallback;
}

export default function Focus({ review, fromPoster, onQuickFix, onWhole, onUpload, onRestart, onBack, onCompare, onShareFile, onShareText }: Props) {
  // 처음 점검 때 카드 순서를 고정해 두고, 고친 카드는 자리에 남겨 '고침'으로 보인다
  const live = useMemo(() => new Map(review.result.cards.map((c) => [c.key, c])), [review.result.cards]);
  const deck = useMemo(() => {
    // 심각한 순, 같은 심각도에서는 바로 고칠 수 있는 것과 보면 바로 아는 것(문장·코드)을 먼저
    const first = [...review.initial].sort((a, b) => cardPriority(a) - cardPriority(b));
    const seen = new Set(first.map((c) => c.key));
    return [...first.map((c) => live.get(c.key) ?? c), ...review.result.cards.filter((c) => !seen.has(c.key))];
  }, [review.initial, review.result.cards, live]);
  const [position, setAtState] = useState(() => POS.get(review.initial)?.at ?? 0);
  const at = Math.max(0, Math.min(position, deck.length - 1));
  const [done, setDoneState] = useState(() => POS.get(review.initial)?.done ?? false);
  // 다른 화면(성취기준 나란히 보기 등)에 다녀와도 보던 자리로
  // 카드를 넘길 때마다 브라우저 기록에 남긴다: 휴대폰 '뒤로'가 이전 카드로 가게
  const setAt = (v: number) => {
    setAtState(v);
    setDoneState(false);
    POS.set(review.initial, { at: v, done: false });
    window.history.pushState({ step: 'review', sourceId: review.source.id, card: v }, '', `${window.location.pathname}${window.location.search}#review/${v + 1}`);
  };
  const setDone = (v: boolean) => {
    setDoneState(v);
    POS.set(review.initial, { at, done: v });
    if (v) window.history.pushState({ step: 'review', sourceId: review.source.id, card: at, done: true }, '', `${window.location.pathname}${window.location.search}#review/done`);
  };
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (e.state?.step !== 'review') return;
      const sameSource = e.state.sourceId === review.source.id;
      const c = sameSource && typeof e.state.card === 'number' ? e.state.card : 0;
      const showSummary = sameSource && !!e.state.done;
      setAtState(c);
      setDoneState(showSummary);
      POS.set(review.initial, { at: c, done: showSummary });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [review.initial, review.source.id]);
  const [toast, setToast] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const n = counts(review);
  const open = deck.filter((c) => live.has(c.key));
  /** HWPX·Word만 원본 파일에 고친 칸을 쓴다. HWP·PDF 등은 고친 내용 목록으로 */
  const patchable = review.source.kind === 'hwpx' || review.source.kind === 'docx';
  const fixedCount = deck.length - open.length;

  const card = deck[at];
  const isFixed = !!card && !live.has(card.key);
  const coverage = reviewCoverage(review);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [at, done]);

  const say = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast(null), 2200);
  };

  const copyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: '맞물림', text: '평가계획서 사전 점검 (PC에서 열어 내 파일로 해 보세요)', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      say('주소를 복사했어요. PC에서 열어 보세요');
    } catch {
      /* 공유 창을 닫은 경우 */
    }
  };

  const shareFile = async () => {
    const r = await onShareFile();
    if (r === 'downloaded') say('파일을 내려받았어요');
  };
  const shareText = async () => {
    const r = await onShareText();
    if (r === 'copied') say('점검 결과를 복사했어요. 메신저에 붙여 넣으세요');
  };

  if (!deck.length || coverage === 'none') {
    const complete = coverage === 'full';
    return (
      <Shell onBack={onBack} onRestart={onRestart} counter="">
        <div className="px-5 py-8">
          <p className={`text-key font-bold ${complete ? 'text-brand-green' : 'text-ink'}`}>
            {complete ? '확인된 오류가 없어요' : coverage === 'partial' ? '일부 항목만 점검했어요' : '점검할 내용을 찾지 못했어요'}
          </p>
          <p className="mt-2 text-body text-ink-2">
            {complete ? `점검한 ${review.result.passed.length}가지 항목을 모두 통과했어요.` : coverageText(review)}
          </p>
          <button type="button" onClick={coverage === 'none' ? onUpload : onWhole} className="mt-6 text-body font-bold text-brand-navy underline underline-offset-4">
            {coverage === 'none' ? '다른 파일 올리기' : '문서 전체 보기'}
          </button>
        </div>
      </Shell>
    );
  }

  if (done) {
    return (
      <Shell onBack={onBack} onRestart={onRestart} counter="정리">
        <Summary
          review={review}
          deck={deck}
          live={live}
          fixedCount={fixedCount}
          redLeft={n.red}
          fromPoster={fromPoster}
          onPick={(i) => setAt(i)}
          onWhole={onWhole}
          onUpload={onUpload}
          onCopy={copyLink}
          onCompare={() => onCompare()}
          onShareFile={shareFile}
          onShareText={shareText}
          edited={review.edits.length > 0}
          patchable={review.source.kind === 'hwpx' || review.source.kind === 'docx'}
        />
        {toast && <Toast text={toast} />}
      </Shell>
    );
  }

  const last = at >= deck.length - 1;
  const next = () => (last ? setDone(true) : setAt(at + 1));
  const fix = () => {
    if (!card.replace || isFixed) return;
    onQuickFix(card);
  };

  const progress = `${((at + 1) / deck.length) * 100}%`;
  const repeated = repeatedPlaces(review.doc, card);
  const place = repeated || placeOf(review.doc, card);
  const code = card.rule === 'J5' ? card.title.match(/\[[^\]]+\]/)?.[0] : undefined;
  const resolved = isFixed ? resolvedInfo(review, card) : null;
  const guidance = resolved ? resolved.next : card.rule === 'J4' ? undefined : card.fix;
  return (
    <Shell onBack={onBack} onRestart={onRestart} counter={`${at + 1} / ${deck.length}`} progress={progress}>
      <div ref={top} className="pb-40">
        {fromPoster && at === 0 && !review.edits.length && (
          <div className="border-b border-line bg-[#f9fafb] px-5 py-3.5">
            <p className="text-[15px] font-bold leading-[23px] text-ink">중학교 평가계획서를 내기 전에 틀린 곳을 찾아 고쳐요</p>
            <p className="mt-1 text-[13px] leading-[20px] text-ink-2">
              표를 칸 단위로 읽어 교육부 고시 성취기준 1,466개·경기 학업성적관리 지침과 규칙으로 대조해요. 파일은 서버로 보내지 않아요. 아래는 팀이 만든 예시 계획서예요.
            </p>
          </div>
        )}

        <header className="px-5 pt-6">
          <p className="mb-1 text-[13px] text-ink-3">{scopeLabel(review.ex.context)}</p>
          {coverage === 'partial' && <p className="mb-3 text-[14px] leading-[21px] text-ink-2">{coverageText(review)}</p>}
          <p className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold">
            {isFixed ? (
              <span className="flex items-center gap-1 text-brand-green">{Icon.check('h-3.5 w-3.5')} 고쳤어요</span>
            ) : (
              <span className={`flex items-center gap-1.5 ${SEVERITY[card.severity].text}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY[card.severity].dot}`} aria-hidden />
                {SEVERITY[card.severity].label}
              </span>
            )}
            {place && <span className={`min-w-0 font-medium text-ink-3 ${repeated ? 'whitespace-normal' : 'truncate'}`}>· {place}</span>}
          </p>
          <h1 className="mt-2 text-[23px] font-bold leading-[1.4] tracking-[-0.025em] text-ink">
            <Codes text={resolved?.title ?? card.title} />
          </h1>
        </header>

        <div className="mt-5 px-4">
          {(!resolved || resolved.showProof) && <Proof card={card} doc={review.doc} fixed={isFixed} onCopied={() => say('예시 문장을 복사했어요')} />}
          {isFixed && (
            <p role="status" className="mt-2 px-1 text-[14px] font-medium text-brand-green">
              다시 점검했어요 · 남은 지적 {open.length}건
            </p>
          )}
          {isFixed && !patchable && (
            <p className="mt-1 px-1 text-[13px] leading-[20px] text-ink-2">
              이 형식은 원본 파일에 직접 쓰지 못해 고친 내용을 목록으로 드려요. 수정본이 필요하면 HWPX 또는 Word(.docx)로 저장해 올려 주세요.
            </p>
          )}
        </div>

        <div className="space-y-4 px-5 pt-5">
          {guidance && <p className="text-[16px] leading-[1.7] text-ink">{guidance}</p>}
          <BasisLine key={card.key} card={isFixed && !card.basis.quoted ? { ...card, basis: { ...card.basis, text: undefined } } : card} />
          {code && (
            <button type="button" onClick={() => onCompare(code)} className="-mt-2 flex min-h-11 items-center gap-1 text-[14px] font-bold text-brand-blue">
              <span className="whitespace-nowrap">{code}</span> 2015·2022 문장 나란히 보기 {Icon.arrow('h-4 w-4')}
            </button>
          )}
        </div>

        {/* 남은 지적 */}
        <div className="mt-8 h-2 bg-canvas" aria-hidden />
        <section className="px-5 pt-6">
          <h2 className="flex items-baseline gap-2 text-[16px] font-bold text-ink">
            {open.length ? `남은 지적 ${open.length}` : '남은 지적 없음'}
            {fixedCount > 0 && <span className="text-[14px] font-medium text-brand-green">고친 것 {fixedCount}</span>}
          </h2>
          <ol className="mt-1">
            {deck.map((c, i) =>
              i === at ? null : (
                <li key={c.key} className="border-b border-line last:border-0">
                  <button type="button" onClick={() => setAt(i)} className="flex min-h-[56px] w-full items-center gap-3 py-3 text-left active:bg-canvas">
                    <NumBadge n={i + 1} sev={c.severity} fixed={!live.has(c.key)} />
                    <span className={`min-w-0 flex-1 text-[15px] leading-[22px] ${live.has(c.key) ? 'text-ink' : 'text-ink-3'}`}>
                      <Codes text={live.has(c.key) ? c.title : resolvedInfo(review, c).title} />
                    </span>
                  </button>
                </li>
              ),
            )}
          </ol>
          <div className="mt-4 flex gap-5 text-[14px] font-bold text-ink-2">
            <button type="button" onClick={onWhole} className="min-h-11 underline decoration-ink-3/40 underline-offset-4">
              문서 전체 보기
            </button>
            <button type="button" onClick={() => setDone(true)} className="min-h-11 underline decoration-ink-3/40 underline-offset-4">
              결과 정리
            </button>
          </div>
        </section>
      </div>

      {/* 아래 고정 버튼 */}
      <div className="fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-paper from-70% to-paper/0 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-6">
        {card.replace && !isFixed ? (
          <div className="flex gap-2">
            <button type="button" onClick={next} className="h-14 shrink-0 rounded-2xl bg-canvas px-5 text-[17px] font-bold text-ink-2 active:bg-line">
              넘기기
            </button>
            <button type="button" onClick={fix} className="h-14 min-w-0 flex-1 rounded-2xl bg-brand-navy px-3 text-[17px] font-bold text-white active:bg-brand-navy-2">
              {fixLabel(card, review.ex.context?.curriculum, patchable)}
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <button type="button" onClick={fromPoster ? copyLink : shareText} className="h-14 shrink-0 rounded-2xl bg-canvas px-5 text-[17px] font-bold text-ink-2 active:bg-line">
              {fromPoster ? '주소 보내기' : '결과 보내기'}
            </button>
            <button type="button" onClick={next} className="h-14 min-w-0 flex-1 rounded-2xl bg-brand-navy px-3 text-[17px] font-bold text-white active:bg-brand-navy-2">
              {last ? '결과 정리' : `다음 지적 ${at + 2}/${deck.length}`}
            </button>
          </div>
        )}
      </div>
      {toast && <Toast text={toast} />}
    </Shell>
  );
}

function NumBadge({ n, sev, fixed }: { n: number; sev: Severity; fixed: boolean }) {
  if (fixed)
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-green-50 text-brand-green" aria-label={`${n}번 고침`}>
        {Icon.check('h-4 w-4')}
      </span>
    );
  return (
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold tabular-nums ${SEV_SOFT[sev]}`}>{n}</span>
  );
}

const SEV_SOFT: Record<Severity, string> = {
  red: 'bg-[#fdecec] text-sev-red',
  orange: 'bg-[#fdf0e6] text-sev-orange',
  gray: 'bg-canvas text-ink-2',
  yellow: 'bg-[#fbf4dc] text-sev-yellow',
};

function Shell({ children, counter, onBack, onRestart, progress }: { children: React.ReactNode; counter: string; onBack?: () => void; onRestart?: () => void; progress?: string }) {
  return (
    <div className="min-h-full bg-paper">
      <div className="sticky top-0 z-20 bg-paper/95 backdrop-blur">
        <div className="flex h-[52px] items-center justify-between px-5">
          <div className="flex items-center gap-2">
            {onBack && (
              <button type="button" onClick={onBack} aria-label="전체 현황으로" className="-ml-2.5 flex h-11 w-9 items-center justify-center text-ink">
                <span className="rotate-180">{Icon.arrow('h-5 w-5')}</span>
              </button>
            )}
            <img src={`${import.meta.env.BASE_URL}brand/mark-64.png`} alt="" className="h-6 w-6" />
            <span className="text-[18px] font-bold tracking-[-0.03em] text-brand-navy">맞물림</span>
          </div>
          <div className="flex items-center gap-3 text-[14px] font-bold">
            {onRestart && <button type="button" onClick={onRestart} className="min-h-11 whitespace-nowrap text-brand-navy underline underline-offset-4">다시 체험</button>}
            <span className="tabular-nums text-ink-3">{counter}</span>
          </div>
        </div>
        <div className="h-[3px] bg-canvas">{progress && <div className="h-full bg-brand-navy transition-[width] duration-300" style={{ width: progress }} />}</div>
      </div>
      {children}
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div role="status" className="fixed inset-x-4 bottom-28 z-40 rounded-2xl bg-ink/95 px-5 py-4 text-[15px] font-bold text-white shadow-lg">
      {text}
    </div>
  );
}


function fixLabel(c: Card, cur?: string, patchable = true) {
  if (!patchable) return '고친 내용 담기';
  const count = c.emphasis?.length || c.locations.length;
  if ((c.rule === 'J4' || c.rule === 'J5') && count > 1) return `${count}곳 함께 고치기`;
  const to = c.replace!.to;
  if (c.rule === 'J5') return cur === '2015' || cur === '2022' ? `${curriculumLabel(cur)} 원문으로 고치기` : '원문 문장으로 고치기';
  if (to.length <= 14) return `${to}로 고치기`;
  return '제안대로 고치기';
}

function Summary({
  review,
  deck,
  live,
  fixedCount,
  redLeft,
  fromPoster,
  onPick,
  onWhole,
  onUpload,
  onCopy,
  onCompare,
  onShareFile,
  onShareText,
  edited,
  patchable,
}: {
  review: R;
  deck: Card[];
  live: Map<string, Card>;
  fixedCount: number;
  redLeft: number;
  fromPoster: boolean;
  onPick: (i: number) => void;
  onWhole: () => void;
  onUpload: () => void;
  onCopy: () => void;
  onCompare: () => void;
  onShareFile: () => void;
  onShareText: () => void;
  edited: boolean;
  patchable: boolean;
}) {
  const left = deck.filter((c) => live.has(c.key));
  const partial = reviewCoverage(review) === 'partial';
  const remaining = left.some((c) => c.replace)
    ? '남은 지적을 눌러 수정할 부분을 확인하세요.'
    : '남은 곳은 교사가 판단하거나 직접 고칠 곳이에요.';
  return (
    <div className="pb-16">
      <div className="px-5 pt-7">
        <h1 className="text-[24px] font-bold leading-[1.4] tracking-[-0.02em] text-ink">
          {fixedCount ? (
            <>
              {fixedCount}곳을 고쳤어요
              <br />
              {left.length ? `${left.length}곳이 남았어요` : partial ? '일부 항목만 점검했어요' : '모두 고쳤어요'}
            </>
          ) : (
            `지적 ${deck.length}건을 찾았어요`
          )}
        </h1>
        <p className="mt-2 text-[15px] leading-[1.65] text-ink-2">
          {left.length ? `${remaining}${redLeft ? ` 확인된 오류 ${redLeft}건` : ''}` : '점검한 범위에서 남은 지적이 없어요'}
          {review.result.passed.length > 0 && ` · 통과한 점검 ${review.result.passed.length}가지`}
        </p>
        {partial && <p className="mt-2 text-[14px] leading-[21px] text-ink-2">{coverageText(review)}</p>}
      </div>

      {left.length > 0 && (
        <ol className="mt-4 px-5">
          {left.map((c) => (
            <li key={c.key}>
              <button type="button" onClick={() => onPick(deck.indexOf(c))} className="flex min-h-[60px] w-full items-center gap-3 py-2.5 text-left active:bg-canvas">
                <NumBadge n={deck.indexOf(c) + 1} sev={c.severity} fixed={false} />
                <span className="min-w-0 flex-1 text-[15px] leading-[22px] text-ink">
                  <Codes text={c.title} />
                </span>
                <span className="shrink-0 text-ink-3" aria-hidden>
                  {Icon.arrow('h-4 w-4')}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6 h-3 bg-canvas" aria-hidden />
      <div className="px-5 pt-6">
        <h2 className="text-[17px] font-bold text-ink">결과 보내기</h2>
        <p className="mt-1.5 text-[15px] leading-[1.65] text-ink-2">
          {edited && patchable
            ? '고친 칸만 바꾼 원본 서식 파일을 카카오톡·메일로 나에게 보내 PC에서 여세요.'
            : '지적 목록을 글로 보내 협의회나 동료와 나눌 수 있어요.'}
        </p>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onShareText} className={`h-14 rounded-2xl px-5 text-[17px] font-bold ${edited && patchable ? 'shrink-0 bg-canvas text-ink-2' : 'flex-1 bg-brand-navy text-white'}`}>
            결과 글로 보내기
          </button>
          {edited && patchable && (
            <button type="button" onClick={onShareFile} className="h-14 flex-1 rounded-2xl bg-brand-navy px-3 text-[17px] font-bold text-white">
              고친 파일 보내기
            </button>
          )}
        </div>
      </div>

      <div className="mt-8 h-3 bg-canvas" aria-hidden />
      <div className="px-5 pt-6">
        <h2 className="text-[17px] font-bold text-ink">내 계획서로 해 보기</h2>
        <p className="mt-1.5 text-[15px] leading-[1.65] text-ink-2">
          카카오톡·메일·드라이브에서 받아 휴대폰에 저장한 한글(HWP·HWPX)·Word·Excel·PDF 파일도 고를 수 있어요. 여러 파일은 PC가 편해요. 파일은 이 브라우저 안에서만 읽고, 창을 닫으면 남지 않아요.
        </p>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onCopy} className="h-14 shrink-0 rounded-2xl bg-canvas px-5 text-[17px] font-bold text-ink-2">
            PC로 주소 보내기
          </button>
          <button type="button" onClick={onUpload} className="h-14 flex-1 rounded-2xl bg-brand-navy px-3 text-[17px] font-bold text-white">
            파일 올리기
          </button>
        </div>
      </div>

      <div className="mt-8 h-3 bg-canvas" aria-hidden />
      <ul className="px-5 pt-3">
        {[
          { label: '이 문서 전체를 표로 보기', on: onWhole },
          { label: '12개 교과 계획서 한꺼번에 점검해 보기', href: `${import.meta.env.BASE_URL}?try=all` },
          { label: '2015·2022 개정 성취기준 나란히 보기', on: onCompare },
        ].map((x) => (
          <li key={x.label}>
            {x.href ? (
              <a href={x.href} className="flex min-h-[56px] items-center justify-between text-[16px] font-medium text-ink">
                {x.label} <span className="text-ink-3">{Icon.arrow('h-4 w-4')}</span>
              </a>
            ) : (
              <button type="button" onClick={x.on} className="flex min-h-[56px] w-full items-center justify-between text-left text-[16px] font-medium text-ink">
                {x.label} <span className="text-ink-3">{Icon.arrow('h-4 w-4')}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {fromPoster && <p className="mt-6 px-5 text-[13px] text-ink-2">예시 계획서는 팀이 만든 가상 자료예요.</p>}
    </div>
  );
}

/** 성취기준 코드([9정03-03])가 줄 끝에서 끊기지 않게 */
export function Codes({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]\s]{2,20}\]|20\d\d 개정)/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} className="whitespace-nowrap">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}
