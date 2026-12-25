// 문서가 어느 교과·학년·학기·교육과정의 계획인지 판단하고, 여러 교과가 든 파일을 교과별로 나눈다.
import { classifyCode, curriculumFor, extractCodes, lookupStandard, subjectOfCode, SUBJECTS, type Curriculum } from './standards';
import type { ParsedDocument } from './types';

/** 문서에 쓰이는 교과 이름 → DB 교과명. 긴 이름부터 맞춘다. */
const SUBJECT_ALIASES: [RegExp, string][] = [
  [/생활\s*일본어|일본어/, '생활 일본어'],
  [/생활\s*중국어|중국어/, '생활 중국어'],
  [/생활\s*독일어|독일어/, '생활 독일어'],
  [/생활\s*프랑스어|프랑스어/, '생활 프랑스어'],
  [/생활\s*스페인어|스페인어/, '생활 스페인어'],
  [/생활\s*러시아어|러시아어/, '생활 러시아어'],
  [/생활\s*아랍어|아랍어/, '생활 아랍어'],
  [/생활\s*베트남어|베트남어/, '생활 베트남어'],
  [/진로\s*와?\s*직업|진로/, '진로와 직업'],
  [/기술\s*[·･ㆍ.・⋅‧\s]?\s*가정|기\s*가/, '기술·가정'],
  [/역사/, '역사'],
  [/국어/, '국어'],
  [/수학/, '수학'],
  [/영어/, '영어'],
  [/과학/, '과학'],
  [/사회/, '사회'],
  [/도덕/, '도덕'],
  [/음악/, '음악'],
  [/미술/, '미술'],
  [/체육/, '체육'],
  [/한문/, '한문'],
  [/정보/, '정보'],
  [/보건/, '보건'],
  [/환경/, '환경'],
];

/** '정보공시', '개인정보' 같은 낱말 때문에 교과명 '정보'를 잘못 찾지 않게 지운다. */
const scrub = (s: string) =>
  s.replace(
    /교\s*수\s*[·ㆍ・･\-\s]?\s*학\s*습|수학\s*여행|정보\s*공시|정보\s*고시|개인\s*정보|정보\s*통신|정보\s*공개|학교\s*정보|교육\s*정보|정보\s*사회|보건\s*실|환경\s*교육|개발\s*환경|진로\s*(교육|활동|연계|탐색|체험)|지역\s*사회|외\s*국\s*어|컴퓨터\s*과학|사회\s*정서/g,
    ' ',
  );

/** 짧은 낱말(교과명 후보)을 DB 교과명으로 */
function mapSubject(word: string): string | undefined {
  const w = word.replace(/\s+/g, '');
  for (const [re, name] of SUBJECT_ALIASES) if (re.test(w)) return name;
  return undefined;
}

/** 명시된 과목명은 일부 단어만 보고 다른 교과에 붙이지 않는다. 학교 개설 과목도 독립 구간이다. */
function declaredSubject(value: string): string | undefined {
  const name = value.replace(/\s+/g, ' ').trim();
  const compact = name.replace(/\s+/g, '');
  if (!/^[가-힣A-Za-z][가-힣A-Za-z0-9Ⅰ-Ⅳ·･ㆍ.・⋅‧ -]{0,29}$/.test(name) || KEY_WORDS.test(compact)) return undefined;
  if (/^(기술|가정)$/.test(compact)) return '기술·가정';
  for (const [re, subject] of SUBJECT_ALIASES) if (re.exec(compact)?.[0] === compact) return subject;
  return name;
}

