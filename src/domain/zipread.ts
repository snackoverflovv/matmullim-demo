// 압축(zip) 문서 읽기 전용: HWPX·DOCX·XLSX·ODT. JSZip보다 작은 fflate로 첫 화면 번들을 줄인다 (쓰기는 hwpx-patch가 JSZip으로).
import { unzipSync } from 'fflate';

export type ZipRead = {
  files: Record<string, true>;
  file(name: string): { async(kind: 'string'): Promise<string> } | null;
};

export async function readZip(data: ArrayBuffer | Uint8Array): Promise<ZipRead> {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data);
  const entries = unzipSync(u);
  const dec = new TextDecoder('utf-8');
  const files: Record<string, true> = {};
  for (const k of Object.keys(entries)) files[k] = true;
  return {
    files,
    file: (name) => (entries[name] ? { async: async () => dec.decode(entries[name]) } : null),
  };
}
