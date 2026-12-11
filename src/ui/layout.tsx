import type { ReactNode } from 'react';
import type { CellRef, ParsedTable } from '../domain/types';
import { refKey, sameRef } from './helpers';

export type Step = 'upload' | 'overview' | 'review' | 'map' | 'report' | 'compare';
export const STEPS: { id: Step; label: string }[] = [
  { id: 'upload', label: '처음' },
  { id: 'overview', label: '전체 현황' },
  { id: 'review', label: '점검' },
  { id: 'map', label: '성취기준 연결' },
  { id: 'report', label: '보고서' },
];

const LOGO = `${import.meta.env.BASE_URL}brand/mark-64.png`;

/** 흰 상단바. 넓은 화면은 단계 글자 탭, 좁은 화면은 로고와 지금 단계 이름만 */
export function Header({ step, enabled, onStep }: { step: Step; enabled: Record<Step, boolean>; onStep: (s: Step) => void }) {
  const cur = STEPS.find((s) => s.id === step);
  return (
    <header className="shrink-0 border-b border-line bg-paper">
      <div className="mx-auto flex h-14 w-[calc(100%-48px)] max-w-page items-center justify-between narrow:h-[52px] narrow:w-[calc(100%-40px)]">
        <button type="button" onClick={() => onStep('upload')} className="flex w-[220px] items-center gap-2 narrow:w-auto" aria-label="맞물림 처음 화면">
          <img src={LOGO} alt="" className="h-7 w-7 narrow:h-6 narrow:w-6" />
          <span className="text-[19px] font-bold tracking-[-0.03em] text-brand-navy narrow:text-[18px]">맞물림</span>
        </button>
        <nav className="flex h-full items-stretch gap-1 narrow:hidden" aria-label="단계">
          {STEPS.filter((s) => s.id === 'upload' || enabled[s.id]).map((s) => {
            const active = s.id === step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onStep(s.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative px-3.5 text-[15px] transition-colors ${active ? 'font-bold text-ink' : 'font-medium text-ink-3 hover:text-ink'}`}
              >
                {s.label}
                {active && <span className="absolute inset-x-3.5 bottom-0 h-0.5 bg-ink" aria-hidden />}
              </button>
            );
          })}
        </nav>
        <span className="hidden text-[14px] font-bold text-ink-3 narrow:inline">{cur && step !== 'upload' ? cur.label : ''}</span>
        <div className="w-[220px] narrow:hidden" aria-hidden />
      </div>
    </header>
  );
}

/** 화면 폭: 최대 1240px 가운데 */
export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto flex min-h-0 w-[calc(100%-48px)] max-w-page flex-1 flex-col narrow:w-[calc(100%-32px)] ${className}`}>{children}</div>;
}

export function PageHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-end justify-between gap-8 pb-4 pt-4 narrow:flex-col narrow:items-start narrow:gap-3">
      <div className="min-w-0">
        <h1 className="text-title font-extrabold tracking-[-0.03em] text-ink">{title}</h1>
        {sub && <p className="mt-1 text-body text-ink-3">{sub}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

/** 원문 표 (확인 화면). 선택한 칸에만 점선 테두리 */
export function DocTable({
  table,
  index,
  doc,
  highlight,
  recognized,
  onCell,
}: {
  table: ParsedTable;
  index: number;
  doc: 'plan' | 'rubric';
  highlight?: CellRef | null;
  recognized?: Set<string>;
  onCell?: (ref: CellRef) => void;
}) {
  const covered = new Set<string>();
  const spanAt = new Map<string, { rowSpan: number; colSpan: number }>();
  for (const s of table.spans) {
    spanAt.set(`${s.row},${s.col}`, s);
    for (let r = s.row; r < s.row + s.rowSpan; r++)
      for (let c = s.col; c < s.col + s.colSpan; c++) if (r !== s.row || c !== s.col) covered.add(`${r},${c}`);
  }
  return (
    <div>
      <h3 className="mb-2 text-help font-bold text-ink-2">{table.title}</h3>
      <table className="w-full border-collapse text-help">
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((text, c) => {
                if (covered.has(`${r},${c}`)) return null;
                const sp = spanAt.get(`${r},${c}`);
                const ref = { doc, table: index, row: r, col: c };
                const hi = sameRef(highlight, ref);
                const rec = recognized?.has(refKey(ref));
                const Tag = r === 0 ? 'th' : 'td';
                return (
                  <Tag
                    key={c}
                    id={`cell-${refKey(ref)}`}
                    rowSpan={sp?.rowSpan}
                    colSpan={sp?.colSpan}
                    onClick={rec && onCell ? () => onCell(ref) : undefined}
                    className={`border border-line px-2 py-2 text-left align-top ${r === 0 ? 'bg-canvas font-bold text-ink-2' : 'text-ink'} ${
                      /^\[[^\]]+\]$/.test(text.trim()) ? 'whitespace-nowrap' : ''
                    } ${rec ? 'cursor-pointer hover:bg-brand-blue-50' : ''} ${
                      hi ? 'bg-brand-blue-50 font-bold outline-dashed outline-2 -outline-offset-[3px] outline-brand-blue' : ''
                    }`}
                  >
                    {text}
                  </Tag>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
