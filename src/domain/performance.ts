import { packForContext } from './rulepacks';
import type { AiUse, Card, CellRef, CheckInput, ParsedDocument, PassedCheck } from './types';

// 경기 중학교 시행지침 12쪽. 원문을 찾을 수 있는 평가 칸만 남긴다.
// 수업에서 배운 내용, 학습 활동 자체, 표 구조를 잃은 PDF 본문은 대상으로 삼지 않는다.
const OUTSIDE = /가정에서|집에서|집에가서|학교밖에서|교외에서|방과후|수업(?:시간)?(?:이?끝난후|외|이후)|숙제로/;
const MEMORY = /암기|외워|외운|외우|암송/;
const SCORING = /채점|평가(?:한|함|하|대상|요소|기준|에반영)|배점|점수|성적에반영|\d+점/;
const IN_CLASS = /수업(?:시간)?(?:중|내|에)|교실에서|학교에서/;
const EXCLUDED = /금지|지양|하(?:지|지는)(?:않|못|말|아니)|실시안함|불가|미실시|반영안함|제외|참고(?:자료)?로만|점수와무관|(?:반영|포함|채점|평가|인정|부여)(?:되(?:지|지는)(?:않|못|아니)|되지않음|안됨|안함|하지않음)|(?:평가|채점)(?:대상|요소)?(?:이|가)?아(?:니|님)/;
const PRODUCT = /보고서|활동지|포스터|과제물|영상|동영상|결과물|산출물|발표문|독후감|제작물|작품|실험일지|감상문|글쓰기|그림|포트폴리오/g;

export function performanceCells(doc: ParsedDocument, assessTables: Set<number>) {
  const out: { text: string; ref: CellRef }[] = [];
  if (/\.pdf$/i.test(doc.fileName)) return out;
  doc.tables.forEach((t, table) => {
    const inTable = assessTables.has(table) || /수행평가|평가과제|채점기준/.test(t.title.replace(/\s/g, ''));
    t.rows.forEach((cells, row) => {
      const label = (cells[0] ?? '').replace(/\s/g, '');
      if (/^(?:교육과정)?성취(?:기준|수준)/.test(label)) return;
      const inRow = inTable || /수행평가|평가(?:방법|과제|요소|내용)|채점기준|수행과제/.test(label);
      cells.forEach((cell, col) => {
        const text = (cell ?? '').trim();
        const s = text.replace(/\s/g, '');
        if (!OUTSIDE.test(s) && !MEMORY.test(s)) return;
        if (!inRow && !SCORING.test(s) && !s.includes('수행평가')) return;
        out.push({ text, ref: { doc: 'plan', table, row, col } });
      });
    });
  });
  return out;
}

// 외부에서 '준비'만 하고 교실에서 만드는 경우나 집에서 업로드만 하는 경우는 제외한다.
function outsideWork(s: string): boolean {
  const start = s.search(OUTSIDE);
  if (start < 0) return false;
  const part = s.slice(start);
  // '집에서 준비하고 수업 중 작성'과 '집에서 작성하고 수업 중 제출'을 구분한다.
  const [before, during] = part.split(IN_CLASS);
  if (during && !/^(?:에)?(?:제출|걷어|수합|채점|평가)/.test(during) && !SCORING.test(before)) return false;
  return /작성|제작|완성|만든|만들|해온|해오|해올|해와|수행한|촬영|녹음/.test(before)
    && /제출|채점|평가|점수|배점|성적에반영|\d+점/.test(part);
}

// 사전 암기와 그대로 재현하는 정도를 함께 명시한 경우에 한한다.
function recallOnly(s: string): boolean {
  if (!MEMORY.test(s)) return false;
  const prepared = OUTSIDE.test(s) || /사전|미리|전날|수업전|평가전|외워오|외워와|암기해오|암기해와/.test(s);
  const reproduce = /그대로|틀리지않고|빠짐없이|재현|토씨|정확(?:히|하게|한발음으로)(?:암송|외우|외운|암기)|암기(?:한)?(?:정도|여부)|암송(?:한)?(?:정도|여부)/.test(s);
  return prepared && reproduce && (SCORING.test(s) || /발표|암송|말하기|받아쓰기|재현/.test(s));
}