/** 제목·머리글에서 교과명: "정보과 교수·학습", "(정보)과", "교과: 정보", "과목 정보" */
export function subjectFromTitle(text: string): string | undefined {
  const named = text.match(/[（(]([^()（）]{1,30})[)）]\s*과\s*(?:교\s*수|평\s*가|수업)/)
    ?? text.match(/(?:[123]\s*학년|[12]\s*학기)\s+([가-힣A-Za-z][가-힣A-Za-z0-9Ⅰ-Ⅳ·･ㆍ.・⋅‧ -]{1,29}?)과\s*교\s*수/);
  const subject = named && declaredSubject(named[1]);
  if (subject) return subject;
  const t = text.replace(/수학\s*여행|정보\s*공시|개인\s*정보|지역\s*사회|외\s*국\s*어/g, ' ');
  const pats = [
    /(?:^|[\s(\d.\]【「『])([가-힣]{1,6}(?:\s*[·･ㆍ]\s*[가-힣]{1,2})?)\s*\)?\s*과\s*(?:목\s*)?(?:\)\s*)?(?:교\s*수|평\s*가|학년별|성취|수업|운영)/,
    /(?:교\s*과|과\s*목)\s*(?:명)?\s*[:：|]?\s*\(?\s*([가-힣]{1,6}(?:\s*[·･ㆍ]\s*[가-힣]{1,2})?)/,
  ];
  for (const re of pats) {
    for (const m of t.matchAll(new RegExp(re.source, 'g'))) {
      const s = mapSubject(m[1]);
      if (s) return s;
    }
  }
  return undefined;
}

/** 아무 문장에서나 교과명 (마지막 수단) */
export function subjectFromText(text: string): string | undefined {
  const t = scrub(text);
  for (const [re, name] of SUBJECT_ALIASES) if (re.test(t)) return name;
  return undefined;
}

const PLAN_TITLE = /(학년|학기|교과).{0,40}(교수|평가).{0,30}(계획|운영)/;

export type DocContext = {
  subject?: string;
  grades: number[];
  year?: number;
  semester?: number;
  /** 문서에서 명시적으로 확인한 범위. 지역을 쓰지 않은 문서는 화면에 기본 기준을 밝힌다. */
  region?: string;
  schoolLevel?: '초등학교' | '중학교' | '고등학교' | '특수학교';
  freeSemester?: boolean;
  gradingMode?: 'free' | 'pass-fail' | 'unknown' | 'standard';
  scopeWarnings?: string[];
  curriculum?: Curriculum | 'mixed';
  /** 교육과정을 무엇으로 판단했는지 */
  curriculumBasis: 'year-grade' | 'codes' | 'unknown' | 'manual';
  title?: string;
  /** 표 번호 → 그 표가 속한 학년 (한 교과 파일에 여러 학년 계획이 섞여 있을 때) */
  tableGrades?: Record<number, number>;
};

/** 단원명보다 앞에 놓이는 학년 소제목. "3학년은 …" 같은 본문이나 목차 번호를 학년으로 읽지 않는다. */
function gradeHeading(text: string): number[] {
  const line = text.split('※', 1)[0].replace(/\s+/g, '').replace(/^(?:\d+|[가나다라마바사아자차카타파하])[.)]/, '');
  const section = /^제?[123](?:[,·ㆍ~][123])*학년(?:[12]학기)?(?:성취기준별성취수준|성취기준에따른평가기준|성취기준과평가기준|단위성취수준)?$/;
  const curriculum = /^\[?(?:2015|2022)개정교육과정\(20\d\d학년도[123](?:[,·ㆍ~][123])*학년\)\]?(?:성취기준별성취수준)?$/;
  return section.test(line) || curriculum.test(line) ? schoolGrades(line) : [];
}

