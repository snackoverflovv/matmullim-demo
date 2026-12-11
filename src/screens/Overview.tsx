import { useEffect, useMemo, useRef, useState } from 'react';
import type { LoadNotice, LoadStats } from '../App';
import { curriculumLabel } from '../domain/standards';
import { counts, resolvedCards, sectionLabel, type Review } from '../domain/workspace';
import type { Severity } from '../domain/types';
import { SEVERITY } from '../ui/helpers';
import { Button, Dot, Icon } from '../ui/primitives';
import CalendarView from './Calendar';
import Summary from './Summary';

export type OverviewView = 'list' | 'calendar' | 'items';
const VIEWS: { id: OverviewView; label: string }[] = [
  { id: 'list', label: '교과별 결과' },
  { id: 'calendar', label: '수행평가 달력' },
  { id: 'items', label: '항목별 현황' },
];

type Props = {
  reviews: Review[];
  order: string[];
  stats: LoadStats | null;
  notice: LoadNotice | null;
  onDismissNotice: () => void;
  onOpen: (id: string) => void;
  onReport: () => void;
  onAdd: () => void;
  view: OverviewView;
  onView: (v: OverviewView) => void;
  onDownloadText: (name: string, data: string) => void;
};

const SEVS: Severity[] = ['red', 'orange', 'gray'];

export type StatusId = 'fix' | 'guide' | 'check' | 'pass' | 'noplan';
export const STATUS_LABEL: Record<StatusId, string> = { fix: '수정 필요', guide: '지침 확인', check: '확인할 곳 있음', pass: '통과', noplan: '평가표 못 읽음' };
const STATUS_TONE: Record<StatusId, string> = {
  fix: 'text-sev-red',
  guide: 'text-sev-orange',
  check: 'text-ink-2',
  pass: 'text-brand-green',
  noplan: 'text-sev-yellow',
};
/** 상태 띠 칸 색 */
const STATUS_FILL: Record<StatusId, string> = {
  fix: 'bg-sev-red',
  guide: 'bg-[#f08c4b]',
  check: 'bg-[#aeb5bf]',
  pass: 'bg-[#cfe9d9]',
  noplan: 'bg-[#e3c86b]',
};
const STATUS_DOT: Record<StatusId, string> = { fix: 'bg-sev-red', guide: 'bg-[#f08c4b]', check: 'bg-[#aeb5bf]', pass: 'bg-[#8fd0a8]', noplan: 'bg-[#e3c86b]' };
const STATUS_RANK: Record<StatusId, number> = { fix: 5, noplan: 4, guide: 3, check: 2, pass: 1 };

export const unreadable = (r: Review) => r.ex.plan.length === 0;

/** 교과 하나의 상태. 빨강이 있으면 '수정 필요'가 먼저, 평가표를 못 읽었으면 통과로 보이지 않게 */
export function statusOf(r: Review): StatusId {
  const n = counts(r);
  if (n.red) return 'fix';
  if (unreadable(r)) return 'noplan';
  if (n.orange) return 'guide';
  if (n.gray) return 'check';
  return 'pass';
}

