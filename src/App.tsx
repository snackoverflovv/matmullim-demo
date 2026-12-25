import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { trySample, tryView } from './deeplink';
import { EncryptedHwpxError, parseHwpx } from './domain/hwpx';
import { isPdf, parsePdf } from './domain/pdf-text';
import { coverageText, hasPdfText, reviewCoverage, unreadablePdfMessage } from './domain/coverage';
import { exportWarning } from './domain/export-status';
import { verifySaved } from './domain/verify-saved';
import { parseDocx, parseOdt, parseXlsx, zipKind } from './domain/office';
import { runChecks } from './domain/rules';
import type { Card, CellRef } from './domain/types';
import { applyQuickFix, counts, KIND_LABEL, reviewsFor, setCellText, type Review, type Source, type SourceKind } from './domain/workspace';
import { Header, type Step } from './ui/layout';

import Home, { type SampleEntry } from './screens/Home';
import type { OverviewView } from './screens/Overview';

import ReviewScreen from './screens/Review';
import { locLabel } from './screens/locLabel';
import Focus from './screens/Focus';

import { useNarrow } from './ui/narrow';

// 첫 화면(점검)에 필요 없는 화면은 나중에 받는다
const AlignmentMap = lazy(() => import('./screens/AlignmentMap'));
const Overview = lazy(() => import('./screens/Overview'));
const Report = lazy(() => import('./screens/Report'));
const Compare = lazy(() => import('./screens/Compare'));

let seq = 0;

/** 읽지 못한 이유 (교사에게 보이는 말) */
class ReadFail extends Error {}

const EXT = /\.(hwpx|hwp|pdf|docx|xlsx|odt)$/i;
const OLD_OFFICE = /\.(doc|xls|ppt|pptx|cell|show)$/i;

async function readSource(name: string, buf: ArrayBuffer): Promise<Source> {
  const head = new Uint8Array(buf.slice(0, 8));
  if (OLD_OFFICE.test(name)) throw new ReadFail('이 형식은 아직 읽지 못해요. 한글·Word·Excel 문서로 저장해 올려 주세요');
  if (!EXT.test(name)) throw new ReadFail('문서 파일(HWP·HWPX·PDF·Word·Excel·ODT)이 아니에요');
  if (!buf.byteLength) throw new ReadFail('빈 파일이에요');
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  let kind: SourceKind;
  if (isPdf(head)) kind = 'pdf';
  else if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) kind = 'hwp';
  else if (isZip) {
    const z = await zipKind(buf).catch(() => null);
    if (!z) throw new ReadFail('파일 안을 읽지 못했어요');
    kind = z;
  } else throw new ReadFail(/\.pdf$/i.test(name) ? 'PDF 형식이 아니에요' : /\.hwp$/i.test(name) ? 'HWP 형식이 아니에요' : '파일이 손상됐거나 형식이 달라요');
  let doc;
  try {
    doc =
      kind === 'pdf' ? await parsePdf(buf, name, 'plan')
      : kind === 'hwp' ? (await import('./domain/hwp5')).parseHwp5(buf, name, 'plan')
      : kind === 'docx' ? await parseDocx(buf, name, 'plan')
      : kind === 'xlsx' ? await parseXlsx(buf, name, 'plan')
      : kind === 'odt' ? await parseOdt(buf, name, 'plan')
      : await parseHwpx(buf, name, 'plan');
  } catch (e) {
    if (e instanceof EncryptedHwpxError) throw new ReadFail(e.message);
    throw new ReadFail(kind === 'pdf' ? 'PDF를 열지 못했어요' : kind === 'hwp' ? 'HWP 파일을 열지 못했어요 (암호가 걸려 있는지 확인해 주세요)' : `${KIND_LABEL[kind]} 파일을 열지 못했어요`);
  }
  if (kind === 'pdf' && !hasPdfText(doc)) throw new ReadFail(unreadablePdfMessage);
  if (!doc.tables.length) throw new ReadFail('표를 찾지 못했어요');
  const keep = kind === 'hwpx' || kind === 'docx';
  return { id: `f${++seq}`, name, kind, bytes: keep ? buf : new ArrayBuffer(0), doc, fp: fingerprint(buf) };
}