/** 표마다 바로 앞의 '○학년' 표지를 따라가며 학년을 매긴다. 표지가 없으면 비워 둔다. */
export function gradesByTable(doc: ParsedDocument, from: number, to: number): Record<number, number> {
  const out: Record<number, number> = {};
  const headings = new Map<number, number[]>();
  for (const { before, text } of doc.paragraphs ?? []) {
    if (before < from || before >= to || !text.includes('학')) continue;
    const gs = gradeHeading(text);
    if (!gs.length) continue;
    // '1,2학년' 다음 '1) 1학년'처럼 범위를 좁힐 때만 채택한다. 상충하는 표지는 미정으로 둔다.
    const prev = headings.get(before);
    headings.set(before, prev ? prev.filter((g) => gs.includes(g)) : gs);
  }
  let cur: number | undefined;
  for (let i = from; i < to; i++) {
    const t = doc.tables[i];
    if (!t) continue;
    const heading = headings.get(i);
    if (heading) cur = heading.length === 1 ? heading[0] : undefined;
    // title은 표 위의 마지막 문장을 복사한 값으로, '3학년 계획을 참고한다' 등 서술문도 들어간다.
    const title = !heading && !/(?:다|함|음|임)[.。]?\s*$/.test(t.title ?? '') ? t.title : '';
    const marks = [title, ...(t.rows.length <= 3 ? t.rows.flat() : (t.rows[0] ?? []).slice(0, 1))]
      .map((x) => (x ?? '').replace(/\s+/g, ' ').trim())
      .filter((x) => x && x.length <= 80);
    const found = new Set<number>();
    for (const m of marks) for (const g of schoolGrades(m)) found.add(g);
    const grade = headerValues(doc, i, i + 1).grade?.trim();
    if (grade && /^[123]$/.test(grade)) found.add(Number(grade));
    if (found.size === 1) cur = [...found][0];
    else if (found.size > 1) cur = undefined; // 여러 학년을 한 표에 (예: 학년별 반영비율 표)
    if (cur) out[i] = cur;
  }
  return out;
}

