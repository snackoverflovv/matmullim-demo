import type { SubjectSection } from './context';
import { GG_2026_MIDDLE } from './rulepacks';
import { decimalText } from './weight-conflicts';
import { freeSemesterTitle } from './grading';
import type { Assessment, Card, CellRef, CheckInput, ParsedDocument, PassedCheck } from './types';

type Ratio = { value: number; ref: CellRef; text: string };
export type ExamEssayEvidence = {
  oral: boolean;
  freeSemester: boolean;
  /** 정기시험 열에 대응하는 논술형 반영비율만 수집. 수행평가 열과 학기 합계 열은 제외한다. */
  rows: Record<number, Ratio[]>;
};

const written = (a: Assessment) => /지필|정기/.test(a.method ?? '') && !/수행/.test(a.method ?? '');
const compact = (s: string) => s.replace(/\s+/g, '');

/** 한 교과 구간 안에서만 예외 근거를 찾는다. 다른 교과의 구술 대체 문구는 가져오지 않는다. */
export function readExamEssay(doc: ParsedDocument, section: SubjectSection, plan: Assessment[]): ExamEssayEvidence {
  const { from, to } = section;
  const headings = [section.title, ...(from === 0 ? [doc.title] : [])];
  const text = [
    ...headings,
    ...doc.tables.slice(from, to).flatMap((t) => [t.title, ...t.rows.map((r) => r.join(' '))]),
    ...(doc.paragraphs ?? []).filter((p) => p.before >= from && (p.before < to || to === doc.tables.length)).map((p) => p.text),
  ].join('\n').replace(/[ \t]/g, '');
  const oral = /논술형[^.]{0,60}구술[^.]{0,12}대체|구술[^.]{0,12}논술형[^.]{0,12}대체/.test(text);
  const freeSemester = headings.some(freeSemesterTitle);
  const rows: ExamEssayEvidence['rows'] = {};
  const exams = plan.filter(written);
  for (const table of new Set(exams.map((a) => a.source.table))) {
    const t = doc.tables[table];
    const cols = new Set(exams.filter((a) => a.source.table === table).flatMap((a) => a.examColumns ?? [a.source.col]));
    const row = t.rows.findIndex((r) => /^논술형(?:평가)?(?:반영)?비율(?:\(%\)|%)?$/.test(compact(r[0] ?? '')));
    if (row < 0) continue;
    const ratios = new Map<number, Ratio>();
    let complete = true;
    for (const col of cols) {
      // 선택형·논술형 두 열 위에 걸친 하나의 비율은 왼쪽 칸만 읽는다.
      const span = t.spans.find((s) => s.row === row && s.col <= col && col < s.col + s.colSpan);
      const origin = span?.col ?? col;
      if (span && (span.colSpan > cols.size || Array.from({ length: span.colSpan }, (_, i) => origin + i).some((c) => !cols.has(c)))) {
        complete = false;
        continue;
      }
      const raw = t.rows[row][origin]?.trim() ?? '';
      const m = /^(\d+(?:\.\d+)?)\s*%$/.exec(decimalText(raw));
      if (m && Number(m[1]) <= 100) {
        ratios.set(origin, { value: Number(m[1]), ref: { doc: 'plan', table, row, col: origin }, text: raw });
      } else complete = false;
    }
    // 예: 1차 0%, 2차 공란. 한 칸의 0%를 모든 정기시험에 적용하지 않는다.
    if (complete || [...ratios.values()].some((v) => v.value > 0)) rows[table] = [...ratios.values()];
  }
  return { oral, freeSemester, rows };
}

/** J19. 학기 전체 논술형 비율(J13)과 정기시험 자체의 논술형 포함 여부는 별도 기준이다.
 * 학교별 기준은 입력받지 않으므로 임의의 최저 퍼센트나 회차별 의무를 가정하지 않는다.
 * 호출부가 관할 교육청·학년도·학교급을 먼저 확인한다. */
