import { useEffect, useRef, useState } from 'react';
import { STANDARD_COUNT } from '../domain/standards';
import { RULE_PACKS } from '../domain/rulepacks';
import { Icon } from '../ui/primitives';

export type SampleEntry = { file: string; title: string; desc: string };

type Props = {
  busy: string | null;
  error?: string;
  onFiles: (files: File[]) => void;
  onSample: (s: SampleEntry) => void;
  recent: { name: string; at: Date; red: number; orange: number; sections: number }[];
  /** 전체 현황에 더해 올리는 중 */
  appending?: boolean;
  onCompare: () => void;
};

export default function Home({ busy, error, onFiles, onSample, recent, appending, onCompare }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [samples, setSamples] = useState<SampleEntry[]>([]);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}samples/v2/index.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setSamples)
      .catch(() => setSamples([]));
  }, []);

  const total = STANDARD_COUNT['2015'] + STANDARD_COUNT['2022'];
  const drop = (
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
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const fs = Array.from(e.dataTransfer.files);
        if (fs.length) onFiles(fs);
      }}
      className={`flex min-h-[200px] cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed px-6 py-8 text-center transition-colors narrow:min-h-0 narrow:rounded-2xl narrow:py-6 ${
        over ? 'border-brand-navy bg-brand-blue-50' : 'border-[#c5ccd4] bg-paper hover:border-brand-navy'
      }`}
    >
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-navy text-white narrow:h-11 narrow:w-11 narrow:rounded-xl">{Icon.upload('h-7 w-7 narrow:h-5 narrow:w-5')}</span>
      {busy ? (
        <span className="text-key font-bold text-brand-navy">{busy} 읽는 중…</span>
      ) : (
        <>
          <span className="text-[19px] font-bold text-ink narrow:text-[17px]">
            <span className="narrow:hidden">계획서 파일을 끌어 놓거나 눌러서 고르세요</span>
            <span className="hidden narrow:inline">눌러서 계획서 파일을 고르세요</span>
          </span>
          <span className="text-[14px] leading-[22px] text-ink-2">한글(HWP·HWPX), Word, Excel, PDF · 여러 파일과 전 교과 합본도 한 번에</span>
        </>
      )}
    </div>
  );

  return (
    <div className="flex-1 bg-paper">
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

      <div className="mx-auto w-[calc(100%-48px)] max-w-page pb-16 pt-14 narrow:w-[calc(100%-40px)] narrow:pb-12 narrow:pt-8">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,520px)] items-center gap-14 narrow:grid-cols-1 narrow:gap-8">
          <div>
            <h1 className="text-[44px] font-bold leading-[1.28] tracking-[-0.035em] text-ink narrow:text-[28px] narrow:leading-[1.36]">
              {appending ? (
                '파일을 더 올리세요'
              ) : (
                <>
                  평가계획서, 내기 전에
                  <br />
                  틀린 곳을 찾아 고칩니다
                </>
              )}
            </h1>
            <p className="mt-5 max-w-[34rem] text-[18px] leading-[1.7] text-ink-2 narrow:mt-3 narrow:text-[16px]">
              {appending
                ? '새로 올린 파일은 지금 전체 현황에 더해져요.'
                : `중학교 교수·학습 및 평가 운영 계획서를 교육부 고시 성취기준 ${total.toLocaleString()}개, 경기 2026 학업성적관리 지침과 맞대어 봅니다. 짚은 곳마다 근거 문장과 쪽수를 보여 주고, 누르면 그 칸을 고칩니다.`}
            </p>
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="mt-6 hidden h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-navy text-[17px] font-bold text-white narrow:flex"
            >
              {Icon.upload('h-5 w-5')} 내 계획서 파일 고르기
            </button>
            {!appending && (
              <dl className="mt-8 grid grid-cols-3 gap-6 border-t border-line pt-6 narrow:mt-6 narrow:grid-cols-1 narrow:gap-0 narrow:pt-1">
                <div className="narrow:flex narrow:flex-wrap narrow:items-baseline narrow:gap-x-2 narrow:border-b narrow:border-line narrow:py-3">
                  <dt className="text-[13px] font-medium text-ink-2 narrow:basis-full">경기 중학교 공개 계획서</dt>
                  <dd className="mt-1 text-[22px] font-bold tabular-nums tracking-[-0.02em] text-ink narrow:text-[18px]">
                    911개 중 <span className="text-sev-red">105개</span>
                  </dd>
                  <dd className="text-[13px] text-ink-2">
                    확인된 오류가 있었어요 ·{' '}
                    <a href="https://github.com/jkzk1397/matmullim-demo/blob/main/docs/verification.md" target="_blank" rel="noreferrer" className="underline underline-offset-2">
                      검증 기록
                    </a>
                  </dd>
                </div>
                <div className="narrow:flex narrow:flex-wrap narrow:items-baseline narrow:gap-x-2 narrow:border-b narrow:border-line narrow:py-3">
                  <dt className="text-[13px] font-medium text-ink-2 narrow:basis-full">처리 위치</dt>
                  <dd className="mt-1 text-[22px] font-bold tracking-[-0.02em] text-ink narrow:text-[18px]">내 브라우저</dd>
                  <dd className="text-[13px] text-ink-2">파일을 서버로 보내지 않아요</dd>
                </div>
                <div className="narrow:flex narrow:flex-wrap narrow:items-baseline narrow:gap-x-2 narrow:border-b narrow:border-line narrow:py-3">
                  <dt className="text-[13px] font-medium text-ink-2 narrow:basis-full">판정 방식</dt>
                  <dd className="mt-1 text-[22px] font-bold tracking-[-0.02em] text-ink narrow:text-[18px]">원문 대조</dd>
                  <dd className="text-[13px] text-ink-2">같은 문서면 늘 같은 결과</dd>
                </div>
              </dl>
            )}
          </div>
          <HeroFigure />
        </div>
        <div className="mt-10 narrow:hidden">{drop}</div>

        {error && <div className="mt-6 whitespace-pre-line rounded-2xl bg-[#fdecec] px-5 py-4 text-body font-bold text-sev-red narrow:px-4">{error}</div>}

        <section className="mt-14 narrow:mt-10">
          <div className="flex items-end justify-between gap-4 narrow:flex-col narrow:items-start narrow:gap-1">
            <h2 className="text-[22px] font-bold tracking-[-0.02em] text-ink narrow:text-[19px]">예시 계획서로 먼저 해 보기</h2>
            <p className="text-[14px] text-ink-2">공개 계획서에서 실제로 나온 오류 유형을 넣어 팀이 만든 가상 문서예요</p>
          </div>
          <ul className="mt-4 grid grid-cols-3 gap-4 narrow:grid-cols-1 narrow:gap-3">
            {samples.map((s) => (
              <li key={s.file}>
                <button
                  type="button"
                  onClick={() => onSample(s)}
                  className="flex h-full w-full flex-col items-start rounded-2xl bg-canvas p-5 text-left transition-colors hover:bg-line narrow:p-4"
                >
                  <span className="text-[17px] font-bold text-ink">{s.title}</span>
                  <span className="mt-1.5 line-clamp-3 text-[14px] leading-[22px] text-ink-2">{s.desc}</span>
                  <span className="mt-auto flex items-center gap-1 pt-4 text-[15px] font-bold text-brand-navy">
                    점검해 보기 {Icon.arrow('h-4 w-4')}
                  </span>
                </button>
              </li>
            ))}
            {!samples.length && <li className="text-help text-ink-2">예시 문서를 불러오는 중…</li>}
          </ul>
        </section>

        <button
          type="button"
          onClick={onCompare}
          className="mt-10 flex w-full items-center justify-between gap-4 rounded-2xl border border-line px-6 py-5 text-left transition-colors hover:bg-canvas narrow:mt-8 narrow:px-5 narrow:py-4"
        >
          <span>
            <span className="block text-[17px] font-bold text-ink">파일 없이 성취기준 찾아보기</span>
            <span className="mt-1 block text-[14px] leading-[22px] text-ink-2">코드나 낱말로 2015·2022 개정 문장을 나란히 보고, 달라진 곳을 표시해요</span>
          </span>
          <span className="shrink-0 text-brand-navy">{Icon.arrow('h-5 w-5')}</span>
        </button>

        <section className="mt-14 border-t border-line pt-10 narrow:mt-10 narrow:pt-8">
          <h2 className="text-[22px] font-bold tracking-[-0.02em] text-ink narrow:text-[19px]">무엇을 짚나요</h2>
          <ul className="mt-5 grid grid-cols-4 gap-8 narrow:grid-cols-1 narrow:gap-5">
            {CHECKS.map((c) => (
              <li key={c.t}>
                <h3 className="text-[16px] font-bold text-ink">{c.t}</h3>
                <p className="mt-1.5 text-[14px] leading-[22px] text-ink-2">{c.d}</p>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-[13px] text-ink-2">
            중학교 24개 교과 · 2015·2022 개정 성취기준 {total.toLocaleString()}개 · {RULE_PACKS.map((p) => p.name).join(', ')} 지침
          </p>
        </section>

        {recent.length > 0 && (
          <section className="mt-10">
            <h2 className="text-[17px] font-bold text-ink">최근 점검</h2>
            <ul className="mt-2">
              {recent.slice(0, 4).map((r, i) => (
                <li key={i} className="flex items-center justify-between gap-3 border-b border-line py-2.5 text-[14px]">
                  <span className="truncate text-ink-2">{r.name}</span>
                  <span className="shrink-0 font-bold">{r.red ? <span className="text-sev-red">오류 {r.red}</span> : <span className="text-brand-green">오류 없음</span>}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

const CHECKS = [
  { t: '성취기준 코드와 문장', d: '없는 코드, 한 글자 오타, 학년에 맞지 않는 교육과정 문장을 고시 원문과 대조해 찾아요.' },
  { t: '만점과 반영비율', d: '요약표와 세부기준의 만점이 같은지, 반영비율 합계가 100%인지 문서 안에서 맞춰 봐요.' },
  { t: '학업성적관리 지침', d: '논술형 30% 이상, 결시자 처리기준, AI 활용 수행평가 기본 원칙, 정기시험 횟수를 지침 문장과 함께 보여 줘요.' },
  { t: '채점기준 표현', d: '과제 수행률(%), 분량, 제출 여부처럼 지침이 지양하는 채점기준 표현을 짚어요.' },
];

/** 첫 화면 그림: 맞물림이 하는 일을 한 장면으로 (예시 계획서의 첫 지적, 점검 화면과 같은 교정지 모양) */
function HeroFigure() {
  const del = 'text-sev-red line-through decoration-sev-red/70 decoration-[1.5px]';
  const ins = 'rounded-[3px] bg-[#dcf3e5] px-[3px] text-[#0b5c33] no-underline [box-decoration-break:clone]';
  return (
    <figure aria-label="예시: 2학년 계획서에 남은 2015 개정 문장을 2022 개정 원문으로 고치는 장면" className="rounded-[28px] bg-canvas p-7 narrow:rounded-2xl narrow:p-4">
      <figcaption className="px-1 text-[13px] font-semibold">
        <span className="text-sev-red">● 확인된 오류</span> <span className="font-medium text-ink-3">· 2학년 정보 · 8월 3주 성취기준</span>
        <span className="mt-1.5 block text-[19px] font-bold leading-[1.45] tracking-[-0.02em] text-ink narrow:text-[17px]">2학년 계획서에 2015 개정 문장이 남아 있어요</span>
      </figcaption>
      <div className="mt-4 rounded-2xl border border-line bg-paper px-5 pb-4 pt-4">
        <p className="mb-2 text-[12px] font-medium text-ink-2">내 문서</p>
        <p className="font-serif text-[17px] leading-[1.9] text-ink narrow:text-[16px]">
          [9정02-01] <ins className={ins}>실생활의 데이터가</ins> 디지털 <del className={del}>정보의 속성과 특징을 이해하고 현실 세계에서 여러 가지 다른</del> 형태로{' '}
          <del className={del}>표현되고 있는 자료와 정보를</del> <ins className={ins}>변환되어 활용되는 긍정적 가치를 탐색하고, 다양한 데이터를</ins> 디지털 형태로 표현한다.
        </p>
      </div>
      <p className="mt-3 px-1 text-[13px] text-ink-2">근거 · 교육부 고시 제2022-33호 중학교 정보 성취기준</p>
    </figure>
  );
}
