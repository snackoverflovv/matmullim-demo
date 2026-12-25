import { useEffect, useMemo, useRef, useState } from 'react';
import type { LoadNotice, LoadStats } from '../App';
import { reviewCoverage } from '../domain/coverage';
import { curriculumLabel } from '../domain/standards';
import { counts, resolvedCards, sectionLabel, type Review } from '../domain/workspace';
import type { Severity } from '../domain/types';
import { SEVERITY } from '../ui/helpers';
import { Button, Dot, Icon } from '../ui/primitives';
import CalendarView from './Calendar';
import Summary from './Summary';
import { limitReasons } from './submission';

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
  calendarMin: number;
  onCalendarMinChange: (n: number) => void;
  onDownloadText: (name: string, data: string) => void;
};

const SEVS: Severity[] = ['red', 'orange', 'gray'];

export type StatusId = 'fix' | 'guide' | 'check' | 'pass' | 'noplan';
export const STATUS_LABEL: Record<StatusId, string> = { fix: '수정 필요', guide: '지침 확인', check: '확인할 곳 있음', pass: '통과', noplan: '점검 제한' };
const STATUS_TONE: Record<StatusId, string> = {
  fix: 'bg-[#fdecef] text-sev-red',
  guide: 'bg-[#fff1e8] text-sev-orange',
  check: 'bg-[#f1f3f5] text-ink-2',
  pass: 'bg-brand-green-50 text-brand-green',
  noplan: 'bg-[#f4f1e8] text-[#7a5d00] shadow-[inset_0_0_0_1px_#e6dcbf]',
};
const STATUS_RANK: Record<StatusId, number> = { fix: 5, noplan: 4, guide: 3, check: 2, pass: 1 };

export const unreadable = (r: Review) => r.ex.plan.length === 0;

/** 발견한 지적을 먼저 보여 주고 점검 범위가 제한된 교과는 통과에서 제외한다. */
export function statusOf(r: Review): StatusId {
  const n = counts(r);
  if (n.red) return 'fix';
  if (n.orange) return 'guide';
  if (n.gray) return 'check';
  if (reviewCoverage(r) !== 'full') return 'noplan';
  return 'pass';
}