export function checkExamEssay(input: CheckInput, cards: Card[], passed: PassedCheck[], pending: string[] = []): void {
  const evidence = input.examEssay;
  if (input.format !== 'public' || (input.context?.gradingMode ? input.context.gradingMode !== 'standard' : input.context?.freeSemester || evidence?.freeSemester)) return;
  const writtenTables = new Set(input.plan.filter(written).map((a) => a.source.table));
  let confirmed = 0;
  for (const table of writtenTables) {
    const areas = input.plan.filter((a) => a.source.table === table);
    const total = areas.reduce((sum, a) => sum + (a.weightPercent ?? 0), 0);
    if (areas.some((a) => a.incomplete || a.weightPercent === undefined || a.weightPercent < 0 || a.weightPercent > 100)
      || !Number.isFinite(total) || Math.abs(total - 100) > 1e-9) {
      pending.push('반영비율을 고친 뒤 정기시험 논술형 문항을 다시 확인하세요.');
      continue;
    }
    const exams = areas.filter(written);
    if (!exams.some((a) => a.weightPercent! > 0)) continue; // 수행평가 100%, 정기시험은 빈 서식
    const ratios = evidence?.rows[table] ?? [];
    const parts = exams.filter((a) => /논술형/.test(a.name) && !/선택형/.test(a.name));
    const hasPositive = ratios.some((p) => p.value > 0) || parts.some((a) => a.weightPercent! > 0);
    const zeroInRow = ratios.length > 0 && ratios.every((p) => p.value === 0);
    const zeroInParts = parts.length > 0 && parts.every((a) => a.weightPercent === 0)
      && exams.every((a) => /선택형|논술형/.test(a.name));
    if (!zeroInRow && !zeroInParts) {
      if (hasPositive) confirmed++;
      else pending.push('정기시험 논술형 비율을 읽지 못했어요. 문항 구성을 확인하세요.');
      continue;
    }
    const zero = zeroInRow ? ratios : parts.map((a) => ({
      value: 0, ref: a.refs?.weightPercent ?? a.source, text: input.cells?.(a.refs?.weightPercent ?? a.source) || '0%',
    }));
    const review = hasPositive || evidence?.oral;
    cards.push({
      key: `J19-exam-essay:${table}`, rule: 'J19',
      severity: review ? 'gray' : 'orange',
      strength: review ? '권고' : '의무',
      title: hasPositive ? '정기시험 논술형 비율이 칸마다 다르게 적혀 있어요'
        : evidence?.oral ? '정기시험 논술형 비율이 0%예요. 구술평가 대체 범위를 확인하세요'
        : '정기시험의 논술형 반영비율이 0%예요',
      locations: zero.map((p) => p.ref),
      quote: `정기시험 논술형 — ${zero.map((p) => p.text).join(' · ')}`,
      basis: {
        source: GG_2026_MIDDLE.source, page: '7쪽 Ⅲ.3.나 4)', url: GG_2026_MIDDLE.url, quoted: true,
        text: '경기도 중학교 교육과정 운영의 취지를 고려하여 전학년(자유학기 제외)의 정기시험에서는 학교가 정한 일정 비율 이상의 논술형 문항을 반드시 포함한다.',
      },
      note: '경기도교육청 「2026학년도 중등 학생평가 및 학업성적관리 이해하기」 40쪽 자체점검표 9번. 자유학기는 제외해요.',
      actions: ['fix', 'memo'],
      fix: hasPositive ? '정기시험의 논술형 배점과 반영비율을 대조해 잘못 적은 칸을 고치세요.'
        : evidence?.oral ? '교과협의와 학업성적관리위원회 심의를 거친 구술평가 대체가 이 시험에도 적용되는지 확인하세요.'
        : '학기 전체 논술형 비율과 별개로 학교가 정한 정기시험 논술형 비율을 확인하고 문항 구성에 반영하세요.',
    });
  }
  if (confirmed && confirmed === writtenTables.size)
    passed.push({ rule: 'J19', label: '정기시험 논술형 표기', detail: '정기시험 논술형 배점 확인. 학교별 최소 비율은 별도 확인' });
}
