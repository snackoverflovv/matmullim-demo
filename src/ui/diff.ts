// 두 문장을 어절 단위로 맞대어 같은 부분과 다른 부분을 나눈다 (성취기준 문장 대조 표시용)

export type Piece = { text: string; same: boolean };

const words = (s: string) => s.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);

/** a(문서)와 b(원문)를 어절로 맞댄 결과. a쪽은 빠질 어절, b쪽은 새로 들어갈 어절이 same=false */
export function wordDiff(a: string, b: string): { from: Piece[]; to: Piece[] } {
  const x = words(a);
  const y = words(b);
  const n = x.length;
  const m = y.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const keepX = new Array(n).fill(false);
  const keepY = new Array(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      keepX[i++] = true;
      keepY[j++] = true;
    } else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return { from: merge(x, keepX), to: merge(y, keepY) };
}

/** 이웃한 같은 종류 어절을 한 조각으로 */
function merge(ws: string[], keep: boolean[]): Piece[] {
  const out: Piece[] = [];
  ws.forEach((w, k) => {
    const last = out[out.length - 1];
    if (last && last.same === keep[k]) last.text += ` ${w}`;
    else out.push({ text: (out.length ? ' ' : '') + w, same: keep[k] });
  });
  return out;
}

/** 조각 앞 공백과 본문을 나눈다 (공백에는 밑줄·취소선을 긋지 않게) */
export const splitLead = (s: string): [string, string] => {
  const m = s.match(/^(\s*)([\s\S]*)$/)!;
  return [m[1], m[2]];
};

export type Op = { kind: 'same' | 'del' | 'ins'; text: string };

/** 한 줄 안에 겹쳐 보이는 고침 표시(제안 모드)용: 같음·지움·넣음 순서열. 띄어쓰기가 없는 짧은 값은 글자 단위로 */
export function changeOps(a: string, b: string): Op[] {
  // 성취기준 코드처럼 [ ]로 묶인 짧은 값은 글자 단위, 띄어쓰기 없는 숫자·값은 통째로, 문장은 어절 단위
  if (!/\s/.test(a + b) && !a.startsWith('[')) return a === b ? [{ kind: 'same', text: a }] : [{ kind: 'del', text: a }, { kind: 'ins', text: b }];
  const byChar = !/\s/.test(a + b) && a.length <= 24 && b.length <= 24;
  const x = byChar ? [...a] : a.replace(/\s+/g, ' ').trim().split(' ');
  const y = byChar ? [...b] : b.replace(/\s+/g, ' ').trim().split(' ');
  const n = x.length;
  const m = y.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const raw: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) raw.push({ kind: 'same', text: x[i++] }), j++;
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) raw.push({ kind: 'del', text: x[i++] });
    else raw.push({ kind: 'ins', text: y[j++] });
  }
  // 같은 부분 사이의 바뀐 덩어리는 '지움 전부 → 넣음 전부'로 묶는다
  const sep = byChar ? '' : ' ';
  const out: Op[] = [];
  let del: string[] = [];
  let ins: string[] = [];
  const flush = () => {
    if (del.length) out.push({ kind: 'del', text: del.join(sep) });
    if (ins.length) out.push({ kind: 'ins', text: ins.join(sep) });
    del = [];
    ins = [];
  };
  for (const o of raw) {
    if (o.kind === 'del') del.push(o.text);
    else if (o.kind === 'ins') ins.push(o.text);
    else {
      flush();
      const last = out[out.length - 1];
      if (last && last.kind === 'same') last.text += sep + o.text;
      else out.push({ ...o });
    }
  }
  flush();
  return out;
}