export function StatusBadge({ r }: { r: Review }) {
  const s = statusOf(r);
  const label = s === 'check' ? `확인 ${counts(r).gray}건` : STATUS_LABEL[s];
  return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-2 py-1 text-help font-bold ${STATUS_TONE[s]}`}>{label}</span>;
}

type FilterId = 'all' | StatusId;
const FILTERS: FilterId[] = ['all', 'fix', 'guide', 'check', 'pass', 'noplan'];

// 가장 우선할 상태와 별개로 점검 제한 교과 전체를 집계하고 필터링한다.
export function matchesFilter(r: Review, filter: FilterId, reason = '') {
  if (filter === 'all') return true;
  if (filter !== 'noplan') return statusOf(r) === filter;
  return reviewCoverage(r) !== 'full' && (!reason || limitReasons(r).includes(reason));
}

export default function Overview({
  reviews, order, stats, notice, onDismissNotice, onOpen, onReport, onAdd, view, onView,
  calendarMin, onCalendarMinChange, onDownloadText,
}: Props) {
  const [filter, setFilter] = useState<FilterId>('all');
  const [reason, setReason] = useState('');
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
  const limitedCount = reviews.filter((r) => matchesFilter(r, 'noplan')).length;
  const reasons = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of reviews) for (const label of limitReasons(r)) totals.set(label, (totals.get(label) ?? 0) + 1);
    return [...totals].sort((a, b) => b[1] - a[1]);
  }, [reviews]);
  const selectedReason = reasons.some(([label]) => label === reason) ? reason : '';
  const files = new Set(reviews.map((r) => r.source.id)).size;

  // 처음 읽을 때 정한 순서 그대로 (고쳐도 줄이 움직이지 않게)
  const ordered = useMemo(() => {
    const pos = new Map(order.map((id, i) => [id, i]));
    return [...reviews].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  }, [reviews, order]);

  const matches = (r: Review) => {
    if (!matchesFilter(r, filter, selectedReason)) return false;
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
  const countFor = (f: FilterId) => reviews.filter((r) => matchesFilter(r, f)).length;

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
          <h1 className="text-title font-extrabold tracking-[-0.03em] text-ink narrow:text-[24px] narrow:leading-[1.4]">
            {needFix > 0 ? (
              <>
                {reviews.length}개 교과 중 <span className="text-sev-red">{needFix}개 교과</span>에 확인된 오류가 있어요
              </>
            ) : limitedCount > 0 ? (
              <>{reviews.length}개 교과 중 {limitedCount}개 교과는 점검 범위가 제한돼요</>
            ) : (
              <>
                {reviews.length}개 교과{reviews.length > 1 ? ' 모두' : '에'} <span className="text-brand-green">확인된 오류가 없어요</span>
              </>
            )}
          </h1>
          <p className="mt-1 text-body text-ink-3">
            파일 {stats?.files ?? files}개 · 교과 {stats?.sections ?? reviews.length}개{stats ? ` · ${(stats.ms / 1000).toFixed(1)}초` : ''}
            {needFix > 0 && limitedCount > 0 && ` · 일부 또는 전체를 점검하지 못한 교과 ${limitedCount}개`}
          </p>
        </div>
        <div className="flex gap-2 narrow:flex-wrap">
          <Button onClick={onAdd}>{Icon.upload('h-4 w-4')} 파일 더 올리기</Button>
          <Button variant="primary" onClick={onReport}>
            {Icon.print()} 전체 보고서
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-4 narrow:grid-cols-2 narrow:gap-3">
        <Stat label="점검한 교과" value={reviews.length} unit="개" />
        <Stat label="확인된 오류" value={total.red} unit="건" tone={total.red ? 'red' : undefined} />
        <Stat label="지침과 다름" value={total.orange} unit="건" tone={total.orange ? 'orange' : undefined} />
        <Stat label="오류 없는 교과" value={countFor('pass')} unit="개" tone="green" />
      </div>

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

      {view === 'calendar' && <CalendarView reviews={ordered} min={calendarMin} setMin={onCalendarMinChange} />}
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
              onClick={() => { setFilter(f); setReason(''); setClosed(new Set()); }}
              disabled={f !== 'all' && n === 0}
              className={`rounded-full px-3.5 py-1.5 text-help font-bold transition-colors disabled:cursor-default disabled:opacity-40 ${
                on ? 'bg-brand-navy text-white' : 'bg-paper text-ink-2 shadow-[inset_0_0_0_1px_#e3e7ed] enabled:hover:bg-canvas'
              }`}
            >
              {f === 'all' ? '전체' : STATUS_LABEL[f]} <span className={on ? 'text-white/80' : 'text-ink-3'}>{n}</span>
            </button>
          );
        })}
        <label className="ml-auto flex h-10 w-[280px] items-center gap-2 rounded-lg bg-paper px-3 shadow-[inset_0_0_0_1px_#e3e7ed] focus-within:shadow-[inset_0_0_0_1.5px_#0b5cad] narrow:ml-0 narrow:mt-1 narrow:h-11 narrow:w-full">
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

      {filter === 'noplan' && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-paper px-4 py-3 text-help shadow-card">
          <label className="flex max-w-full items-center gap-2 whitespace-nowrap font-bold text-ink">
            제한 사유
            <select
              className="min-w-0 rounded-lg border border-line bg-paper px-2 py-1.5 text-ink-2"
              aria-label="제한 사유"
              value={selectedReason}
              onChange={e => { setReason(e.target.value); setClosed(new Set()); }}
            >
              <option value="">전체 ({limitedCount})</option>
              {reasons.map(([label, n]) => <option key={label} value={label}>{label} ({n})</option>)}
            </select>
          </label>
          <span className="text-ink-3">오류가 있는 교과도 포함해요. 한 교과에 사유가 여러 개일 수 있어요.</span>
          <span role="status" className="ml-auto font-bold text-brand-navy">
            {visibleGroups.reduce((n, g) => n + g.shown.length, 0)}개 교과 표시
          </span>
        </div>
      )}

      {/* 좁은 화면은 교과별 목록, 넓은 화면은 문서별 집계표로 표시한다. */}
      <MobileList groups={visibleGroups} onOpen={onOpen} />
      <section className="overflow-x-auto rounded-xl bg-paper shadow-card narrow:hidden">
        <table className="w-full min-w-[950px] table-fixed border-collapse text-left">
          {/* 작은 노트북에서도 첫 열에 교과명과 학년을 표시할 자리를 남긴다. */}
          <colgroup>
            <col />
            <col className="w-[104px] xl:w-[120px]" />
            <col className="w-[76px] xl:w-[96px]" />
            <col className="w-[84px] xl:w-[100px]" />
            <col className="w-[116px] xl:w-[130px]" />
            <col className="w-[116px] xl:w-[130px]" />
            <col className="w-[104px] xl:w-[120px]" />
            <col className="w-[108px] xl:w-[190px]" />
            <col className="w-[96px]" />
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
            const sum = g.shown.reduce((a, r) => {
              const n = counts(r);
              return { red: a.red + n.red, orange: a.orange + n.orange, gray: a.gray + n.gray };
            }, { red: 0, orange: 0, gray: 0 });
            const worst = g.shown.reduce((w, r) => (STATUS_RANK[statusOf(r)] > STATUS_RANK[statusOf(w)] ? r : w), g.shown[0]);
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
                      <td key={s} className={`px-3 py-2.5 text-help font-extrabold ${sum[s as 'red'] ? SEVERITY[s].text : 'text-line'}`}>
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
                        <td className={`py-3 pr-3 narrow:sticky narrow:left-0 narrow:z-[1] narrow:bg-paper ${showHead ? 'pl-6 xl:pl-12' : 'pl-5'}`}>
                          <div className="text-body font-bold text-ink">{sectionLabel(r)}</div>
                          {filter === 'noplan' && <div className="text-help text-[#7a5d00]">{limitReasons(r).join(' · ')}</div>}
                          {!showHead && <div className="max-w-full truncate text-help text-ink-3">{r.source.name}</div>}
                        </td>
                        <td className="px-3 py-3 text-help font-bold text-ink-2">{c?.curriculum === 'mixed' ? '혼재' : c?.curriculum ? curriculumLabel(c.curriculum) : '—'}</td>
                        <td className={`px-3 py-3 text-help ${unreadable(r) ? 'font-bold text-[#7a5d00]' : 'text-ink-2'}`}>{unreadable(r) ? '미확인' : `${r.ex.plan.length}개`}</td>
                        <td className="px-3 py-3 text-help text-ink-2">{r.ex.planStandards.length}개</td>
                        {SEVS.map((s) => (
                          <td key={s} className={`px-3 py-3 text-key font-extrabold tabular-nums ${n[s] ? SEVERITY[s].text : 'text-line'}`}>
                            {n[s]}
                          </td>
                        ))}
                        <td className="px-3 py-3">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <StatusBadge r={r} />
                            {n.red + n.orange + n.gray > 0 && reviewCoverage(r) !== 'full' && <span className="text-help font-bold text-[#7a5d00]">점검 제한</span>}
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

function Stat({ label, value, unit, tone }: { label: string; value: number; unit: string; tone?: 'red' | 'orange' | 'green' }) {
  const color = tone === 'red' ? 'text-sev-red' : tone === 'orange' ? 'text-sev-orange' : tone === 'green' ? 'text-brand-green' : 'text-ink';
  return (
    <div className="rounded-xl bg-paper px-5 py-4 shadow-card narrow:px-4 narrow:py-3">
      <div className="text-help font-bold text-ink-3">{label}</div>
      <div className={`mt-1 text-[34px] font-extrabold leading-none tracking-[-0.03em] ${color}`}>
        {value}
        <span className="ml-1 text-body font-bold">{unit}</span>
      </div>
    </div>
  );
}

function MobileList({ groups, onOpen }: { groups: { id: string; name: string; shown: Review[] }[]; onOpen: (id: string) => void }) {
  return (
    <section className="hidden overflow-hidden rounded-xl bg-paper shadow-card narrow:block">
      {!groups.length && <p className="px-4 py-5 text-center text-help text-ink-3">조건에 맞는 교과가 없어요</p>}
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
                      {reviewCoverage(r) !== 'full' && <span className="block text-help text-[#7a5d00]">점검 제한 · {limitReasons(r).join(' · ')}</span>}
                      <span className="mt-0.5 block text-help text-ink-2">
                        {n.red + n.orange + n.gray ? (
                          <>
                            {n.red > 0 && <span className="text-sev-red">확인된 오류 {n.red}</span>}
                            {n.red > 0 && n.orange + n.gray > 0 && ' · '}
                            {n.orange > 0 && <span className="text-sev-orange">지침과 다름 {n.orange}</span>}
                            {n.orange > 0 && n.gray > 0 && ' · '}
                            {n.gray > 0 && <span>확인 필요 {n.gray}</span>}
                          </>
                        ) : reviewCoverage(r) !== 'full' ? (
                          reviewCoverage(r) === 'none' ? '점검할 항목을 찾지 못했어요' : '일부 항목만 점검했어요'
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
