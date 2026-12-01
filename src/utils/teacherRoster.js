import { cleanSectionName } from './formatters';

const EXCLUDED_STUDENT_STATUSES = [
  'archived',
  'inactive',
  'dropped',
  'transferred',
  'transferred out',
  'graduated',
];

const LEADERSHIP_KEYWORDS = [
  'principal',
  'head',
  'coordinator',
  'admin',
  'dean',
  'director',
  'lead',
  'coverage',
];

/** True if faculty profile holds school leadership or cross-section coverage authority. */
export function isLeadershipProfile(profile) {
  if (!profile) return false;
  if (profile.can_edit_all_grades || profile.coverage_authorized || profile.is_admin || profile.is_leadership) {
    return true;
  }
  const role = String(profile.role || '').toLowerCase();
  const pos = String(profile.position || '').toLowerCase();
  return LEADERSHIP_KEYWORDS.some(kw => role.includes(kw) || pos.includes(kw));
}

/** True if schedule row belongs to the selected/active school year. */
export function scheduleMatchesSy(scheduleRow, currentSy, isHistoricalYear = false) {
  if (!currentSy) return true;
  if (scheduleRow.school_year_id && currentSy.id) {
    return String(scheduleRow.school_year_id) === String(currentSy.id);
  }
  if (scheduleRow.school_year && currentSy.year_label) {
    return String(scheduleRow.school_year).trim() === String(currentSy.year_label).trim();
  }
  return !isHistoricalYear;
}

/** True if schedule row belongs to the logged-in teacher profile. */
export function scheduleMatchesTeacherProfile(scheduleRow, profile) {
  if (!scheduleRow || !profile) return false;
  const email = (profile.email || '').toLowerCase().trim();
  const facId = (profile.faculty_id || '').toLowerCase().trim();
  const facRecId = profile.faculty_record_id != null ? String(profile.faculty_record_id).trim() : '';
  const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.toLowerCase().trim();

  const sTeacher = String(scheduleRow.teacher || '').toLowerCase().trim();
  const sFacId = String(scheduleRow.faculty_id ?? '').toLowerCase().trim();
  const sFacRecId = scheduleRow.faculty_record_id != null ? String(scheduleRow.faculty_record_id).trim() : '';
  const sTeacherName = String(scheduleRow.teacher_name || '').toLowerCase().trim();

  return (
    (email && (sTeacher === email || sTeacherName === email)) ||
    (facId && (sFacId === facId || sTeacher === facId)) ||
    (facRecId && (sFacRecId === facRecId || sFacId === facRecId)) ||
    (fullName && (sTeacher === fullName || sTeacherName === fullName))
  );
}

/** Fetch schedules assigned to the logged-in teacher for the selected school year. */
export async function fetchTeacherSchedules(supabase, profile, currentSy, isHistoricalYear = false) {
  if (!profile) return [];
  const { data } = await supabase
    .from('schedules')
    .select('*')
    .order('day_of_week')
    .order('time_start');

  return (data ?? []).filter(
    s => scheduleMatchesTeacherProfile(s, profile) && scheduleMatchesSy(s, currentSy, isHistoricalYear)
  );
}

