import { fillMerged } from './extract';
import type { Assessment, Card, CellRef, CheckInput, ParsedDocument, WeightConflict } from './types';

const compact = (s = '') => s.replace(/[\s()（）]/g, '');
const totalLabel = (s: string) => /^(합계|계|총계|총점)$/.test(compact(s));
const sum = (nums: number[]) => Number(nums.reduce((a, b) => a + b, 0).toFixed(8));

// 학교 서식에서 소수점 대신 쉼표가 쓰인 반영비율(예: 2,4%)을 24%로 읽지 않는다.
export const decimalText = (s: string) => s.replace(/(\d),(?=\d{1,2}(?!\d))/g, '$1.');

/** 단위 없는 숫자 하나 또는 명시한 %만 허용한다. 범위·점수만으로는 비율을 추측하지 않는다. */
export function percentValue(value: string | undefined) {
  const text = decimalText(value ?? '').replace(/\s/g, '');
  const m = /^(\d+(?:\.\d+)?)(?:%\.?)?$/.exec(text)
    ?? /^\d+(?:\.\d+)?점?[(（](\d+(?:\.\d+)?)%[)）]$/.exec(text);
  return m ? Number(m[1]) : undefined;
}

export function readWeightConflicts(doc: ParsedDocument, plan: Assessment[]): WeightConflict[] {
  const out: WeightConflict[] = [];
  for (const table of new Set(plan.map((a) => a.source.table))) {
    const group = plan.filter((a) => a.source.table === table);
    const t = doc.tables[table];
    const grid = fillMerged(t);
    const maxRow = group[0].refs?.maxScore?.row;
    if (maxRow === undefined) continue;
    const head = grid.slice(0, maxRow);
    const isTotal = (c: number) => head.some((row) => totalLabel(row[c])) && !group.some((a) => a.source.col === c);
    const ref = (row: number, col: number): CellRef => ({ doc: 'plan', table, row, col });
    // 실제 칸만 읽는다. 병합된 칸을 복제해 더하면 같은 시험을 여러 번 세게 된다.
    const numeric = (r: number) => t.rows[r].flatMap((s, c) => {
      const inline = /^(?:정기시험|지필평가|수행평가)[(（](\d+(?:[.,]\d+)?%)[)）]$/.exec((s ?? '').replace(/\s/g, ''));
      const value = percentValue(inline?.[1] ?? s);
      return c > 0 && value !== undefined ? [{ value, col: c, ref: ref(r, c) }] : [];
    });
    const detail = group.map((a) => a.weightPercent);
    if (group.every((a) => !a.incomplete) && detail.every((n): n is number => n !== undefined) && sum(detail) === 100) {
      // 세부합이 100이 아닌 경우 기존 J12가 처리하므로 같은 원인을 중복 경고하지 않는다.
      const mismatches: string[] = [];
      const locations: CellRef[] = [];
      let up = head.findIndex((row) => /^(반영|배점)비율%?$/.test(compact(row[0])));
      if (up < 0) up = head.findIndex((row) => /^평가(?:종류|유형)반영비율$/.test(compact(row[0])));
      const rows = new Set([up, maxRow, group[0].refs?.weightPercent?.row ?? maxRow]);
      for (const r of rows) {
        if (r < 0) continue;
        const total = numeric(r).find((x) => isTotal(x.col));
        if (total && total.value !== 100) {
          mismatches.push('기재 합계 ' + total.value + '%');
          locations.push(total.ref);
        }
      }
      if (up >= 0) {
        const cells = numeric(up).filter((p) => !isTotal(p.col));
        // 한 상단 반영비율이 어느 열에 해당하는지 병합 범위로 확인한다.
        const parts = cells.map((x) => {
          const span = t.spans.find((s) => s.row === up && s.col === x.col);
          let end = x.col + (span?.colSpan ?? 1);
          // 병합이 풀린 문서에서도 같은 평가 종류 안의 연속된 빈 칸만 포함한다.
          const method = group.find((a) => a.source.col === x.col)?.method;
          while (!span && method && end < grid[up].length && !compact(grid[up][end])
            && group.some((a) => a.source.col === end && a.method === method)) end++;
          return group.filter((a) => x.col <= a.source.col && a.source.col < end);
        });
        if (parts.length && parts.every((g) => g.length) && parts.flat().length === group.length) {
          const upper = sum(cells.map((x) => x.value));
          if (upper !== 100) {
            mismatches.push('상단 ' + cells.map((x) => x.value + '%').join(' + ') + (cells.length > 1 ? ' = ' + upper + '%' : ''));
            locations.push(...cells.map((x) => x.ref));
          } else {
            parts.forEach((items, i) => {
              const part = sum(items.map((a) => a.weightPercent!));
              if (part === cells[i].value) return;
              const method = items[0].method === '지필' ? '정기시험' : /수행/.test(items[0].method ?? '') ? '수행평가' : '영역';
              mismatches.push(method + ' 상단 ' + cells[i].value + '%, 세부 ' + part + '%');
              locations.push(cells[i].ref);
            });
          }
        }
      }
      if (mismatches.length) {
        const evidence = mismatches.join(' · ');
        out.push({
          table, kind: 'weight',
          title: '반영비율이 서로 달라요 (' + evidence + ', 세부 합계 100%)',
          quote: evidence + '\n세부 ' + detail.map((n) => n + '%').join(' + ') + ' = 100%',
          locations: [...locations, ...group.map((a) => a.refs?.weightPercent ?? a.source)],
        });
      }
    }
    t.rows.forEach((row, r) => {
      if (!/^논술형(?:평가)?(?:반영)?비율%?$/.test(compact(row[0]))) return;
      const cells = numeric(r);
      const total = cells.find((x) => isTotal(x.col));
      if (!total) return;
      const parts = cells.filter((x) => !isTotal(x.col));
      // 미정, 범위, 빈 칸은 0으로 간주하지 않는다. 명시적인 해당 없음 표시는 합산에서 뺀다.
      const unresolved = group.some((a) => {
        const c = a.source.col;
        const span = t.spans.find((s) => s.row === r && s.col <= c && c < s.col + s.colSpan);
        const raw = row[span?.col ?? c]?.trim() ?? '';
        return percentValue(raw) === undefined && !/^[-‒–—·・⦁∙ㆍ‧.]$/.test(raw);
      });
      if (unresolved || !parts.length) return;
      const subtotal = sum(parts.map((x) => x.value));
      if (subtotal === total.value) return;
      out.push({
        table, kind: 'essay',
        title: '논술형 세부 비율의 합은 ' + subtotal + '%인데 합계에는 ' + total.value + '%로 적혀 있어요',
        quote: '논술형 ' + parts.map((x) => x.value + '%').join(' + ') + ' = ' + subtotal + '% · 기재 합계 ' + total.value + '%',
        locations: [total.ref, ...parts.map((x) => x.ref)],
      });
    });
  }
  return out;
}

export function checkWeightConflicts(input: CheckInput, cards: Card[]) {
  const affected = new Set<number>();
  if (input.format !== 'public') return affected;
  for (const c of input.weightConflicts ?? []) {
    affected.add(c.table);
    cards.push({
      key: 'J12-cross-' + c.kind + ':' + c.table + ':' + c.locations[0].row,
      rule: 'J12', severity: 'red', strength: '사실',
      title: c.title, quote: c.quote, locations: c.locations,
      basis: { source: '같은 표 안 대조 · 사실 확인', text: '동일한 평가의 세부 반영비율을 더한 값은 해당 영역의 비율과 합계에 맞아야 합니다.' },
      actions: ['fix', 'memo'],
      fix: '평가 계획의 의도에 맞게 세부 비율과 합계 중 잘못 기재된 칸을 수정하세요.',
    });
  }
  return affected;
}
