import type { PatchResult } from './hwpx-patch';
import { PATCHABLE, type Review } from './workspace';

// 한 파일에 여러 교과가 있으면 다른 교과에서 수정한 칸도 함께 저장한다.
export function downloadLabel(r: Review, fileEdited: boolean): string {
  if (!fileEdited) return '점검 목록 받기';
  return PATCHABLE.includes(r.source.kind) ? '수정본 다운로드' : '수정 목록 받기';
}

export function exportWarning(result: Pick<PatchResult, 'applied' | 'skipped'>): string {
  const { applied, skipped } = result;
  if (!skipped.length) return '';
  const rows = skipped.slice(0, 5).map(({ edit, reason }) =>
    `표 ${edit.table + 1} · ${edit.row + 1}행 ${edit.col + 1}열 — ${reason}`,
  );
  if (skipped.length > rows.length) rows.push(`외 ${skipped.length - rows.length}건`);
  return [
    `수정 ${applied.length + skipped.length}건 중 ${skipped.length}건을 파일에 반영하지 못했어요.`,
    ...rows,
    '화면의 수정 내용은 그대로 남아 있어요.',
    applied.length ? '반영된 내용만 담긴 파일로 계속할까요?' : '수정본 대신 점검 목록을 TXT로 받을까요?',
  ].join('\n');
}
