// 교정지: 지적 하나를 '내 문서의 그 문장'으로 보인다.
// 표 모양을 옮기지 않고 칸의 글만 꺼내, 고칠 곳은 제안 모드처럼 한 줄 안에 겹쳐 보인다(빨간 취소선 = 지울 말, 초록 = 들어갈 말).
// 문서에서 온 글은 명조, 앱이 하는 말은 고딕으로 나눠 '내 문서'와 '안내'가 바로 구분되게 한다.
import { useState } from 'react';
import { fillMerged } from '../domain/extract';
import type { Card, CellRef, ParsedDocument } from '../domain/types';
import { changeOps } from '../ui/diff';
import { Icon } from '../ui/primitives';
import { cellsOf, insertExample, insertPlace, isInsertCard } from './cardInfo';
import { locLabel } from './locLabel';

const cellText = (doc: ParsedDocument, r: CellRef) => (fillMerged(doc.tables[r.table] ?? { title: '', rows: [], spans: [] })[r.row]?.[r.col] ?? '').replace(/\s+/g, ' ').trim();

/** 칸 위치의 마지막 두 마디: "8월 3주 · 교육과정 성취기준" */
export function placeOf(doc: ParsedDocument, card: Card): string {
  if (isInsertCard(card)) return `넣을 곳 · ${insertPlace(card)}`;
  const r = cellsOf(card)[0];
  return r ? labelOf(doc, r) : '';
}

/** 칸 이름: 위치의 마지막 두 마디. 표 머리 줄의 칸이면 표 제목과 왼쪽 칸 이름으로 ("인공지능 윤리 논술하기 · 영역 만점") */
function labelOf(doc: ParsedDocument, r: CellRef): string {
  const parts = locLabel(doc, r).split(' › ');
  if (parts.some((p) => /표 머리글/.test(p))) {
    const title = (doc.tables[r.table]?.title ?? '').replace(/\s+/g, ' ').replace(/^.*?[가-하]\.\s*/, '').trim();
    const left = r.col > 0 ? cellText(doc, { ...r, col: r.col - 1 }) : '';
    return [title, left].filter(Boolean).join(' · ');
  }
  return parts.slice(-2).join(' · ');
}

const DEL = 'text-sev-red line-through decoration-sev-red/70 decoration-[1.5px]';
const INS = 'rounded-[3px] bg-[#dcf3e5] px-[3px] text-[#0b5c33] no-underline [box-decoration-break:clone]';
const PEN = 'underline decoration-sev-red decoration-2 underline-offset-[6px] [text-decoration-skip-ink:none]';

