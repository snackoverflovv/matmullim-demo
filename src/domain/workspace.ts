// 앱이 다루는 단위: 올린 파일(Source) → 교과 구간마다 점검(Review). 바로 고치기와 직접 고치기는 Review의 문서 사본을 바꾸고 다시 점검한다.
import { splitSections, type SubjectSection } from './context';
import type { Overrides } from './adjustments';
import { extractPublic, suggestPublicPairs } from './extract-public';
import { readExamEssay } from './exam-essay';
import { extractCodes } from './standards';
import { countBySeverity, runChecks } from './rules';
import type { Card, CellRef, CheckInput, CheckResult, Extraction, ParsedDocument, Severity } from './types';

export type SourceKind = 'hwpx' | 'hwp' | 'pdf' | 'docx' | 'xlsx' | 'odt';
export const KIND_LABEL: Record<SourceKind, string> = { hwpx: 'HWPX', hwp: 'HWP', pdf: 'PDF', docx: 'Word', xlsx: 'Excel', odt: 'ODT' };
/** 고친 칸을 원본 서식 그대로 다시 쓸 수 있는 형식 */
export const PATCHABLE: SourceKind[] = ['hwpx', 'docx'];
/** bytes는 고친 파일을 다시 쓸 수 있는 형식(HWPX·Word)만 들고 있다. 나머지는 빈 버퍼 (여러 학교 파일을 한꺼번에 읽을 때 메모리 절약) */
export type Source = { id: string; name: string; kind: SourceKind; bytes: ArrayBuffer; doc: ParsedDocument; fp?: string };

export type CellEdit = { table: number; row: number; col: number; from: string; to: string; cardKey?: string; at: number; batch?: number };

export type Review = {
  id: string;
  source: Source;
  section: SubjectSection;
  /** 고친 내용이 반영된 문서 사본 */
  doc: ParsedDocument;
  ex: Extraction;
  input: CheckInput;
  result: CheckResult;
  edits: CellEdit[];
  overrides?: Overrides;
  /** 처음 점검했을 때의 카드 (고친 항목 표시용) */
  initial: Card[];
  memos: Record<string, string>;
  checkedAt: Date;
};

export function analyze(doc: ParsedDocument, section: SubjectSection, overrides?: Overrides, links: CheckInput['links'] = []): { ex: Extraction; input: CheckInput; result: CheckResult } {
  const ex = extractPublic(doc, section, overrides);
  const input: CheckInput = {
    plan: ex.plan,
    rubric: ex.rubric,
    planStandards: ex.planStandards,
    codeTexts: ex.codeTexts,
    pairs: suggestPublicPairs(ex.plan, ex.rubric),
    links,
    format: 'public',
    context: ex.context,
    essay: ex.essay,
    weightConflicts: ex.weightConflicts,
    absence: ex.absence,
    malformed: ex.malformed,
    required: ex.required,
    ai: ex.ai,
    performance: ex.performance,
    examEssay: readExamEssay(doc, section, ex.plan),
    cells: (r) => doc.tables[r.table]?.rows[r.row]?.[r.col] ?? '',
  };
  const result = runChecks(input);
  for (const card of result.cards) {
    if (card.rule !== 'J4' && card.rule !== 'J5') continue;
    // 수업 표에 나온 코드 오자가 요약표 등 다른 칸에 문장 없이 재등장해도 함께 연결한다.
    if (card.key.startsWith('J4-typo:') || card.key.startsWith('J4-missing:')) {
      const code = card.key.split(':')[1];
      const refs = [...card.locations];
      for (let table = section.from; table < section.to; table++)
        doc.tables[table].rows.forEach((row, ri) => row.forEach((cell, col) => {
          if (cell?.includes(code) && !refs.some((r) => r.table === table && r.row === ri && r.col === col))
            refs.push({ doc: 'plan', table, row: ri, col });
        }));
      card.locations = refs;
    }
    const from = card.replace?.from;
    if (!from) continue;
    // 파일 저장 시 칸 안의 첫 일치 문구를 바꾼다. 대상이 여럿이거나 서로 다르면 수동 확인한다.
    const refs = card.emphasis?.length ? card.emphasis : card.locations;
    if (refs.some((ref) => {
      const cell = input.cells!(ref);
      return !cell.includes(from) || cell.indexOf(from) !== cell.lastIndexOf(from);
    })) {
      delete card.replace;
      card.note = '같은 칸에 문구가 반복되거나 위치마다 표기가 달라요. 표시된 칸을 직접 확인해 주세요.';
    }
  }
  return { ex, input, result };
}

export function reviewsFor(source: Source): Review[] {
  const sections = splitSections(source.doc);
  const list = sections.length ? sections : [{ subject: '', grades: [], from: 0, to: source.doc.tables.length, title: source.doc.title }];
  return list.map((section, i) => {
    const a = analyze(source.doc, section);
    return { id: `${source.id}#${i}`, source, section, doc: source.doc, ...a, edits: [], initial: a.result.cards, memos: {}, checkedAt: new Date() };
  });
}

const cloneDoc = (d: ParsedDocument): ParsedDocument => ({ ...d, tables: d.tables.map((t) => ({ ...t, rows: t.rows.map((r) => [...r]) })) });

export function recheck(r: Review, overrides?: Overrides): Review {
  const base = analyze(r.source.doc, r.section, overrides, r.input.links);
  const next = r.edits.length ? analyze(r.doc, r.section, overrides, r.input.links) : base;
  return { ...r, overrides, ...next, initial: base.result.cards, checkedAt: new Date() };
}

