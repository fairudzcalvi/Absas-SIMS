import { useState, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import {
  DEPED_CURRICULUM,
  getCurriculumSubjects,
  getDepEdSubjectWeights,
  sortSubjectsByCurriculum,
} from '../../utils/curriculum';
import { cleanSectionName, formatGradeSection } from '../../utils/formatters';
import {
  isLeadershipProfile,
  fetchTeacherSchedules,
  fetchSySections,
  isAdviserForClass,
  canTeacherEditStudent,
  parseSectionFilterToken,
  fetchScopedStudents,
} from '../../utils/teacherRoster';
import { fetchSubjectRegistry, filterSubjectsForSy } from '../../utils/subjectSyRegistry';

/* ── Icons (Strictly Zero Emojis) ────────────────────────── */
function IcoGrades() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  );
}
function IcoSave() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" /><polyline points="7 3 7 8 15 8" />
    </svg>
  );
}
function IcoCalendar() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}
function IcoLock() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}
function IcoShield() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}
function IcoUserCheck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <polyline points="17 11 19 13 23 9" />
    </svg>
  );
}

const GRADE_OPTIONS  = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: `Grade ${i + 1}` }));
const QUARTER_LABELS = { '1Q': '1st Quarter', '2Q': '2nd Quarter', '3Q': '3rd Quarter', '4Q': '4th Quarter' };

// DepEd Transmutation Table (Initial Grade -> Transmuted Grade)
const TRANSMUTATION_TABLE = [
  { min: 100.00, grade: 100 },
  { min: 98.40,  grade: 99 },
  { min: 96.80,  grade: 98 },
  { min: 95.20,  grade: 97 },
  { min: 93.60,  grade: 96 },
  { min: 92.00,  grade: 95 },
  { min: 90.40,  grade: 94 },
  { min: 88.80,  grade: 93 },
  { min: 87.20,  grade: 92 },
  { min: 85.60,  grade: 91 },
  { min: 84.00,  grade: 90 },
  { min: 82.40,  grade: 89 },
  { min: 80.80,  grade: 88 },
  { min: 79.20,  grade: 87 },
  { min: 77.60,  grade: 86 },
  { min: 76.00,  grade: 85 },
  { min: 74.40,  grade: 84 },
  { min: 72.80,  grade: 83 },
  { min: 71.20,  grade: 82 },
  { min: 69.60,  grade: 81 },
  { min: 68.00,  grade: 80 },
  { min: 66.40,  grade: 79 },
  { min: 64.80,  grade: 78 },
  { min: 63.20,  grade: 77 },
  { min: 61.60,  grade: 76 },
  { min: 60.00,  grade: 75 },
  { min: 56.00,  grade: 74 },
  { min: 52.00,  grade: 73 },
  { min: 48.00,  grade: 72 },
  { min: 44.00,  grade: 71 },
  { min: 40.00,  grade: 70 },
  { min: 36.00,  grade: 69 },
  { min: 32.00,  grade: 68 },
  { min: 28.00,  grade: 67 },
  { min: 24.00,  grade: 66 },
  { min: 20.00,  grade: 65 },
  { min: 16.00,  grade: 64 },
  { min: 12.00,  grade: 63 },
  { min: 8.00,   grade: 62 },
  { min: 4.00,   grade: 61 },
  { min: 0.00,   grade: 60 },
];

function transmuteGrade(initialGrade) {
  if (initialGrade === null || initialGrade === undefined || isNaN(initialGrade)) return '';
  const clamped = Math.min(100, Math.max(0, initialGrade));
  const row = TRANSMUTATION_TABLE.find(r => clamped >= r.min);
  return row ? row.grade : 60;
}

function computeGradeRow(row, wwWeight, ptWeight, qaWeight) {
  const ww = parseFloat(row.written_works);
  const pt = parseFloat(row.performance_tasks);
  const qa = parseFloat(row.quarterly_assessment);
  const clampScore = n => Math.min(100, Math.max(0, n));

  let weightedSum = 0;
  let totalWeight = 0;
  if (!Number.isNaN(ww)) { weightedSum += clampScore(ww) * wwWeight; totalWeight += wwWeight; }
  if (!Number.isNaN(pt)) { weightedSum += clampScore(pt) * ptWeight; totalWeight += ptWeight; }
  if (!Number.isNaN(qa)) { weightedSum += clampScore(qa) * qaWeight; totalWeight += qaWeight; }

  const hasAllThree = !Number.isNaN(ww) && !Number.isNaN(pt) && !Number.isNaN(qa);
  const initialGrade = totalWeight > 0 ? (weightedSum / totalWeight) : NaN;
  const roundedInitial = !Number.isNaN(initialGrade)
    ? Math.round((initialGrade + Number.EPSILON) * 100) / 100
    : NaN;

  return {
    initial_grade: !Number.isNaN(roundedInitial) ? roundedInitial.toFixed(2) : '',
    quarter_grade: hasAllThree && !Number.isNaN(roundedInitial) ? String(transmuteGrade(roundedInitial)) : '',
    hasAllThree,
  };
}

const ALL_CURRICULUM_SUBJECTS = Array.from(new Set(Object.values(DEPED_CURRICULUM).flat()));

