import { describe, expect, it } from 'vitest';
import { GG_GUIDE_2026 } from './rulepacks';
import { findDiscouraged } from './rules';
import { reviewsFor } from './workspace';
import type { ParsedDocument } from './types';

function review(task: string, opts: { heading?: string; kind?: 'hwpx' | 'pdf'; note?: string } = {}) {
  const title = opts.heading ?? '2026학년도 2학기 2학년 정보과 교수·학습 및 평가 운영 계획';
  const kind = opts.kind ?? 'hwpx';
  const name = '계획서.' + kind;
  const doc: ParsedDocument = {
    doc: 'plan', fileName: name, title,
    tables: [
      { title: '', rows: [[title]], spans: [] },
      { title: '수행평가 세부기준', rows: [['평가 과제', task], ['유의 사항', opts.note ?? '']], spans: [] },
    ],
  };
  return reviewsFor({ id: 'test', name, kind, bytes: new ArrayBuffer(0), doc })[0].result;
}

describe('J20 과제형·사전 암기식 수행평가', () => {
  it.each([
    ['가정에서 보고서를 작성하여 제출하고 완성도를 평가한다.', 'outside'],
    ['가정에서 보고서를 작성한다. 작성한 보고서의 완성도를 평가한다.', 'outside'],
    ['집에서 동영상을 제작한다. 이를 채점한다.', 'outside'],
    ['사전에 외운 영어 문장을 정확하게 암송하면 15점', 'recall'],
    ['방과 후 집에서 제작한 영상의 완성도에 따라 점수를 부여한다.', 'outside'],
    ['수업 시간 외에 실험 보고서를 완성하여 제출하기', 'outside'],
    ['집에서 만든 산출물을 수업 중에 제출해 채점한다.', 'outside'],
    ['사전에 발표문을 암기하여 그대로 발표한 정도를 채점한다.', 'recall'],
    ['미리 외운 문장을 틀리지 않고 암송한 정도로 평가한다.', 'recall'],
  ])('해당 문장이 있는 칸만 확인 요청 — %s', (text, kind) => {
    const result = review(text);
    const cards = result.cards.filter((c) => c.rule === 'J20');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      key: 'J20-' + kind + ':1:0:1', severity: 'gray',
      locations: [{ doc: 'plan', table: 1, row: 0, col: 1 }],
      basis: { page: '12쪽 Ⅲ.3.라 4)' },
    });
    expect(text).toContain(cards[0].quote);
    expect(cards[0].replace).toBeUndefined();
  });

  it.each([
    '수업 시간에 작성한 보고서를 제출한다.',
    '수업 중 조사한 내용을 바탕으로 발표한다.',
    '수업 시간에 완성한 보고서를 집에서 제출한다.',
    '가정에서 자료를 준비하고 수업 중 보고서를 작성해 제출한다.',
    '가정에서 작성해 제출한 보고서의 완성도는 평가에 반영되지 않는다.',
    '가정에서 작성한 보고서를 제출한다. 해당 보고서는 채점에 반영하지 않는다.',
    '가정에서 보고서를 작성한다. 수업 시간에 제작한 영상의 완성도를 평가한다.',
    '가정에서 보고서를 작성한다. 수업 중 보고서에 대해 토론하는 과정을 평가한다.',
    '집에서 작성한 자료는 참고로만 활용하고, 수업 중 설명한 근거를 평가한다.',
    '가정에서 작성한 과제물은 평가에서 제외한다.',
    '가정에서 작성해 제출한 글은 채점 대상이 아니다.',
    '사전에 발표문을 암기하여 그대로 발표하는 방식으로 평가하지 않는다.',
    '사전 암기식 수행평가를 금지한다.',
    '시를 외운 뒤 자기 말로 해석하여 발표한다.',
    '수업 시간 중에 암기한 문장을 그대로 재현하는 활동',
  ])('학습 활동·금지 문구를 경고하거나 통과로 단정하지 않음 — %s', (text) => {
    const { cards, passed } = review(text);
    expect([...cards, ...passed].some((x) => x.rule === 'J20')).toBe(false);
  });

  it('다른 지역·학년도 및 표를 읽지 않는 PDF에는 지침을 적용하지 않음', () => {
    const task = '가정에서 보고서를 작성하여 제출하고 완성도를 평가한다.';
    for (const result of [
      review(task, { heading: '2027학년도 중학교 2학년 정보 평가 계획' }),
      review(task, { heading: '서울특별시교육청 2026학년도 중학교 2학년 정보 평가 계획' }),
      review(task, { kind: 'pdf' }),
    ]) expect(result.cards.some((c) => c.rule === 'J20')).toBe(false);
  });
});

describe('J16 AI 활용 안내', () => {
  it.each([
    '장치의 구현 과정과 적용된 인공지능 프로그램 보고서 작성하기',
    'AI에 관한 보고서 작성하기',
    '인공지능 프로그램의 특징을 분석하고 설명하는 글 작성하기',
  ])('AI를 주제로 삼은 활동 자체는 도구 사용이 아님 — %s', (task) => {
    expect(review(task).cards.some(c => c.rule === 'J16')).toBe(false);
  });
  it.each(['AI 도구를 이용하여 요약문 작성하기', 'ChatGPT로 보고서 초안 작성하기'])('실제 도구 활용은 점검 — %s', (task) => {
    expect(review(task).cards.some(c => c.rule === 'J16')).toBe(true);
  });
  const task = '생성형 AI를 활용하여 디자인 아이디어를 탐색하고 발표하기';
  it('AI를 사용하지 않는 평가에는 안내하지 않음', () => {
    const result = review('생성형 AI를 활용하지 않고 보고서를 직접 작성한다.');
    expect(result.cards.some((c) => c.rule === 'J16')).toBe(false);
  });
  it('필수 기본 원칙과 활동별 권장 예시를 구분해 보여 줌', () => {
    const ai = review(task).cards.find((c) => c.rule === 'J16');
    expect(ai?.fix).toContain('기본 원칙');
    expect(ai?.fix).toContain('권장 안내 예시');
    expect(ai?.fix).toContain('도구·질문·출처');
    expect(ai?.fix).toContain('원자료');
    expect(ai?.insert?.example).toContain('독자적 사고');
    expect(ai?.insert?.example).not.toContain('권장 안내 예시');
  });
  it('권장 예시가 빠져도 기본 원칙을 갖추면 별도 지적을 추가하지 않음', () => {
    const result = review(task, { note: GG_GUIDE_2026.aiPrinciples.items.join('\n') });
    expect(result.cards.some((c) => c.rule === 'J16')).toBe(false);
    expect(result.passed.find((p) => p.rule === 'J16')?.detail).toContain('권장 안내 예시');
  });
});

describe('J7 채점 대상과 활동 기록 구별', () => {
  it('독서 기록과 채점하지 않는다는 설명을 걸러낸다', () => {
    expect(findDiscouraged('읽은 분량과 인상적인 장면 등 활동지 항목을 충실히 기록함')).toEqual([]);
    expect(findDiscouraged('읽은 분량을 기입한다. 분량은 평가에 반영하지 않는다.')).toEqual([]);
    expect(findDiscouraged('과제 미제출로 감점하지 않는다.')).toEqual([]);
  });
  it('실제 분량 채점과 독서 기록 옆의 별개 조건을 놓치지 않는다', () => {
    expect(findDiscouraged('읽은 분량에 따라 점수 부여')).toHaveLength(1);
    expect(findDiscouraged('읽은 분량을 기록하고 감상문을 5줄 이상 작성')).toEqual([{ label: '분량', match: '5줄 이상' }]);
  });
});