export function Proof({ card, doc, fixed, onCopied }: { card: Card; doc: ParsedDocument; fixed: boolean; onCopied?: () => void }) {
  if (isInsertCard(card)) return <InsertProof card={card} onCopied={onCopied} />;
  const refs = cellsOf(card);
  const r = card.replace;

  if (r && card.rule === 'J12') {
    const ledger = ledgerOf(card, fixed);
    if (ledger) return <Ledger rows={ledger.rows} total={ledger.total} fixed={fixed} />;
  }

  if (r) {
    // 고칠 칸: 지금 글에 from(고치기 전) 또는 to(고친 뒤)가 들어 있는 칸
    const at = refs.find((x) => cellText(doc, x).includes(fixed ? r.to.replace(/\s+/g, ' ') : r.from.replace(/\s+/g, ' '))) ?? refs[0];
    const text = at ? cellText(doc, at) : '';
    const key = (fixed ? r.to : r.from).replace(/\s+/g, ' ').trim();
    const k = text.indexOf(key);
    const pre = k >= 0 ? text.slice(0, k) : '';
    const post = k >= 0 ? text.slice(k + key.length) : '';
    return (
      <Sheet fixed={fixed}>
        <p className="font-serif text-[17px] leading-[1.9] text-ink">
          {k < 0 ? (
            text
          ) : fixed ? (
            <>
              {pre}
              <span className="underline decoration-[#11703f]/45 decoration-2 underline-offset-[7px] [text-decoration-skip-ink:none]">{key}</span>
              {post}
            </>
          ) : (
            <>
              {pre}
              {changeOps(r.from, r.to).map((o, i) => (
                <span key={i}>
                  {i > 0 && /\s/.test(r.from + r.to) ? ' ' : ''}
                  {o.kind === 'same' ? o.text : o.kind === 'del' ? <del className={DEL}>{o.text}</del> : <ins className={INS}>{o.text}</ins>}
                </span>
              ))}
              {post}
            </>
          )}
        </p>
        {!fixed && (
          <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-3 text-[12px] text-ink-2">
            <span>
              <del className={DEL}>취소선</del> 지울 말
            </span>
            <span>
              <ins className={INS}>초록</ins> {card.rule === 'J5' ? '고시 원문' : '고칠 값'}
            </span>
          </p>
        )}
      </Sheet>
    );
  }

  // 바로 고칠 수 없는 지적: 짚은 칸의 글을 위치 이름과 함께 (두 곳까지)
  const marks = (card.highlights ?? []).map((m) => m.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (
    <Sheet>
      <dl className="space-y-3">
        {refs.slice(0, 2).map((x, i) => {
          const t = cellText(doc, x);
          const short = t.length > 140 ? `${t.slice(0, 139)}…` : t;
          const label = labelOf(doc, x);
          return (
            <div key={i} className={i ? 'border-t border-line pt-3' : ''}>
              <dt className="text-[12px] font-medium text-ink-2">{label}</dt>
              <dd className="mt-1 font-serif text-[17px] leading-[1.85] text-ink">
                <Pen text={short} marks={marks} whole={!marks.length && short.length <= 40} />
              </dd>
            </div>
          );
        })}
      </dl>
    </Sheet>
  );
}

/** 반영비율 카드: 요약표의 영역별 만점·반영비율을 장부처럼 (고칠 줄과 합계만 강조) */
type LedgerRow = { name: string; score: string; from: string; to?: string };
function ledgerOf(card: Card, fixed: boolean): { rows: LedgerRow[]; total: { from: string; to?: string } } | null {
  const r = card.replace;
  const [line1, line2] = card.quote.split('\n');
  const items = (line1 ?? '').split(' · ').map((x) => x.match(/^(.*?)\s+(\d+점)\s*\((\d+%)\)$/));
  const sum = (line2 ?? '').match(/합계\s*(\d+)%/);
  if (!r || !sum || items.some((m) => !m)) return null;
  const target = card.title.match(/‘([^’]+)’/)?.[1];
  const delta = parseInt(r.to) - parseInt(r.from);
  const rows = items.map((m) => {
    const [, name, score, pct] = m!;
    const hit = name === target && pct === r.from;
    return { name, score, from: pct, to: hit ? r.to : undefined };
  });
  if (!rows.some((x) => x.to)) return null;
  const total = { from: `${sum[1]}%`, to: `${parseInt(sum[1]) + delta}%` };
  return fixed ? { rows: rows.map((x) => ({ ...x, from: x.to ?? x.from, to: undefined })), total: { from: total.to } } : { rows, total };
}

function Ledger({ rows, total, fixed }: { rows: LedgerRow[]; total: { from: string; to?: string }; fixed: boolean }) {
  return (
    <Sheet fixed={fixed}>
      <p className="-mt-1 mb-1 text-[12px] text-ink-2">평가의 종류와 반영비율 · 영역 만점 (반영비율)</p>
      <table className="w-full border-collapse text-[15px]">
        <tbody>
          {rows.map((x) => (
            <tr key={x.name} className={`border-b border-line-2 ${x.to ? 'bg-[#fff6f6]' : ''}`}>
              <th scope="row" className={`py-2.5 pr-3 text-left font-serif font-normal leading-[1.5] ${x.to ? 'text-ink' : 'text-ink-2'}`}>
                {x.name}
              </th>
              <td className="whitespace-nowrap py-2.5 text-right font-serif tabular-nums text-ink-2">{x.score}</td>
              <td className="w-[5.5rem] whitespace-nowrap py-2.5 pl-3 text-right font-serif tabular-nums text-ink">
                {x.to ? (
                  <>
                    <del className={DEL}>{x.from}</del> <ins className={INS}>{x.to}</ins>
                  </>
                ) : (
                  x.from
                )}
              </td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="pt-3 text-left text-[14px] font-bold text-ink">
              반영비율 합계
            </th>
            <td />
            <td className="whitespace-nowrap pt-3 text-right font-serif text-[17px] tabular-nums">
              {total.to ? (
                <>
                  <del className={DEL}>{total.from}</del> <ins className={INS}>{total.to}</ins>
                </>
              ) : (
                <span className="text-brand-green">{total.from}</span>
              )}
            </td>
          </tr>
        </tbody>
      </table>
    </Sheet>
  );
}

function Sheet({ children, fixed }: { children: React.ReactNode; fixed?: boolean }) {
  return (
    <div className={`relative rounded-2xl border bg-paper px-5 pb-4 pt-4 shadow-[0_1px_2px_rgba(25,31,40,0.05)] ${fixed ? 'border-[#b9e2c8]' : 'border-line'}`}>
      <p className="mb-2 flex items-center justify-between text-[12px] font-medium text-ink-2">
        <span>내 문서</span>
        {fixed && (
          <span className="flex items-center gap-1 font-bold text-brand-green">
            {Icon.check('h-3.5 w-3.5')} 반영함
          </span>
        )}
      </p>
      {children}
    </div>
  );
}

function Pen({ text, marks, whole }: { text: string; marks: string[]; whole: boolean }) {
  const list = marks.filter((m) => text.includes(m));
  if (whole) return <span className={PEN}>{text}</span>;
  if (!list.length) return <>{text}</>;
  const esc = list.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return (
    <>
      {text.split(new RegExp(`(${esc.join('|')})`, 'g')).map((p, i) =>
        list.includes(p) ? (
          <span key={i} className={PEN}>
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function InsertProof({ card, onCopied }: { card: Card; onCopied?: () => void }) {
  const text = insertExample(card);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      onCopied?.();
    } catch {
      /* 복사를 막은 브라우저: 길게 눌러 고르기 */
    }
  };
  return (
    <div className="rounded-2xl border border-dashed border-[#b8c0ca] bg-paper px-5 pb-3 pt-4">
      <p className="mb-2 text-[12px] font-medium text-ink-2">넣을 문장 예시 · 학교 규정에 맞게 고쳐 쓰세요</p>
      <p className="whitespace-pre-line font-serif text-[16px] leading-[1.85] text-ink">{text}</p>
      <button type="button" onClick={copy} className="mt-1 flex min-h-11 items-center gap-1.5 text-[15px] font-bold text-brand-blue">
        예시 문장 복사
      </button>
    </div>
  );
}

/** 근거: 판단 기준(맞물림의 설명) → 출처 한 줄. 원문 인용은 눌렀을 때 펼친다 */
export function BasisLine({ card }: { card: Card }) {
  const b = card.basis;
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="근거" className="border-l-2 border-line pl-3.5">
      <h2 className="text-[13px] font-bold text-ink-3">근거</h2>
      {b.text && !b.quoted && <p className="mt-1 text-[14px] leading-[1.7] text-ink-2">{b.text}</p>}
      <p className="mt-1 text-[13px] leading-[1.6] text-ink-3">
        {b.source}
        {b.page ? ` ${b.page}` : ''}
      </p>
      {b.text && b.quoted && (
        <>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 items-center gap-1 text-[14px] font-bold text-brand-blue">
            {open ? '원문 문장 접기' : '원문 문장 보기'}
          </button>
          {open && (
            <>
              <blockquote className="font-serif text-[15px] leading-[1.85] text-ink">“{b.text}”</blockquote>
              {b.url && (
                <a href={b.url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1 text-[14px] font-bold text-brand-blue">
                  원문 파일 열기 {Icon.link('h-3.5 w-3.5')}
                </a>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