/** Fetch active sections for the selected school year (optionally filtered by grade level). */
export async function fetchSySections(supabase, currentSy, gradeFilter = '') {
  let secQuery = supabase
    .from('sections')
    .select('id, section_name, grade_level, adviser_id')
    .eq('status', 'Active')
    .order('grade_level')
    .order('section_name');

  if (gradeFilter) {
    secQuery = secQuery.eq('grade_level', Number(gradeFilter));
  }
  if (currentSy?.id) {
    secQuery = secQuery.eq('school_year_id', currentSy.id);
  }

  const { data } = await secQuery;
  const seen = new Set();
  return (data ?? []).filter(sec => {
    const clean = cleanSectionName(sec.section_name, sec.grade_level).toLowerCase().trim();
    const key = `${sec.grade_level}::${clean}`;
    if (!clean || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Check whether a teacher profile is the designated Class Adviser for a given (gradeLevel, sectionName). */
export function isAdviserForClass(profile, sectionsList, gradeLevel, sectionName) {
  if (!profile || !gradeLevel) return false;
  const glNum = Number(gradeLevel);
  const secNorm = sectionName ? cleanSectionName(sectionName, glNum).toLowerCase().trim() : '';

  const matchedSec = secNorm
    ? (sectionsList ?? []).find(
        sec =>
          Number(sec.grade_level) === glNum &&
          cleanSectionName(sec.section_name, glNum).toLowerCase().trim() === secNorm
      )
    : null;

  const facRecId = profile.faculty_record_id != null ? String(profile.faculty_record_id).trim() : '';
  const facId = (profile.faculty_id || '').toLowerCase().trim();

  if (matchedSec) {
    const secAdv = matchedSec.adviser_id != null ? String(matchedSec.adviser_id).trim() : '';
    if (secAdv) {
      return (Boolean(facRecId) && secAdv === facRecId) || (Boolean(facId) && secAdv.toLowerCase() === facId);
    }
  }

  // Fallback for legacy profile-level advisory assignment when section.adviser_id is unset
  const hasAdviserRole = profile.role === 'Adviser' || profile.role === 'Both';
  return Boolean(
    hasAdviserRole &&
    profile.adviser_grade_level &&
    Number(profile.adviser_grade_level) === glNum &&
    (!matchedSec || !matchedSec.adviser_id)
  );
}

/**
 * Check whether a teacher is authorized to record grades or attendance for a specific student/class.
 * - For Attendance: pass requireSubject = null.
 * - For Grading: pass requireSubject = selected subject name.
 */
export function canTeacherEditStudent({
  profile,
  teacherSchedules,
  sectionsList,
  student,
  requireSubject = null,
}) {
  if (isLeadershipProfile(profile)) return true;
  if (!student) return false;

  const gl = Number(student.grade_level || 0);
  if (!gl) return false;

  const secClean = student.section_name ? cleanSectionName(student.section_name, gl).toLowerCase().trim() : '';

  if (isAdviserForClass(profile, sectionsList, gl, secClean)) {
    return true;
  }

  const reqSubjNorm = requireSubject ? String(requireSubject).toLowerCase().trim() : '';
  return (teacherSchedules ?? []).some(sch => {
    if (Number(sch.grade_level) !== gl) return false;
    if (reqSubjNorm && String(sch.subject || '').toLowerCase().trim() !== reqSubjNorm) return false;
    if (!sch.section_name) return true;
    return cleanSectionName(sch.section_name, gl).toLowerCase().trim() === secClean;
  });
}

/**
 * Parses a section filter token formatted either as "7::Diamond" or plain "Diamond".
 */
export function parseSectionFilterToken(token) {
  if (!token) return { grade: '', section: '' };
  const str = String(token);
  if (str.includes('::')) {
    const [g, ...rest] = str.split('::');
    return { grade: g, section: rest.join('::') };
  }
  return { grade: '', section: str };
}

/**
 * Loads active/enrolled students scoped to currentSy, optional gradeFilter, optional sectionFilter,
 * and optional search query.
 * In active school years, merges enrolled students for currentSy with un-migrated active students
 * (while still respecting Dropped / Transferred Out enrollments in currentSy).
 */
export async function fetchScopedStudents({
  supabase,
  currentSy,
  isHistoricalYear = false,
  gradeFilter = '',
  sectionFilter = '',
  search = '',
}) {
  const { grade: tokenGrade, section: tokenSection } = parseSectionFilterToken(sectionFilter);
  const effectiveGrade = gradeFilter ? Number(gradeFilter) : (tokenGrade ? Number(tokenGrade) : null);
  const targetSecNorm = tokenSection
    ? cleanSectionName(tokenSection, effectiveGrade).toLowerCase().trim()
    : '';

  const rosterById = new Map();
  const excludedInSyIds = new Set();

  if (currentSy?.id) {
    const [{ data: enrRows }, { data: sySecs }] = await Promise.all([
      supabase
        .from('enrollments')
        .select('student_record_id, grade_level, section_id, enrollment_status, created_at')
        .eq('school_year_id', currentSy.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('sections')
        .select('id, section_name, grade_level')
        .eq('school_year_id', currentSy.id),
    ]);

    const secById = new Map((sySecs ?? []).map(s => [String(s.id), s]));
    const latestByStu = new Map();

    for (const e of enrRows ?? []) {
      if (!e.student_record_id || latestByStu.has(e.student_record_id)) continue;
      latestByStu.set(e.student_record_id, e);
    }

    const activeEnrs = [];
    for (const e of latestByStu.values()) {
      if (['Dropped', 'Transferred Out'].includes(e.enrollment_status)) {
        excludedInSyIds.add(e.student_record_id);
      } else {
        activeEnrs.push(e);
      }
    }

    if (activeEnrs.length > 0) {
      const enrIds = Array.from(new Set(activeEnrs.map(e => e.student_record_id)));
      const { data: enrStuds } = await supabase
        .from('students')
        .select('student_record_id, student_id, lrn_id, first_name, middle_name, last_name, grade_level, section_name, status, is_archived')
        .in('student_record_id', enrIds)
        .order('last_name');

      const enrByStu = new Map(activeEnrs.map(e => [e.student_record_id, e]));
      for (const s of enrStuds ?? []) {
        const e = enrByStu.get(s.student_record_id);
        const secObj = e?.section_id ? secById.get(String(e.section_id)) : null;
        const resolvedGrade = e?.grade_level ?? secObj?.grade_level ?? s.grade_level;
        const resolvedSec = secObj?.section_name || (isHistoricalYear ? '' : s.section_name);
        rosterById.set(s.student_record_id, {
          ...s,
          grade_level: resolvedGrade,
          section_name: resolvedSec,
        });
      }
    }
  }

  // In active S.Y., also include active students created outside Enrollment Intake (not dropped/transferred)
  if (!isHistoricalYear) {
    let stuQuery = supabase
      .from('students')
      .select('student_record_id, student_id, lrn_id, first_name, middle_name, last_name, grade_level, section_name, status, is_archived')
      .order('last_name');
    if (effectiveGrade) {
      stuQuery = stuQuery.eq('grade_level', effectiveGrade);
    }
    const { data: allStuds } = await stuQuery;
    for (const s of allStuds ?? []) {
      if (rosterById.has(s.student_record_id) || excludedInSyIds.has(s.student_record_id)) continue;
      if (s.is_archived || EXCLUDED_STUDENT_STATUSES.includes(String(s.status || 'Active').toLowerCase())) continue;
      rosterById.set(s.student_record_id, s);
    }
  }

  const searchLower = search.trim().toLowerCase();

  return Array.from(rosterById.values())
    .filter(s => {
      if (!isHistoricalYear) {
        if (s.is_archived || EXCLUDED_STUDENT_STATUSES.includes(String(s.status || 'Active').toLowerCase())) {
          return false;
        }
      }
      if (effectiveGrade && Number(s.grade_level) !== effectiveGrade) return false;
      if (targetSecNorm) {
        const stuSecNorm = s.section_name ? cleanSectionName(s.section_name, s.grade_level).toLowerCase().trim() : '';
        if (stuSecNorm !== targetSecNorm) return false;
      }
      if (searchLower) {
        const hay = [
          s.first_name,
          s.middle_name,
          s.last_name,
          `${s.first_name || ''} ${s.last_name || ''}`,
          s.student_id,
          s.lrn_id,
          s.section_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const gDiff = (Number(a.grade_level) || 0) - (Number(b.grade_level) || 0);
      if (gDiff !== 0) return gDiff;
      const secA = cleanSectionName(a.section_name || '', a.grade_level);
      const secB = cleanSectionName(b.section_name || '', b.grade_level);
      const sDiff = secA.localeCompare(secB);
      if (sDiff !== 0) return sDiff;
      return String(a.last_name || '').localeCompare(String(b.last_name || ''));
    });
}