export const batchOf = (e: CellEdit) => e.batch ?? e.at;
export function editGroups(r: Review): Map<number, CellEdit[]> {
  const groups = new Map<number, CellEdit[]>();
  for (const e of r.edits) {
    const key = batchOf(e);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  return groups;
}

/** 뒤에서 같은 칸을 다시 고친 경우에는 뒤의 수정부터 취소한다. */
export function canUndo(r: Review, batch: number): boolean {
  const touched = new Set<string>();
  for (const e of r.edits) {
    const key = [e.table, e.row, e.col].join('/');
    if (batchOf(e) === batch) touched.add(key);
    else if (touched.has(key)) return false;
  }
  return touched.size > 0;
}

export function undoEdits(r: Review, batch: number | 'all'): Review {
  if (!r.edits.length || (batch !== 'all' && !canUndo(r, batch))) return r;
  const edits = batch === 'all' ? [] : r.edits.filter(e => batchOf(e) !== batch);
  const doc = edits.length ? cloneDoc(r.source.doc) : r.source.doc;
  for (const e of edits) {
    const row = doc.tables[e.table]?.rows[e.row];
    if (!row?.[e.col]?.includes(e.from)) return r;
    row[e.col] = row[e.col].replace(e.from, () => e.to);
  }
  const next = analyze(doc, r.section, r.overrides, r.input.links);
  return { ...r, doc, edits, ...next, checkedAt: new Date() };
}

/** 칸 글자 바꾸기 (원문 칸은 병합 시작 칸) → 다시 점검 */
export function editCells(review: Review, changes: { ref: CellRef; from: string; to: string }[], cardKey?: string): Review {
  const doc = cloneDoc(review.doc);
  const edits: CellEdit[] = [];
  const batch = review.edits.length ? batchOf(review.edits[review.edits.length - 1]) + 1 : 1;
  for (const { ref, from, to } of changes) {
    const row = doc.tables[ref.table]?.rows[ref.row];
    if (!row || row[ref.col] === undefined) continue;
    const cell = row[ref.col];
    if (!cell.includes(from)) continue;
    row[ref.col] = cell.replace(from, () => to);
    edits.push({ table: ref.table, row: ref.row, col: ref.col, from, to, cardKey, at: Date.now(), batch });
  }
  if (!edits.length) return review;
  const a = analyze(doc, review.section, review.overrides, review.input.links);
  return { ...review, doc, ...a, edits: [...review.edits, ...edits], checkedAt: new Date() };
}

/** 카드의 '바로 고치기': card.replace를 카드 위치 칸에 적용 */
export function applyQuickFix(review: Review, card: Card): Review {
  // 교정지에 남아 있는 이전 카드로 중복 수정하지 않는다.
  const current = review.result.cards.find((c) => c.key === card.key);
  if (!current?.replace || card.replace?.from !== current.replace.from || card.replace.to !== current.replace.to) return review;
  const { from, to } = current.replace;
  const refs = current.emphasis?.length ? current.emphasis : current.locations;
  const next = editCells(review, refs.map((ref) => ({ ref, from, to })), current.key);
  if (current.rule === 'J4') {
    // 경고가 사라져도 실제로 바꾼 자리에 대괄호가 겹치면 수정본을 채택하지 않는다.
    if (next.result.cards.some((c) => c.key === current.key) || refs.some((ref) => {
      const at = review.input.cells!(ref).indexOf(from);
      const text = next.input.cells!(ref);
      return at < 0 || !text.startsWith(to, at) || !extractCodes(text).includes(to)
        || /[［〔【〖〚⟦\[]$/.test(text.slice(0, at)) || /^[］〕】〗〛⟧\]]/.test(text.slice(at + to.length));
    })) return review;
  }
  return next;
}

/** 칸 전체를 새 글로: 앞뒤 같은 부분을 빼고 바뀐 가운데만 기록 (HWPX 패치가 문단 안에서 바꾸도록) */
export function setCellText(review: Review, ref: CellRef, next: string): Review {
  const cur = review.doc.tables[ref.table]?.rows[ref.row]?.[ref.col] ?? '';
  if (cur === next) return review;
  if (!cur) return editCells(review, [{ ref, from: '', to: next }]);
  let a = 0;
  while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
  let b = 0;
  while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
  // 바뀐 부분이 너무 짧으면 낱말 단위로 넓힌다
  while (a > 0 && !/[\s,.\]\[]/.test(cur[a - 1])) a--;
  while (b > 0 && !/[\s,.\]\[]/.test(cur[cur.length - b])) b--;
  const from = cur.slice(a, cur.length - b);
  const to = next.slice(a, next.length - b);
  if (!from) {
    // 맨 앞에 덧붙이는 경우에도 원래 글자를 함께 기록해 빈칸 입력과 구별한다.
    const anchor = a ? cur.slice(Math.max(0, a - 6), a) : cur.slice(0, 6);
    return editCells(review, [{ ref, from: anchor, to: a ? anchor + to : to + anchor }]);
  }
  return editCells(review, [{ ref, from, to }]);
}

export function counts(r: Review): Record<Severity, number> {
  return countBySeverity(r.result.cards);
}

/** 처음 점검 때 있었는데 지금 없는 카드 = 고친 항목 */
export function resolvedCards(r: Review): Card[] {
  const now = new Set(r.result.cards.map((c) => c.key));
  return r.initial.filter((c) => !now.has(c.key) && (c.severity === 'red' || c.severity === 'orange' || c.severity === 'gray'));
}

export function sectionLabel(r: Review): string {
  const c = r.ex.context;
  const g = c?.grades.length ? `${c.grades.join('·')}학년 ` : '';
  return `${g}${c?.subject || r.section.subject || '교과 미상'}`;
}