/** 같은 파일 판별: 크기 + 앞 4KB */
function fingerprint(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf, 0, Math.min(4096, buf.byteLength));
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0;
  return `${buf.byteLength}:${h.toString(16)}`;
}

const sevScore = (r: Review) => {
  const n = counts(r);
  return n.red * 10000 + n.orange * 100 + n.gray + (r.ex.plan.length ? 0 : 50);
};

/** 처음 읽었을 때 한 번만 심각한 순으로 줄 세운다 (파일끼리, 파일 안 교과끼리) */
function orderOf(rs: Review[]): string[] {
  const byFile = new Map<string, Review[]>();
  for (const r of rs) byFile.set(r.source.id, [...(byFile.get(r.source.id) ?? []), r]);
  const files = [...byFile.values()].map((xs) => ({ xs: [...xs].sort((a, b) => sevScore(b) - sevScore(a)), s: Math.max(...xs.map(sevScore)) }));
  files.sort((a, b) => b.s - a.s);
  return files.flatMap((f) => f.xs.map((r) => r.id));
}

export type LoadFailure = { name: string; reason: string };
export type LoadNotice = { tried: number; read: number; failures: LoadFailure[]; duplicates: string[] };
export type LoadStats = { files: number; sections: number; ms: number };

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 수정 목록·점검 결과 글: 고친 것과 남은 지적 */
function summaryText(rs: Review[]): string {
  const lines = [`[맞물림 점검 결과] ${rs[0]?.source.name ?? ''}`, ''];
  for (const r of rs) {
    lines.push(`■ ${r.ex.context?.subject ?? ''} ${r.ex.context?.grades.length ? `(${r.ex.context.grades.join('·')}학년)` : ''}`.trim());
    const coverage = reviewCoverage(r);
    if (coverage !== 'full') lines.push(`  ${coverageText(r)}`);
    for (const e of r.edits) lines.push(`  ✓ 화면에서 수정 · ${locLabel(r.doc, { doc: 'plan', table: e.table, row: e.row, col: e.col })}: "${e.from}" → "${e.to}"`);
    for (const c of r.result.cards.filter((x) => x.severity !== 'yellow')) lines.push(`  □ ${c.title}${c.fix ? ` (${c.fix})` : ''}`);
    if (coverage === 'full' && !r.edits.length && !r.result.cards.some((x) => x.severity !== 'yellow')) lines.push('  지적 없음');
    lines.push('');
  }
  return lines.join('\n');
}

const orderReviews = (rs: Review[], order: string[]) => {
  const pos = new Map(order.map((id, i) => [id, i]));
  return [...rs].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
};

/** 예시 문서 (public/samples/v2). 배포 경로가 붙어도 열리게 BASE_URL 기준 */
const sampleItem = (file: string) => ({
  sample: true,
  name: file.split('/').pop()!,
  buf: async () => {
    const res = await fetch(`${import.meta.env.BASE_URL}samples/v2/${file}`);
    if (!res.ok) throw new ReadFail('예시 문서를 불러오지 못했어요');
    return res.arrayBuffer();
  },
});

/** 포스터 바로가기로 예시 문서를 여는 동안 */
function Opening() {
  return (
    <div role="status" className="flex flex-1 items-center justify-center px-6 py-16">
      <span className="flex items-center gap-3 text-body font-bold text-ink-2">
        <span className="h-5 w-5 rounded-full border-2 border-brand-blue-50 border-t-brand-blue motion-safe:animate-spin" aria-hidden />
        불러오는 중…
      </span>
    </div>
  );
}

