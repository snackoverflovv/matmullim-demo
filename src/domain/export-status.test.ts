import { describe, expect, it } from 'vitest';
import { hasPdfText, reviewCoverage } from './coverage';
import { downloadLabel, exportWarning } from './export-status';
import { pdfPagesToDoc } from './pdf-text';
import { reviewsFor } from './workspace';

const edit = { table: 12, row: 18, col: 1, from: '', to: '5점' };
const issue = { edit, reason: '일반 문단이 아닌 빈칸' };
const doc = pdfPagesToDoc(['  \u200b  ', ''], '점검.pdf', 'plan');
const [r] = reviewsFor({ id: 'test', name: doc.fileName, doc, kind: 'pdf', bytes: new ArrayBuffer(0) });

describe('점검 범위와 파일 저장', () => {
  it('비어 있는 쪽과 글자가 있는 쪽을 구별한다', () => {
    expect(hasPdfText(doc)).toBe(false);
    expect(reviewCoverage(r)).toBe('none');
    expect(hasPdfText(pdfPagesToDoc(['', '성취기준'], doc.fileName, 'plan'))).toBe(true);
  });
  it('저장할 파일 형식과 수정 여부에 맞춰 버튼을 구분한다', () => {
    const hwpx = { ...r, source: { ...r.source, kind: 'hwpx' as const } };
    expect(downloadLabel(hwpx, false)).toBe('점검 목록 받기');
    expect(downloadLabel(hwpx, true)).toBe('수정본 다운로드');
    expect(downloadLabel(r, true)).toBe('수정 목록 받기');
  });
  it('성공한 내보내기는 추가 메시지 없이 진행한다', () => {
    expect(exportWarning({ applied: [edit], skipped: [] })).toBe('');
  });
  it('일부 누락이면 개수, 칸 위치, 사유와 선택지를 제시한다', () => {
    const msg = exportWarning({ applied: [edit], skipped: [issue] });
    for (const field of ['2건 중 1건', '표 13 · 19행 2열', issue.reason, '반영된 내용만']) expect(msg).toContain(field);
  });
  it('모두 실패한 경우 수정본 대신 목록을 제안한다', () => {
    expect(exportWarning({ applied: [], skipped: [issue] })).toContain('TXT');
  });
});
