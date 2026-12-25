import type { ParsedDocument } from './types';
import type { Review } from './workspace';
import { packForContext } from './rulepacks';
import { gradingMessage, type GradingMode } from './grading';

export function gradingMode(r: Review): GradingMode {
  return r.ex.context?.gradingMode ?? (r.ex.context?.freeSemester || r.input?.examEssay?.freeSemester ? 'free' : 'standard');
}

export const gradingNote = (r: Review): string => gradingMessage(gradingMode(r));

// PDF 한 쪽이 비어 있어도 파서는 표 하나를 반환한다. 실제 글자가 있는지 따로 확인한다.
export const hasPdfText = (doc: ParsedDocument) =>
  doc.tables.some((t) => t.rows.some((row) => row.some((cell) => /[^\s\u200b\ufeff]/u.test(cell))));

export const unreadablePdfMessage =
  'PDF에서 글자를 읽지 못했어요. 글자를 선택할 수 있는 PDF나 원본 HWPX 파일로 다시 시도해 주세요.';

/** 규칙의 판정은 유지하고, 실제 점검을 수행한 범위만 화면과 출력에 표시한다. */
export function reviewCoverage(r: Review): 'none' | 'partial' | 'full' {
  if (!r.result.passed.length && !r.result.cards.some((c) => c.severity !== 'yellow')) return 'none';
  if (gradingMode(r) !== 'standard' || r.source.kind === 'pdf' || !r.ex.plan.length || !packForContext(r.ex.context)
    || r.ex.context?.scopeWarnings?.length || r.result.pending?.length) return 'partial';
  return 'full';
}

export function coverageText(r: Review): string {
  const coverage = reviewCoverage(r);
  if (coverage === 'full') return '';
  const ctx = r.ex.context;
  const notes = [...(ctx?.scopeWarnings ?? [])];
  const grading = gradingNote(r);
  if (grading) notes.unshift(grading);
  if (ctx?.schoolLevel && ctx.schoolLevel !== '중학교') {
    notes.push(`${ctx.schoolLevel} 문서에는 중학교 성취기준과 지역 지침을 적용하지 않았어요.`);
  } else if (ctx?.region && ctx.region !== '경기') {
    notes.push(`${ctx.region} 지역 문서에는 경기도교육청 지침을 적용하지 않았어요.`);
  } else if (!packForContext(ctx)) {
    notes.push(ctx?.year === undefined ? '학년도를 찾지 못해 경기 2026 지침은 적용하지 않았어요.' : `${ctx.year}학년도 지역 지침은 지원하지 않아요.`);
  }
  if (coverage === 'none') {
    if (r.source.kind === 'pdf' && !hasPdfText(r.doc)) notes.unshift(unreadablePdfMessage);
    else if (ctx?.schoolLevel && ctx.schoolLevel !== '중학교') notes.push('중학교 평가계획서를 올려 주세요.');
    else if (!grading && !r.result.pending?.length) notes.push('점검할 항목을 찾지 못했어요. 평가 요약표나 성취기준이 들어 있는 원본 계획서를 올려 주세요.');
  } else if (r.source.kind === 'pdf') {
    notes.push('PDF에서 읽은 글자만 대조했어요. 표의 점수와 반영비율을 확인하려면 원본 문서를 올려 주세요.');
  } else if (!grading && !r.ex.plan.length) {
    notes.push('평가 요약표를 읽지 못해 만점과 반영비율은 점검하지 못했어요.');
  }
  if (r.result.pending?.length) notes.push('확인 필요 · ' + r.result.pending.join(' '));
  return notes.join(' ');
}