function titleLines(doc: ParsedDocument, from = 0, to = doc.tables.length): string[] {
  const out: string[] = [];
  // PDF 변환기는 문서 제목에 파일명을 넣는다. 본문 학년도를 가리지 않도록 분리한다.
  if (from === 0 && doc.title && doc.title !== doc.fileName) out.push(doc.title);
  for (const p of doc.paragraphs ?? []) {
    if (p.before >= from && p.before < Math.min(from + 2, to) && p.text.length <= 160) out.push(p.text);
  }
  for (let i = from; i < to; i++) {
    const t = doc.tables[i];
    if (!t) continue;
    if (t.title) out.push(t.title);
    if (i === from && /^\d+쪽$/.test(t.title) && t.rows[0]?.[0]?.length >= 160) out.push(t.rows[0][0].slice(0, 180));
    // 제목·머리글 표는 보통 6줄 이하 (빈 줄로 높이를 잡은 제목 상자 포함)
    if (t.rows.length <= 6) for (const r of t.rows) for (const c of r) if (c && c.length < 160) out.push(c);
  }
  return [...new Set(out.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

// 2022 개정, 2015-74호 같은 교육과정 표기는 학년도로 읽지 않는다.
const schoolYear = (s: string) => Number(s.match(/(?<!\d)(20\d{2})\s*학\s*년\s*도/)?.[1]) || undefined;
const term = (s: string) => Number(s.match(/(?<!\d)([12])\s*학기/)?.[1]) || undefined;
function schoolGrades(s: string) {
  const found = new Set<number>();
  s = s.replace(/[（(]\s*([123])\s*[)）](?=\s*학년)/g, '$1');
  for (const m of s.matchAll(/(?<!\d)([123](?:\s*[,·ㆍ~]\s*[123])*)\s*학년(?!\s*도)/g)) {
    if (/1\s*~\s*3/.test(m[1])) found.add(2);
    for (const digit of m[1].match(/[123]/g) ?? []) found.add(Number(digit));
  }
  return [...found];
}

/** 지역명·교육청이 명시된 경우만 사용한다. 학교 이름만으로 관할 시도를 추정하지 않는다. */
function regionOf(s: string): string | undefined {
  const named = s.match(/(서울|부산|인천|대구|대전|광주|울산|세종|경기|강원|충청북|충청남|충북|충남|전라북|전라남|전북|전남|경상북|경상남|경북|경남|제주)(?=[ \t]*(?:특별자치[시도]|특별시|광역시|도|시?교육(?:지원)?청))/);
  if (named) return named[1].replace(/^(충|전|경)[청라상]([남북])$/, '$1$2');
  return s.match(/(?:시\s*도|지역|교육청)\s*[:：]?\s*(서울|부산|인천|대구|대전|광주|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?![가-힣])/)?.[1];
}

function scopeFromHeader(lines: string[], fileName: string) {
  const header = lines.join('\n');
  const region = regionOf(header) ?? regionOf(fileName);
  const level = (s: string) => s.replace(/[ \t]/g, '').match(/초등학교|중학교|고등학교|특수학교/)?.[0] as DocContext['schoolLevel'];
  const schoolLevel = level(header) ?? level(fileName);
  const freeSemester = [...lines, fileName].some((s) => /자유학[기년](?!제외|미운영|아님)/.test(s.replace(/\s+/g, '')));
  return { region, schoolLevel, freeSemester };
}

/** 문서(또는 표 구간)의 교과·학년·학기·교육과정 */
export function detectContext(doc: ParsedDocument, from = 0, to = doc.tables.length, subjectHint?: string, gradesHint?: number[]): DocContext {
  const lines = titleLines(doc, from, Math.min(to, from + 12));
  const head = lines.filter((l) => PLAN_TITLE.test(l) || /학년도/.test(l)).slice(0, 6);
  // "학교명 | 학년 | 과목 | 학기" 머리글 행과 그 아래 값 행
  const kv = headerValues(doc, from, Math.min(to, from + 8));
  // 교과 구간의 제목과 머리글을 우선한다. 합본은 표지의 공통 정보도 참고한다.
  const cover = from > 0 ? titleLines(doc, 0, Math.min(from, 2)) : [];
  const headings = [...head.filter((s) => PLAN_TITLE.test(s)), ...head, ...lines.slice(0, 10)].join('\n');
  const coverText = cover.join('\n');
  const fileYear = schoolYear(doc.fileName) ?? (Number(doc.fileName.match(/(?<!\d)(20\d{2})(?!\d|[ _.-]*(?:개정|고시|교육과정)|-\d)/)?.[1]) || undefined);
  const fileTerm = term(doc.fileName);
  const fileGrades = schoolGrades(doc.fileName);
  const year = schoolYear(headings) ?? kv.year ?? schoolYear(coverText) ?? fileYear;
  const semester = term(headings) ?? (Number(kv.semester?.match(/[12]/)?.[0]) || undefined) ?? term(coverText) ?? fileTerm;
  const gradeCandidates = [gradesHint, schoolGrades(head.join('\n')), kv.grade?.match(/[123]/g)?.map(Number), schoolGrades(headings), schoolGrades(coverText), fileGrades];
  const grades = new Set(gradeCandidates.find((g) => g?.length));
  const scope = scopeFromHeader([...titleLines(doc, from, Math.min(to, from + 2)), ...cover], doc.fileName);
  const subject = subjectHint ?? (kv.subject ? declaredSubject(kv.subject) : undefined) ?? subjectFromTitle([...head, ...lines.slice(0, 12)].join(' \n ')) ?? subjectFromTitle(doc.fileName) ?? dominantSubject(doc, from, to) ?? subjectFromText(doc.fileName);
  // 화면 제목: 계획서 제목 꼴인 줄을 먼저 (문서 끝 안내문이 첫 문단으로 잡히는 경우가 있다)
  const title = head.find((l) => PLAN_TITLE.test(l) && l.length <= 80) ?? head.find((l) => l.length <= 80) ?? head[0];
  const ctx: DocContext = { subject, grades: [...grades].sort(), year, semester, curriculumBasis: 'unknown', title, ...scope };
  const tg = gradesByTable(doc, from, to);
  const tgSet = new Set(Object.values(tg));
  if (tgSet.size > 1 || (grades.size > 1 && tgSet.size)) {
    ctx.tableGrades = tg;
    tgSet.forEach((g) => grades.add(g));
    ctx.grades = [...grades].sort();
  }
  const warnings: string[] = [];
  if (subject && !SUBJECTS.includes(subject)) warnings.push('이 과목의 성취기준은 대조 자료에 없어 원문과 직접 비교해야 해요.');
  if (fileYear && year && fileYear !== year) warnings.push(`파일명은 ${fileYear}학년도, 본문은 ${year}학년도예요. 본문 기준으로 점검했으니 적용 학년도를 확인해 주세요.`);
  if (fileTerm && semester && fileTerm !== semester) warnings.push(`파일명과 학기가 달라 본문의 ${semester}학기를 적용했어요. 학기를 확인해 주세요.`);
  if (fileGrades.length && !fileGrades.some((g) => grades.has(g))) warnings.push(`파일명과 학년이 달라 본문의 ${ctx.grades.join('·')}학년을 적용했어요. 학년을 확인해 주세요.`);
  if (warnings.length) ctx.scopeWarnings = warnings;
  if (year && grades.size) {
    const set = new Set([...grades].map((g) => curriculumFor(year, g)));
    ctx.curriculum = set.size === 1 ? [...set][0] : 'mixed';
    ctx.curriculumBasis = 'year-grade';
  } else {
    const byCodes = curriculumFromCodes(doc, from, to, subject);
    if (byCodes) { ctx.curriculum = byCodes; ctx.curriculumBasis = 'codes'; }
  }
  return ctx;
}

const KEY_WORDS = /^(학교명?|학년도|학기|학년|과목명?|교과명?|학급|대상|대상학년|지도교사|담당교사|교사|담당|시수|단위|비고)$/;
type HeaderValues = { year?: number; grade?: string; subject?: string; semester?: string };
function headerValues(doc: ParsedDocument, from: number, to: number): HeaderValues {
  const out: HeaderValues = {};
  for (let i = from; i < to; i++) {
    const rows = doc.tables[i]?.rows ?? [];
    for (let r = 0; r + 1 < rows.length && r < 4; r++) {
      const head = rows[r].map((x) => (x ?? '').replace(/\s+/g, ''));
      head.forEach((h, c) => {
        const v = (rows[r + 1][c] ?? '').trim();
        if (!v || v.length > 20) return;
        if (h === '학년도' && /^20\d\d(?:\s*학년도)?$/.test(v)) out.year ??= Number(v.slice(0, 4));
        if (h === '학년' && /[123]/.test(v) && !out.grade) out.grade = v;
        if ((h === '과목' || h === '교과' || h === '과목명' || h === '교과명') && !out.subject) out.subject = v;
        if (h === '학기' && !out.semester) out.semester = v;
      });
    }
    // 같은 줄에 "교과 | 정보 | 대상 | 1학년"처럼 이름-값이 번갈아 적힌 표
    for (const row of rows.slice(0, 6)) {
      row.forEach((h0, c) => {
        const h = (h0 ?? '').replace(/\s+/g, '');
        const v = (row[c + 1] ?? '').trim();
        if (!v || v.length > 20 || c + 1 >= row.length || KEY_WORDS.test(v.replace(/\s+/g, ''))) return;
        if (h === '학년도' && /^20\d\d(?:\s*학년도)?$/.test(v)) out.year ??= Number(v.slice(0, 4));
        if ((h === '학년' || h === '대상' || h === '대상학년') && /[123]\s*학년|^[123]$/.test(v) && !out.grade) out.grade = v;
        if ((h === '과목' || h === '교과' || h === '과목명' || h === '교과명') && !out.subject && !/^(과목|교과)/.test(v)) out.subject = v;
        if (h === '학기' && /[12]/.test(v) && !out.semester) out.semester = v;
      });
    }
  }
  return out;
}

/** 학년을 모를 때: 문서의 "[코드] 문장"이 어느 교육과정 원문과 더 닮았는지 */
function curriculumFromCodes(doc: ParsedDocument, from: number, to: number, subject?: string): Curriculum | 'mixed' | undefined {
  let s15 = 0, s22 = 0;
  for (let i = from; i < to; i++)
    for (const row of doc.tables[i]?.rows ?? [])
      for (const cell of row) {
        const m = (cell ?? '').match(/(\[[^\]]{4,14}\])\s*([^\[\n]{10,})/);
        if (!m) continue;
        const code = extractCodes(m[1])[0];
        if (!code || (subject && subjectOfCode(code) !== subject)) continue;
        const a = lookupStandard(code, '2015'), b = lookupStandard(code, '2022');
        const text = m[2];
        const sa = a ? overlap(text, a.text) : 0, sb = b ? overlap(text, b.text) : 0;
        if (sa > 0.7 && sa > sb) s15++;
        else if (sb > 0.7 && sb > sa) s22++;
      }
  if (!s15 && !s22) return undefined;
  if (s15 && s22 && Math.min(s15, s22) / Math.max(s15, s22) > 0.25) return 'mixed';
  return s15 > s22 ? '2015' : '2022';
}

function overlap(a: string, b: string) {
  const clean = (s: string) => s.replace(/[^가-힣A-Za-z0-9]/g, '');
  const x = clean(a), y = clean(b);
  if (!x || !y) return 0;
  const grams = (s: string) => { const g = new Set<string>(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
  const A = grams(x.slice(0, y.length + 10)), B = grams(y);
  let n = 0;
  B.forEach((g) => { if (A.has(g)) n++; });
  return n / Math.max(1, B.size);
}

export type SubjectSection = { subject: string; grades: number[]; from: number; to: number; title: string };

/** 표 하나가 "구간 시작" 표지인지: 교과 계획 제목, 또는 "학교명 | 학년 | 과목" 머리글 표 */
function sectionMark(doc: ParsedDocument, i: number): { subject?: string; grades: number[]; title: string } | null {
  const t = doc.tables[i];
  const cells = [t.title, ...(t.rows.length <= 3 ? t.rows.flat() : [])].map((x) => (x ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (const c of cells) {
    if (c.length < 140 && PLAN_TITLE.test(c) && !/정보\s*공시/.test(c)) {
      const subject = subjectFromTitle(c);
      if (subject) return { subject, grades: schoolGrades(c), title: c };
      // '진로와 공동체 1 교수·학습…'처럼 '과'가 없는 제목은 바로 다음 과목명 칸과 대조한다.
      const next = headerValues(doc, i + 1, i + 2);
      if (next.subject && next.grade && c.includes(next.subject)) {
        const label = declaredSubject(next.subject);
        if (label) return { subject: label, grades: schoolGrades(c), title: c };
      }
    }
  }
  const kv = headerValues(doc, i, i + 1);
  if (kv.subject && kv.grade) {
    const subject = declaredSubject(kv.subject);
    if (subject) return { subject, grades: (kv.grade.match(/[123]/g) ?? []).map(Number), title: `${kv.grade} ${kv.subject}` };
  }
  return null;
}

/** 표 밖의 학년별 표지. 본문의 '2학년은 …' 같은 언급과 구분하기 위해 제목·목차도 함께 확인한다. */
function gradeCovers(doc: ParsedDocument): Map<number, number> {
  const blocks = new Map<number, string[]>();
  for (const { before, text } of doc.paragraphs ?? []) {
    const lines = blocks.get(before) ?? [];
    lines.push(text.trim());
    blocks.set(before, lines);
  }
  const covers = new Map<number, number>();
  for (const [before, lines] of blocks) {
    const grades = new Set<number>();
    for (const line of lines) {
      if (/^(?:제\s*)?[123]\s*학년$/.test(line) || (PLAN_TITLE.test(line) && /계획$/.test(line))) {
        for (const g of schoolGrades(line)) grades.add(g);
      }
    }
    if (grades.size !== 1) continue;
    if (lines.some((line) => /(?:교수|평가).{0,30}계획/.test(line))
      || lines.some((line) => /^\d+[.)]\s*[가-힣]/.test(line))) covers.set(before, [...grades][0]);
  }
  return covers;
}

/**
 * 한 파일을 교과·학년 구간으로 나눈다. (학년별 전 교과 계획, 한 교과의 학년별 계획이 이어 붙은 파일 등)
 * 교과 계획 제목이나 "학교명 | 학년 | 과목" 머리글 표를 경계로 쓴다. 구간이 하나면 문서 전체.
 */
export function splitSections(doc: ParsedDocument): SubjectSection[] {
  const marks: { i: number; last: number; subject: string; grades: number[]; title: string; cover?: number }[] = [];
  const covers = gradeCovers(doc);
  let cover: number | undefined;
  for (let i = 0; i < doc.tables.length; i++) {
    cover = covers.get(i) ?? cover;
    const m = sectionMark(doc, i);
    if (!m?.subject) continue;
    const prev = marks[marks.length - 1];
    // 제목 표 바로 뒤의 머리글 표(학교명|학년|과목)는 같은 구간: 학년만 보탠다.
    // 같은 교과라도 떨어진 곳에서 다른 학년 계획이 다시 시작하면 새 구간 (예: 1학년 계획 + 2학년 계획을 이어 붙인 파일)
    const otherGrade = prev && prev.grades.length && m.grades.length && !m.grades.some((g) => prev.grades.includes(g));
    // 앞 구간이 평가 요약표(반영비율)까지 갖춘 완결된 계획일 때만 나눈다
    const prevComplete = prev && doc.tables.slice(prev.i, i).some((t) => t.rows.some((r) => r.some((c) => /(?:반영|배점)\s*비율/.test(c ?? ''))));
    const changedCover = prev?.cover && cover && prev.cover !== cover;
    if (prev && prev.subject === m.subject && !changedCover && !(otherGrade && i - prev.last > 2 && prevComplete)) {
      prev.grades = [...new Set([...prev.grades, ...m.grades])].sort();
      prev.last = i;
      continue;
    }
    marks.push({ i, last: i, subject: m.subject, grades: m.grades, title: m.title, cover });
  }
  if (!marks.length) {
    const subject = detectContext(doc).subject ?? dominantSubject(doc);
    return subject ? [{ subject, grades: [], from: 0, to: doc.tables.length, title: doc.title }] : [];
  }
  // 교과 제목·머리글에 학년이 명시됐으면 우선 적용하고, 생략된 교과만 직전 학년 표지를 따른다.
  return marks.map((m, k) => ({ subject: m.subject, grades: m.grades.length || !m.cover ? m.grades : [m.cover], from: k === 0 ? 0 : m.i, to: marks[k + 1]?.i ?? doc.tables.length, title: m.title }));
}

/** 하위 호환: 교과별로 한 구간씩 (같은 교과 여러 학년은 첫 구간) */
export const splitSubjects = splitSections;

/** 제목으로 교과를 못 찾으면 문서에 가장 많이 나온 교과 코드로 */
export function dominantSubject(doc: ParsedDocument, from = 0, to = doc.tables.length): string | undefined {
  const n = new Map<string, number>();
  for (let i = from; i < to; i++)
    for (const row of doc.tables[i]?.rows ?? [])
      for (const cell of row)
        for (const code of extractCodes(cell ?? '')) {
          const s = subjectOfCode(code);
          if (s && classifyCode(code) !== 'out-of-scope') n.set(s, (n.get(s) ?? 0) + 1);
        }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}