export default function App() {
  const [step, setStepState] = useState<Step>('upload');
  /** 단계 이동을 브라우저 기록에 남긴다 (휴대폰 뒤로가기가 앱 안에서 앞 단계로 가게). replace면 기록을 쌓지 않는다 */
  const setStep = (s: Step, replace = false) => {
    setStepState(s);
    window.scrollTo({ top: 0 });
    const url = `${window.location.pathname}${window.location.search}#${s}`;
    if (replace || window.location.hash === `#${s}`) window.history.replaceState({ step: s }, '', url);
    else window.history.pushState({ step: s }, '', url);
  };
  const enabledRef = useRef<Record<Step, boolean>>({ upload: true, overview: false, review: false, map: false, report: false, compare: true });
  useEffect(() => {
    window.history.replaceState({ step: 'upload' }, '', `${window.location.pathname}${window.location.search}`);
    const onPop = (e: PopStateEvent) => {
      const s = (e.state?.step as Step | undefined) ?? 'upload';
      setStepState(enabledRef.current[s] ? s : 'upload');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [saveCheck, setSaveCheck] = useState<{ review: Review; message: string }>();
  const [reportAll, setReportAll] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [stats, setStats] = useState<LoadStats | null>(null);
  const [notice, setNotice] = useState<LoadNotice | null>(null);
  const [recent, setRecent] = useState<{ name: string; at: Date; red: number; orange: number; sections: number; limited: boolean }[]>([]);

  const review = useMemo(() => reviews.find((r) => r.id === current) ?? null, [reviews, current]);
  const [appendNext, setAppendNext] = useState(false);
  const [overviewSticky, setOverviewSticky] = useState(false);
  const [view, setView] = useState<OverviewView>(() => tryView(window.location.search) ?? 'list');
  const [calendarMin, setCalendarMin] = useState(5);
  // 파일 이름이 예시와 같아도 업로드한 자료나 혼합 세션은 초기화하지 않는다.
  const [sampleSession, setSampleSession] = useState<{ id: string; view: OverviewView } | null>(null);
  const multi = reviews.length > 1 || overviewSticky;

  /** 포스터 바로가기로 처음 열 때는 기록을 쌓지 않는다 */
  const replaceNext = useRef(false);
  const load = async (items: { name: string; buf: () => Promise<ArrayBuffer>; sample?: boolean }[], append = false) => {
    setError(undefined);
    const t0 = performance.now();
    const out: Review[] = [];
    const failures: LoadFailure[] = [];
    const duplicates: string[] = [];
    const base = append ? reviews : [];
    const seen = new Set<string>();
    for (const r of base) {
      if (r.source.fp) seen.add(r.source.fp);
      else seen.add(fingerprint(r.source.bytes));
      seen.add(`${r.source.name}:${r.source.bytes.byteLength}`);
    }
    let readCount = 0;
    for (const it of items) {
      setBusy(it.name);
      try {
        const buf = await it.buf();
        const fp = fingerprint(buf);
        const ns = `${it.name}:${buf.byteLength}`;
        if (seen.has(fp) || seen.has(ns)) {
          duplicates.push(it.name);
          continue;
        }
        seen.add(fp);
        seen.add(ns);
        const src = await readSource(it.name, buf);
        const rs = reviewsFor(src);
        if (!rs.length) throw new ReadFail('교과 계획을 찾지 못했어요');
        out.push(...rs);
        readCount++;
        setRecent((xs) => [
          { name: it.name, at: new Date(), red: rs.reduce((n, r) => n + counts(r).red, 0), orange: rs.reduce((n, r) => n + counts(r).orange, 0), sections: rs.length, limited: rs.some((r) => reviewCoverage(r) !== 'full') },
          ...xs,
        ]);
      } catch (e) {
        failures.push({ name: it.name, reason: e instanceof ReadFail ? e.message : '파일을 읽지 못했어요' });
        if (!(e instanceof ReadFail)) console.error(it.name, e);
      }
    }
    setBusy(null);
    const ms = performance.now() - t0;
    const notice: LoadNotice = { tried: items.length, read: readCount, failures, duplicates };
    if (!out.length) {
      const lines = [...failures.map((f) => `${f.name}: ${f.reason}`), ...duplicates.map((d) => `${d}: 이미 올린 파일이에요`)];
      setError(lines.join('\n') || '읽은 파일이 없어요');
      return;
    }
    const next = append ? [...reviews, ...out] : out;
    const singleSample = !append && items.length === 1 && items[0].sample;
    const initialView = replaceNext.current ? tryView(window.location.search) ?? 'list' : 'list';
    setSampleSession(singleSample ? { id: out[0].source.id, view: initialView } : null);
    setFromPoster(!!singleSample && replaceNext.current);
    if (!append) {
      setCalendarMin(5);
      setView(initialView);
    }
    setReviews(next);
    setOrder((o) => (append ? [...o, ...orderOf(out)] : orderOf(out)));
    setStats((st) => ({
      files: new Set(next.map((r) => r.source.id)).size,
      sections: next.length,
      ms: (append && st ? st.ms : 0) + ms,
    }));
    setNotice(failures.length || duplicates.length ? notice : null);
    setCurrent(next[append ? reviews.length : 0].id);
    setAppendNext(false);
    const toOverview = items.length > 1 || next.length > 1;
    setOverviewSticky(toOverview);
    setStep(toOverview ? 'overview' : 'review', replaceNext.current);
    replaceNext.current = false;
  };

  const onFiles = (files: File[]) => {
    return load(files.map((f) => ({ name: f.name, buf: () => f.arrayBuffer() })), appendNext && reviews.length > 0);
  };
  const onSample = (s: SampleEntry) => load([sampleItem(s.file)], appendNext && reviews.length > 0);

  // 포스터 QR 바로가기 (?try=info · ?try=all · ?try=cal): 예시 문서를 바로 연다.
  const [opening, setOpening] = useState(() => trySample(window.location.search));
  const opened = useRef(false);
  // 포스터 QR로 들어온 사람에게 지금 보는 문서가 예시라는 것을 알린다 (자기 파일을 올리면 사라짐)
  const [fromPoster, setFromPoster] = useState(() => !!trySample(window.location.search));
  useEffect(() => {
    if (!opening || opened.current) return;
    opened.current = true;
    replaceNext.current = true;
    load([sampleItem(opening)]).finally(() => {
      replaceNext.current = false;
      setOpening(null);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 고친 내용은 이 창에만 있다: 닫거나 새로 고치기 전에 묻는다
  const hasEdits = reviews.some((r) => r.edits.length > 0);
  useEffect(() => {
    if (!hasEdits) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasEdits]);

  const update = (next: Review) => setReviews((rs) => rs.map((r) => (r.id === next.id ? next : r)));

  const onQuickFix = (card: Card) => review && update(applyQuickFix(review, card));
  const onEditCell = (ref: CellRef, text: string) => review && update(setCellText(review, ref, text));
  const onMemo = (key: string, text: string | null) => {
    if (!review) return;
    const memos = { ...review.memos };
    if (text === null) delete memos[key];
    else memos[key] = text;
    update({ ...review, memos });
  };

  const onToggleLink = (code: string, assessmentId: string) => {
    if (!review) return;
    const links = review.input.links;
    const exists = links.some((l) => l.code === code && l.assessmentId === assessmentId);
    const input = { ...review.input, links: exists ? links.filter((l) => !(l.code === code && l.assessmentId === assessmentId)) : [...links, { code, assessmentId }] };
    update({ ...review, input, result: runChecks(input) });
  };

  /** 고친 파일 (HWPX·Word는 원본 서식 그대로, 나머지는 수정 목록 글) */
  const buildOutput = async (r: Review): Promise<{ name: string; data: BlobPart; type: string } | null> => {
    const base = r.source.name.replace(/\.(hwpx|hwp|pdf|docx|xlsx|odt)$/i, '');
    // 같은 파일의 다른 교과에서 고친 것까지 한 번에
    const sameFile = reviews.filter((x) => x.source.id === r.source.id);
    const edits = sameFile.flatMap((x) => x.edits);
    const kind = r.source.kind;
    if ((kind === 'hwpx' || kind === 'docx') && edits.length) {
      try {
        const patch = kind === 'hwpx'
          ? (await import('./domain/hwpx-patch')).patchHwpx
          : (await import('./domain/office-patch')).patchDocx;
        const out = await patch(r.source.bytes, edits);
        const warning = exportWarning(out);
        const check = out.applied.length ? await verifySaved(r.source.doc, kind, out, edits) : undefined;
        if (warning && !window.confirm(warning)) return null;
        if (check) {
          setSaveCheck({ review: r, message: '수정본 재확인 · 수정 ' + check.total + '건 중 ' + check.applied + '건 반영 · 표 ' + check.tables + '개와 본문 대조 완료' + (warning ? ' (일부 반영)' : '') });
          return {
            name: `${base}_${warning ? '일부반영' : '맞물림수정'}.${kind}`,
            data: out.bytes,
            type: kind === 'hwpx' ? 'application/hwp+zip' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          };
        }
      } catch {
        setSaveCheck(undefined);
        if (!window.confirm('수정본을 만들거나 원문과 대조하지 못해 파일 저장을 중단했어요. 화면의 수정 내용은 남아 있어요. 대신 점검 목록을 TXT로 받을까요?')) return null;
      }
    }
    return { name: `${base}_${edits.length ? '수정목록' : '점검목록'}.txt`, data: summaryText(sameFile), type: 'text/plain;charset=utf-8' };
  };

  const onDownload = async () => {
    if (!review) return;
    const o = await buildOutput(review);
    if (!o) return;
    download(o.name, o.data, o.type);
  };

  /** 휴대폰: 공유 창으로 고친 파일 보내기 (카카오톡·메일 등). 공유를 못 하면 내려받기 */
  const onShareFile = async (): Promise<'shared' | 'downloaded' | 'cancelled'> => {
    if (!review) return 'cancelled';
    const o = await buildOutput(review);
    if (!o) return 'cancelled';
    const file = new File([o.data], o.name, { type: o.type.includes('hwp') ? 'application/octet-stream' : o.type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: o.name });
        return 'shared';
      } catch {
        return 'cancelled';
      }
    }
    download(o.name, o.data, o.type);
    return 'downloaded';
  };

  /** 점검 결과를 글로 보내기 (서버 없이, 공유 창이나 복사) */
  const onShareText = async (): Promise<'shared' | 'copied' | 'cancelled'> => {
    if (!review) return 'cancelled';
    const text = summaryText(reviews.filter((x) => x.source.id === review.source.id));
    if (navigator.share) {
      try {
        await navigator.share({ title: '맞물림 점검 결과', text });
        return 'shared';
      } catch {
        return 'cancelled';
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      return 'cancelled';
    }
  };

  const enabled: Record<Step, boolean> = {
    upload: true,
    overview: multi,
    review: !!review,
    map: !!review,
    report: !!review,
    compare: true,
  };
  enabledRef.current = enabled;
  const narrow = useNarrow();
  /** 휴대폰에서 '문서 전체 보기'를 고르면 기존 표 화면으로 */
  // 기본 경로에서는 표와 단계 번호를 보여 주고, 포스터 QR로 들어오면 휴대폰 카드부터 연다.
  const [whole, setWhole] = useState(true);
  const [compareCode, setCompareCode] = useState<string | undefined>();
  useEffect(() => setWhole(!fromPoster || multi), [current, fromPoster, multi]);
  const focus = step === 'review' && !!review && narrow && !whole;
  const isDemo = sampleSession && review && reviews.every((r) => r.source.id === sampleSession.id);
  const restartSample = () => {
    if (!isDemo || !sampleSession || !review || busy) return;
    const changed = reviews.some((r) => r.edits.length || r.input.links.length || Object.keys(r.memos).length);
    if (changed && !window.confirm('예시에서 수정한 내용과 메모를 지우고 처음부터 다시 체험할까요?')) return;
    // 편집은 사본에만 적용되므로 처음 읽은 예시를 그대로 재사용할 수 있다.
    const source = { ...review.source, id: `f${++seq}` };
    const fresh = reviewsFor(source);
    setSampleSession({ ...sampleSession, id: source.id });
    setReviews(fresh);
    setCurrent(fresh[0].id);
    setOrder(orderOf(fresh));
    setView(sampleSession.view);
    setCalendarMin(5);
    setWhole(!fromPoster || multi);
    setAppendNext(false);
    setReportAll(false);
    setNotice(null);
    setError(undefined);
    setCompareCode(undefined);
    setStep(fresh.length > 1 ? 'overview' : 'review', true);
  };
  const openCompare = (code?: string) => {
    setCompareCode(code);
    setStep('compare');
  };

  return (
    <div className="flex h-full flex-col narrow:h-auto narrow:min-h-full print:block print:h-auto">
      <div className={`print:hidden ${focus ? 'hidden' : ''}`}>
        <Header
          step={step}
          enabled={enabled}
          onStep={(s) => {
            if (s === 'report') setReportAll(false);
            if (s === 'upload') setAppendNext(false);
            setStep(s);
          }}
        />
      </div>
      {isDemo && step !== 'upload' && step !== 'compare' && !focus && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-line bg-brand-blue-50 px-4 py-2 text-help text-ink-2 print:hidden">
          <span className="whitespace-nowrap">{fromPoster ? '팀이 만든 예시 계획서예요' : '예시 계획서'}</span>
          <button type="button" className="whitespace-nowrap font-bold text-brand-blue hover:underline" onClick={restartSample}>
            다시 체험
          </button>
          <button
            type="button"
            className="whitespace-nowrap font-bold text-brand-blue hover:underline"
            onClick={() => {
              setAppendNext(false);
              setStep('upload');
            }}
          >
            내 파일 올리기
          </button>
          {fromPoster && <button type="button" aria-label="예시 안내 접기" className="px-1 text-ink-3 hover:text-ink" onClick={() => setFromPoster(false)}>
            ✕
          </button>}
        </div>
      )}
      <main className="flex min-h-0 flex-1 flex-col print:block">
        {step === 'review' && saveCheck && saveCheck.review === review && (
          <div role="status" className="flex items-center justify-center gap-3 bg-brand-blue-50 px-4 py-1.5 text-help text-brand-navy print:hidden">
            {saveCheck.message}
            <button type="button" aria-label="수정본 재확인 안내 닫기" className="p-1" onClick={() => setSaveCheck(undefined)}>✕</button>
          </div>
        )}
        <Suspense fallback={<Opening />}>
        {step === 'upload' &&
          (opening ? <Opening /> : <Home busy={busy} error={error} onFiles={onFiles} onSample={onSample} recent={recent} appending={appendNext && reviews.length > 0} onCompare={() => openCompare()} />)}
        {step === 'overview' && (
          <Overview
            reviews={reviews}
            calendarMin={calendarMin}
            onCalendarMinChange={setCalendarMin}
            onOpen={(id) => {
              setCurrent(id);
              setStep('review');
            }}
            onReport={() => {
              setReportAll(true);
              setStep('report');
            }}
            onAdd={() => {
              setAppendNext(true);
              setStep('upload');
            }}
            order={order}
            stats={stats}
            notice={notice}
            onDismissNotice={() => setNotice(null)}
            view={view}
            onView={setView}
            onDownloadText={(name, data) => download(name, data, 'text/csv;charset=utf-8')}
          />
        )}
        {focus && review && (
          <Focus
            key={review.id}
            review={review}
            fromPoster={fromPoster}
            onRestart={isDemo ? restartSample : undefined}
            onQuickFix={onQuickFix}
            onWhole={() => setWhole(true)}
            onUpload={() => {
              setAppendNext(false);
              setStep('upload');
            }}
            onBack={multi ? () => setStep('overview') : undefined}
            onCompare={openCompare}
            onShareFile={onShareFile}
            onShareText={onShareText}
          />
        )}
        {step === 'compare' && (
          <Compare
            key={compareCode ?? 'all'}
            initialCode={compareCode}
            initialSubject={review?.ex.context?.subject}
            onBack={() => (window.history.length > 1 ? window.history.back() : setStep('upload'))}
          />
        )}
        {step === 'review' && review && !focus && (
          <ReviewScreen
            key={review.id + JSON.stringify(review.overrides)}
            review={review}
            onUpdate={update}
            onQuickFix={onQuickFix}
            onEditCell={onEditCell}
            onMemo={onMemo}
            onMap={() => setStep('map')}
            onReport={() => {
              setReportAll(false);
              setStep('report');
            }}
            onDownload={onDownload}
            fileEdited={reviews.some((r) => r.source.id === review.source.id && r.edits.length > 0)}
            onBack={multi ? () => setStep('overview') : narrow ? () => setWhole(false) : undefined}
            backLabel={multi ? undefined : '한 장씩 보기'}
            onCompare={openCompare}
          />
        )}
        {step === 'map' && review && <AlignmentMap input={review.input} onToggle={onToggleLink} onResults={() => setStep('review')} lastLinked={null} />}
        {step === 'report' && review && <Report reviews={reportAll ? orderReviews(reviews, order) : [review]} cover={reportAll} calendarMin={calendarMin} onBack={() => setStep(reportAll ? 'overview' : 'review')} />}
        </Suspense>
      </main>
    </div>
  );
}
