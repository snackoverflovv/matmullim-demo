import { useRef, useState } from 'react';
import type { Overrides } from '../domain/adjustments';
import { SUBJECTS } from '../domain/standards';
import { canUndo, editGroups, recheck, sectionLabel, undoEdits, type Review } from '../domain/workspace';

const regions = '경기 서울 인천 강원 대전 세종 충남 충북 광주 전북 전남 대구 경북 부산 울산 경남 제주'.split(' ');
const action = 'rounded px-1 py-0.5 font-bold text-brand-blue underline underline-offset-4 hover:bg-brand-blue-50';
const field = 'mt-1.5 block w-full rounded-lg border border-line bg-paper px-3 py-2 font-normal text-ink';
const modal = 'm-auto max-h-[88dvh] w-[min(94vw,550px)] overflow-y-auto rounded-xl bg-paper p-6 text-left text-help text-ink shadow-card backdrop:bg-black/40';
const primary = 'rounded-lg bg-brand-blue px-4 py-2 font-bold text-white';

export function ReviewTools({ review: r, update }: { review: Review; update: (r: Review) => void }) {
  const settings = useRef<HTMLDialogElement>(null);
  const history = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Overrides>({});
  const groups = [...editGroups(r)].reverse();
  const ctx = r.ex.context;
  const select = (key: keyof Overrides, title: string, options: (string | number)[], unit = '') => (
    <label className="font-bold">{title}
      <select className={field} value={values[key] ?? ''} onChange={e => {
        const v = e.target.value;
        setValues({ ...values, [key]: v ? (key === 'semester' || key === 'grade' ? Number(v) : v) : undefined });
      }}>
        <option value="">자동 판별</option>
        {options.map(v => <option key={v} value={v}>{v}{unit}</option>)}
      </select>
    </label>
  );
  function undo(id: number | 'all') {
    if (id === 'all' && !window.confirm('이 교과의 칸 수정을 모두 취소할까요? 다른 교과와 직접 지정한 기준은 유지돼요.')) return;
    const next = undoEdits(r, id);
    if (!next.edits.length) history.current?.close();
    update(next);
  }
  return <>
    <button type="button" className={action} onClick={() => { setValues(r.overrides ?? {}); settings.current?.showModal(); }}>
      {r.overrides ? '점검 기준 변경 (직접 지정)' : '점검 기준 변경'}
    </button>
    {!!groups.length && <button type="button" className={action} onClick={() => history.current?.showModal()}>수정 내역 {groups.length} · 되돌리기</button>}
    <dialog ref={settings} className={modal} aria-label="점검 기준 변경">
      <form onSubmit={e => {
        e.preventDefault();
        const o = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
        settings.current?.close();
        update(recheck(r, Object.keys(o).length ? o : undefined));
      }}>
        <h2 className="text-key font-extrabold">점검 기준 변경</h2>
        <p className="mt-2 font-bold">{[sectionLabel(r), ctx?.year && ctx.year + '학년도', ctx?.semester && ctx.semester + '학기', ctx?.region].filter(Boolean).join(' · ')}</p>
        <p className="mt-2 leading-relaxed text-ink-2">지금 보고 있는 교과 구간만 다시 점검해요. 원본 파일의 글자와 다른 교과는 바뀌지 않아요.</p>
        <div className="my-5 grid grid-cols-2 gap-4">
          <label className="font-bold">학년도
            <input type="number" min="2015" max="2099" placeholder="자동 판별" className={field} value={values.year ?? ''}
              onChange={e => setValues({ ...values, year: e.target.value ? Number(e.target.value) : undefined })} />
          </label>
          {select('semester', '학기', [1, 2], '학기')}
          {select('grade', '학년', [1, 2, 3], '학년')}
          {select('subject', '교과', SUBJECTS)}
          {select('curriculum', '교육과정', ['2015', '2022'], ' 개정')}
          {select('region', '지역', regions)}
        </div>
        <p className="leading-relaxed text-ink-2">여러 학년이 섞였다면 학년·교육과정은 자동 판별로 두세요. 직접 고르면 이 구간의 모든 표에 같은 기준을 적용해요. 지역 지침은 2026학년도 경기 중학교만 지원해요.</p>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          <button type="button" className={action + ' mr-auto'} onClick={() => setValues({})}>모두 자동으로</button>
          <button type="button" onClick={() => settings.current?.close()}>취소</button>
          <button type="submit" className={primary}>다시 점검</button>
        </div>
      </form>
    </dialog>
    <dialog ref={history} className={modal} aria-label="수정 내역">
      <h2 className="text-key font-extrabold">수정 내역 · {sectionLabel(r)}</h2>
      <p className="mb-2 mt-1 text-ink-2">최근 수정부터 표시해요. 되돌리면 이 교과를 다시 점검해요.</p>
      {groups.map(([id, items], i) => (
        <div key={id} className="border-b border-line py-3">
          {items.map((e, j) => <div key={j} className="mb-2 break-all">
            <p className="font-bold">표 {e.table + 1} · {e.row + 1}행 {e.col + 1}열</p>
            <del className="whitespace-pre-wrap text-ink-2">{e.from || '(빈칸)'}</del> → <ins className="whitespace-pre-wrap font-bold text-brand-navy no-underline">{e.to || '(빈칸)'}</ins>
          </div>)}
          {canUndo(r, id) ? <button type="button" className={action} onClick={() => undo(id)}>{i ? '이 수정만 취소' : '직전 수정 취소'}</button>
            : <p className="text-ink-3">같은 칸의 최근 수정을 먼저 취소해 주세요.</p>}
        </div>
      ))}
      <div className="mt-4 flex items-center justify-between">
        <button type="button" className={action} onClick={() => undo('all')}>이 교과 수정 전체 취소</button>
        <button type="button" className={primary} onClick={() => history.current?.close()}>닫기</button>
      </div>
    </dialog>
  </>;
}