export default function TeacherGradesPage() {
  const { supabase, profile, activePolicy, academicPolicies, selectedSchoolYear, activeSchoolYear, isHistoricalYear } = useAuth();
  const location = useLocation();
  const currentSy = selectedSchoolYear || activeSchoolYear;

  const initialGrade = location.state?.presetGrade ? String(location.state.presetGrade) : '';
  const initialSecClean = location.state?.presetSection
    ? cleanSectionName(location.state.presetSection, location.state?.presetGrade)
    : '';
  const initialSecToken = initialSecClean
    ? (initialGrade ? `${initialGrade}::${initialSecClean}` : initialSecClean)
    : '';

  const [gradeFilter, setGrade]           = useState(initialGrade);
  const [subject, setSubject]             = useState(location.state?.presetSubject || '');
  const [sectionFilter, setSectionFilter] = useState(initialSecToken);
  const [search, setSearch]               = useState('');
  const [quarter, setQuarter]             = useState('1Q');
  const [availableQuarters, setAvailableQuarters] = useState([
    { key: '1Q', num: 1, label: '1st Quarter' },
    { key: '2Q', num: 2, label: '2nd Quarter' },
    { key: '3Q', num: 3, label: '3rd Quarter' },
    { key: '4Q', num: 4, label: '4th Quarter' },
  ]);
  const [students, setStudents]           = useState([]);
  const [gradeMap, setGradeMap]           = useState({}); // { student_record_id: { ...scores } }
  const [summaryMap, setSummaryMap]       = useState({}); // { student_record_id: [ { subject, quarter_grade } ] } when !subject
  const [loading, setLoading]             = useState(true);
  const [saving, setSaving]               = useState(false);
  const [saved, setSaved]                 = useState(false);
  const [saveError, setSaveError]         = useState('');
  const [subjects, setSubjects]           = useState(ALL_CURRICULUM_SUBJECTS);
  const [availableSections, setAvailableSections] = useState([]);
  const [teacherSchedules, setTeacherSchedules]   = useState([]);
  const [customSubjectMode, setCustomSubjectMode] = useState(false);
  const [gradingLocked, setGradingLocked] = useState(false);
  const [assignedTeacherInfo, setAssignedTeacherInfo] = useState(null);

  // Fetch configured quarters for the selected/active school year
  useEffect(() => {
    let ignore = false;
    async function loadQuarters() {
      if (!currentSy?.id) return;
      const { data: qData } = await supabase
        .from('quarters')
        .select('*')
        .eq('school_year_id', currentSy.id)
        .order('quarter_number', { ascending: true });

      if (!ignore && qData && qData.length > 0) {
        const mapped = qData.map(q => ({
          key: `${q.quarter_number}Q`,
          num: q.quarter_number,
          label: q.quarter_name,
          semester: q.semester_name || (q.quarter_number <= 2 ? '1st Semester' : '2nd Semester'),
        }));
        setAvailableQuarters(mapped);
        setQuarter(q => (mapped.some(m => m.key === q) ? q : mapped[0].key));
      }
    }
    loadQuarters();
    return () => { ignore = true; };
  }, [supabase, currentSy]);

  // Check if grading is locked for the selected quarter and school year
  useEffect(() => {
    let ignore = false;
    async function checkGradingLock() {
      if (isHistoricalYear) {
        if (!ignore) setGradingLocked(true);
        return;
      }

      const qNum = parseInt(quarter?.replace('Q', ''), 10);
      if (!qNum || !currentSy?.id) {
        if (!ignore) setGradingLocked(false);
        return;
      }

      const { data: qData } = await supabase
        .from('quarters')
        .select('is_grading_open')
        .eq('school_year_id', currentSy.id)
        .eq('quarter_number', qNum)
        .limit(1)
        .maybeSingle();

      if (!ignore) setGradingLocked(qData ? !qData.is_grading_open : false);
    }
    checkGradingLock();
    return () => { ignore = true; };
  }, [supabase, quarter, currentSy, isHistoricalYear]);

  // Load subjects according to grade level curriculum + db subjects
  useEffect(() => {
    let ignore = false;
    async function loadSubjects() {
      const gl = gradeFilter ? Number(gradeFilter) : null;
      const baseList = gl ? getCurriculumSubjects(gl) : ALL_CURRICULUM_SUBJECTS;

      const { data, error } = await supabase
        .from('subjects')
        .select('subject_id, subject_name, grade_level')
        .eq('status', 'Active');

      const subReg = await fetchSubjectRegistry(supabase, data ?? []);
      const sySubjRows = filterSubjectsForSy(data ?? [], subReg, currentSy);
      const dbSubjects = (!error && sySubjRows)
        ? sySubjRows.filter(s => !gl || !s.grade_level || s.grade_level === gl).map(s => s.subject_name)
        : [];

      let prevSubjs = [];
      if (gl) {
        const scopedRoster = await fetchScopedStudents(supabase, { currentSy, isHistoricalYear, gradeLevel: gl });
        const ids = (scopedRoster || [])
          .map(s => s.student_record_id)
          .filter(Boolean);
        for (let i = 0; i < ids.length; i += 100) {
          let gq = supabase
            .from('grades')
            .select('subject')
            .in('student_record_id', ids.slice(i, i + 100));
          if (currentSy?.id) {
            gq = currentSy?.year_label
              ? gq.or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`)
              : gq.eq('school_year_id', currentSy.id);
          }
          const { data: gradeSubjs } = await gq;
          if (gradeSubjs) {
            prevSubjs.push(...gradeSubjs.map(g => g.subject).filter(Boolean));
          }
        }
      } else {
        let gq = supabase.from('grades').select('subject');
        if (currentSy?.id) {
          gq = currentSy?.year_label
            ? gq.or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`)
            : gq.eq('school_year_id', currentSy.id);
        }
        const { data: gradeSubjs } = await gq;
        prevSubjs = gradeSubjs ? gradeSubjs.map(g => g.subject).filter(Boolean) : [];
      }

      if (ignore) return;
      const unique = [...new Set([...baseList, ...dbSubjects, ...prevSubjs])];
      setSubjects(gl ? sortSubjectsByCurriculum(unique, gl) : unique.sort((a, b) => a.localeCompare(b)));
    }
    loadSubjects();
    return () => { ignore = true; };
  }, [supabase, gradeFilter, currentSy, isHistoricalYear]);

  const isLeadership = useMemo(() => isLeadershipProfile(profile), [profile]);

  // Load teacher's personal schedules
  useEffect(() => {
    let ignore = false;
    fetchTeacherSchedules(supabase, profile, currentSy, isHistoricalYear)
      .then(mySch => {
        if (!ignore) setTeacherSchedules(mySch);
      })
      .catch(() => {
        if (!ignore) setTeacherSchedules([]);
      });
    return () => { ignore = true; };
  }, [supabase, profile, currentSy, isHistoricalYear]);

  // Load active sections (for selected grade, or all active sections across grades)
  useEffect(() => {
    let ignore = false;
    fetchSySections(supabase, currentSy, gradeFilter)
      .then(secs => {
        if (!ignore) setAvailableSections(secs);
      })
      .catch(() => {
        if (!ignore) setAvailableSections([]);
      });
    return () => { ignore = true; };
  }, [supabase, gradeFilter, currentSy]);

  const { section: activeSecLabel } = parseSectionFilterToken(sectionFilter);

  const isAdvisoryForSection = useMemo(() => {
    if (!gradeFilter || !activeSecLabel) return false;
    return isAdviserForClass(profile, availableSections, gradeFilter, activeSecLabel);
  }, [profile, availableSections, gradeFilter, activeSecLabel]);

  // Look up officially assigned teacher when a grade/section/subject read-only view is selected
  useEffect(() => {
    let ignore = false;
    async function checkAssignedTeacher() {
      if (!gradeFilter || !subject || !activeSecLabel) {
        if (!ignore) setAssignedTeacherInfo(null);
        return;
      }
      const gl = Number(gradeFilter);
      let q = supabase
        .from('schedules')
        .select('teacher, teacher_name, faculty_id, section_name, subject')
        .eq('grade_level', gl)
        .ilike('subject', subject.trim());

      if (currentSy?.id) {
        q = q.or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`);
      }

      const { data } = await q;
      if (ignore) return;
      if (data && data.length > 0) {
        const secLower = cleanSectionName(activeSecLabel, gl).toLowerCase().trim();
        const match = data.find(s => {
          if (!s.section_name) return true;
          return cleanSectionName(s.section_name, gl).toLowerCase().trim() === secLower;
        });
        setAssignedTeacherInfo(match ? (match.teacher_name || match.teacher || match.faculty_id || 'Another Faculty Member') : null);
      } else {
        setAssignedTeacherInfo(null);
      }
    }
    checkAssignedTeacher();
    return () => { ignore = true; };
  }, [supabase, gradeFilter, subject, activeSecLabel, currentSy]);

  // Load students immediately (even when gradeFilter or subject is empty!) + load grades for selected quarter
  useEffect(() => {
    let ignore = false;
    async function loadRosterAndGrades() {
      const studs = await fetchScopedStudents({
        supabase,
        currentSy,
        isHistoricalYear,
        gradeFilter,
        sectionFilter,
        search,
      });

      const ids = studs.map(s => s.student_record_id).filter(Boolean);
      const map = {};
      const summaries = {};

      if (ids.length > 0 && quarter) {
        let gQuery = supabase
          .from('grades')
          .select('grade_id, student_record_id, subject, written_works, performance_tasks, quarterly_assessment, participation, quarter_grade, remarks, school_year, school_year_id')
          .eq('quarter', quarter)
          .in('student_record_id', ids);

        if (subject) {
          gQuery = gQuery.eq('subject', subject);
        }

        if (currentSy?.id && currentSy?.year_label) {
          gQuery = gQuery.or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`);
        } else if (currentSy?.id) {
          gQuery = gQuery.eq('school_year_id', currentSy.id);
        } else if (currentSy?.year_label) {
          gQuery = gQuery.eq('school_year', currentSy.year_label);
        }

        const { data: gData, error: gradesError } = await gQuery;
        if (gradesError) {
          console.error('Error loading grades:', gradesError);
        }
        const existing = gData ?? [];

        if (subject) {
          const stuById = new Map(studs.map(s => [s.student_record_id, s]));
          existing.forEach(g => {
            const stu = stuById.get(g.student_record_id);
            const gl = stu?.grade_level || gradeFilter;
            const { wwWeight, ptWeight, qaWeight } = getDepEdSubjectWeights(gl, subject, activePolicy, academicPolicies);
            const computed = computeGradeRow(g, wwWeight, ptWeight, qaWeight);
            map[g.student_record_id] = {
              ...g,
              initial_grade: computed.initial_grade,
              quarter_grade: g.quarter_grade ?? computed.quarter_grade,
            };
          });
          studs.forEach(s => {
            if (!map[s.student_record_id]) {
              map[s.student_record_id] = {
                written_works: '',
                performance_tasks: '',
                quarterly_assessment: '',
                participation: '',
                initial_grade: '',
                quarter_grade: '',
                remarks: '',
              };
            }
          });
        } else {
          existing.forEach(g => {
            if (!summaries[g.student_record_id]) summaries[g.student_record_id] = [];
            summaries[g.student_record_id].push({
              subject: g.subject,
              quarter_grade: g.quarter_grade,
            });
          });
        }
      }

      if (!ignore) {
        setStudents(studs);
        setGradeMap(map);
        setSummaryMap(summaries);
        setSaveError('');
        setLoading(false);
      }
    }

    loadRosterAndGrades().catch(() => {
      if (!ignore) setLoading(false);
    });
    return () => { ignore = true; };
  }, [supabase, gradeFilter, subject, quarter, sectionFilter, search, currentSy, isHistoricalYear, activePolicy, academicPolicies]);

  const passingMark = activePolicy?.passing_grade != null ? Number(activePolicy.passing_grade) : 75;

  const authorizedStudentIds = useMemo(() => {
    const allowed = new Set();
    if (!subject) return allowed;
    for (const s of students) {
      if (canTeacherEditStudent({
        profile,
        teacherSchedules,
        sectionsList: availableSections,
        student: s,
        requireSubject: subject,
      })) {
        allowed.add(s.student_record_id);
      }
    }
    return allowed;
  }, [students, subject, profile, teacherSchedules, availableSections]);

  const authorizedCount = authorizedStudentIds.size;
  const isAuthorizedToGrade = Boolean(subject && authorizedCount > 0);

  // Determine uniform weights display (or per-grade label when mixed grades are visible)
  const displayWeights = useMemo(() => {
    if (!subject) return null;
    if (gradeFilter) {
      return {
        isUniform: true,
        ...getDepEdSubjectWeights(gradeFilter, subject, activePolicy, academicPolicies),
      };
    }
    const distinctGrades = Array.from(new Set(students.map(s => Number(s.grade_level)).filter(Boolean)));
    if (distinctGrades.length === 0) {
      return {
        isUniform: true,
        ...getDepEdSubjectWeights('', subject, activePolicy, academicPolicies),
      };
    }
    const first = getDepEdSubjectWeights(distinctGrades[0], subject, activePolicy, academicPolicies);
    const allMatch = distinctGrades.every(gl => {
      const w = getDepEdSubjectWeights(gl, subject, activePolicy, academicPolicies);
      return w.wwWeight === first.wwWeight && w.ptWeight === first.ptWeight && w.qaWeight === first.qaWeight;
    });
    return allMatch ? { isUniform: true, ...first } : { isUniform: false, ...first };
  }, [subject, gradeFilter, students, activePolicy, academicPolicies]);

  function autoPickSingleSection(nextGrade, nextSubject) {
    if (!nextGrade || !nextSubject || isLeadership) return '';
    const gl = Number(nextGrade);
    const cleanSubj = nextSubject.toLowerCase().trim();
    const matches = teacherSchedules.filter(sch =>
      Number(sch.grade_level) === gl &&
      (sch.subject || '').toLowerCase().trim() === cleanSubj &&
      sch.section_name
    );
    if (matches.length === 1) {
      const cleanSec = cleanSectionName(matches[0].section_name, gl);
      return `${gl}::${cleanSec}`;
    }
    return '';
  }

  function updateGrade(student, field, value) {
    setSaveError('');
    const studentId = student.student_record_id;
    const { wwWeight, ptWeight, qaWeight } = getDepEdSubjectWeights(
      student.grade_level || gradeFilter,
      subject,
      activePolicy,
      academicPolicies
    );
    setGradeMap(prev => {
      const updated = { ...prev[studentId], [field]: value };
      const computed = computeGradeRow(updated, wwWeight, ptWeight, qaWeight);
      updated.initial_grade = computed.initial_grade;
      updated.quarter_grade = computed.quarter_grade;
      return { ...prev, [studentId]: updated };
    });
  }

  async function handleSave() {
    if (students.length === 0 || !subject) return;
    if (isHistoricalYear) {
      alert(`Cannot edit grades for archived S.Y. ${currentSy?.year_label}. Past school years are read-only.`);
      return;
    }
    if (gradingLocked) {
      alert('Grading is currently locked for this quarter.');
      return;
    }
    const targetStudents = students.filter(s => authorizedStudentIds.has(s.student_record_id));
    if (targetStudents.length === 0) {
      alert('Grade editing is restricted to assigned section teachers. Please contact school leadership for coverage or administrative authorization.');
      return;
    }

    const scoreFields = ['written_works', 'performance_tasks', 'quarterly_assessment', 'participation'];
    for (const s of targetStudents) {
      const g = gradeMap[s.student_record_id] || {};
      for (const f of scoreFields) {
        if (g[f] === '' || g[f] === null || g[f] === undefined) continue;
        const num = Number(g[f]);
        if (Number.isNaN(num) || num < 0 || num > 100) {
          setSaveError(`Invalid score for ${s.first_name} ${s.last_name}: scores must be between 0 and 100.`);
          return;
        }
      }
    }

    setSaving(true);
    setSaved(false);
    setSaveError('');

    const hasVal = v => v !== '' && v !== null && v !== undefined && !Number.isNaN(Number(v));
    const hasAnyData = g =>
      hasVal(g.written_works) ||
      hasVal(g.performance_tasks) ||
      hasVal(g.quarterly_assessment) ||
      hasVal(g.participation) ||
      hasVal(g.quarter_grade) ||
      Boolean(String(g.remarks ?? '').trim());

    const rows = targetStudents
      .filter(s => hasAnyData(gradeMap[s.student_record_id] || {}))
      .map(s => {
        const g = gradeMap[s.student_record_id] || {};
        return {
          student_record_id:    s.student_record_id,
          subject,
          quarter,
          school_year_id:       currentSy?.id || null,
          school_year:          currentSy?.year_label || '2026-2027',
          written_works:        hasVal(g.written_works) ? Number(g.written_works) : null,
          performance_tasks:    hasVal(g.performance_tasks) ? Number(g.performance_tasks) : null,
          quarterly_assessment: hasVal(g.quarterly_assessment) ? Number(g.quarterly_assessment) : null,
          participation:        hasVal(g.participation) ? Number(g.participation) : null,
          quarter_grade:        hasVal(g.quarter_grade) ? Number(g.quarter_grade) : null,
          remarks:              g.remarks ?? null,
        };
      });

    const idsToDelete = targetStudents
      .map(s => gradeMap[s.student_record_id])
      .filter(g => g?.grade_id && !hasAnyData(g))
      .map(g => g.grade_id);

    if (rows.length === 0 && idsToDelete.length === 0) {
      setSaving(false);
      alert('Enter at least one student grade before saving.');
      return;
    }

    try {
      let finalError = null;
      if (idsToDelete.length > 0) {
        const { error: delErr } = await supabase.from('grades').delete().in('grade_id', idsToDelete);
        if (delErr) throw delErr;
      }

      let savedRows = [];
      if (rows.length > 0) {
        // 1. Try upserting with multi-year conflict resolution and return inserted IDs
        const { data: d1, error: err1 } = await supabase
          .from('grades')
          .upsert(rows, { onConflict: 'student_record_id,subject,quarter,school_year' })
          .select('grade_id, student_record_id');
        if (err1) {
          const isConstraintOrColErr = /42P10|42703|constraint|on conflict|school_year|schema cache/i.test(err1.message || err1.code || '');
          if (isConstraintOrColErr) {
            const { data: d2, error: err2 } = await supabase
              .from('grades')
              .upsert(rows, { onConflict: 'student_record_id,subject,quarter' })
              .select('grade_id, student_record_id');
            if (err2 && /school_year|42703|schema cache/i.test(err2.message || err2.code || '')) {
              const fallbackRows = rows.map(r => { const rest = { ...r }; delete rest.school_year_id; delete rest.school_year; return rest; });
              const { data: d3, error: err3 } = await supabase
                .from('grades')
                .upsert(fallbackRows, { onConflict: 'student_record_id,subject,quarter' })
                .select('grade_id, student_record_id');
              finalError = err3 || null;
              savedRows = d3 || [];
            } else {
              finalError = err2 || null;
              savedRows = d2 || [];
            }
          } else {
            finalError = err1;
          }
        } else {
          savedRows = d1 || [];
        }
      }
      if (finalError) throw finalError;

      if (rows.length > 0 || idsToDelete.length > 0) {
        const gidByStu = new Map((savedRows || []).map(r => [r.student_record_id, r.grade_id]));
        setGradeMap(prev => {
          const next = { ...prev };
          for (const id of idsToDelete) {
            const entry = Object.entries(next).find(([, v]) => v?.grade_id === id);
            if (entry) next[entry[0]] = { ...next[entry[0]], grade_id: undefined };
          }
          for (const [stuId, gid] of gidByStu.entries()) {
            if (next[stuId] && gid != null) {
              next[stuId] = { ...next[stuId], grade_id: gid };
            }
          }
          return next;
        });
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      console.error('Error saving grades:', e);
      setSaveError(e?.message || 'Failed to save grades to database.');
    } finally {
      setSaving(false);
    }
  }

  const activeQuarterLabel = availableQuarters.find(q => q.key === quarter)?.label || QUARTER_LABELS[quarter] || quarter;
  const hasFilters = Boolean(gradeFilter || sectionFilter || subject || search.trim());
  const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });

  return (
    <>
      <div className="top-header">
        <h1><IcoGrades /> Students Grades</h1>
        <span className="date-time">{dateStr}</span>
      </div>

      <div className="content-area">
        {/* Filters */}
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <IcoGrades /> Grade Entry
              {currentSy && (
                <span style={{
                  fontSize: '12px',
                  fontWeight: '600',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  background: currentSy.is_active ? '#e6f7ed' : '#fff3cd',
                  color: currentSy.is_active ? '#0f5132' : '#856404',
                }}>
                  S.Y. {currentSy.year_label} {currentSy.is_active ? '(Active)' : '(Archived)'}
                </span>
              )}
            </h2>
            {hasFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => { setGrade(''); setSectionFilter(''); setSubject(''); setSearch(''); setCustomSubjectMode(false); }}
              >
                Clear Filters
              </button>
            )}
          </div>

          {/* Quick-Select from My Teaching Schedules */}
          {teacherSchedules.length > 0 && (
            <div style={{
              marginBottom: '16px',
              padding: '12px 14px',
              background: '#fff8f6',
              border: '1px solid #f2dede',
              borderRadius: '8px',
            }}>
              <div style={{
                fontSize: '11px',
                fontWeight: '700',
                color: '#8B0000',
                marginBottom: '8px',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}>
                <IcoCalendar /> My Scheduled Classes (Click to quick-select):
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {teacherSchedules.map(sch => {
                  const schSecClean = sch.section_name ? cleanSectionName(sch.section_name, sch.grade_level) : '';
                  const schToken = schSecClean ? `${sch.grade_level}::${schSecClean}` : '';
                  const isSelected =
                    String(gradeFilter) === String(sch.grade_level) &&
                    subject === sch.subject &&
                    (!schSecClean || activeSecLabel.toLowerCase().trim() === schSecClean.toLowerCase().trim());
                  return (
                    <button
                      key={sch.schedule_id}
                      type="button"
                      onClick={() => {
                        setGrade(String(sch.grade_level || ''));
                        setSubject(sch.subject || '');
                        setSectionFilter(schToken);
                      }}
                      className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ fontSize: '12px', padding: '4px 10px' }}
                    >
                      {sch.grade_level ? `Grade ${sch.grade_level}` : ''}
                      {schSecClean ? ` (${schSecClean})` : ''} — {sch.subject}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '14px', alignItems: 'flex-end' }}>
            {/* Grade Level */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Grade Level</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={gradeFilter}
                onChange={e => {
                  const newGrade = e.target.value;
                  setGrade(newGrade);
                  setSectionFilter('');
                  if (subject && !customSubjectMode) {
                    const matchedSec = autoPickSingleSection(newGrade, subject);
                    if (matchedSec) setSectionFilter(matchedSec);
                  }
                }}
              >
                <option value="">All Grades</option>
                {GRADE_OPTIONS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </div>

            {/* Section Filter (always enabled) */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Section</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={sectionFilter}
                onChange={e => {
                  const val = e.target.value;
                  const parsed = parseSectionFilterToken(val);
                  if (!gradeFilter && parsed.grade) setGrade(parsed.grade);
                  setSectionFilter(val);
                }}
              >
                <option value="">
                  {isLeadership ? 'All Sections' : 'All Sections (Overview)'}
                </option>
                {availableSections.map(sec => {
                  const displayName = cleanSectionName(sec.section_name, sec.grade_level);
                  const token = `${sec.grade_level}::${displayName}`;
                  const labelBase = gradeFilter ? displayName : formatGradeSection(sec.grade_level, displayName);
                  let tag = '';
                  if (!isLeadership && subject) {
                    const isSecAssigned = teacherSchedules.some(sch => {
                      if (Number(sch.grade_level) !== Number(sec.grade_level)) return false;
                      if ((sch.subject || '').toLowerCase().trim() !== subject.toLowerCase().trim()) return false;
                      if (!sch.section_name) return true;
                      return cleanSectionName(sch.section_name, sec.grade_level).toLowerCase().trim() === displayName.toLowerCase().trim();
                    });
                    const isAdv = isAdviserForClass(profile, availableSections, sec.grade_level, displayName);
                    if (isSecAssigned) tag = ' (Assigned)';
                    else if (isAdv) tag = ' (Advisory)';
                    else tag = ' (Read-Only)';
                  }
                  return (
                    <option key={sec.id} value={token}>
                      {labelBase}{tag}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Subject */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ margin: 0 }}>Subject</label>
                <button
                  type="button"
                  onClick={() => {
                    setCustomSubjectMode(prev => !prev);
                    if (customSubjectMode) setSubject('');
                  }}
                  style={{ background: 'none', border: 'none', color: '#8B0000', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline' }}
                >
                  {customSubjectMode ? 'Select from list' : '+ Enter custom'}
                </button>
              </div>
              {customSubjectMode ? (
                <input
                  className="filter-select"
                  style={{ width: '100%' }}
                  placeholder="Type subject name..."
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  autoFocus
                />
              ) : (
                <select
                  className="filter-select"
                  style={{ width: '100%' }}
                  value={subject}
                  onChange={e => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setCustomSubjectMode(true);
                      setSubject('');
                    } else {
                      setSubject(val);
                      if (!sectionFilter && gradeFilter && val) {
                        const matchedSec = autoPickSingleSection(gradeFilter, val);
                        if (matchedSec) setSectionFilter(matchedSec);
                      }
                    }
                  }}
                >
                  <option value="">Select Subject</option>
                  {subjects.map(s => <option key={s} value={s}>{s}</option>)}
                  <option value="__custom__">+ Enter Custom Subject...</option>
                </select>
              )}
            </div>

            {/* Quarter / Period */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Quarter / Period</label>
              <select className="filter-select" style={{ width: '100%' }} value={quarter} onChange={e => setQuarter(e.target.value)}>
                {availableQuarters.map(q => (
                  <option key={q.key} value={q.key}>
                    {q.label} {q.semester ? `(${q.semester})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Search Student */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Search Student</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className="search-input"
                  style={{ width: '100%', paddingRight: search ? '32px' : '12px' }}
                  placeholder="Name, LRN, or ID..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      background: '#e9ecef',
                      border: 'none',
                      color: '#666',
                      cursor: 'pointer',
                      borderRadius: '50%',
                      width: '20px',
                      height: '20px',
                      fontSize: '11px',
                      fontWeight: 'bold',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      lineHeight: '1',
                    }}
                    title="Clear search"
                  >
                    x
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Grades / Roster Card (Always Visible) */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title">
              {gradeFilter ? `Grade ${gradeFilter}` : 'All Grades'}
              {activeSecLabel ? ` (${activeSecLabel})` : ''}
              {subject ? ` — ${subject}` : ' — Student Grade Overview'}
              {' — '}
              {activeQuarterLabel}
            </h2>
            <span style={{ fontSize: '13px', color: '#666', fontWeight: '600' }}>
              {students.length} {students.length === 1 ? 'student' : 'students'}
            </span>
          </div>

          {/* Grading Lock Banner */}
          {gradingLocked && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '12px 16px',
              backgroundColor: '#fff3cd',
              border: '1px solid #ffc107',
              borderRadius: '8px',
              margin: '0 16px 12px 16px',
              fontSize: '14px',
              color: '#856404',
              fontWeight: '600',
            }}>
              <IcoLock />
              {isHistoricalYear
                ? `Archived School Year (${currentSy?.year_label}): Grade entries are read-only.`
                : `Grading for the ${activeQuarterLabel} is locked by the administrator. Grade inputs are read-only.`}
            </div>
          )}

          {/* Read-Only Authorization Warning Banner (only when Subject IS selected and 0 visible students are authorized) */}
          {subject && !gradingLocked && students.length > 0 && !isAuthorizedToGrade && (
            <div style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
              padding: '14px 18px',
              backgroundColor: '#fff8f6',
              border: '1px solid #fecaca',
              borderLeft: '5px solid #b91c1c',
              borderRadius: '8px',
              margin: '0 16px 14px 16px',
              fontSize: '13px',
              color: '#991b1b',
              lineHeight: '1.5',
            }}>
              <div style={{ marginTop: '2px', flexShrink: 0 }}><IcoLock /></div>
              <div>
                <strong>Read-Only Mode:</strong> You are not scheduled to teach {activeSecLabel ? <strong>{activeSecLabel}</strong> : 'these students'} for <strong>{subject}</strong>.
                {assignedTeacherInfo && (
                  <div style={{ margin: '4px 0', fontSize: '12px', color: '#7f1d1d' }}>
                    Officially Assigned Faculty: <strong>{assignedTeacherInfo}</strong>
                  </div>
                )}
                <div style={{ marginTop: '4px', fontSize: '12px', color: '#991b1b' }}>
                  Grade editing is restricted to assigned section teachers unless explicitly authorized by school leadership for coverage or administrative duties.
                </div>
              </div>
            </div>
          )}

          {/* Leadership Authorization Info Banner */}
          {subject && isLeadership && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '10px 16px',
              backgroundColor: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderLeft: '4px solid #16a34a',
              borderRadius: '8px',
              margin: '0 16px 12px 16px',
              fontSize: '12px',
              color: '#166534',
            }}>
              <IcoShield />
              <span>
                <strong>Leadership Authorization Active:</strong> You have administrative and coverage grade editing permissions ({profile?.position || profile?.role || 'School Leadership'}).
              </span>
            </div>
          )}

          {/* Advisory Class Notice */}
          {subject && !isLeadership && isAdvisoryForSection && isAuthorizedToGrade && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '10px 16px',
              backgroundColor: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderLeft: '4px solid #16a34a',
              borderRadius: '8px',
              margin: '0 16px 12px 16px',
              fontSize: '12px',
              color: '#166534',
            }}>
              <IcoUserCheck />
              <span>
                <strong>Class Adviser Authorization:</strong> Grade editing enabled as designated Class Adviser for <strong>{activeSecLabel}</strong>.
              </span>
            </div>
          )}

          {loading ? (
            <p className="empty-message">Loading students...</p>
          ) : students.length === 0 ? (
            <p className="empty-message">No students found matching the selected filters.</p>
          ) : !subject ? (
            /* ── Roster Overview Mode (Shown Immediately Before Picking a Subject) ── */
            <>
              <div style={{
                padding: '10px 16px',
                background: '#fff8f6',
                borderBottom: '1px solid #f2dede',
                fontSize: '13px',
                color: '#8B0000',
                fontWeight: '500',
              }}>
                Select a <strong>Subject</strong> above (or click any recorded subject pill below) to enter or update Written Works, Performance Tasks, and Quarterly Assessment scores.
              </div>
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>DepEd LRN</th>
                      <th>Student Name</th>
                      <th>Grade &amp; Section</th>
                      <th>Recorded Subjects ({activeQuarterLabel})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((s, i) => {
                      const recorded = summaryMap[s.student_record_id] ?? [];
                      return (
                        <tr key={s.student_record_id}>
                          <td style={{ color: '#888', width: '36px' }}>{i + 1}</td>
                          <td style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{s.lrn_id || s.student_id || '—'}</td>
                          <td style={{ fontWeight: '600', whiteSpace: 'nowrap' }}>{s.first_name} {s.last_name}</td>
                          <td>
                            <span style={{
                              display: 'inline-block',
                              background: '#f1f3f4',
                              color: '#333',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '12px',
                              fontWeight: '600',
                              whiteSpace: 'nowrap',
                            }}>
                              {formatGradeSection(s.grade_level, s.section_name)}
                            </span>
                          </td>
                          <td>
                            {recorded.length === 0 ? (
                              <span style={{ fontSize: '12px', color: '#94a3b8', fontStyle: 'italic' }}>
                                No grades recorded yet
                              </span>
                            ) : (
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                {recorded.map(item => (
                                  <button
                                    key={item.subject}
                                    type="button"
                                    onClick={() => {
                                      if (!gradeFilter && s.grade_level) setGrade(String(s.grade_level));
                                      setSubject(item.subject);
                                    }}
                                    style={{
                                      background: '#fff5f5',
                                      border: '1px solid #f5c2c7',
                                      color: '#8B0000',
                                      borderRadius: '6px',
                                      padding: '2px 8px',
                                      fontSize: '12px',
                                      fontWeight: '600',
                                      cursor: 'pointer',
                                    }}
                                    title={`Open ${item.subject} grade entry`}
                                  >
                                    {item.subject}{item.quarter_grade != null ? `: ${item.quarter_grade}` : ''}
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            /* ── Subject Gradebook Entry Mode ── */
            <>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 16px',
                background: '#f8fafc',
                borderBottom: '1px solid #e2e8f0',
                fontSize: '13px',
                color: '#475569',
                flexWrap: 'wrap',
                gap: '8px',
              }}>
                <div>
                  <span style={{ fontWeight: '600', color: '#1e293b' }}>Grading Policy:</span>{' '}
                  <span>{gradeFilter ? `DepEd Order No. 8 (Grade ${gradeFilter})` : 'DepEd Order No. 8 (Per-Grade Level)'}</span>
                  <span style={{ margin: '0 8px', color: '#cbd5e1' }}>•</span>
                  {displayWeights?.isUniform ? (
                    <span>
                      Weights: Written <strong>{(displayWeights.wwWeight * 100).toFixed(0)}%</strong> | Performance <strong>{(displayWeights.ptWeight * 100).toFixed(0)}%</strong> | Exam <strong>{(displayWeights.qaWeight * 100).toFixed(0)}%</strong>
                    </span>
                  ) : (
                    <span>Weights vary automatically by each student&apos;s grade level</span>
                  )}
                  <span style={{ margin: '0 8px', color: '#cbd5e1' }}>•</span>
                  <span style={{ fontSize: '12px', color: '#64748b' }}>Quarter Grade calculates once WW, PT, and QA are entered.</span>
                </div>
                <div>
                  Passing Mark: <strong style={{ color: '#137333' }}>{passingMark}</strong>
                </div>
              </div>
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>DepEd LRN</th>
                      <th>Name</th>
                      <th>Grade &amp; Section</th>
                      <th>Written Works {displayWeights?.isUniform ? `(${(displayWeights.wwWeight * 100).toFixed(0)}%)` : ''}</th>
                      <th>Performance Tasks {displayWeights?.isUniform ? `(${(displayWeights.ptWeight * 100).toFixed(0)}%)` : ''}</th>
                      <th>Quarterly Assessment {displayWeights?.isUniform ? `(${(displayWeights.qaWeight * 100).toFixed(0)}%)` : ''}</th>
                      <th>Participation</th>
                      <th>Initial Grade</th>
                      <th style={{ color: '#8B0000' }}>Quarter Grade</th>
                      <th>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((s, i) => {
                      const g = gradeMap[s.student_record_id] ?? {};
                      const qg = parseFloat(g.quarter_grade);
                      const isPassing = !isNaN(qg) && qg >= passingMark;
                      const canEditRow = !gradingLocked && authorizedStudentIds.has(s.student_record_id);
                      return (
                        <tr key={s.student_record_id} style={{ opacity: canEditRow || isLeadership ? 1 : 0.78 }}>
                          <td style={{ color: '#888' }}>{i + 1}</td>
                          <td style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{s.lrn_id || s.student_id || '—'}</td>
                          <td style={{ fontWeight: '600', whiteSpace: 'nowrap' }}>{s.first_name} {s.last_name}</td>
                          <td>
                            <span style={{
                              display: 'inline-block',
                              background: '#f1f3f4',
                              color: '#333',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '12px',
                              fontWeight: '600',
                              whiteSpace: 'nowrap',
                            }}>
                              {formatGradeSection(s.grade_level, s.section_name)}
                            </span>
                          </td>
                          {['written_works', 'performance_tasks', 'quarterly_assessment', 'participation'].map(field => (
                            <td key={field}>
                              <input
                                type="number" min="0" max="100" step="0.01"
                                value={g[field] ?? ''}
                                onChange={e => updateGrade(s, field, e.target.value)}
                                disabled={!canEditRow}
                                style={{
                                  width: '70px', padding: '6px 8px', border: '1px solid #ddd', borderRadius: '6px', fontSize: '13px', textAlign: 'center',
                                  ...(!canEditRow ? { backgroundColor: '#f5f5f5', cursor: 'not-allowed', opacity: 0.7 } : {}),
                                }}
                              />
                            </td>
                          ))}
                          <td style={{ color: '#555', fontSize: '13px', textAlign: 'center' }}>
                            {g.initial_grade || '—'}
                          </td>
                          <td>
                            <span style={{
                              fontWeight: '700', fontSize: '15px',
                              color: isNaN(qg) ? '#888' : isPassing ? '#28a745' : '#dc3545',
                            }}>
                              {g.quarter_grade || '—'}
                            </span>
                          </td>
                          <td>
                            <input
                              value={g.remarks ?? ''}
                              onChange={e => setGradeMap(prev => ({ ...prev, [s.student_record_id]: { ...prev[s.student_record_id], remarks: e.target.value } }))}
                              placeholder="Optional"
                              disabled={!canEditRow}
                              style={{
                                width: '110px', padding: '6px 8px', border: '1px solid #ddd', borderRadius: '6px', fontSize: '13px',
                                ...(!canEditRow ? { backgroundColor: '#f5f5f5', cursor: 'not-allowed', opacity: 0.7 } : {}),
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {saveError && (
                <div style={{ marginTop: '12px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
                  Error saving grades: {saveError}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px', gap: '12px', alignItems: 'center' }}>
                {gradingLocked && (
                  <span style={{ fontSize: '13px', color: '#856404', fontWeight: '600' }}>
                    Grading is locked
                  </span>
                )}
                {!gradingLocked && !isAuthorizedToGrade && (
                  <span style={{ fontSize: '13px', color: '#b91c1c', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <IcoLock /> Read-Only: Not assigned to this section
                  </span>
                )}
                {!gradingLocked && authorizedCount > 0 && authorizedCount < students.length && (
                  <span style={{ fontSize: '12px', color: '#64748b' }}>
                    Saving will update your {authorizedCount} assigned {authorizedCount === 1 ? 'student' : 'students'}.
                  </span>
                )}
                <button
                  className="btn btn-primary"
                  onClick={handleSave}
                  disabled={saving || gradingLocked || !isAuthorizedToGrade}
                >
                  <IcoSave /> {gradingLocked ? 'Locked' : !isAuthorizedToGrade ? 'Read-Only (Unauthorized)' : saving ? 'Saving...' : saved ? 'Saved!' : 'Save Grades'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
