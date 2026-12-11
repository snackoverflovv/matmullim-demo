// XML 읽기: 브라우저는 내장 DOMParser, Node(테스트·검증 스크립트)는 @xmldom/xmldom.
// 브라우저 번들에 xmldom을 넣지 않으려고 Node에서만 불러온다.
type Parser = { parseFromString(xml: string, type: string): { documentElement: unknown } };
let cached: Parser | null = null;

export async function xmlParser(): Promise<Parser> {
  if (cached) return cached;
  const G = (globalThis as { DOMParser?: new () => Parser }).DOMParser;
  cached = G ? new G() : new (await import('@xmldom/xmldom')).DOMParser();
  return cached;
}
