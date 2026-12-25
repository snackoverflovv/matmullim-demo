// 점검 규칙. 모두 결정적 코드다 (LLM 호출 없음). 같은 입력이면 같은 결과.
import { normalizeName } from './extract';
import { classifyCode, curriculumFor, curriculumLabel, dbSource, lookupStandard, standardsFor, typoOf, type CodeContext, type Curriculum } from './standards';
import type { DocContext } from './context';
import { GG_AUDIT, GG_GUIDE_2026, packForContext } from './rulepacks';
import { checkExamEssay } from './exam-essay';
import { checkWeightConflicts } from './weight-conflicts';
import { checkPerformance, aiGuidance } from './performance';
import { LONG_WEEKS, parseWhen } from './schedule';
import type {
  Assessment,
  Card,
  CellRef,
  CheckInput,
  CheckResult,
  CompareRow,
  PassedCheck,
  Severity,
} from './types';

// ---------- 근거 원문 ----------

export const GG_2026 = '경기도교육청 「2026학년도 중등 학생평가 및 학업성적관리 이해하기」';
export const J7_SOURCE_TEXT =
  '수행 수준(채점기준)을 과제 수행률(%), 분량, 감점, 지적 횟수, 출석률 등으로 제시하는 것은 지양합니다.';
export const J7_PAGE = '28쪽 Ⅲ.3.나 (중학교 예시 31쪽)';
export const J7_URL = 'https://www.goe.go.kr/resource/goe/na/bbs_2675/2026/02/58bdfa90-f02e-41dc-b6a5-f03a65f81e61.pdf';
export const SCHOOL_RULE_NOTE = '학교 학업성적관리규정도 확인하세요.';
/** 문맥이 없으면(팀이 만든 예시 문서) 2022 개정 중학교 정보로 본다 */
const DEFAULT_CTX: DocContext = { subject: '정보', grades: [], curriculum: '2022', curriculumBasis: 'unknown' };
export const ctxOf = (input: CheckInput): DocContext => input.context ?? DEFAULT_CTX;
const codeCtx = (c: DocContext): CodeContext => ({ subject: c.subject, curriculum: c.curriculum });
const applied = (c: DocContext): Curriculum | undefined => (c.curriculum === '2015' || c.curriculum === '2022' ? c.curriculum : undefined);
const sourceOf = (c: DocContext) => dbSource(applied(c) ?? '2022', c.subject);
const gradeLabel = (c: DocContext, g?: number) => (c.year && (g || c.grades.length) ? `${c.year}학년도 ${g ?? c.grades.join('·')}학년` : '이 문서');
/** 이 칸이 속한 학년의 적용 교육과정 (학년도·학년을 확실히 알 때만) */
function curAt(c: DocContext, at?: CellRef): { cur?: Curriculum; grade?: number } {
  if (c.curriculumBasis !== 'year-grade' || !c.year) return { cur: applied(c) };
  const g = at && c.tableGrades ? c.tableGrades[at.table] : c.grades.length === 1 ? c.grades[0] : undefined;
  if (!g) return { cur: applied(c) };
  if (at && reliable && !reliable.has(at.table)) return { cur: undefined };
  return { cur: curriculumFor(c.year, g), grade: g };
}

/**
 * 학년 표지를 잘못 따라간 표를 걸러 낸다: 표 안의 성취기준 대부분이 그 학년의 적용 교육과정과 맞을 때만
 * 그 표에서 '다른 교육과정' 판정을 한다. 실제 실수는 대개 맞는 코드들 사이에 한두 개 섞여 있다.
 */
let reliable: Set<number> | null = null;
function computeReliable(input: CheckInput) {
  reliable = null;
  const c = ctxOf(input);
  if (c.curriculumBasis !== 'year-grade' || !c.year) return;
  const score = new Map<number, { ok: number; bad: number }>();
  const allExact = new Map<number, boolean>();
  const bump = (t: number, k: 'ok' | 'bad') => { const v = score.get(t) ?? { ok: 0, bad: 0 }; v[k]++; score.set(t, v); };
  const expected = (t: number) => {
    const g = c.tableGrades ? c.tableGrades[t] : c.grades.length === 1 ? c.grades[0] : undefined;
    return g ? curriculumFor(c.year!, g) : undefined;
  };
  for (const ct of input.codeTexts ?? []) {
    const cur = expected(ct.ref.table);
    if (!cur) continue;
    const here = lookupStandard(ct.code, cur), there = lookupStandard(ct.code, cur === '2022' ? '2015' : '2022');
    if (c.tableGrades) allExact.set(ct.ref.table, allExact.get(ct.ref.table) !== false && !!here && sameWording(ct.text, here.text));
    if (here && similarity(ct.text, here.text) >= 0.85) bump(ct.ref.table, 'ok');
    else if (there && similarity(ct.text, there.text) >= 0.85) bump(ct.ref.table, 'bad');
  }
  const codes: { code: string; ref: CellRef }[] = [...input.planStandards];
  for (const a of [...input.plan, ...input.rubric]) for (const e of a.elements) if (e.refs?.standards) for (const code of e.standards) codes.push({ code, ref: e.refs.standards });
  for (const { code, ref } of codes) {
    const cur = expected(ref.table);
    if (!cur) continue;
    const here = lookupStandard(code, cur), there = lookupStandard(code, cur === '2022' ? '2015' : '2022');
    if (here && !there) bump(ref.table, 'ok');
    else if (!here && there) bump(ref.table, 'bad');
  }
  if (!c.tableGrades) {
    // 한 학년 문서: 문서 전체가 대체로 맞으면 모든 표를 믿는다
    let ok = 0, bad = 0;
    score.forEach((v) => { ok += v.ok; bad += v.bad; });
    reliable = ok >= 3 && ok >= 3 * bad ? new Set(score.keys()) : new Set();
    // 코드가 없는 표(요약표 등)도 같은 학년
    if (ok >= 3 && ok >= 3 * bad) for (const a of [...input.plan, ...input.rubric]) reliable.add(a.source.table);
    return;
  }
  // 한 문장만 있는 월별·단원별 표도 학년 표지가 있고 원문이 모두 일치하면 미확정으로 남기지 않는다.
  // 다른 교육과정의 코드가 섞이거나 문장이 다르면 기존의 교차 확인 기준을 그대로 적용한다.
  reliable = new Set([...score.entries()].filter(([t, v]) =>
    (v.ok >= 2 && v.ok >= 3 * v.bad) || (v.bad === 0 && allExact.get(t))).map(([t]) => t));
}

// ---------- 정렬 맵 ----------

export type LinkVia = 'plan' | 'rubric' | 'manual' | null;
export type AlignmentRow = {
  code: string;
  text: string;
  inDb: boolean;
  ref: CellRef;
  cells: { assessmentId: string; via: LinkVia }[];
  linked: boolean;
};

export function buildAlignment(input: CheckInput): AlignmentRow[] {
  const { plan, rubric, planStandards, pairs, links } = input;
  return planStandards.map((s) => {
    const cells = plan.map((a) => {
      let via: LinkVia = null;
      if (a.elements.some((e) => e.standards.includes(s.code))) via = 'plan';
      else if (rubric.some((r) => pairs[r.id] === a.id && r.elements.some((e) => e.standards.includes(s.code)))) via = 'rubric';
      else if (links.some((l) => l.code === s.code && l.assessmentId === a.id)) via = 'manual';
      return { assessmentId: a.id, via };
    });
    const db = lookupStandard(s.code, applied(ctxOf(input))) ?? lookupStandard(s.code);
    return { code: s.code, text: db?.text ?? s.text, inDb: !!db, ref: s.ref, cells, linked: cells.some((c) => c.via) };
  });
}

// ---------- 규칙 ----------

