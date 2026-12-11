import { describe, expect, it } from 'vitest';
import { wordDiff } from './diff';

describe('wordDiff', () => {
  it('같은 어절은 same, 다른 어절은 빠짐·새로 들어감으로 나눈다', () => {
    const d = wordDiff('디지털 정보의 속성과 특징을 이해한다', '디지털 데이터의 속성을 이해한다');
    expect(d.from.filter((p) => !p.same).map((p) => p.text.trim())).toEqual(['정보의 속성과 특징을']);
    expect(d.to.filter((p) => !p.same).map((p) => p.text.trim())).toEqual(['데이터의 속성을']);
    expect(d.from.map((p) => p.text).join('')).toBe('디지털 정보의 속성과 특징을 이해한다');
  });
  it('완전히 같으면 모두 same', () => {
    const d = wordDiff('가 나 다', '가  나 다');
    expect(d.from.every((p) => p.same) && d.to.every((p) => p.same)).toBe(true);
  });
});

import { changeOps } from './diff';
describe('changeOps', () => {
  it('코드는 글자 단위로 지움·넣음', () => {
    expect(changeOps('[9장03-03]', '[9정03-03]')).toEqual([
      { kind: 'same', text: '[9' },
      { kind: 'del', text: '장' },
      { kind: 'ins', text: '정' },
      { kind: 'same', text: '03-03]' },
    ]);
  });
  it('문장은 어절 단위', () => {
    const ops = changeOps('디지털 정보의 속성을 이해한다', '디지털 데이터를 이해한다');
    expect(ops.map((o) => o.kind)).toEqual(['same', 'del', 'ins', 'same']);
  });
});
