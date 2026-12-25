// 2015·2022 개정 성취기준 나란히 보기. 같은 코드라도 두 교육과정의 문장이 다르다는 것을 직접 찾아보게 한다.
import { useMemo, useState } from 'react';
import { CURRICULUM_NOTICES, curriculumLabel, lookupStandard, normCode, standardsFor, SUBJECTS, type StandardEntry } from '../domain/standards';
import { splitLead, wordDiff } from '../ui/diff';

type Props = { initialCode?: string; initialSubject?: string; onBack: () => void };

type Row = { code: string; old?: StandardEntry; now?: StandardEntry };

export default function Compare({ initialCode, initialSubject, onBack }: Props) {
  const first = initialCode ? lookupStandard(initialCode)?.subject : undefined;
  const [subject, setSubject] = useState(first ?? initialSubject ?? '정보');
  const [q, setQ] = useState(initialCode ?? '');
  const [onlyDiff, setOnlyDiff] = useState(true);

  const rows = useMemo(() => {
    const map = new Map<string, Row>();
    for (const e of standardsFor(subject, '2015')) map.set(e.code, { code: e.code, old: e });
    for (const e of standardsFor(subject, '2022')) map.set(e.code, { ...(map.get(e.code) ?? { code: e.code }), now: e });
    const query = q.trim();
    const qc = query.replace(/[[\]\s]/g, '');
    const isCode = /^\d|\d{2}-\d{2}/.test(qc);
    const bare = (c: string) => normCode(c).replace(/[[\]]/g, '');
    return [...map.values()]
      .filter((r) => !query || (isCode ? bare(r.code).includes(qc) : `${r.old?.text ?? ''} ${r.now?.text ?? ''}`.includes(query)))
      .filter((r) => !onlyDiff || !r.old || !r.now || r.old.text !== r.now.text)
      .sort((a, b) => a.code.localeCompare(b.code, 'ko'));
  }, [subject, q, onlyDiff]);

  return (
    <div className="mx-auto w-full max-w-[880px] flex-1 px-6 pb-16 pt-6 narrow:px-5 narrow:pt-4">
      <button type="button" onClick={onBack} className="min-h-11 text-help font-bold text-brand-navy underline underline-offset-4">
        ‹ 돌아가기
      </button>
      <h1 className="mt-2 text-title font-bold tracking-[-0.02em] text-ink narrow:text-key">2015·2022 개정 성취기준 나란히 보기</h1>
      <p className="mt-2 text-body text-ink-2">
        2026학년도 중학교는 1·2학년이 2022 개정, 3학년이 2015 개정을 적용해요. 2027학년도부터는 중학교 전 학년이 2022 개정을 적용해요. 작년 계획서를 고쳐 쓸 때는 같은 코드의 문장도 비교해 보세요.
      </p>

      <div className="mt-6 flex flex-wrap items-end gap-3 border-b border-ink pb-4">
        <label className="flex flex-col gap-1 text-help font-bold text-ink-2">
          교과
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="h-11 min-w-[9rem] border border-ink/25 bg-paper px-2 text-body font-medium text-ink"
          >
            {SUBJECTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-help font-bold text-ink-2">
          코드나 낱말
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="예: 9정02-01, 알고리즘"
            className="h-11 border border-ink/25 bg-paper px-3 text-body font-medium text-ink placeholder:text-ink-3"
          />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-help font-bold text-ink-2">
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} className="h-5 w-5 accent-[#0b2a5b]" />
          문장이 다른 것만
        </label>
      </div>
      <p className="mt-3 text-help tabular-nums text-ink-3">{rows.length}개</p>

      <ol>
        {rows.slice(0, 80).map((r) => (
          <li key={r.code} className="border-b border-line py-5">
            <h2 className="text-body font-bold tabular-nums text-ink">{r.code}</h2>
            <Pair row={r} />
          </li>
        ))}
      </ol>
      {rows.length > 80 && <p className="mt-4 text-help text-ink-3">앞의 80개만 보여요. 코드나 낱말로 좁혀 보세요.</p>}
      <p className="mt-8 text-help text-ink-3">교육부 고시 원문 · <a className="underline" href={CURRICULUM_NOTICES['2015']} target="_blank" rel="noreferrer">제2015-74호</a> · <a className="underline" href={CURRICULUM_NOTICES['2022']} target="_blank" rel="noreferrer">제2022-33호</a> · 쪽수는 교과별 자료에 수록된 경우만 표시해요.</p>
    </div>
  );
}

function Pair({ row }: { row: Row }) {
  const { old, now } = row;
  const d = old && now ? wordDiff(old.text, now.text) : null;
  return (
    <div className="mt-2 grid grid-cols-2 gap-6 narrow:grid-cols-1 narrow:gap-3">
      <div>
        <p className="text-help font-bold text-ink-3">{curriculumLabel('2015')}{old?.page ? ' · ' + old.page + '쪽' : ''}</p>
        <p className="mt-0.5 text-body text-ink-2">
          {!old ? <span className="text-ink-3">이 코드 없음</span> : d ? d.from.map((p, i) => <Bit key={i} text={p.text} on={!p.same} tone="old" />) : old.text}
        </p>
      </div>
      <div>
        <p className="text-help font-bold text-brand-navy">{curriculumLabel('2022')}{now?.page ? ' · ' + now.page + '쪽' : ''}</p>
        <p className="mt-0.5 text-body text-ink">
          {!now ? <span className="text-ink-3">이 코드 없음</span> : d ? d.to.map((p, i) => <Bit key={i} text={p.text} on={!p.same} tone="now" />) : now.text}
        </p>
      </div>
    </div>
  );
}

function Bit({ text, on, tone }: { text: string; on: boolean; tone: 'old' | 'now' }) {
  const [lead, body] = splitLead(text);
  const cls = !on ? '' : tone === 'old' ? 'text-sev-red line-through decoration-sev-red/60' : 'font-bold underline decoration-brand-navy/40 decoration-2 underline-offset-4';
  return (
    <span>
      {lead}
      <span className={cls}>{body}</span>
    </span>
  );
}
