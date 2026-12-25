import { gradingMode, reviewCoverage } from '../domain/coverage';
import { packForContext } from '../domain/rulepacks';
import type { Card, PassedCheck } from '../domain/types';
import type { Review } from '../domain/workspace';

// 제한은 오류의 심각도와 별도다. 한 교과가 여러 사유에 들어가도 같은 사유 안에서는 한 번만 센다.
export function limitReasons(r: Review): string[] {
  const coverage = reviewCoverage(r);
  if (coverage === 'full') return [];
  const c = r.ex.context;
  const mode = gradingMode(r);
  const reasons: string[] = [];
  if (r.source.kind === 'pdf') reasons.push('PDF');
  if (mode === 'free') reasons.push('자유학기');
  if (mode === 'pass-fail') reasons.push('이수 여부·성적 미산출');
  if (mode === 'unknown') reasons.push('성적 산출 방식 미확인');
  if (!r.ex.plan.length && r.source.kind !== 'pdf' && mode === 'standard') reasons.push('평가 요약표 미확인');
  if (!packForContext(c)) reasons.push('지역 지침 미적용');
  if (c?.scopeWarnings?.length) reasons.push('교과·학년 등 확인');
  const pending = r.result.pending ?? [];
  if (pending.some(text => text.includes('논술형'))) reasons.push('논술형 비율 확인');
  if (pending.some(text => text.includes('정기시험'))) reasons.push('정기시험 확인');
  if (pending.some(text => text.includes('수행평가'))) reasons.push('수행평가 비율 확인');
  if (pending.some(text => !/논술형|정기시험|수행평가/.test(text))) reasons.push('일부 판정 보류');
  if (coverage === 'none') reasons.push('점검 근거 부족');
  return reasons.length ? reasons : ['기타 점검 제한'];
}

export const READINESS = {
  fix: '수정 필요',
  check: '추가 확인 필요',
  clear: '확인된 오류 없음',
} as const;

type Status = keyof typeof READINESS;
type CheckState = Status | 'unknown' | 'exempt';
type Check = { label: string; rule: PassedCheck['rule']; matches?: (card: Card) => boolean };

// J12는 비율 합계와 만점 대조를 한 규칙으로 기록하므로, 개별 지적의 키와 통과 근거를 구분한다.
const checks: Check[] = [
  { label: '성취기준 코드', rule: 'J4' },
  { label: '고시 원문', rule: 'J5' },
  { label: '반영비율 합계', rule: 'J12-weight', matches: c => /^J12-(weight-sum|cross-|public-ratio)/.test(c.key) },
  { label: '만점·배점', rule: 'J12', matches: c => /^J12-(public-max|max|unpaired-)/.test(c.key) },
  { label: '평가 시기', rule: 'J15' },
  { label: '결시자 처리', rule: 'J14' },
];

export function submissionSummary(r: Review) {
  const { passed, cards } = r.result;
  const mode = gradingMode(r);
  const limited = reviewCoverage(r) !== 'full';
  const issues = cards.filter(c => c.severity !== 'yellow');
  const stateOf = ({ rule, matches }: Check): CheckState => {
    const relevant = issues.filter(c => matches ? matches(c) : c.rule === rule);
    if (relevant.some(c => c.severity === 'red')) return 'fix';
    if (relevant.length) return 'check';
    if (rule === 'J12-weight' || rule === 'J12') {
      if (mode === 'free' || mode === 'pass-fail') return 'exempt';
      if (mode === 'unknown' || !r.ex.plan.length) return 'unknown';
    }
    // 다른 표·항목의 통과 기록이나 단순히 경고가 없는 상태는 확인 근거가 아니다.
    if (rule === 'J12-weight' && r.ex.plan.some(a => a.incomplete || a.weightPercent === undefined)) return 'unknown';
    return passed.some(p => p.rule === rule) ? 'clear' : 'unknown';
  };
  const items = checks.map(check => ({ label: check.label, state: stateOf(check) }));
  const status: Status = issues.some(c => c.severity === 'red') ? 'fix'
    : issues.length || limited || items.some(i => i.state !== 'clear') ? 'check' : 'clear';
  const actions: string[] = [];
  if (status === 'fix') actions.push('오류를 고친 뒤 다시 점검하세요.');
  if (issues.some(c => c.severity !== 'red')) actions.push('지적 사항을 지침과 대조하세요.');
  if (items.some(i => i.state === 'unknown')) actions.push('미확인 항목은 원본과 학교 규정을 대조하세요.');
  else if (limited) actions.push('위에 표시된 점검 제한 사유를 확인하세요.');
  if (status === 'clear') actions.push('제출 전 학교 규정을 확인하세요.');
  return { status, items, limited, next: actions.join(' ') };
}

export function submissionTotals(reviews: Review[]) {
  const counts = { fix: 0, check: 0, clear: 0, limited: 0 };
  for (const r of reviews) {
    const { status, limited } = submissionSummary(r);
    counts[status]++;
    if (limited) counts.limited++;
  }
  return counts;
}