// 한 칸에 '무엇을 만들었나'와 '무엇을 채점하나'를 두 문장으로 쓰는 경우가 있다.
// 동일한 산출물이나 명시적 지시어가 있어야 묶는다. 문단·목록·다른 과제를 넘지 않는다.
function taskStatements(text: string): string[] {
  const result: string[] = [];
  for (const block of text.split(/[•∙▸]|\n(?=[가-힣]\)|[-※○])/)) {
    const parts = [...block.matchAll(/[^.!?。]+/g)];
    for (let i = 0; i < parts.length; i++) {
      const cur = parts[i], next = parts[i + 1];
      const a = cur[0].replace(/\s/g, '');
      if (next && (OUTSIDE.test(a) || MEMORY.test(a)) && !EXCLUDED.test(a) && !SCORING.test(a)) {
        const b = next[0].replace(/\s/g, '');
        const sameProduct = a.match(PRODUCT)?.some((word) => b.includes(word))
          || /^(?:이를|그것을|해당(?:결과물|과제)|이(?:결과물|과제)|그(?:완성도|결과물))/.test(b);
        if (sameProduct && !OUTSIDE.test(b) && (SCORING.test(b) || EXCLUDED.test(b))) {
          result.push(block.slice(cur.index, next.index! + next[0].length).trim());
          i++;
          continue;
        }
      }
      result.push(cur[0].trim());
    }
  }
  return result;
}

/** J20은 확인을 요청하는 규칙이다. 표현을 못 찾았다는 이유로 정상 처리하지 않는다. */
export function checkPerformance(input: CheckInput, cards: Card[], _passed: PassedCheck[]): void {
  const pack = packForContext(input.context);
  if (!pack || input.format !== 'public') return;
  for (const { text, ref } of input.performance ?? []) {
    const found = new Set<string>();
    for (const quote of taskStatements(text)) {
      const s = quote.replace(/\s/g, '');
      if (!s || EXCLUDED.test(s) || /^\[\d/.test(s)) continue;
      const kind = recallOnly(s) ? 'recall' : outsideWork(s) ? 'outside' : undefined;
      if (!kind || found.has(kind)) continue;
      found.add(kind);
      const recall = kind === 'recall';
      cards.push({
        key: 'J20-' + kind + ':' + [ref.table, ref.row, ref.col].join(':'),
        rule: 'J20',
        severity: 'gray',
        strength: '권고',
        title: recall ? '미리 외운 내용을 그대로 재현한 정도만 채점하나요?' : '수업 밖에서 만든 결과물을 채점하는지 확인해 주세요',
        locations: [ref],
        quote,
        highlights: [quote],
        basis: {
          source: pack.source, page: pack.homework.page, url: pack.url,
          text: recall
            ? '수업 전에 외운 내용을 그대로 재현하는 능력만 채점하는 경우도 과제형 수행평가에 포함돼요.'
            : '학교 밖에서 수업 시간 외에 수행한 과제의 이행 여부나 완성 정도를 성적에 반영하는지 확인해요.',
        },
        actions: ['fix', 'memo'],
        fix: recall
          ? '수업 중에 배운 내용을 자기 말로 설명하고 근거를 드는 과정을 평가 요소에 적어 주세요.'
          : '수업 중에 학생이 직접 수행하고 교사가 관찰할 활동과 채점 기준을 구체적으로 적어 주세요.',
        note: '문구만으로는 실제 평가 방식을 확정할 수 없어요. 수업 중 수행한 활동만 채점한다면 메모하고 넘기세요.',
      });
    }
  }
}

// 이해하기 32·52쪽, 「2022 개정 교육과정에 따른 중학교 학생평가 돌아보기」 45~46쪽.
// 사용 기록, 출처 확인, 채점 제외 기준은 사전 안내 예시로만 제시하고 J16 판정에는 쓰지 않는다.
export function aiGuidance(ai: AiUse, passed = false): string {
  const principle = passed ? '' : '수행평가 유의사항에 빠진 기본 원칙을 넣어 주세요. ';
  const record = ai.notices.record ? '' : '사용한 도구·질문·출처를 기록하고 ';
  const marking = ai.notices.exclude ? '' : ' 채점에서 제외하는 경우도 미리 안내해 주세요.';
  return principle + '권장 안내 예시 — “자료 탐색에는 AI를 쓸 수 있고, 최종 글은 직접 씁니다. ' + record + 'AI가 제시한 정보는 원자료와 대조합니다.”' + marking;
}
