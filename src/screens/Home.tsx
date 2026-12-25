import { useEffect, useRef, useState } from 'react';
import { CURRICULUM_NOTICES, STANDARD_COUNT, SUBJECTS } from '../domain/standards';
import { GG_2026_MIDDLE as gg, GG_GUIDE_2026 as guide, RULE_PACKS } from '../domain/rulepacks';
import { Icon } from '../ui/primitives';

export type SampleEntry = { file: string; title: string; desc: string };

type Props = {
  busy: string | null;
  error?: string;
  onFiles: (files: File[]) => void;
  onSample: (s: SampleEntry) => void;
  recent: { name: string; at: Date; red: number; orange: number; sections: number; limited: boolean }[];
  /** 전체 현황에 더해 올리는 중 */
  appending?: boolean;
  onCompare: () => void;
};

export default function Home({ busy, error, onFiles, onSample, recent, appending, onCompare }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [samples, setSamples] = useState<SampleEntry[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    let current = true;
    setFailed(false);
    fetch(import.meta.env.BASE_URL + 'samples/v2/index.json', { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error('예시 목록을 불러오지 못했어요.');
        const data: SampleEntry[] = await r.json();
        if (!Array.isArray(data) || !data.length || data.some((s) => !s?.title || !s.file)) throw new Error('잘못된 예시 목록');
        if (current) setSamples(data);
      })
      .catch(() => { if (current) setFailed(true); })
      .finally(() => window.clearTimeout(timeout));
    return () => { current = false; window.clearTimeout(timeout); controller.abort(); };
  }, [attempt]);

  return (
    <div className="mx-auto flex w-[calc(100%-48px)] max-w-page flex-1 flex-col gap-6 py-8 narrow:w-[calc(100%-32px)] narrow:gap-5 narrow:pb-10 narrow:pt-6">
      <div>
        <h1 className="text-title font-extrabold tracking-[-0.03em] text-ink">교수·학습 및 평가 운영 계획서를 올려 주세요</h1>
        <p className="mt-1 text-body text-ink-3">
          {appending ? '새로 올린 파일은 지금 전체 현황에 더해져요.' : '중학교 성취기준과 문서 안의 숫자를 대조하고, 2026학년도 경기 중학교 지침을 점검해요.'}
          {!appending && <span className="inline-block sm:ml-1">파일은 서버로 보내지 않고 이 브라우저에서 처리해요.</span>}
        </p>
      </div>

      <input
        ref={input}
        type="file"
        multiple
        accept=".hwpx,.hwp,.pdf,.docx,.xlsx,.odt"
        className="hidden"
        onChange={(e) => {
          const fs = Array.from(e.target.files ?? []);
          if (fs.length) onFiles(fs);
          e.target.value = '';
        }}
      />
      <div
        role="button"
        tabIndex={0}
        aria-label="계획서 파일 고르기"
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            input.current?.click();
          }
        }}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const fs = Array.from(e.dataTransfer.files);
          if (fs.length) onFiles(fs);
        }}
        className={`flex h-[230px] cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed transition-colors narrow:h-auto narrow:gap-2.5 narrow:px-4 narrow:py-6 narrow:text-center ${
          over ? 'border-brand-blue bg-brand-blue-50' : 'border-[#c5ced8] bg-paper hover:border-brand-blue'
        }`}
      >
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-blue-50 text-brand-blue narrow:h-12 narrow:w-12">{Icon.upload('h-8 w-8 narrow:h-6 narrow:w-6')}</span>
        {busy ? (
          <span role="status" className="max-w-full break-all px-4 text-key font-bold text-brand-navy">{busy} 읽는 중…</span>
        ) : (
          <>
            <span className="text-key font-extrabold text-ink">
              <span className="narrow:hidden">파일을 끌어 놓거나 눌러서 고르세요</span>
              <span className="hidden narrow:inline">눌러서 계획서 파일을 고르세요</span>
            </span>
            <span className="flex items-center gap-2 text-help text-ink-3 narrow:flex-wrap narrow:justify-center narrow:gap-1">
              {['HWP', 'HWPX', 'PDF', 'Word', 'Excel', 'ODT'].map((f) => (
                <span key={f} className="rounded-md bg-canvas px-2 py-0.5 font-bold text-ink-2 narrow:px-1.5">
                  {f}
                </span>
              ))}
              <span className="narrow:basis-full">여러 파일 · 전 교과 합본도 한 번에</span>
            </span>
            <span className="px-2 text-center text-help text-ink-3">
              수정본 저장은 HWPX·DOCX만 가능해요. PDF는 글자만 읽고 표의 점수와 비율은 점검하지 않아요.
            </span>
          </>
        )}
      </div>
      {error && <div role="alert" className="whitespace-pre-line rounded-xl bg-[#fdecef] px-5 py-3 text-body font-bold text-sev-red narrow:px-4">{error}</div>}
      {/* 휴대폰·태블릿에서만: 내 파일은 PC, 예시는 여기서 */}
      <p className="hidden text-help text-ink-3 touch:block">
        <span className="inline-block">파일은 PC에서 점검하는 게 가장 좋아요.</span> <span className="inline-block">아래 예시 문서는 여기서 바로 해 볼 수 있어요.</span>
      </p>

      <div className="grid grid-cols-[minmax(0,1fr)_360px] gap-6 narrow:grid-cols-1 narrow:gap-5 touch:-mt-1">
        <section className="rounded-xl bg-paper shadow-card">
          <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3 narrow:flex-col narrow:items-start narrow:gap-0.5 narrow:px-4">
            <h2 className="text-body font-bold text-ink">예시 문서</h2>
            <span className="text-help text-ink-3">공개 계획서의 오류 유형을 재현한 가상 문서예요</span>
          </div>
          <ul>
            {samples.map((s) => (
              <li key={s.file} className="flex items-center gap-4 border-b border-line px-5 py-3 last:border-0 narrow:gap-3 narrow:px-4 narrow:py-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-blue-50 text-brand-blue narrow:hidden">{Icon.file()}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-bold text-ink narrow:whitespace-normal narrow:text-balance">{s.title}</div>
                  <div className="break-keep text-help text-ink-3 narrow:mt-0.5">{s.desc}</div>
                </div>
                <button
                  type="button"
                  aria-label={`${s.title} 점검해 보기`}
                  onClick={() => onSample(s)}
                  className="shrink-0 rounded-lg px-4 py-2 text-help font-bold text-ink shadow-[inset_0_0_0_1px_#e3e7ed] hover:bg-canvas narrow:min-h-11 narrow:px-3.5"
                >
                  점검해 보기
                </button>
              </li>
            ))}
            {!samples.length && (
              <li className="px-5 py-4 text-help text-ink-3" role="status">
                {failed ? <>예시 목록을 불러오지 못했어요. <button type="button" className="font-bold text-brand-blue underline" onClick={() => setAttempt((n) => n + 1)}>다시 시도</button></> : "예시 문서를 불러오는 중…"}
              </li>
            )}
          </ul>
        </section>

        <div className="flex flex-col gap-6 narrow:gap-5">
          <section className="rounded-xl bg-paper p-5 shadow-card narrow:px-4">
            <h2 className="mb-3 text-body font-bold text-ink">점검 기준</h2>
            <ul className="space-y-2.5 text-help text-ink-2">
              <li className="flex justify-between gap-3">
                <span>성취기준 DB</span>
                <b className="text-ink">2015·2022 개정 {(STANDARD_COUNT['2015'] + STANDARD_COUNT['2022']).toLocaleString('ko-KR')}개</b>
              </li>
              <li className="flex justify-between gap-3">
                <span>교과</span>
                <b className="text-ink">중학교 {SUBJECTS.length}개 교과</b>
              </li>
              <li className="flex justify-between gap-3">
                <span>적용 지침</span>
                <b className="text-ink">{RULE_PACKS.map((p) => p.name).join(', ')}</b>
              </li>
              <li className="flex justify-between gap-3 border-t border-line pt-2.5">
                <a href="https://github.com/snackoverflovv/matmullim-demo/blob/main/docs/verification.md" target="_blank" rel="noreferrer" className="underline underline-offset-2">
                  검증 기록
                </a>
                <b className="text-ink">기존 검증 911개 문서</b>
              </li>
              <li className="flex justify-between gap-3">
                <a className="underline underline-offset-2" href="https://github.com/snackoverflovv/matmullim-demo/blob/main/docs/recheck.md" target="_blank" rel="noreferrer">이번 재검증</a>
                <b className="text-ink">학교 문서 17개 · 170개 구간</b>
              </li>
            </ul>
            <details className="mt-3 border-t border-line pt-3 text-help leading-relaxed text-ink-2">
              <summary className="cursor-pointer font-bold text-brand-blue">검증 내역과 점검 기준 출처</summary>
              <div className="mt-3 space-y-3 break-keep [&_a]:text-brand-blue [&_a]:underline [&_a]:underline-offset-2">
                <p><b>2026.12.25 · 점검 기능 업데이트</b><br />학년이 섞인 계획서와 시험 미실시 표기를 구분하고, 수정 파일을 저장하기 전에 다시 읽어 대조해요.</p>
                <p>공개 문서 20개 중 17개를 읽었고 암호화된 3개는 제외했어요. 이전 911개와 합산하지 않아요. 시험용으로 바꾼 16개 사례는 모두 예상과 일치했고, HWPX 10개에서 수정한 39곳을 다시 확인했어요.</p>
                <p><b>중학교 성취기준</b><br />교육부 고시 <a href={CURRICULUM_NOTICES['2015']} target="_blank" rel="noreferrer">제2015-74호</a> · <a href={CURRICULUM_NOTICES['2022']} target="_blank" rel="noreferrer">제2022-33호</a><br />대조 자료 반영일 2026.10.26</p>
                <p><a href={gg.url} target="_blank" rel="noreferrer">{gg.source}</a><br />논술형 {gg.essayMin.page} · 수행평가 {gg.perfMin.page} · 결시 {gg.absence.page}</p>
                <p><a href={guide.url} target="_blank" rel="noreferrer">{guide.source}</a><br />평가 시기 {guide.timing.page} · AI 활용 {guide.aiPrinciples.page}<br />지역 기준 파일 수정일 2026.12.20</p>
                <p>표시한 날짜는 앱 반영일이에요. 다른 지역이나 학년도에는 해당 교육청의 지침을 확인해 주세요.</p>
              </div>
            </details>
          </section>
          <button
            type="button"
            onClick={onCompare}
            className="flex w-full items-center justify-between gap-3 rounded-xl bg-paper px-5 py-4 text-left text-body font-bold text-brand-navy shadow-card hover:bg-brand-blue-50 narrow:px-4"
          >
            파일 없이 성취기준 찾아보기 {Icon.arrow()}
          </button>
          {recent.length > 0 && (
            <section className="rounded-xl bg-paper p-5 shadow-card narrow:px-4">
              <h2 className="mb-3 text-body font-bold text-ink">최근 점검</h2>
              <ul className="space-y-2">
                {recent.slice(0, 4).map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 text-help">
                    <span className="truncate text-ink-2">{r.name}</span>
                    <span className="shrink-0 font-bold text-ink-3">
                      {r.red ? <span className="text-sev-red">오류 {r.red}</span>
                        : r.limited ? <span className="text-[#7a5d00]">점검 제한</span>
                        : r.orange ? <span className="text-sev-orange">지침 확인 {r.orange}</span>
                        : <span className="text-brand-green">오류 없음</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