const sum = (xs: (number | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
const fmt = (n: number | undefined, unit: string) => (n === undefined ? '—' : `${n}${unit}`);
const isWritten = (a: Assessment) => /지필|정기\s*시험/.test(a.method ?? '');

function j12(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  const { plan, rubric, pairs } = input;

  // (1) 반영비율 합계 — 평가계획 안에서만 본다. 공시 양식은 요약표(학년·학기)마다 따로 본다.
  const groups = new Map<number | 'all', Assessment[]>();
  for (const a of plan) {
    const k = input.format === 'public' ? a.source.table : 'all';
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const conflicts = checkWeightConflicts(input, cards);
  for (const [gk, group] of groups) {
    const weighted = group.filter((a) => a.weightPercent !== undefined);
    if (!weighted.length) continue;
    // 공시 양식에서 반영비율이 빠진 칸(정기시험 비율을 다른 줄에 적은 표 등)이 있으면 합계를 판정하지 않는다.
    if (input.format === 'public' && (weighted.length !== group.length || weighted.length < 2 || group.some((a) => a.incomplete))) continue;
    const total = sum(weighted.map((a) => a.weightPercent));
    if (Math.abs(total - 100) > 1e-9) {
      cards.push({
        key: gk === 'all' ? 'J12-weight-sum' : `J12-weight-sum:${gk}`,
        rule: 'J12',
        severity: 'red',
        strength: '사실',
        title: `반영비율 합계가 ${total}%예요 (100%가 아님)`,
        locations: weighted.map((a) => a.refs?.weightPercent ?? a.source),
        quote: weighted.map((a) => `${a.name} ${fmt(a.weightPercent, '%')}`).join(' + ') + ` = ${total}%`,
        basis: { source: input.format === 'public' ? '같은 문서 안 대조 · 사실 확인' : '두 문서 대조 · 사실 확인', text: '평가계획의 학기 반영비율은 모두 더해 100%여야 합니다.' },
        actions: ['fix', 'memo'],
        fix: `반영비율을 더해 100%가 되게 고치세요. 지금은 ${total - 100 > 0 ? `${total - 100}%p 많아요` : `${100 - total}%p 모자라요`}.`,
      });
    } else if (gk === 'all' || !conflicts.has(gk)) {
      passed.push({ rule: 'J12-weight', label: '반영비율 합계', detail: `${weighted.length}개 평가 합계 100%` });
    }
  }

  if (input.format === 'public') return j12Public(input, cards, passed);

  // (2) 짝지은 평가: 만점 vs 채점기준표 배점 합계
  let okPairs = 0;
  for (const r of rubric) {
    const p = plan.find((x) => x.id === pairs[r.id]);
    if (!p) {
      cards.push({
        key: `J12-unpaired-rubric:${normalizeName(r.name)}`,
        rule: 'J12',
        severity: 'gray',
        strength: '사실',
        title: `채점기준표의 ‘${r.name}’과 짝을 이루는 평가를 찾지 못했어요`,
        locations: [r.source],
        quote: `채점기준표 평가명: ${r.name}`,
        basis: { source: '두 문서 대조 · 연결 확인', text: '이름이 달라 자동으로 짝짓지 못했어요. 확인 화면에서 같은 평가를 지정하면 배점을 비교합니다.' },
        actions: ['link', 'memo'],
        fix: '확인 화면의 ‘같은 평가 짝짓기’에서 평가계획의 평가를 골라 주세요.',
      });
      continue;
    }
    const rubricTotal = sum(r.elements.map((e) => e.points));
    const hasPoints = r.elements.some((e) => e.points !== undefined);
    const compare = compareRows(p, r);

    if (p.maxScore !== undefined && hasPoints && rubricTotal !== p.maxScore) {
      const diffEls = p.elements.flatMap((pe) => {
        const re = r.elements.find((x) => normalizeName(x.name) === normalizeName(pe.name));
        return re && re.points !== pe.points ? [{ pe, re }] : [];
      });
      const pts = (els: typeof p.elements) => els.map((e) => e.refs?.points).filter((x): x is CellRef => !!x);
      cards.push({
        key: `J12-max:${normalizeName(p.name)}`,
        rule: 'J12',
        severity: 'red',
        strength: '사실',
        title: `‘${p.name}’ 만점은 ${p.maxScore}점인데 채점기준표 배점 합계는 ${rubricTotal}점이에요`,
        locations: [p.refs?.maxScore ?? p.source, ...pts(p.elements), ...pts(r.elements)],
        emphasis: [p.refs?.maxScore ?? p.source, ...diffEls.flatMap(({ pe, re }) => [pe.refs?.points, re.refs?.points]).filter((x): x is CellRef => !!x)],
        fix:
          `채점기준표 배점을 더해 ${p.maxScore}점이 되게 하거나, 평가계획 만점을 ${rubricTotal}점으로 고치세요.` +
          diffEls.map(({ pe, re }) => ` ‘${pe.name}’ 배점이 평가계획 ${fmt(pe.points, '점')}, 채점기준표 ${fmt(re.points, '점')}로 달라요.`).join(''),
        quote: `평가계획서 만점 ${p.maxScore}점 · 채점기준표 배점 ${r.elements.map((e) => fmt(e.points, '')).join(' + ')} = ${rubricTotal}점`,
        basis: {
          source: '두 문서 대조 · 사실 확인',
          text: '교사가 같은 평가로 짝지은 두 문서에서, 평가계획의 만점과 채점기준표 배점의 합은 같아야 합니다. 반영비율(%)은 비교에 쓰지 않습니다.',
        },
        actions: ['fix', 'memo'],
        compare,
      });
    } else if (p.maxScore !== undefined && hasPoints) okPairs++;

    // (3) 평가요소 이름·개수 — 세분화 가능성이 있어 회색
    const pn = p.elements.map((e) => normalizeName(e.name)).sort();
    const rn = r.elements.map((e) => normalizeName(e.name)).sort();
    if (pn.join('|') !== rn.join('|')) {
      const finer = r.elements.length > p.elements.length ? '채점기준표가 더 잘게 나눴을 수 있어요.' : r.elements.length < p.elements.length ? '평가계획이 더 잘게 나눴을 수 있어요.' : '이름만 다를 수 있어요.';
      cards.push({
        key: `J12-elements:${normalizeName(p.name)}`,
        rule: 'J12',
        severity: 'gray',
        strength: '사실',
        title: `‘${p.name}’ 평가요소 구성이 달라요 (평가계획 ${p.elements.length}개 · 채점기준표 ${r.elements.length}개)`,
        locations: [...p.elements, ...r.elements].map((e) => e.refs?.name).filter((x): x is CellRef => !!x),
        quote: `평가계획: ${p.elements.map((e) => e.name).join(', ')}\n채점기준표: ${r.elements.map((e) => e.name).join(', ')}`,
        basis: { source: '두 문서 대조 · 연결 확인', text: `${finer} 오류로 단정하지 않고 두 문서가 같은 내용을 가리키는지 확인을 요청합니다.` },
        actions: ['memo', 'fix'],
        fix: '같은 내용을 나눈 것이라면 이유를 메모하고 넘기세요. 다른 내용이라면 두 문서의 평가요소를 맞추세요.',
        compare,
      });
    }

    // (4) 성취기준 목록 대응
    const ps = new Set(p.elements.flatMap((e) => e.standards));
    const rs = new Set(r.elements.flatMap((e) => e.standards));
    const onlyP = [...ps].filter((c) => !rs.has(c));
    const onlyR = [...rs].filter((c) => !ps.has(c));
    if (onlyP.length || onlyR.length) {
      cards.push({
        key: `J12-standards:${normalizeName(p.name)}`,
        rule: 'J12',
        severity: 'gray',
        strength: '사실',
        title: `‘${p.name}’ 성취기준 목록이 두 문서에서 서로 대응하지 않아요`,
        locations: [...p.elements, ...r.elements].map((e) => e.refs?.standards).filter((x): x is CellRef => !!x),
        quote: [onlyP.length ? `평가계획에만: ${onlyP.join(' ')}` : '', onlyR.length ? `채점기준표에만: ${onlyR.join(' ')}` : ''].filter(Boolean).join('\n'),
        basis: { source: '두 문서 대조 · 연결 확인', text: '같은 평가라면 두 문서의 성취기준 코드가 대응해야 합니다. 한쪽에서 일부만 적었을 수 있어 확인을 요청합니다.' },
        actions: ['fix', 'memo'],
        fix: `두 문서에 같은 성취기준 코드를 적으세요.${onlyP.length ? ` 채점기준표에 ${onlyP.join(' ')}이(가) 없어요.` : ''}${onlyR.length ? ` 평가계획에 ${onlyR.join(' ')}이(가) 없어요.` : ''}`,
        compare,
      });
    }
  }

  // (5) 평가계획의 수행평가 중 채점기준표에 짝이 없는 것 (지필은 제외)
  for (const p of plan) {
    if (isWritten(p)) continue;
    if (!/수행/.test(p.method ?? '수행')) continue;
    if (Object.values(pairs).includes(p.id)) continue;
    cards.push({
      key: `J12-unpaired-plan:${normalizeName(p.name)}`,
      rule: 'J12',
      severity: 'gray',
      strength: '사실',
      title: `평가계획의 ‘${p.name}’에 해당하는 채점기준표를 찾지 못했어요`,
      locations: [p.source],
      quote: `평가계획서 평가명: ${p.name} (${p.method ?? '수행'})`,
      basis: { source: '두 문서 대조 · 연결 확인', text: '수행평가는 채점기준표와 짝을 이뤄야 배점을 비교할 수 있습니다. 확인 화면에서 짝을 지정하세요.' },
      actions: ['link', 'memo'],
      fix: '채점기준표에 이 평가가 있다면 확인 화면에서 짝을 지정하고, 없다면 채점기준표를 함께 올려 주세요.',
    });
  }
  if (okPairs) passed.push({ rule: 'J12', label: '만점 = 배점 합계', detail: `짝지은 ${okPairs}개 평가 일치` });
}

/**
 * 공시 양식(한 파일): 요약표의 영역 만점과 수행평가 세부기준의 영역 만점을 대조한다.
 * 요약표에서 한 영역을 두 칸으로 나눈 경우(예: 프로그램 논술 20 + 프로그램 작성 20 = 40)는 이름이 같은 칸을 더한다.
 */
function j12Public(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  let ok = 0;
  const perf = input.plan.filter((a) => a.method !== '지필');
  for (const r of input.rubric) {
    if (r.maxScore === undefined || !r.name) continue;
    const rn = normalizeName(r.name);
    if (rn.length < 2) continue;
    const base = (n: string) => normalizeName(n.replace(/\s*\(\d+\)$/, ''));
    const exact = perf.filter((p) => base(p.name) === rn);
    let all = exact.length ? exact : perf.filter((p) => base(p.name).startsWith(rn));
    // 이름이 똑같은 칸이 여러 개(병합 칸 복사)면 하나만
    all = all.filter((p, i) => all.findIndex((q) => q.source.table === p.source.table && q.name === p.name && q.maxScore === p.maxScore) === i);
    if (!all.length || all.some((p) => p.maxScore === undefined)) continue;
    // 학년별 요약표가 여러 개면 같은 이름이 표마다 있을 수 있다: 어느 한 표에서라도 맞으면 통과
    const byT = new Map<number, Assessment[]>();
    for (const p of all) byT.set(p.source.table, [...(byT.get(p.source.table) ?? []), p]);
    if ([...byT.values()].some((g) => sum(g.map((p) => p.maxScore)) === r.maxScore)) { ok++; continue; }
    const parts = [...byT.values()][0];
    // 요약표가 모든 영역을 100점 척도로 쓰고 반영비율로 환산하는 양식이면 비교하지 않는다
    if (parts.every((p) => p.maxScore === 100) && perf.filter((p) => p.source.table === parts[0].source.table).every((p) => p.maxScore === 100)) continue;
    const total = sum(parts.map((p) => p.maxScore));
    cards.push({
      key: `J12-public-max:${rn}`,
      rule: 'J12',
      severity: 'red',
      strength: '사실',
      title: `‘${r.name}’ 영역 만점이 요약표 ${total}점, 세부기준 ${r.maxScore}점으로 달라요`,
      locations: [...parts.map((p) => p.refs?.maxScore ?? p.source), r.refs?.maxScore ?? r.source],
      quote: `평가 요약표: ${parts.map((p) => `${p.name} ${fmt(p.maxScore, '점')}`).join(' + ')}\n수행평가 세부기준: ${r.name} 영역 만점 ${r.maxScore}점`,
      basis: { source: '같은 문서 안 대조 · 사실 확인', text: '한 계획서 안에서 같은 평가 영역의 만점은 요약표와 세부기준이 같아야 합니다.' },
      actions: ['fix', 'memo'],
      fix: `요약표와 세부기준 중 한쪽을 고쳐 ${r.name}의 만점을 맞추세요.`,
    });
  }
  // 만점과 반영비율이 1:1로 쓰인 표에서 한 칸만 어긋난 경우 (예: 30점(20%))
  const byTable = new Map<number, Assessment[]>();
  for (const a of input.plan) byTable.set(a.source.table, [...(byTable.get(a.source.table) ?? []), a]);
  for (const [, as] of byTable) {
    if (as.some((a) => a.incomplete)) continue;
    const both = as.filter((a) => a.method !== '지필' && a.maxScore !== undefined && a.weightPercent !== undefined);
    if (both.length < 3) continue;
    const same = both.filter((a) => a.maxScore === a.weightPercent);
    const off = both.filter((a) => a.maxScore !== a.weightPercent);
    if (off.length !== 1 || same.length < 2) continue;
    const a = off[0];
    // 이 칸만 만점과 같게 고치면 표의 반영비율 합계가 정확히 100%가 될 때: 하나의 오류로 보고 바로 고치기를 붙인다
    const tableTotal = sum(as.map((x) => x.weightPercent));
    const sumCard = cards.findIndex((c) => c.key === `J12-weight-sum:${a.source.table}`);
    const wRef = a.refs?.weightPercent;
    const wCell = wRef && input.cells ? input.cells(wRef) : undefined;
    if (sumCard >= 0 && Math.abs(tableTotal - a.weightPercent! + a.maxScore! - 100) < 1e-9 && wRef && wCell?.includes(`${a.weightPercent}%`)) {
      cards.splice(sumCard, 1);
      cards.push({
        key: `J12-public-ratio:${normalizeName(a.name)}`,
        rule: 'J12',
        severity: 'red',
        strength: '사실',
        title: `반영비율 합계가 ${tableTotal}%예요 (‘${a.name}’ ${a.weightPercent}% 확인)`,
        locations: [wRef],
        emphasis: [wRef],
        quote: `${as.map((x) => `${x.name} ${fmt(x.maxScore, '점')}(${fmt(x.weightPercent, '%')})`).join(' · ')}\n반영비율 합계 ${tableTotal}%`,
        basis: { source: '같은 문서 안 대조 · 사실 확인', text: `같은 표의 다른 영역은 모두 만점과 반영비율이 같습니다. 이 칸만 ${a.maxScore}%로 고치면 반영비율 합계가 100%가 됩니다.` },
        actions: ['fix', 'memo'],
        fix: `${a.name}의 반영비율을 ${a.maxScore}%로 고치세요. 한 칸으로 '합계 100%'와 '만점–비율 일치'가 함께 맞춰집니다.`,
        replace: { from: `${a.weightPercent}%`, to: `${a.maxScore}%` },
      });
      continue;
    }
    cards.push({
      key: `J12-public-ratio:${normalizeName(a.name)}`,
      rule: 'J12',
      severity: 'red',
      strength: '사실',
      title: `‘${a.name}’만 만점 ${a.maxScore}점과 반영비율 ${a.weightPercent}%가 달라요`,
      locations: [a.refs?.maxScore ?? a.source],
      quote: both.map((x) => `${x.name} ${fmt(x.maxScore, '점')}(${fmt(x.weightPercent, '%')})`).join(' · '),
      basis: { source: '같은 문서 안 대조 · 사실 확인', text: '같은 표의 다른 영역은 모두 만점과 반영비율이 같게 적혀 있습니다. 한 칸만 다르면 숫자를 옮겨 적다 생긴 차이일 수 있습니다.' },
      actions: ['fix', 'memo'],
      fix: `${a.name}의 만점과 반영비율 중 맞는 값을 확인해 고치세요.`,
    });
  }
  if (ok) passed.push({ rule: 'J12', label: '요약표 만점 = 세부기준 만점', detail: `${ok}개 영역 일치` });
}

/** 두 문서를 나란히 비교할 줄. 다른 값만 differs=true. */
function compareRows(p: Assessment, r: Assessment): CompareRow[] {
  const rows: CompareRow[] = [];
  const rTotal = sum(r.elements.map((e) => e.points));
  rows.push({ label: '만점 / 배점 합계', plan: fmt(p.maxScore, '점'), rubric: `${rTotal}점`, differs: p.maxScore !== undefined && p.maxScore !== rTotal });
  const used = new Set<number>();
  for (const pe of p.elements) {
    const idx = r.elements.findIndex((re, i) => !used.has(i) && normalizeName(re.name) === normalizeName(pe.name));
    if (idx >= 0) {
      used.add(idx);
      const re = r.elements[idx];
      rows.push({ label: pe.name, plan: fmt(pe.points, '점'), rubric: fmt(re.points, '점'), differs: pe.points !== re.points });
    } else rows.push({ label: pe.name, plan: fmt(pe.points, '점'), rubric: undefined, differs: true });
  }
  r.elements.forEach((re, i) => {
    if (!used.has(i)) rows.push({ label: re.name, plan: undefined, rubric: fmt(re.points, '점'), differs: true });
  });
  rows.push({ label: '반영비율 (비교하지 않음)', plan: fmt(p.weightPercent, '%'), rubric: '—', differs: false });
  return rows;
}

export { typoOf } from './standards';

function j4(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  const ctx = ctxOf(input);
  const cc = codeCtx(ctx);
  const cur = applied(ctx);
  const where = new Map<string, CellRef[]>();
  const add = (code: string, at?: CellRef) => {
    if (!where.has(code)) where.set(code, []);
    if (at && !where.get(code)!.some((x) => x.table === at.table && x.row === at.row && x.col === at.col)) where.get(code)!.push(at);
  };
  input.planStandards.forEach((s) => add(s.code, s.ref));
  (input.codeTexts ?? []).forEach((s) => add(s.code, s.ref));
  for (const a of [...input.plan, ...input.rubric]) for (const e of a.elements) for (const c of e.standards) add(c, e.refs?.standards);

  let valid = 0;
  for (const [code, allLocs] of where) {
    // 학년별로 적용 교육과정이 다를 수 있어 칸마다 판정한다
    const per = allLocs.map((l) => ({ l, ...curAt(ctx, l) }));
    const bad = per.filter((p) => classifyCode(code, { subject: ctx.subject, curriculum: p.cur }) !== 'valid');
    if (!bad.length && allLocs.length) {
      // 표의 학년을 확정할 수 없으면 양쪽 DB 중 한 곳에 있다는 것만으로 해당 학년의 코드라고 할 수 없다.
      if (cur && !lookupStandard(code, cur)) {
        cards.push({
          key: 'J4-check:' + code, rule: 'J4', severity: 'gray', strength: '사실',
          title: code + '의 적용 학년을 확인해 주세요', locations: allLocs, quote: code,
          basis: { source: dbSource(cur, ctx.subject), text: '문서에 표시된 학년의 교육과정에서 이 코드를 찾지 못했어요.' },
          actions: ['memo'], fix: '이 표의 학년과 적용 교육과정을 먼저 확인해 주세요.',
        });
      } else valid++;
      continue;
    }
    const locs = bad.length ? bad.map((b) => b.l) : allLocs;
    const st = classifyCode(code, { subject: ctx.subject, curriculum: bad[0]?.cur ?? cc.curriculum });
    if (st === 'valid') { valid++; continue; }
    const grade = bad[0]?.grade;
    const curHere = bad[0]?.cur ?? cur;
    const typo = st === 'other-subject' ? null : typoOf(code, cc);
    if (typo) {
      const t = lookupStandard(typo, cur) ?? lookupStandard(typo)!;
      cards.push({
        key: `J4-typo:${code}`,
        rule: 'J4',
        severity: 'red',
        strength: '사실',
        title: `${code}는 ${typo}를 잘못 적은 것 같아요`,
        locations: locs,
        quote: `문서에 적힌 코드: ${code}\n가까운 코드: ${typo} ${t.text}`,
        basis: { source: dbSource(t.curriculum, t.subject), page: t.page ? `PDF ${t.page}쪽` : undefined, text: `${code}라는 코드는 없습니다. 한 글자만 다른 ${typo}가 ${curriculumLabel(t.curriculum)} 중학교 ${t.subject} 성취기준에 있습니다.` },
        actions: ['fix', 'memo'],
        fix: `${typo}로 고치세요.`,
        replace: { from: code, to: typo },
      });
      continue;
    }
    if (st === 'other-curriculum' && curHere) {
      const other = lookupStandard(code)!;
      const sure = ctx.curriculumBasis === 'year-grade' && !!grade;
      cards.push({
        key: `J4-curriculum:${code}`,
        rule: 'J4',
        severity: sure ? 'red' : 'gray',
        strength: '사실',
        title: `${code}는 ${curriculumLabel(other.curriculum)} 교육과정에만 있는 코드예요`,
        locations: locs,
        quote: `문서에 적힌 코드: ${code} (${curriculumLabel(other.curriculum)}: ${other.text})`,
        basis: {
          source: dbSource(curHere, ctx.subject),
          text: sure
            ? `${gradeLabel(ctx, grade)}은 ${curriculumLabel(curHere)} 교육과정을 적용합니다(중학교 2022 개정: 2025학년도 1학년부터 한 학년씩). ${curriculumLabel(curHere)} ${ctx.subject} 성취기준에는 이 코드가 없습니다.`
            : `이 문서의 다른 성취기준은 ${curriculumLabel(curHere)} 문장과 같은데, 이 코드는 ${curriculumLabel(other.curriculum)}에만 있습니다.`,
        },
        actions: ['fix', 'memo'],
        fix: `${curriculumLabel(curHere)} ${ctx.subject} 성취기준 코드로 고치세요.`,
      });
      continue;
    }
    if (st === 'not-in-db') {
      const pool = curHere ? standardsFor(ctx.subject ?? '', curHere) : [];
      const prefix = code.slice(0, code.length - 3);
      const siblings = pool.filter((s) => s.code.startsWith(prefix)).map((s) => s.code);
      const label = curHere ? `${curriculumLabel(curHere)} 중학교 ${ctx.subject}` : `중학교 ${ctx.subject ?? ''}`;
      cards.push({
        key: `J4-missing:${code}`,
        rule: 'J4',
        severity: 'red',
        strength: '사실',
        title: `${code}는 ${label} 성취기준에 없는 코드예요`,
        locations: locs,
        quote: `문서에 적힌 코드: ${code}`,
        basis: {
          source: sourceOf(ctx),
          text: siblings.length
            ? `같은 영역에는 ${siblings[0]}~${siblings[siblings.length - 1]}(${siblings.length}개)만 있습니다.`
            : `2015·2022 개정 중학교 성취기준 어디에도 이 코드가 없습니다.`,
        },
        actions: ['fix', 'memo'],
        fix: siblings.length ? `같은 영역 코드(${siblings[0]}~${siblings[siblings.length - 1]}) 중 이 평가가 다루는 코드로 고치세요.` : `${label} 성취기준 코드로 고치세요.`,
      });
      continue;
    }
    // 다른 교과 코드(융합 수업)나 고교·학교자율시간 과목 코드는 오류로 보지 않는다.
    if (input.format === 'public' || st === 'other-subject') continue;
    cards.push({
      key: `J4-scope:${code}`,
      rule: 'J4',
      severity: 'gray',
      strength: '사실',
      title: `${code}는 중학교 교과 성취기준 코드 모양이 아니에요`,
      locations: locs,
      quote: `문서에 적힌 코드: ${code}`,
      basis: { source: sourceOf(ctx), text: '고교 과목, 학교자율시간 과목 등 중학교 교과 DB 밖의 코드는 실재 여부를 판정하지 않습니다.' },
      actions: ['memo'],
      fix: '의도한 코드라면 메모하고 넘기세요.',
    });
  }
  if (valid && !cards.some((c) => c.rule === 'J4') && !input.malformed?.length)
    passed.push({ rule: 'J4', label: '성취기준 코드 실재', detail: `코드 ${valid}개 모두 ${cur ? curriculumLabel(cur) + ' ' : ''}${ctx.subject ?? ''} DB에 있음` });
}

const J7_PATTERNS: { label: string; re: RegExp }[] = [
  // 수행률: '수행률·완성률' 낱말이나, %가 도달·완성·작성 같은 수행 정도를 나타낼 때만 (문제 지문의 '50% 할인' 등은 제외)
  { label: '과제 수행률', re: /(?:수행률|완성률|달성률|과제\s*수행\s*정도|\d+(?:\.\d+)?\s*%\s*(?:이상|이하|미만|초과|정도|가량)?\s*(?:을|를|만큼)?\s*(?:도달|완성|수행|작성|해결|달성|구현|제출|정확))/ },
  { label: '분량', re: /(?:분량|(?:A4\s*)?\d+\s*(?:쪽|장|매|페이지|글자|자|줄|문단)\s*(?:이상|이내|이하|미만))/ },
  { label: '감점', re: /감점/ },
  { label: '지적 횟수', re: /(?:지적\s*(?:횟수|\d+\s*회)|\d+\s*회\s*(?:이상\s*)?지적)/ },
  { label: '출석률', re: /출석률|출석\s*(?:일수|횟수|여부)/ },
  { label: '제출 여부', re: /제출\s*(?:여부|만\s*(?:해도|하면|한\s*경우))|(?:기한\s*내\s*)?제출\s*시\s*\d+\s*점|제출한\s*경우\s*\d+\s*점/ },
];

/** 채점기준이 아니라 학생이 만들 프로그램·문제 지문을 설명하는 문장 (예: "점수 변수 감점 알고리즘을 구현") */
const TASK_CONTEXT = /(변수|연산|알고리즘|프로그램|코드|함수|조건문|반복문|게임|캐릭터|스프라이트|<조건>|할인|요금)/;

export function findDiscouraged(text: string): { label: string; match: string }[] {
  const out: { label: string; match: string }[] = [];
  for (const line of text.split('\n')) {
    for (const p of J7_PATTERNS) {
      // '읽은 분량과 감상 기록'은 독서일지 항목이다. 같은 문장에 별도의 길이 제한이 있으면 계속 검사한다.
      const target = p.label === '분량'
        ? line.replace(/(?:읽은|읽었던|독서한|독서)\s*분량(?=\s*(?:과|및|,|·|등|을\s*(?:기록|기입|적|작성|표시)))/g, '')
        : line;
      const m = target.match(p.re);
      if (!m) continue;
      const tail = target.slice(m.index! + m[0].length).replace(/\s+/g, '');
      if (/^(?:을|를|은|는|이|가|에따라|으로|로)?(?:채점|평가|점수|성적|배점)?(?:기준|대상|요소)?(?:으로|로|에|에서|이|가)?(?:반영|적용|포함|평가|채점)?(?:하지않|되지않|제외|아님|아니|없음|하지말)/.test(tail)) continue;
      // 영양·식품의 '1인 1회 분량', '섭취 분량' 등은 글 분량이 아니다
      if (p.label === '분량' && /(1인\s*1회|섭취|권장|식품|영양)/.test(line)) continue;
      if ((p.label === '감점' || p.label === '과제 수행률') && TASK_CONTEXT.test(line) && !/(도달|완성|수행률|완성률|달성률)/.test(m[0])) continue;
      if (!out.some((o) => o.label === p.label)) out.push({ label: p.label, match: m[0].trim() });
    }
  }
  return out;
}

/** 낱말 끝소리에 맞는 '로/으로' (받침 없음·ㄹ받침 → 로) */
export function euro(word: string): string {
  const c = word.trim().slice(-1).charCodeAt(0);
  if (c < 0xac00 || c > 0xd7a3) return '(으)로';
  const jong = (c - 0xac00) % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

function j7(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  let checked = 0;
  for (const a of input.rubric)
    for (const e of a.elements) {
      if (!e.rubricText) continue;
      checked++;
      const hits = findDiscouraged(e.rubricText);
      if (!hits.length) continue;
      cards.push({
        key: `J7:${normalizeName(a.name)}:${normalizeName(e.name)}`,
        rule: 'J7',
        severity: 'orange',
        strength: '권고',
        title: `‘${e.name}’에서 ${hits.map((h) => `‘${h.match}’`).join(', ')} 표현이 점수에 반영되는지 확인하세요`,
        locations: e.refs?.rubricText ? [e.refs.rubricText] : [a.source],
        quote: e.rubricText,
        highlights: hits.map((h) => h.match),
        basis: hits.every((h) => h.label === '제출 여부')
          ? { source: GG_AUDIT.source, text: GG_AUDIT.submit, url: GG_AUDIT.url }
          : { source: GG_2026, page: J7_PAGE, text: J7_SOURCE_TEXT, url: J7_URL, quoted: true },
        actions: ['fix', 'memo'],
        note: SCHOOL_RULE_NOTE,
        fix: '이 표현만으로 점수를 정한다면 성취기준의 핵심 행동을 수준별로 적어 주세요. 과제 방법이나 경기 규칙만 설명한 경우에는 원문을 유지하세요.',
      });
    }
  if (checked && !cards.some((c) => c.rule === 'J7'))
    passed.push({ rule: 'J7', label: '채점기준 표현', detail: `채점기준 ${checked}칸에서 지양 표현 없음` });
}

function j6(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  // 표를 읽지 못한 문서(PDF 등)는 평가 목록이 비어 있어 연결을 따질 수 없다
  if (input.format === 'public' && !input.plan.length) return;
  const rows = buildAlignment(input);
  if (input.format === 'public') {
    // 평가 쪽에 코드가 하나도 없으면 연결을 잴 수 없다
    const anyCodes = [...input.plan, ...input.rubric].some((a) => a.elements.some((e) => e.standards.length));
    if (!anyCodes) return;
    const un = rows.filter((r) => !r.linked);
    if (un.length) {
      cards.push({
        key: 'J6-public',
        rule: 'J6',
        severity: 'gray',
        strength: '사실',
        title: `수업 계획의 성취기준 ${rows.length}개 중 ${un.length}개가 평가와 연결되지 않았어요`,
        locations: un.map((r) => r.ref),
        quote: un.map((r) => `${r.code} ${r.text.slice(0, 40)}${r.text.length > 40 ? '…' : ''}`).join('\n'),
        basis: {
          source: '성취기준–평가 연결 확인',
          text: '평가 요약표·세부기준에 적힌 성취기준 코드와 맞춰 본 결과입니다. 실제로 가르치거나 평가하지 않았다는 뜻은 아니며, 학기 중 다른 방법으로 확인할 수도 있습니다.',
        },
        actions: ['link', 'memo'],
        fix: '성취기준 연결 화면에서 연결을 확인하세요. 평가할 성취기준이라면 평가 요소 표에 코드를 적으세요.',
      });
    } else if (rows.length) passed.push({ rule: 'J6', label: '성취기준–평가 연결', detail: `성취기준 ${rows.length}개 모두 평가와 연결` });
    return;
  }
  for (const row of rows) {
    if (row.linked) continue;
    cards.push({
      key: `J6:${row.code}`,
      rule: 'J6',
      severity: 'gray',
      strength: '사실',
      title: `${row.code}가 어떤 평가와도 연결되지 않았어요`,
      locations: [row.ref],
      quote: `${row.code} ${row.text}`,
      basis: {
        source: '성취기준–평가 연결 확인',
        text: '문서에서 연결을 찾지 못했다는 뜻이며, 실제로 가르치거나 평가하지 않았다는 뜻은 아닙니다. 교육적 타당성은 자동으로 판정하지 않습니다.',
      },
      actions: ['link', 'memo'],
      fix: '성취기준 연결 화면에서 이 성취기준을 다루는 평가 칸을 눌러 연결하거나, 평가 요소 표에 코드를 적으세요.',
    });
  }
  if (rows.length && rows.every((r) => r.linked))
    passed.push({ rule: 'J6', label: '성취기준–평가 연결', detail: `성취기준 ${rows.length}개 모두 평가와 연결` });
}

/** 두 문장이 얼마나 같은지 (글자 두 개씩 묶어 겹치는 비율, 0~1) */
export function similarity(a: string, b: string): number {
  const clean = (s: string) => s.replace(/[\s⋅·ㆍ‧∙・･․,.\-()「」'"]/g, '');
  const grams = (s: string) => { const g = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); g.set(k, (g.get(k) ?? 0) + 1); } return g; };
  const A = grams(clean(a)), B = grams(clean(b));
  let inter = 0, na = 0, nb = 0;
  A.forEach((v, k) => { na += v; inter += Math.min(v, B.get(k) ?? 0); });
  B.forEach((v) => { nb += v; });
  return na + nb ? (2 * inter) / (na + nb) : 0;
}

/** 바꿔 넣을 고시 문장의 끝 마침표를 문서 쪽 표기에 맞춘다. 문서 문장에 마침표가 없으면 칸에 남은 마침표와 겹치지 않게 뺀다. */
function sameEnding(from: string, to: string): string {
  return /[.。]\s*$/.test(from) ? to : to.replace(/[.。]\s*$/, '');
}

/**
 * J5 성취기준 문구.
 * (1) 적용 교육과정이 확실한데 문장이 다른 교육과정(예: 2015 개정) 고시 문장과 같으면 빨강 — 이전 교육과정 문구가 남은 것.
 * (2) 한 문서 안에서 같은 코드를 고시 원문과 다른 문장으로도 적었으면 회색.
 * 재구성·학년 불명 등 원문 일치를 입증할 수 없는 경우에는 교사에게 확인을 요청한다.
 */
function wording(s: string) {
  // 같은 구두점의 문자인코딩 차이만 없앤다. 숫자, 단어, 구두점의 유무는 그대로 둔다.
  return s.normalize('NFC').replace(/[\s\u200B\uFEFF]+/g, '').replace(/[⋅ㆍ‧∙・･․]/g, '·')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/，/g, ',').replace(/[.。．]$/, '');
}
function sameWording(a: string, b: string) {
  return !!wording(a) && wording(a) === wording(b);
}

/** 문구는 한 번만 예시로 보여도 원문 위치는 서로 다른 칸마다 남긴다. */
function distinctCells(items: { ref: CellRef }[]): CellRef[] {
  return [...new Map(items.map(({ ref }) => [[ref.doc, ref.table, ref.row, ref.col].join(':'), ref])).values()];
}

function j5(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  const ctx = ctxOf(input);
  const by = new Map<string, { text: string; ref: CellRef; cur?: Curriculum; grade?: number }[]>();
  for (const ct of input.codeTexts ?? []) {
    const at = curAt(ctx, ct.ref);
    if (classifyCode(ct.code, { subject: ctx.subject, curriculum: at.cur }) !== 'valid') continue;
    by.set(ct.code, [...(by.get(ct.code) ?? []), { ...ct, ...at }]);
  }
  let checked = 0;
  for (const [code, items] of by) {
    // (1) 학년도·학년으로 적용 교육과정을 아는 칸에서, 문장이 다른 교육과정 원문과 같은 경우
    const old = items.filter((it) => {
      if (!it.grade || !it.cur) return false;
      const here = lookupStandard(code, it.cur), there = lookupStandard(code, it.cur === '2022' ? '2015' : '2022');
      return !!here && !!there && similarity(it.text, there.text) >= 0.9 && similarity(it.text, here.text) < 0.8;
    });
    if (old.length) {
      const here = lookupStandard(code, old[0].cur)!, there = lookupStandard(code, old[0].cur === '2022' ? '2015' : '2022')!;
      cards.push({
        key: `J5-old:${code}`,
        rule: 'J5',
        severity: 'red',
        strength: '사실',
        title: `${code} 문장이 ${curriculumLabel(there.curriculum)} 교육과정 문장이에요`,
        locations: distinctCells(old),
        quote: `문서: ${old[0].text}\n${curriculumLabel(here.curriculum)} 원문: ${here.text}`,
        basis: {
          source: dbSource(here.curriculum, here.subject),
          page: here.page ? `PDF ${here.page}쪽` : undefined,
          text: `${gradeLabel(ctx, old[0].grade)}은 ${curriculumLabel(here.curriculum)} 교육과정을 적용합니다. 같은 코드라도 두 교육과정의 성취기준 내용이 다릅니다.`,
        },
        actions: ['fix', 'memo'],
        fix: `${code} 문장을 ${curriculumLabel(here.curriculum)} 원문으로 바꾸고, 평가 요소가 새 성취기준과 맞는지 확인하세요.`,
        replace: { from: old[0].text, to: sameEnding(old[0].text, here.text) },
      });
      continue;
    }
    // (2) 같은 문서 안 다른 문구 (같은 교육과정 칸끼리)
    const cur = items[0].cur ?? applied(ctx);
    const pick = (cur ? lookupStandard(code, cur) : undefined) ?? lookupStandard(code)!;
    const official = pick.text;
    const sims = items.map((it) => ({ ...it, sim: similarity(it.text, official), prefix: it.text.replace(/\s/g, '').startsWith(official.replace(/\s/g, '').slice(0, 25)) }));
    const match = sims.filter((x) => x.sim >= 0.92);
    const differ = sims.filter((x) => x.sim < 0.85 && !x.prefix && (!x.cur || x.cur === pick.curriculum));
    if (!match.length || !differ.length || ctx.curriculum === 'mixed' || !cur) {
      const uncertain = items.filter((it) => {
        const curr = it.cur ?? applied(ctx);
        const original = curr && lookupStandard(code, curr);
        return !original || !sameWording(it.text, original.text);
      });
      if (!uncertain.length) { checked++; continue; }
      const example = uncertain[0];
      const refCur = example.cur ?? applied(ctx);
      const reference = refCur && lookupStandard(code, refCur);
      const elsewhere = lookupStandard(code, refCur === '2022' ? '2015' : '2022');
      const sameOther = reference && elsewhere && sameWording(example.text, elsewhere.text);
      cards.push({
        key: 'J5-check:' + code, rule: 'J5', severity: 'gray', strength: '사실',
        title: code + (sameOther ? ' 문장이 다른 교육과정의 원문과 같아요. 적용 학년을 확인해 주세요' : '의 성취기준 문장을 확인해 주세요'),
        locations: distinctCells(uncertain),
        quote: '문서: ' + example.text + (reference ? '\n' + curriculumLabel(reference.curriculum) + ' 원문: ' + reference.text : ''),
        basis: { source: reference ? dbSource(reference.curriculum, reference.subject) : '중학교 2015·2022 개정 교육과정 성취기준',
          text: reference ? '문장이 고시 원문과 달라요. 수업에 맞게 재구성한 문장일 수 있어요.' : '이 칸에 적용할 교육과정을 확정할 수 없어요.' },
        actions: ['memo'], fix: '학년도와 학년을 확인한 뒤 원문과 비교하세요. 의도한 재구성이면 그 이유를 메모해 주세요.',
      });
      continue;
    }
    const variants = [...new Map(differ.map((d) => [wording(d.text), d])).values()];
    // 다르게 적은 문장이 사실은 다른 성취기준(다른 코드, 또는 다른 교육과정)의 원문과 같은지
    // 그 칸의 학년(적용 교육과정)을 알 때만 판정한다. 같은 코드의 다른 교육과정 문장은 위 (1)에서 다룬다.
    const other = variants.length === 1 && ctx.subject && variants[0].grade && variants[0].cur
      ? (['2022', '2015'] as Curriculum[])
          .flatMap((c) => standardsFor(ctx.subject!, c))
          .filter((st) => st.code !== code)
          .map((st) => ({ st, sim: similarity(variants[0].text, st.text) }))
          .filter((x) => x.sim >= 0.9)
          .sort((a, b) => b.sim - a.sim)[0]?.st
      : undefined;
    if (other) {
      const oldCur = other.curriculum !== pick.curriculum;
      cards.push({
        key: `J5-swap:${code}`,
        rule: 'J5',
        severity: oldCur ? 'red' : 'orange',
        strength: '사실',
        title: oldCur
          ? `${code} 자리에 ${curriculumLabel(other.curriculum)} ${other.code} 문장을 적었어요`
          : `${code} 자리에 다른 성취기준 ${other.code}의 문장을 적었어요`,
        locations: distinctCells(differ),
        quote: `문서: ${variants[0].text}\n${curriculumLabel(other.curriculum)} ${other.code} 원문: ${other.text}\n${curriculumLabel(pick.curriculum)} ${code} 원문: ${official}`,
        basis: { source: dbSource(pick.curriculum, pick.subject), text: `문서의 문장은 ${curriculumLabel(other.curriculum)} ${other.code}의 고시 문장과 같습니다. ${code}의 고시 문장과는 다릅니다.` },
        actions: ['fix', 'memo'],
        fix: oldCur ? `${code} 문장을 ${curriculumLabel(pick.curriculum)} 원문으로 바꾸고, 평가 요소가 새 성취기준과 맞는지 확인하세요.` : `코드와 문장 중 어느 쪽이 맞는지 확인하세요. 코드가 맞다면 문장을 ${code} 원문으로 바꾸세요.`,
        replace: { from: variants[0].text, to: sameEnding(variants[0].text, official) },
      });
      continue;
    }
    cards.push({
      key: `J5:${code}`,
      rule: 'J5',
      severity: 'gray',
      strength: '사실',
      title: `${code}를 고시 원문과 다른 문장으로도 적었어요`,
      locations: distinctCells([...match, ...differ]),
      emphasis: distinctCells(differ),
      quote: `고시 원문: ${official}\n다르게 적은 곳: ${variants.map((v) => v.text).join(' / ')}`,
      basis: { source: dbSource(pick.curriculum, pick.subject), text: '같은 문서 안에서 같은 코드가 서로 다른 문장으로 적혀 있습니다. 다른 코드의 문장을 옮겨 적었거나 성취기준을 재구성했을 수 있습니다.' },
      actions: ['fix', 'memo'],
      fix: `${code} 문장을 고시 원문으로 맞추세요. 의도한 재구성이라면 메모하고 넘기세요.`,
      replace: variants.length === 1 ? { from: variants[0].text, to: sameEnding(variants[0].text, official) } : undefined,
    });
  }
  if (checked && !cards.some((c) => c.rule === 'J5')) passed.push({ rule: 'J5', label: '성취기준 문구', detail: `코드 ${checked}개 문구가 고시 원문과 일치` });
}

/** J13 반영비율 하한 (규칙팩: 수행평가·논술형) */
function validWeights(group: Assessment[]) {
  return group.length > 0 && group.every((a) => !a.incomplete && a.weightPercent !== undefined && a.weightPercent >= 0 && a.weightPercent <= 100)
    && Math.abs(sum(group.map((a) => a.weightPercent)) - 100) <= 1e-9;
}

function j13(input: CheckInput, cards: Card[], passed: PassedCheck[], pending: string[]) {
  const ctx = ctxOf(input);
  const pack = packForContext(ctx);
  if (!pack || input.format !== 'public') return;
  let essays = 0, performances = 0;
  const start = pending.length;
  // 표에 별도로 명시된 학기 논술형 비율은 독립적으로 대조한다.
  for (const e of input.essay ?? []) {
    if (input.weightConflicts?.some((x) => x.table === e.table && x.kind === 'essay')) {
      pending.push('논술형 세부 비율과 합계를 대조한 뒤 하한을 다시 점검하세요.');
      continue;
    }
    // 표의 성취기준 코드로 본 교과가 문서 교과와 다르면 그 교과 기준으로 (체육·예술 20%)
    const subj = e.subject ?? ctx.subject ?? '';
    const arts = pack.essayMin.artsSubjects.includes(subj) || (!e.subject && pack.essayMin.artsSubjects.includes(ctx.subject ?? ''));
    const min = arts ? pack.essayMin.arts : pack.essayMin.value;
    if (e.total > 100 || e.total < 0 || !Number.isFinite(e.total)) {
      pending.push('논술형 반영비율의 단위와 합계를 확인하세요.');
      continue;
    }
    if (e.total + 1e-9 >= min) { essays++; continue; }
    const uncertain = !!input.examEssay?.oral || (!subj && e.total >= pack.essayMin.arts);
    cards.push({
      key: `J13-essay:${e.table}`,
      rule: 'J13',
      severity: uncertain ? 'gray' : 'orange',
      strength: '의무',
      title: uncertain ? '논술형 평가 ' + e.total + '%의 적용 기준을 확인해 주세요' : `논술형 평가 반영비율이 ${e.total}%예요 (${min}% 이상이어야 해요)`,
      locations: [e.ref],
      quote: e.raw,
      basis: { source: pack.source, page: pack.essayMin.page, text: arts ? '체육·음악·미술의 논술형 평가 반영비율은 학기 성적의 20% 이상입니다.' : pack.essayMin.text, url: pack.url, quoted: !arts },
      actions: ['fix', 'memo'],
      note: SCHOOL_RULE_NOTE,
      fix: uncertain ? (input.examEssay?.oral ? '교과협의회와 학업성적관리위원회 심의를 거친 구술평가 대체인지 확인하세요.' : '교과에 따라 30% 또는 체육·음악·미술 20% 기준을 확인하세요.') : `논술형 평가 반영비율을 ${min}% 이상으로 맞추세요.`,
    });
  }
  // 수행평가 (요약표마다, 정기시험이 있는 표만)
  const byTable = new Map<number, Assessment[]>();
  for (const a of input.plan) byTable.set(a.source.table, [...(byTable.get(a.source.table) ?? []), a]);
  for (const [t, as] of byTable) {
    if (!input.essay?.some((e) => e.table === t)) pending.push('학기 논술형 반영비율을 읽지 못했어요. 요약표를 확인하세요.');
    if (input.weightConflicts?.some((x) => x.table === t && x.kind === 'weight')) {
      pending.push('상단과 세부 반영비율을 대조한 뒤 수행평가 비율을 다시 점검하세요.');
      continue;
    }
    if (!validWeights(as)) {
      pending.push(as.some((a) => a.incomplete)
        ? '평가 요약표의 미실시 표시·시기·배점과 반영비율 합계를 확인한 뒤 수행평가 비율을 다시 점검하세요.'
        : '반영비율 합계를 확인한 뒤 수행평가 비율을 다시 점검하세요.');
      continue;
    }
    if (as.some((a) => !isWritten(a) && !/수행/.test(a.method ?? ''))) {
      pending.push('수행평가와 정기시험의 구분을 확인하세요.');
      continue;
    }
    const perf = sum(as.filter((a) => !isWritten(a)).map((a) => a.weightPercent));
    if (perf + 1e-9 >= pack.perfMin.value) { performances++; continue; }
    cards.push({
      key: `J13-perf:${t}`,
      rule: 'J13',
      severity: 'orange',
      strength: '의무',
      title: `수행평가 반영비율 합계가 ${perf}%예요 (${pack.perfMin.value}% 이상이어야 해요)`,
      locations: as.map((a) => a.refs?.weightPercent ?? a.source),
      quote: as.map((a) => `${a.name} ${fmt(a.weightPercent, '%')}`).join(' + '),
      basis: { source: pack.source, page: pack.perfMin.page, text: pack.perfMin.text, url: pack.url, quoted: true },
      actions: ['fix', 'memo'],
      fix: `수행평가 반영비율을 ${pack.perfMin.value}% 이상으로 맞추세요.`,
    });
  }
  if (essays && performances && pending.length === start && !cards.some((c) => c.rule === 'J13'))
    passed.push({ rule: 'J13', label: '반영비율 하한', detail: pack.name + ' 지침의 수행평가·논술형 하한 충족' });
}

/** J14 결시자 처리기준이 계획에 있는지 (규칙팩) */
function j14(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  const ctx = ctxOf(input);
  const pack = packForContext(ctx);
  if (!pack || input.format !== 'public' || !input.absence || !input.plan.length) return;
  if (input.absence.found) {
    passed.push({ rule: 'J14', label: '결시자 처리기준', detail: '계획서에 결시·미응시 처리 내용이 있음' });
    return;
  }
  cards.push({
    key: 'J14-absence',
    rule: 'J14',
    severity: 'gray',
    strength: '의무',
    title: '결시자(미응시) 처리기준을 계획서에서 찾지 못했어요',
    locations: [input.plan[0].source],
    quote: '계획서 안에서 결시·미응시·인정점에 관한 문장을 찾지 못함',
    basis: { source: pack.source, page: pack.absence.page, text: pack.absence.text, url: pack.url, quoted: true },
    actions: ['memo'],
    note: SCHOOL_RULE_NOTE,
    fix: '수행평가 결시자 처리기준(인정점 등)을 평가 계획에 적으세요. 학교 규정을 따르는 경우 그 문장을 넣으세요.',
    insert: { place: '평가의 종류와 반영비율 표 아래', example: '수행평가 결시자는 추후 평가 기회를 부여하되, 부득이하게 실시하지 못할 경우 학업성적관리규정에 따라 인정점을 부여한다.' },
  });
}

/** J15 평가 시기: 수행평가 시기를 주 단위로 적었는지 (이해하기 28쪽). 요약표에 '평가 시기' 행이 있을 때만 본다 */
function j15(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  if (input.format !== 'public') return;
  const perf = input.plan.filter((a) => a.when !== undefined && !isWritten(a) && !/^(합|합계|계|총계|총점)$/.test(a.name.replace(/\s+/g, '')));
  if (!perf.length) return;
  // 포트폴리오·일지·과정 평가처럼 학기 내내 쌓는 평가는 '상시'가 자연스럽다
  const ongoing = (a: Assessment) => /포트\s*폴리오|일지|노트|과정|누적|상시|관찰|성찰|태도|참여|기록/.test(a.name);
  const vague = perf.filter((a) => ['month', 'blank', 'other'].includes(parseWhen(a.when!).kind) && !(parseWhen(a.when!).kind === 'blank' && ongoing(a)));
  const loose = perf.filter((a) => ['always', 'long'].includes(parseWhen(a.when!).kind) && !ongoing(a));
  const at = (as: Assessment[]) => as.map((a) => a.refs?.when ?? a.source);
  const show = (as: Assessment[]) => as.map((a) => `${a.name} — ${a.when?.replace(/\s+/g, ' ') || '(빈칸)'}`).join('\n');
  if (vague.length)
    cards.push({
      key: `J15-week:${vague.map((a) => normalizeName(a.name)).join('|')}`,
      rule: 'J15',
      severity: 'orange',
      strength: '권고',
      title: `수행평가 ${vague.length}개의 평가 시기를 주 단위로 적지 않았어요`,
      locations: at(vague),
      quote: show(vague),
      basis: { source: GG_GUIDE_2026.source, page: GG_GUIDE_2026.timing.page, text: GG_GUIDE_2026.timing.text, url: GG_GUIDE_2026.url, quoted: true },
      actions: ['fix', 'memo'],
      fix: '‘4월 2주’, ‘9월 4주~10월 1주’처럼 몇째 주인지 적으세요. 학생이 평가 시기를 미리 알고 준비할 수 있어야 합니다.',
    });
  if (loose.length)
    cards.push({
      key: `J15-long:${loose.map((a) => normalizeName(a.name)).join('|')}`,
      rule: 'J15',
      severity: 'gray',
      strength: '권고',
      title: `수행평가 ${loose.length}개의 시기를 ‘상시’나 ${LONG_WEEKS}주보다 긴 기간으로 적었어요`,
      locations: at(loose),
      quote: show(loose),
      basis: { source: GG_GUIDE_2026.source, page: '66쪽 Ⅴ.6', text: '학생들이 평가 시기를 확인하고 학습할 수 있도록 구체적으로 제시하고 있는가?', url: GG_GUIDE_2026.url, quoted: true },
      actions: ['memo', 'fix'],
      fix: '과정 전체를 보는 평가라면 메모하고 넘기세요. 결과물을 내는 주가 정해져 있다면 그 주를 적으세요.',
    });
  if (!vague.length && !loose.length && perf.every((a) => !['month','blank','other','always','long'].includes(parseWhen(a.when!).kind)))
    passed.push({ rule: 'J15', label: '평가 시기', detail: `수행평가 ${perf.length}개 모두 주 단위로 적음` });
}

/** J16 AI 도구를 쓰는 수행평가: 이해하기 32쪽 'AI 활용 기본 원칙' 세 가지를 계획서에 넣었는지 (지침 12쪽 Ⅲ.3.라 5)) */
function j16(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  const ctx = ctxOf(input);
  const pack = packForContext(ctx);
  const ai = input.ai;
  if (!pack || input.format !== 'public' || !ai?.uses.length) return;
  const P = GG_GUIDE_2026.aiPrinciples.items;
  const missing = [
    !ai.principles.assist && { short: '보조적 활용', text: P[0] },
    !ai.principles.observe && { short: '직접 관찰·독자적 사고', text: P[1] },
    !ai.principles.forbid && { short: '금지 행위 설정·사전 안내', text: P[2] },
  ].filter((x): x is { short: string; text: string } => !!x);
  if (!missing.length) {
    passed.push({ rule: 'J16', label: 'AI 활용 수행평가', detail: 'AI 활용 기본 원칙 세 가지를 찾았어요. ' + aiGuidance(ai, true) });
    return;
  }
  cards.push({
    key: 'J16-ai',
    rule: 'J16',
    severity: 'orange',
    strength: '권고',
    title: missing.length === 3 ? 'AI를 쓰는 수행평가가 있는데 AI 활용 기본 원칙을 찾지 못했어요' : `AI를 쓰는 수행평가가 있는데 AI 활용 기본 원칙 중 ${missing.length}가지를 찾지 못했어요`,
    locations: ai.uses.slice(0, 3).map((u) => u.ref),
    quote: `AI를 쓰는 평가: ${ai.uses.slice(0, 2).map((u) => u.text).join(' / ')}\n찾지 못한 원칙: ${missing.map((m) => m.short).join(', ')}`,
    basis: { source: GG_GUIDE_2026.source, page: GG_GUIDE_2026.aiPrinciples.page, text: GG_GUIDE_2026.aiPrinciples.text, url: GG_GUIDE_2026.url, quoted: true },
    actions: ['memo'],
    note: `시행지침 ${pack.ai.page}: “${pack.ai.text}”`,
    fix: aiGuidance(ai),
    insert: { place: '평가 유의사항 (수행평가)', example: missing.map((m) => `∙ ${m.text}`).join('\n') },
  });
}

/** J17 평가 계획에 넣을 내용 (지침 6~7쪽 Ⅲ.3.나 2)). 파일 전체에서 낱말을 찾지 못한 항목만 회색으로 */
function j17(input: CheckInput, cards: Card[], passed: PassedCheck[]) {
  const ctx = ctxOf(input);
  const pack = packForContext(ctx);
  if (!pack || input.format !== 'public' || !input.required || !input.plan.length) return;
  // 수행평가 세부기준(채점기준) 표를 읽었으면 그 항목은 있는 것으로 본다
  const miss = input.required.filter((r) => !r.found && !(r.key === 'detail' && input.rubric.length));
  if (!miss.length) {
    passed.push({ rule: 'J17', label: '평가 계획 포함 내용', detail: `지침이 정한 ${input.required.length}개 항목을 모두 찾음` });
    return;
  }
  cards.push({
    key: `J17-required:${miss.map((m) => m.key).join('|')}`,
    rule: 'J17',
    severity: 'gray',
    strength: '의무',
    title:
      miss.length >= 5
        ? `평가 계획에 넣을 내용 ${input.required.length}가지 중 ${miss.length}가지를 이 파일에서 찾지 못했어요`
        : `평가 계획에 넣을 내용 중 ${miss.map((m) => `‘${m.label}’`).join(', ')}을(를) 찾지 못했어요`,
    locations: [input.plan[0].source],
    quote: `계획서에서 찾지 못한 항목: ${miss.map((m) => m.label).join(', ')}`,
    basis: { source: pack.source, page: pack.required.page, text: pack.required.text, url: pack.url, quoted: true },
    actions: ['memo'],
    note: miss.length >= 5 ? '요약표만 공시한 파일일 수 있어요. 학교 공통 안내나 다른 파일에 있다면 메모하고 넘기세요.' : '다른 이름으로 적었거나 학교 공통 안내에 따로 있다면 메모하고 넘기세요.',
    fix: `${miss.map((m) => m.label).join(', ')}을(를) 계획서에 넣으세요.`,
    insert: { place: '평가 계획 끝 (평가 유의사항 다음)', example: miss.map((m) => `□ ${m.label}: (교과협의회에서 정한 내용)`).join('\n') },
  });
}

/** J18 정기시험 횟수(학기당 2회 이내)와 1회만 볼 때 반영비율(50% 이하) (지침 4쪽, 7쪽) */
function j18(input: CheckInput, cards: Card[], passed: PassedCheck[], pending: string[]) {
  const ctx = ctxOf(input);
  const pack = packForContext(ctx);
  if (!pack || input.format !== 'public') return;
  const byTable = new Map<number, Assessment[]>();
  for (const a of input.plan) byTable.set(a.source.table, [...(byTable.get(a.source.table) ?? []), a]);
  const start = pending.length;
  let checked = 0;
  for (const [t, as] of byTable) {
    const exams = as.filter(isWritten);
    if (!exams.length) continue;
    // 회차: '1차(선택형)'·'1차(논술형)'은 한 번의 시험이다
    const round = (a: Assessment) => a.name.match(/([1-5])\s*(?:차|회)/)?.[1] ?? (/중간/.test(a.name) ? '1' : /기말/.test(a.name) ? '2' : undefined);
    const rounds = new Set(exams.map(round));
    if (rounds.has(undefined) || as.some((a) => a.incomplete)) { pending.push('정기시험 횟수와 반영비율을 확인하세요.'); continue; }
    if (rounds.size === 1 && !validWeights(as)) {
      pending.push('합계가 100%인지 확인한 뒤 정기시험 1회 비율을 다시 점검하세요.');
      continue;
    }
    checked++;
    if (rounds.size > pack.examMax.value)
      cards.push({
        key: `J18-count:${t}`,
        rule: 'J18',
        severity: 'orange',
        strength: '의무',
        title: `정기시험을 학기에 ${rounds.size}번 보도록 계획했어요 (${pack.examMax.value}회 이내)`,
        locations: exams.map((a) => a.source),
        quote: exams.map((a) => `${a.name} ${fmt(a.weightPercent, '%')}`).join(' · '),
        basis: { source: pack.source, page: pack.examMax.page, text: pack.examMax.text, url: pack.url, quoted: true },
        actions: ['fix', 'memo'],
        fix: `정기시험을 학기당 ${pack.examMax.value}회 이내로 줄이세요.`,
      });
    // 반영비율이 학기 성적 기준으로 적힌 표(합계 100%)에서만: 정기시험 안의 문항 비율(80점(80%))로 적은 표는 빼고
    if (rounds.size === 1) {
      const w = sum(exams.map((a) => a.weightPercent));
      if (w > pack.examOne.value + 1e-9)
        cards.push({
          key: `J18-one:${t}`,
          rule: 'J18',
          severity: 'orange',
          strength: '의무',
          title: `정기시험을 1회 보는데 반영비율이 ${w}%예요 (${pack.examOne.value}% 이하)`,
          locations: exams.map((a) => a.refs?.weightPercent ?? a.source),
          quote: as.map((a) => `${a.name} ${fmt(a.weightPercent, '%')}`).join(' · '),
          basis: { source: pack.source, page: pack.examOne.page, text: pack.examOne.text, url: pack.url, quoted: true },
          actions: ['fix', 'memo'],
          fix: `정기시험 반영비율을 ${pack.examOne.value}% 이하로 낮추고 수행평가 비율을 늘리세요.`,
        });
    }
  }
  if (checked && pending.length === start && !cards.some((c) => c.rule === 'J18'))
    passed.push({ rule: 'J18', label: '정기시험 횟수·비율', detail: '점검한 표 ' + checked + '개에서 횟수와 해당 비율 기준 충족' });
}

/** 괄호 한쪽이 빠진 성취기준 코드: 다른 프로그램(정보공시·나이스 등)에서 코드로 읽히지 않는다 */
function j4fmt(input: CheckInput, cards: Card[]) {
  const by = new Map<string, NonNullable<CheckInput['malformed']>>();
  for (const m of input.malformed ?? []) by.set(m.raw, [...(by.get(m.raw) ?? []), m]);
  for (const [raw, ms] of by) {
    const fixed = ms[0].fixed;
    const missing = /^\d/.test(raw);
    cards.push({
      key: `J4-bracket:${raw}`,
      rule: 'J4',
      severity: 'red',
      strength: '사실',
      title: missing ? `‘${raw}’에 여는 괄호 ‘[’가 빠졌어요` : `‘${raw}’의 괄호를 대괄호 한 쌍으로 맞춰 주세요`,
      locations: distinctCells(ms),
      quote: `문서에 적힌 글자: ${raw} → ${fixed}`,
      highlights: [raw],
      basis: { source: sourceOf(ctxOf(input)), text: `고시의 성취기준 코드는 ${fixed}입니다. 괄호가 빠지거나 모양이 다르면 성취기준과 평가를 연결할 때 누락될 수 있습니다.` },
      actions: ['fix', 'memo'],
      fix: `${raw}를 ${fixed}로 고치세요.`,
      replace: { from: raw, to: fixed },
    });
  }
}

/** 노랑 제안은 이번 데모에서 1개만: S5 학생 성찰 기회 */
function s5(input: CheckInput, cards: Card[]) {
  const perf = input.rubric;
  if (!perf.length) return;
  const text = perf.flatMap((a) => a.elements.map((e) => `${e.name} ${e.rubricText ?? ''}`)).join(' ');
  if (/(성찰|자기\s*평가|동료\s*평가|돌아보)/.test(text)) return;
  cards.push({
    key: 'S5-reflection',
    rule: 'S5',
    severity: 'yellow',
    strength: '제안',
    title: '학생이 자기 과정을 돌아보는 기회가 평가 안에 있나요?',
    locations: [perf[0].source],
    quote: `채점기준표 평가요소 ${perf.reduce((n, a) => n + a.elements.length, 0)}개 중 성찰·자기평가·동료평가 요소 없음`,
    basis: { source: '제안 · 2022 개정 교육과정 총론의 평가 방향', text: '판정이 아닌 질문입니다. 수업 중 다른 활동으로 다루고 있다면 넘겨도 됩니다.' },
    actions: ['memo'],
  });
}

const ORDER: Record<Severity, number> = { red: 0, orange: 1, gray: 2, yellow: 3 };
const RULE_ORDER = ['J12', 'J13', 'J18', 'J19', 'J4', 'J5', 'J7', 'J20', 'J16', 'J15', 'J14', 'J17', 'J6', 'S5'];

export function runChecks(input: CheckInput): CheckResult {
  const cards: Card[] = [];
  const passed: PassedCheck[] = [];
  const pending: string[] = [];
  const ctx = ctxOf(input);
  const middle = !ctx.schoolLevel || ctx.schoolLevel === '중학교';
  const graded = ctx.gradingMode ? ctx.gradingMode === 'standard' : !ctx.freeSemester && !input.examEssay?.freeSemester;
  if (graded) j12(input, cards, passed);
  if (middle) {
    computeReliable(input);
    j4(input, cards, passed);
    j4fmt(input, cards);
    j5(input, cards, passed);
    j6(input, cards, passed);
    s5(input, cards);
  }
  // 공시 문서에는 학년도·지역·학교급이 맞는 지침만 적용한다.
  if (packForContext(ctx)) {
    if (graded) {
      j13(input, cards, passed, pending);
      j18(input, cards, passed, pending);
      checkExamEssay(input, cards, passed, pending);
    }
    j7(input, cards, passed);
    j14(input, cards, passed);
    j15(input, cards, passed);
    j16(input, cards, passed);
    j17(input, cards, passed);
    checkPerformance(input, cards, passed);
  } else if (!input.context && input.format !== 'public') {
    // 1차 시연용으로 만든 고정된 계획서·채점표 쌍
    j7(input, cards, passed);
  }
  cards.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule));
  return pending.length ? { cards, passed, pending: [...new Set(pending)] } : { cards, passed };
}

export type Diff = { resolved: Card[]; remaining: Card[]; added: Card[] };

/** 이전 실행과 비교: 카드 key가 같으면 같은 지적으로 본다. */
export function diffRuns(prev: Card[], curr: Card[]): Diff {
  const pk = new Set(prev.map((c) => c.key));
  const ck = new Set(curr.map((c) => c.key));
  return {
    resolved: prev.filter((c) => !ck.has(c.key)),
    remaining: curr.filter((c) => pk.has(c.key)),
    added: curr.filter((c) => !pk.has(c.key)),
  };
}

export function countBySeverity(cards: Card[]): Record<Severity, number> {
  const out: Record<Severity, number> = { red: 0, orange: 0, gray: 0, yellow: 0 };
  for (const c of cards) out[c.severity]++;
  return out;
}