export function StatusBadge({ r }: { r: Review }) {
  const s = statusOf(r);
  const label = s === 'check' ? `확인 ${counts(r).gray}건` : STATUS_LABEL[s];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-help font-bold ${STATUS_TONE[s]}`}>
      <span className={`h-2 w-2 rounded-full ${STATUS_DOT[s]}`} aria-hidden />
      {label}
    </span>
  );
}

type FilterId = 'all' | StatusId;
const FILTERS: FilterId[] = ['all', 'fix', 'guide', 'check', 'pass', 'noplan'];

export default function Overview({ reviews, order, stats, notice, onDismissNotice, onOpen, onReport, onAdd, view, onView, onDownloadText }: Props) {
  const [filter, setFilter] = useState<FilterId>('all');
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const tabs = useRef<HTMLDivElement>(null);
  // 휴대폰에서 달력으로 바로 들어오면(?try=cal) 달력이 첫 화면에 오게
  useEffect(() => {
    if (view !== 'list' && window.matchMedia?.('(max-width: 1023.98px)').matches) tabs.current?.scrollIntoView({ block: 'start' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const total = { red: 0, orange: 0, gray: 0, yellow: 0 } as Record<Severity, number>;
  for (const r of reviews) {
    const n = counts(r);
    (Object.keys(total) as Severity[]).forEach((k) => (total[k] += n[k]));
  }
  const needFix = reviews.filter((r) => counts(r).red > 0).length;
  const noPlan = reviews.filter(unreadable).length;
  const files = new Set(reviews.map((r) => r.source.id)).size;

  // 처음 읽을 때 정한 순서 그대로 (고쳐도 줄이 움직이지 않게)
  const ordered = useMemo(() => {
    const pos = new Map(order.map((id, i) => [id, i]));
    return [...reviews].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  }, [reviews, order]);

  const matches = (r: Review) => {
    if (filter !== 'all') {
      const s = statusOf(r);
      if (filter === 'noplan' ? !unreadable(r) : s !== filter) return false;
    }
    const k = q.trim().toLowerCase();
    if (k && !`${sectionLabel(r)} ${r.ex.context?.subject ?? ''} ${r.source.name}`.toLowerCase().includes(k)) return false;
    return true;
  };

  const groups: { id: string; name: string; all: Review[]; shown: Review[] }[] = [];
  for (const r of ordered) {
    let g = groups.find((x) => x.id === r.source.id);
    if (!g) groups.push((g = { id: r.source.id, name: r.source.name, all: [], shown: [] }));
    g.all.push(r);
    if (matches(r)) g.shown.push(r);
  }
  const visibleGroups = groups.filter((g) => g.shown.length);
  const countFor = (f: FilterId) => (f === 'all' ? reviews.length : reviews.filter((r) => (f === 'noplan' ? unreadable(r) : statusOf(r) === f)).length);

  const toggle = (id: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="min-h-0 flex-1 overflow-auto narrow:overflow-visible">
    <div className="mx-auto flex w-[calc(100%-48px)] max-w-page flex-col gap-5 py-6 narrow:w-[calc(100%-32px)] narrow:gap-4 narrow:pb-8 narrow:pt-5">
      {notice && (notice.failures.length > 0 || notice.duplicates.length > 0) && (
        <div role="status" className="flex items-start gap-3 rounded-xl bg-[#fff8e6] px-5 py-3 text-body text-ink shadow-[inset_0_0_0_1px_#f0dca8] narrow:px-4">
          <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-sev-orange" aria-hidden />
          <div className="min-w-0 flex-1">
            <b className="font-bold">
              {notice.tried}개 중 {notice.read}개 읽음
              {notice.failures.length > 0 && ` · ${notice.failures.length}개 읽지 못함`}
              {notice.duplicates.length > 0 && ` · 같은 파일 ${notice.duplicates.length}개 건너뜀`}
            </b>
            <ul className="mt-0.5 text-help text-ink-2">
              {notice.failures.map((f, i) => (
                <li key={`f${i}`}>
                  {f.name} ({f.reason})
                </li>
              ))}
              {notice.duplicates.map((d, i) => (
                <li key={`d${i}`}>{d} (이미 올린 파일과 같아요)</li>
              ))}
            </ul>
          </div>
          <button type="button" onClick={onDismissNotice} className="shrink-0 rounded-lg px-2 py-1 text-help font-bold text-ink-2 hover:bg-[#f6ecd0]" aria-label="알림 닫기">
            닫기
          </button>
        </div>
      )}

      <div className="flex items-end justify-between gap-6 narrow:flex-col narrow:items-start narrow:gap-3">
        <div>
          <h1 className="text-title font-bold tracking-[-0.03em] text-ink narrow:text-[24px] narrow:leading-[1.4]">
            {needFix > 0 ? (
              <>
                {reviews.length}개 교과 중 <span className="text-sev-red">{needFix}개 교과</span>에 확인된 오류가 있어요
              </>
            ) : noPlan === reviews.length ? (
              <>평가표를 읽지 못해 숫자 점검을 못 했어요</>
            ) : (
              <>
                {noPlan > 0 ? '평가표를 읽은 ' : ''}
                {reviews.length - noPlan}개 교과{reviews.length - noPlan > 1 ? ' 모두' : '에'} <span className="text-brand-green">확인된 오류가 없어요</span>
              </>
            )}
          </h1>
          <p className="mt-1 text-body text-ink-3">
            파일 {stats?.files ?? files}개 · 교과 {stats?.sections ?? reviews.length}개{stats ? ` · ${(stats.ms / 1000).toFixed(1)}초` : ''}
            {noPlan > 0 && ` · 평가표 못 읽음 ${noPlan}개`}
          </p>
        </div>
        <div className="flex gap-2 narrow:flex-wrap">
          <Button onClick={onAdd}>{Icon.upload('h-4 w-4')} 파일 더 올리기</Button>
          <Button variant="primary" onClick={onReport}>
            {Icon.print()} 전체 보고서
          </Button>
        </div>
      </div>

      {/* 교과 하나가 한 칸인 상태 띠 */}
      <section aria-label="교과별 상태" className="rounded-2xl bg-paper px-6 py-5 narrow:px-4 narrow:py-4">
        <div className="flex gap-1">
          {ordered.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onOpen(r.id)}
              title={`${sectionLabel(r)} · ${STATUS_LABEL[statusOf(r)]}`}
              className="group flex min-w-0 flex-1 flex-col items-stretch gap-1.5"
            >
              <span className={`h-3 rounded-[3px] transition-transform group-hover:scale-y-125 ${STATUS_FILL[statusOf(r)]}`} />
              <span className="truncate text-center text-[12px] font-medium text-ink-2 narrow:hidden">{r.ex.context?.subject || sectionLabel(r)}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-help text-ink-2">
          {(['fix', 'guide', 'check', 'noplan', 'pass'] as StatusId[])
            .filter((f) => countFor(f))
            .map((f) => (
              <span key={f} className="inline-flex items-center gap-1.5">
                <span className={`h-2.5 w-2.5 rounded-[2px] ${STATUS_FILL[f]}`} aria-hidden />
                {STATUS_LABEL[f]} <b className="font-bold tabular-nums text-ink">{countFor(f)}</b>
              </span>
            ))}
          <span className="ml-auto text-ink-2 narrow:ml-0 narrow:basis-full">
            확인된 오류 <b className="font-bold text-sev-red">{total.red}</b>건 · 지침과 다름 <b className="font-bold text-sev-orange">{total.orange}</b>건
          </span>
        </div>
      </section>

      <div ref={tabs} className="flex scroll-mt-2 gap-1 border-b border-line" role="tablist" aria-label="보기">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            onClick={() => onView(v.id)}
            className={`-mb-px whitespace-nowrap border-b-[3px] px-4 pb-2.5 pt-1 text-body font-bold transition-colors narrow:px-2.5 ${view === v.id ? 'border-brand-navy text-brand-navy' : 'border-transparent text-ink-3 hover:text-ink'}`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {view === 'calendar' && <CalendarView reviews={ordered} />}
      {view === 'items' && <Summary reviews={ordered} onDownload={onDownloadText} />}

      {view === 'list' && (
      <>
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => {
          const n = countFor(f);
          const on = filter === f;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={on}
              onClick={() => setFilter(f)}
              disabled={f !== 'all' && n === 0}
              className={`h-9 rounded-lg px-3 text-help font-bold transition-colors disabled:cursor-default disabled:opacity-40 narrow:h-10 ${
                on ? 'bg-brand-navy text-white' : 'bg-paper text-ink-2 enabled:hover:bg-line'
              }`}
            >
              {f === 'all' ? '전체' : STATUS_LABEL[f]} <span className={on ? 'text-white/80' : 'text-ink-3'}>{n}</span>
            </button>
          );
        })}
        <label className="ml-auto flex h-10 w-[280px] items-center gap-2 rounded-lg bg-paper px-3 focus-within:shadow-[inset_0_0_0_1.5px_#0b2a5b] narrow:ml-0 narrow:mt-1 narrow:h-11 narrow:w-full">
          <svg className="h-4 w-4 shrink-0 text-ink-3" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <circle cx="9" cy="9" r="5.5" />
            <path d="M13.5 13.5L17 17" />
          </svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="교과·파일 이름 찾기" className="min-w-0 flex-1 bg-transparent text-help outline-none placeholder:text-ink-3 narrow:text-body" />
          {q && (
            <button type="button" onClick={() => setQ('')} className="text-help font-bold text-ink-3 hover:text-ink" aria-label="지우기">
              ×
            </button>
          )}
        </label>
      </div>

      {/* 좁은 화면: 표는 이 상자 안에서 옆으로 밀어 보고, 교과 칸은 왼쪽에 붙어 있다 */}
      <MobileList groups={visibleGroups} onOpen={onOpen} />
      <section className="overflow-hidden rounded-2xl bg-paper narrow:hidden">
        <table className="w-full table-fixed border-collapse text-left narrow:w-[908px]">
          <colgroup>
            <col />
            <col className="w-[120px] narrow:w-[100px]" />
            <col className="w-[96px] narrow:w-[64px]" />
            <col className="w-[100px] narrow:w-[80px]" />
            <col className="w-[130px] narrow:w-[112px]" />
            <col className="w-[130px] narrow:w-[112px]" />
            <col className="w-[120px] narrow:w-[100px]" />
            <col className="w-[190px] narrow:w-[120px]" />
            <col className="w-[96px] narrow:w-[64px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line bg-canvas text-help font-bold text-ink-3">
              <th className="px-5 py-3 narrow:sticky narrow:left-0 narrow:z-[1] narrow:bg-canvas narrow:px-4">교과</th>
              <th className="px-3 py-3">교육과정</th>
              <th className="px-3 py-3">평가</th>
              <th className="px-3 py-3">성취기준</th>
              {SEVS.map((s) => (
                <th key={s} className={`px-3 py-3 ${SEVERITY[s].text}`}>
                  <span className="inline-flex items-center gap-1.5">
                    <Dot s={s} />
                    {SEVERITY[s].label}
                  </span>
                </th>
              ))}
              <th className="px-3 py-3">상태</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          {visibleGroups.map((g) => {
            const open = !closed.has(g.id);
            const sum = g.all.reduce((a, r) => {
              const n = counts(r);
              return { red: a.red + n.red, orange: a.orange + n.orange, gray: a.gray + n.gray };
            }, { red: 0, orange: 0, gray: 0 });
            const worst = g.all.reduce((w, r) => (STATUS_RANK[statusOf(r)] > STATUS_RANK[statusOf(w)] ? r : w), g.all[0]);
            const showHead = groups.length > 1 || g.all.length > 1;
            return (
              <tbody key={g.id}>
                {showHead && (
                  <tr className="cursor-pointer border-b border-line bg-[#f9fafb] hover:bg-canvas" onClick={() => toggle(g.id)}>
                    <td colSpan={4} className="py-2.5 pl-5 pr-3 narrow:pl-4">
                      <span className="flex min-w-0 items-center gap-2">
                        <button type="button" aria-expanded={open} aria-label={`${g.name} ${open ? '접기' : '펼치기'}`} onClick={(e) => { e.stopPropagation(); toggle(g.id); }} className={`text-ink-3 transition-transform ${open ? '' : '-rotate-90'}`}>{Icon.chevron('h-4 w-4')}</button>
                        <span className="text-brand-blue">{Icon.file('h-4 w-4')}</span>
                        <span className="truncate text-help font-bold text-ink">{g.name}</span>
                        <span className="shrink-0 text-help text-ink-3">
                          교과 {g.all.length}개{g.shown.length !== g.all.length ? ` 중 ${g.shown.length}개 보임` : ''}
                        </span>
                      </span>
                    </td>
                    {SEVS.map((s) => (
                      <td key={s} className={`px-3 py-2.5 text-help font-bold ${sum[s as 'red'] ? SEVERITY[s].text : 'text-[#c5ccd4]'}`}>
                        {sum[s as 'red']}
                      </td>
                    ))}
                    <td className="px-3 py-2.5">
                      <StatusBadge r={worst} />
                    </td>
                    <td className="px-5 py-2.5 text-right text-help font-bold text-ink-3">{open ? '접기' : '펼치기'}</td>
                  </tr>
                )}
                {open &&
                  g.shown.map((r) => {
                    const n = counts(r);
                    const fixed = resolvedCards(r).length;
                    const c = r.ex.context;
                    return (
                      <tr key={r.id} className="cursor-pointer border-b border-line hover:bg-canvas" onClick={() => onOpen(r.id)}>
                        <td className={`py-3 pr-3 narrow:sticky narrow:left-0 narrow:z-[1] narrow:bg-paper ${showHead ? 'pl-12 narrow:pl-6' : 'pl-5 narrow:pl-4'}`}>
                          <div className="text-body font-bold text-ink">{sectionLabel(r)}</div>
                          {!showHead && <div className="max-w-[280px] truncate text-help text-ink-3">{r.source.name}</div>}
                        </td>
                        <td className="px-3 py-3 text-help font-bold text-ink-2">{c?.curriculum === 'mixed' ? '혼재' : c?.curriculum ? curriculumLabel(c.curriculum) : '—'}</td>
                        <td className={`px-3 py-3 text-help ${unreadable(r) ? 'font-bold text-[#7a5d00]' : 'text-ink-2'}`}>{unreadable(r) ? '못 읽음' : `${r.ex.plan.length}개`}</td>
                        <td className="px-3 py-3 text-help text-ink-2">{r.ex.planStandards.length}개</td>
                        {SEVS.map((s) => (
                          <td key={s} className={`px-3 py-3 text-key font-bold tabular-nums ${n[s] ? SEVERITY[s].text : 'text-[#c5ccd4]'}`}>
                            {n[s]}
                          </td>
                        ))}
                        <td className="px-3 py-3">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <StatusBadge r={r} />
                            {n.red > 0 && unreadable(r) && <span className="text-help font-bold text-[#7a5d00]">평가표 못 읽음</span>}
                            {fixed > 0 && <span className="text-help font-bold text-brand-green">고침 {fixed}</span>}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right text-help font-bold text-brand-blue">열기 →</td>
                      </tr>
                    );
                  })}
              </tbody>
            );
          })}
          {!visibleGroups.length && (
            <tbody>
              <tr>
                <td colSpan={9} className="px-5 py-8 text-center text-body text-ink-3">
                  조건에 맞는 교과가 없어요
                </td>
              </tr>
            </tbody>
          )}
        </table>
      </section>
      </>
      )}
    </div>
    </div>
  );
}

function MobileList({ groups, onOpen }: { groups: { id: string; name: string; shown: Review[] }[]; onOpen: (id: string) => void }) {
  return (
    <section className="hidden overflow-hidden rounded-2xl bg-paper narrow:block">
      {groups.map((g) => (
        <div key={g.id}>
          {groups.length > 1 && <div className="border-b border-line bg-[#f9fafb] px-4 py-2.5 text-help font-bold text-ink-2">{g.name}</div>}
          <ul>
            {g.shown.map((r) => {
              const n = counts(r);
              return (
                <li key={r.id} className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => onOpen(r.id)} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left active:bg-canvas">
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-bold text-ink">{sectionLabel(r)}</span>
                      <span className="mt-0.5 block text-help text-ink-2">
                        {n.red + n.orange + n.gray ? (
                          <>
                            {n.red > 0 && <span className="text-sev-red">확인된 오류 {n.red}</span>}
                            {n.red > 0 && n.orange + n.gray > 0 && ' · '}
                            {n.orange > 0 && <span className="text-sev-orange">지침과 다름 {n.orange}</span>}
                            {n.orange > 0 && n.gray > 0 && ' · '}
                            {n.gray > 0 && <span>확인 필요 {n.gray}</span>}
                          </>
                        ) : unreadable(r) ? (
                          '평가표를 읽지 못했어요'
                        ) : (
                          '지적 없음'
                        )}
                      </span>
                    </span>
                    <StatusBadge r={r} />
                    <span className="text-ink-3" aria-hidden>
                      {Icon.arrow('h-4 w-4')}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
