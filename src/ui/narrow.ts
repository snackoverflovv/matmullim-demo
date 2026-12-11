// 휴대폰·좁은 창. tailwind.config.js의 `narrow:` 화면과 같은 조건이어야 한다.
export const NARROW_QUERY = 'screen and (max-width: 1023.98px)';

export const isNarrow = () => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW_QUERY).matches;

import { useEffect, useState } from 'react';
/** 좁은 화면인지 (창 크기가 바뀌면 다시 그린다) */
export function useNarrow() {
  const [v, setV] = useState(isNarrow);
  useEffect(() => {
    const m = window.matchMedia?.(NARROW_QUERY);
    if (!m) return;
    const on = () => setV(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return v;
}
