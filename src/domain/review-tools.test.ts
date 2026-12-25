import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { adjustContext } from './adjustments';
import { packForContext } from './rulepacks';
import { parseHwpx } from './hwpx';
import { patchHwpx } from './hwpx-patch';
import { verifySaved } from './verify-saved';
import { canUndo, editCells, editGroups, recheck, reviewsFor, setCellText, undoEdits } from './workspace';
import type { ParsedDocument } from './types';

const ref = { table: 0, row: 0, col: 0, doc: 'plan' as const };
function start() {
  const doc: ParsedDocument = { doc: 'plan', fileName: '정보.hwpx', title: '2026학년도 2학년 1학기 정보과 평가계획',
    tables: [{ title: '원문', rows: [['한글', '영어', '숫자']], spans: [] }] };
  return reviewsFor({ id: '1', name: doc.fileName, kind: 'hwpx', bytes: new ArrayBuffer(0), doc })[0];
}

describe('교과별 기준과 수정 이력', () => {
  it('다른 교과 및 원본을 그대로 두고 적용 기준만 바꾼 뒤 자동 판별로 복귀한다', () => {
    const r = start();
    const edited = setCellText(r, ref, '수정');
    const next = recheck(edited, { grade: 3, year: 2026, region: '서울', subject: '국어', semester: 2 });
    expect(next.ex.context).toMatchObject({ year: 2026, semester: 2, subject: '국어', grades: [3], curriculum: '2015' });
    expect(packForContext(next.ex.context)).toBeUndefined();
    expect(next.edits).toEqual(edited.edits);
    expect(next.doc.tables[0].rows[0][0]).toBe('수정');
    expect(recheck(next).ex.context).toEqual(edited.ex.context);
    expect(r.source.doc.tables[0].rows[0][0]).toBe('한글');
  });
  it('여러 학년에서 기준을 직접 지정하면 자동 표 매핑을 해제하고 충돌을 알린다', () => {
    const c = adjustContext({ grades: [1, 3], year: 2026, curriculumBasis: 'year-grade', tableGrades: { 1: 1, 2: 3 } }, { grade: 3, curriculum: '2022' });
    expect(c.curriculumBasis).toBe('manual');
    expect(c.tableGrades).toBeUndefined();
    expect(c.curriculum).toBe('2022');
    expect(c.scopeWarnings).toHaveLength(2);
  });
  it('같은 칸은 역순으로 취소하고, 다른 칸은 선택적으로 한 묶음씩 복원한다', () => {
    const r = recheck(start(), { region: '경기' });
    const a = editCells(r, [{ ref, from: '한글', to: '가' }, { ref: { ...ref, col: 1 }, from: '영어', to: '나' }]);
    const b = setCellText(a, { ...ref, col: 2 }, '다');
    const c = setCellText(b, ref, '라');
    expect(editGroups(c).size).toBe(3);
    expect(canUndo(c, 1)).toBe(false);
    expect(undoEdits(c, 1)).toBe(c);
    const d = undoEdits(c, 2);
    expect(d.doc.tables[0].rows[0]).toEqual(['라', '나', '숫자']);
    expect(undoEdits(d, 3).doc.tables[0].rows[0]).toEqual(['가', '나', '숫자']);
    expect(undoEdits(b, 1).doc.tables[0].rows[0]).toEqual(['한글', '영어', '다']);
    expect(undoEdits(c, 'all').doc).toEqual(r.source.doc);
    expect(undoEdits(c, 'all').overrides).toEqual(r.overrides);
  });
  it('HWPX를 다시 읽어 미반영, 수정 개수 불일치와 다른 칸 변조를 거부한다', async () => {
    const name = '정보_2학년_2학기_점검전.hwpx';
    const bytes = readFileSync('public/samples/v2/' + name);
    const doc = await parseHwpx(bytes, name, 'plan');
    const from = doc.tables[0].rows[0][0];
    const edits = [{ ...ref, from, to: '바꾼 글자' }];
    const out = await patchHwpx(bytes, edits);
    await expect(verifySaved(doc, 'hwpx', out, edits)).resolves.toMatchObject({ applied: 1, total: 1 });
    await expect(verifySaved(doc, 'hwpx', { ...out, bytes }, edits)).rejects.toThrow();
    await expect(verifySaved(doc, 'hwpx', { ...out, applied: [] }, edits)).rejects.toThrow();
    const changed = structuredClone(doc);
    changed.tables[1].rows[0][0] += '추가';
    await expect(verifySaved(changed, 'hwpx', out, edits)).rejects.toThrow();
  });
});
