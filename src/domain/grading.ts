import type { DocContext } from './context';
import type { Assessment, ParsedDocument } from './types';

export type GradingMode = NonNullable<DocContext['gradingMode']>;
const compact = (s = '') => s.replace(/\s+/g, '');

/** 제목에 적힌 자유학기만 채택한다. 지침을 인용한 '자유학기 제외' 등은 근거가 아니다. */
export function freeSemesterTitle(s: string): boolean {
  const text = compact(s);
  return /자유학[기년]/.test(text)
    && !/자유학[기년]제?(?:를|는|이|가|에)?(?:제외|아님|아닌|미운영|비대상|해당없|운영하지|의취지)/.test(text);
}

/** 평가 요약표를 못 읽었다는 사실만으로 자유학기나 성적 미산출을 추정하지 않는다.
 * 본문·이수표는 현재 교과에 해당하는 구간만 읽는다. */
export function detectGradingMode(doc: ParsedDocument, [from, to]: [number, number], ctx: DocContext, plan: Assessment[], title = ''): GradingMode {
  const whole = from === 0 && to === doc.tables.length;
  const titles = [title, ctx.title ?? '', ...(whole ? [doc.title, doc.fileName] : [])];
  if (titles.some(freeSemesterTitle)) return 'free';
  // 수치가 이미 있으면 교과명이나 서술형 평가 방침만 보고 수치 점검을 제외하지 않는다.
  if (plan.length) return 'standard';
  const tables = doc.tables.slice(from, to);
  const lines = [
    ...titles,
    ...tables.flatMap((t) => [t.title, ...t.rows.map((r) => r.join(' '))]),
    ...(doc.paragraphs ?? []).filter((p) => p.before >= from && (p.before < to || to === doc.tables.length)).map((p) => p.text),
  ].map(compact);
  if (lines.some((s) => /(?:이번학기|본학기|해당학기|[12]학기)(?:는|를)?자유학기제?로운영(?:한다|함|됩니다)/.test(s))) return 'free';
  const passTable = tables.some((t) => {
    const rows = t.rows.map((r) => compact(r.join('')));
    return rows.some((s) => /이수여부|성취도/.test(s)) && rows.some((s) => /^이수P$/.test(s));
  });
  if (passTable || lines.some((s) => /(?:이수여부|성취도)(?:는|를|에)?[“‘"']?P[”’"']?(?:로|으로|만|\/F)|^P\(이수\)|(?:성적|원점수|성취도)(?:을|를|은|는)?(?:미산출|산출하지않(?:는|음|습니다|고|는다))/.test(s))) return 'pass-fail';
  const noScores = tables.some((t) => t.rows.some((r) => /^(?:평가)?(?:종류|유형)$/.test(compact(r[0] ?? '')) && r.some((c) => /수행평가/.test(compact(c))))
    && t.rows.some((r) => /반영비율|평가시기/.test(compact(r[0] ?? ''))) && !t.rows.some((r) => /만점/.test(compact(r[0] ?? ''))));
  const career = [...titles, ctx.subject ?? ''].some((s) => /진로와(?:직업|공동체)/.test(compact(s)));
  if (noScores || career || lines.some((s) => /자유학기제?의취지|성적에반영하지않/.test(s))) return 'unknown';
  return 'standard';
}

export function gradingMessage(mode: GradingMode): string {
  switch (mode) {
    case 'free': return '자유학기 · 만점과 반영비율 등 성적 산출 기준은 해당 없음으로 구분했어요.';
    case 'pass-fail': return '이수 여부 평가 또는 성적 미산출 · 만점·반영비율 점검은 해당 없음으로 구분했어요.';
    case 'unknown': return '성적 산출 방식 확인 필요 · 만점과 반영비율을 읽지 못했어요. 자유학기나 이수 여부 평가인지 원본에서 확인하세요.';
    case 'standard': return '';
  }
}
