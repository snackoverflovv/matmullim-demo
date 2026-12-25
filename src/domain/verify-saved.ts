import type { CellEdit, PatchResult } from './hwpx-patch';
import { parseHwpx } from './hwpx';
import { parseDocx } from './office';
import type { ParsedDocument } from './types';

/** 저장 직전 생성된 파일을 독립적으로 읽어 수정한 칸, 그대로여야 할 칸, 표 구조와 문단을 대조한다. */
export async function verifySaved(original: ParsedDocument, kind: 'hwpx' | 'docx', out: PatchResult, requests: CellEdit[]) {
  const pending = new Set(requests);
  for (const e of [...out.applied, ...out.skipped.map(s => s.edit)]) {
    if (!pending.delete(e)) throw new Error('수정 목록 불일치');
  }
  if (pending.size || !out.applied.length) throw new Error('수정 내역 누락');
  const read = kind === 'hwpx' ? parseHwpx : parseDocx;
  const after = await read(out.bytes, original.fileName, original.doc);
  if (after.tables.length !== original.tables.length || after.title !== original.title ||
      JSON.stringify(after.paragraphs) !== JSON.stringify(original.paragraphs)) throw new Error('표 개수 또는 본문 변경');
  const changes = new Map<number, CellEdit[]>();
  for (const e of out.applied) {
    if (!original.tables[e.table]) throw new Error('대상 표 누락');
    if (!changes.has(e.table)) changes.set(e.table, []);
    changes.get(e.table)!.push(e);
  }
  for (const [index, table] of original.tables.entries()) {
    const next = after.tables[index];
    const rows = changes.has(index) ? table.rows.map(r => [...r]) : table.rows;
    for (const { row, col, from, to } of changes.get(index) ?? []) {
      if (!rows[row]?.[col]?.includes(from) || (!from && rows[row][col])) throw new Error('원문 불일치');
      rows[row][col] = rows[row][col].replace(from, () => to);
    }
    if (table.title !== next.title || JSON.stringify(table.spans) !== JSON.stringify(next.spans) ||
        JSON.stringify(rows) !== JSON.stringify(next.rows)) throw new Error('표 ' + (index + 1) + ' 검증 실패');
  }
  return { applied: out.applied.length, total: requests.length, tables: after.tables.length };
}
