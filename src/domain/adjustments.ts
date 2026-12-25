import type { DocContext } from './context';
import { curriculumFor, type Curriculum } from './standards';

export type Overrides = {
  year?: number;
  semester?: number;
  grade?: number;
  subject?: string;
  region?: string;
  curriculum?: Curriculum;
};

/** 교과 구간은 바꾸지 않는다. 파일에서 읽은 값과 교사가 고른 값을 분리한다. */
export function adjustContext(auto: DocContext, o?: Overrides): DocContext {
  if (!o) return auto;
  const { grade, curriculum, ...fields } = o;
  const c = { ...auto, ...fields };
  const notes = (c.scopeWarnings ?? []).filter(n =>
    !(o.subject && n.startsWith('이 과목의 성취기준은')) &&
    !(o.year && n.startsWith('파일명은')) &&
    !(o.semester && n.startsWith('파일명과 학기가')) &&
    !(grade && n.startsWith('파일명과 학년이')));
  if (grade) {
    c.grades = [grade];
    delete c.tableGrades;
    if (auto.grades.length > 1) notes.push('여러 학년이 감지된 구간 전체를 ' + grade + '학년으로 지정했어요. 학년별 표를 확인해 주세요.');
  }
  if ((grade || o.year) && c.year && c.grades.length) {
    const set = new Set(c.grades.map(g => curriculumFor(c.year!, g)));
    c.curriculum = set.size === 1 ? [...set][0] : 'mixed';
    c.curriculumBasis = 'year-grade';
  }
  if (curriculum) {
    if (c.curriculumBasis === 'year-grade' && curriculum !== c.curriculum)
      notes.push('직접 지정한 교육과정이 학년도·학년별 적용 기준과 달라요. 지정한 범위를 확인해 주세요.');
    c.curriculum = curriculum;
    c.curriculumBasis = 'manual';
  }
  c.scopeWarnings = notes.length ? notes : undefined;
  return c;
}
