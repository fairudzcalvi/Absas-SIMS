import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { logDbError } from '../../lib/supabaseClient';
import {
  DEPED_CURRICULUM,
  getCurriculumSubjects,
  getDepEdSubjectWeights,
  sortSubjectsByCurriculum,
} from '../../utils/curriculum';
import { cleanSectionName, formatGradeSection } from '../../utils/formatters';
import {
  NO_ASSIGNED_CLASSES_MESSAGE,
  resolveTeacherPageContext,
  createLatestRequestTracker,
  makeSectionKey,
  resolveTeacherAssignmentScope,
  resolveAuthorizedSchedules,
  fetchScopedStudents,
  fetchScopedGrades,
  fetchScopedRecordedSubjects,
  getTeacherGradeAccess,
  canTeacherViewGrade,
  canTeacherEditGrade,
  computeSectionSubjectCompleteness,
  getAuthorizedSubjectsForScope,
  getAuthorizedSectionsForFilter,
  sanitizeTeacherSelection,
  resolveAuthorizedRoutePreset,
  filterAuthorizedRoster,
  isStudentAccessibleInRoster,
  parseSectionFilterToken,
} from '../../utils/teacherRoster';
import {
  fetchTeacherSubjectRegistry,
  filterSubjectsForSyStrict,
} from '../../utils/subjectSyRegistry';
import {
  MUTATION_OUTCOMES,
  createMutationSubmissionGuard,
  buildGradeMutationContextKey,
  saveTeacherGrades,
} from '../../utils/teacherMutationGuards';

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
function IcoUserCheck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <polyline points="17 11 19 13 23 9" />
    </svg>
  );
}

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
  const {
    supabase,
    profile,
    activePolicy,
    academicPolicies,
    selectedSchoolYear,
    isHistoricalYear,
    academicInfoLoading,
    academicInfoError,
    hasActiveSchoolYear,
  } = useAuth();
  const location = useLocation();
  const currentSy = selectedSchoolYear || null;

  const pageContext = resolveTeacherPageContext({
    supabase,
    profile,
    currentSy,
    isHistoricalYear,
    academicInfoLoading,
    academicInfoError,
    hasActiveSchoolYear,
  });
  const syInfo = pageContext.sy;
  const contextKey = pageContext.ok ? pageContext.contextKey : '';

  const [filterState, setFilterState] = useState({
    key: '',
    userModified: false,
    grade: '',
    section: '',
    subject: '',
    search: '',
    quarter: '',
    customSubjectMode: false,
  });

  const [quartersState, setQuartersState] = useState({
    key: '',
    status: 'idle',
    quarters: [],
    error: '',
  });

  const [rosterState, setRosterState] = useState({
    key: '',
    scope: null,
    rosterContext: null,
    students: [],
    error: '',
  });
  const [catalogState, setCatalogState] = useState({
    key: '',
    subjectRegistryAvailable: false,
    subjectRegistryWarning: '',
    dbSySubjects: [],
    recordedSubjects: [],
    recordedSubjectsBySectionKey: {},
    recordedSubjectsByGrade: {},
  });
  const [gradesState, setGradesState] = useState({
    key: '',
    gradeMap: {},
    summaryMap: {},
    error: '',
  });

  const [saving, setSaving]                       = useState(false);
  const [saveFeedback, setSaveFeedback]           = useState({
    key: '',
    saved: false,
    error: '',
    needsReload: false,
  });
  const [gradingLocked, setGradingLocked]         = useState(true);
  const [quarterLockState, setQuarterLockState]   = useState({
    key: '',
    status: 'loading',
    quarterRecord: null,
  });
  const [reloadTick, setReloadTick]               = useState(0);

  const quartersTrackerRef    = useRef(createLatestRequestTracker());
  const quarterLockTrackerRef = useRef(createLatestRequestTracker());
  const rosterTrackerRef      = useRef(createLatestRequestTracker());
  const catalogTrackerRef     = useRef(createLatestRequestTracker());
  const gradesTrackerRef      = useRef(createLatestRequestTracker());
  const saveGuardRef          = useRef(createMutationSubmissionGuard());
  const saveContextKeyRef     = useRef('');
  const savedTimerRef         = useRef(null);

  const isCurrentFilters = Boolean(contextKey) && filterState.key === contextKey;
  const search = isCurrentFilters ? filterState.search : '';
  const customSubjectMode = isCurrentFilters ? filterState.customSubjectMode : false;
  const rawQuarterChoice = isCurrentFilters ? filterState.quarter : '';

  function updateFilters(patch) {
    setFilterState(prev => {
      const base = prev.key === contextKey
        ? prev
        : {
            key: contextKey,
            userModified: false,
            grade: '',
            section: '',
            subject: '',
            search: '',
            quarter: '',
            customSubjectMode: false,
          };
      return { ...base, ...patch, key: contextKey };
    });
  }

  const quartersKey = contextKey ? `${contextKey}|${reloadTick}` : '';

  // Fetch configured quarters scoped strictly to the selected school year and request token
  // Clears stale quarter options immediately on switch, empty result, or query error.
  useEffect(() => {
    const tracker = quartersTrackerRef.current;
    const reqId = tracker.next();

    if (!quartersKey || !supabase || !syInfo.id) {
      return () => {
        tracker.invalidate();
      };
    }

    async function loadQuarters() {
      const { data: qData, error: qErr } = await supabase
        .from('quarters')
        .select('id, school_year_id, quarter_number, quarter_name, semester_name, is_active, is_grading_open')
        .eq('school_year_id', syInfo.id)
        .order('quarter_number', { ascending: true });
      if (!tracker.isCurrent(reqId)) return;

      if (qErr) {
        logDbError('TeacherGradesPage.loadQuarters', qErr);
        setQuartersState({
          key: quartersKey,
          status: 'error',
          quarters: [],
          error: 'Unable to load grading quarters for the selected school year.',
        });
        return;
      }

      const validRows = (qData ?? []).filter(
        q => q && String(q.school_year_id ?? '').trim() === syInfo.id && Number(q.quarter_number) >= 1
      );
      if (validRows.length === 0) {
        setQuartersState({
          key: quartersKey,
          status: 'empty',
          quarters: [],
          error: '',
        });
        return;
      }

      const mapped = validRows.map(q => ({
        key: `${q.quarter_number}Q`,
        num: Number(q.quarter_number),
        label: q.quarter_name || QUARTER_LABELS[`${q.quarter_number}Q`] || `${q.quarter_number}Q`,
        semester: q.semester_name || (Number(q.quarter_number) <= 2 ? '1st Semester' : '2nd Semester'),
      }));
      setQuartersState({
        key: quartersKey,
        status: 'loaded',
        quarters: mapped,
        error: '',
      });
    }

    loadQuarters().catch(err => {
      logDbError('TeacherGradesPage.loadQuarters(catch)', err);
      if (!tracker.isCurrent(reqId)) return;
      setQuartersState({
        key: quartersKey,
        status: 'error',
        quarters: [],
        error: 'Unable to load grading quarters for the selected school year.',
      });
    });

    return () => {
      tracker.invalidate();
    };
  }, [supabase, syInfo.id, quartersKey]);

  const isCurrentQuarters = Boolean(quartersKey) && quartersState.key === quartersKey;
  const quartersStatus = !quartersKey
    ? 'idle'
    : !isCurrentQuarters
      ? 'loading'
      : quartersState.status;
  const availableQuarters = useMemo(
    () => (isCurrentQuarters && quartersState.status === 'loaded' ? quartersState.quarters : []),
    [isCurrentQuarters, quartersState.status, quartersState.quarters]
  );
  const quartersError = isCurrentQuarters ? quartersState.error : '';

  const quarter = useMemo(() => {
    if (availableQuarters.length === 0) return '';
    if (rawQuarterChoice && availableQuarters.some(q => q.key === rawQuarterChoice)) {
      return rawQuarterChoice;
    }
    return availableQuarters[0].key;
  }, [availableQuarters, rawQuarterChoice]);

  const quarterLockKey =
    contextKey && quartersStatus === 'loaded' && quarter
      ? `${contextKey}|${quarter}|${reloadTick}`
      : '';

  // Check if grading is locked for the selected quarter and school year (strictly fails closed + request tracked)
  useEffect(() => {
    const tracker = quarterLockTrackerRef.current;
    const reqId = tracker.next();

    if (!quarterLockKey) {
      return () => {
        tracker.invalidate();
      };
    }

    async function checkGradingLock() {
      if (isHistoricalYear || currentSy?.is_active !== true) {
        if (!tracker.isCurrent(reqId)) return;
        setGradingLocked(true);
        setQuarterLockState({ key: quarterLockKey, status: 'locked', quarterRecord: null });
        return;
      }

      const qNum = parseInt(quarter?.replace('Q', ''), 10);
      if (!supabase || !qNum || !syInfo.id) {
        if (!tracker.isCurrent(reqId)) return;
        setGradingLocked(true);
        setQuarterLockState({ key: quarterLockKey, status: 'missing', quarterRecord: null });
        return;
      }

      const { data: qData, error: qErr } = await supabase
        .from('quarters')
        .select('id, school_year_id, quarter_number, quarter_name, is_grading_open')
        .eq('school_year_id', syInfo.id)
        .eq('quarter_number', qNum)
        .limit(1)
        .maybeSingle();
      if (!tracker.isCurrent(reqId)) return;
      if (qErr) logDbError('TeacherGradesPage.checkGradingLock', qErr);

      const matchesExpectedQuarter =
        !qErr &&
        qData &&
        String(qData.school_year_id ?? '').trim() === syInfo.id &&
        Number(qData.quarter_number) === qNum;

      setGradingLocked(!matchesExpectedQuarter || qData.is_grading_open !== true);
      setQuarterLockState({
        key: quarterLockKey,
        status: qErr
          ? 'error'
          : !matchesExpectedQuarter
            ? 'missing'
            : qData.is_grading_open === true
              ? 'open'
              : 'locked',
        quarterRecord: matchesExpectedQuarter ? qData : null,
      });
    }
    checkGradingLock().catch(err => {
      logDbError('TeacherGradesPage.checkGradingLock(catch)', err);
      if (!tracker.isCurrent(reqId)) return;
      setGradingLocked(true);
      setQuarterLockState({ key: quarterLockKey, status: 'error', quarterRecord: null });
    });
    return () => {
      tracker.invalidate();
    };
  }, [supabase, quarter, syInfo.id, currentSy?.is_active, isHistoricalYear, quarterLockKey]);

  // 1. Resolve teacher's assignment scope and strictly authorized student roster for selected S.Y.
  useEffect(() => {
    const tracker = rosterTrackerRef.current;
    const reqId = tracker.next();

    if (!contextKey) {
      return () => {
        tracker.invalidate();
      };
    }

    async function loadScopeAndRoster() {
      const scope = await resolveTeacherAssignmentScope({
        supabase,
        profile,
        currentSy,
        isHistoricalYear,
      });
      if (!tracker.isCurrent(reqId)) return;

      if (!scope.ok) {
        setRosterState({
          key: contextKey,
          scope,
          rosterContext: null,
          students: [],
          error: scope.error || 'Failed to load assigned classes for the selected school year.',
        });
        return;
      }

      if (!scope.isElevated && !scope.hasAnyAssignment) {
        setRosterState({
          key: contextKey,
          scope,
          rosterContext: null,
          students: [],
          error: '',
        });
        return;
      }

      const rosterRes = await fetchScopedStudents({
        supabase,
        profile,
        currentSy,
        isHistoricalYear,
        assignmentScope: scope,
        returnResult: true,
      });
      if (!tracker.isCurrent(reqId)) return;

      if (!rosterRes.ok) {
        setRosterState({
          key: contextKey,
          scope,
          rosterContext: null,
          students: [],
          error: rosterRes.error || 'Failed to load authorized student roster.',
        });
        return;
      }

      setRosterState({
        key: contextKey,
        scope,
        rosterContext: rosterRes.rosterContext,
        students: rosterRes.students,
        error: '',
      });
    }

    loadScopeAndRoster().catch(err => {
      if (!tracker.isCurrent(reqId)) return;
      setRosterState({
        key: contextKey,
        scope: null,
        rosterContext: null,
        students: [],
        error: err?.message || 'Unexpected error while loading grading roster.',
      });
    });

    return () => {
      tracker.invalidate();
    };
  }, [supabase, profile, currentSy, isHistoricalYear, contextKey]);

  const isCurrentRoster = Boolean(contextKey) && rosterState.key === contextKey;
  const assignmentScope = isCurrentRoster ? rosterState.scope : null;
  const rosterContext = isCurrentRoster ? rosterState.rosterContext : null;
  const rosterStudents = useMemo(
    () => (isCurrentRoster ? rosterState.students : []),
    [isCurrentRoster, rosterState.students]
  );
  const contextBlockedError =
    !pageContext.ok && pageContext.status !== 'loading' ? pageContext.message : '';
  const loadError = contextBlockedError || (isCurrentRoster ? rosterState.error : '');
  const rosterLoading = pageContext.status === 'loading' || (pageContext.ok && !isCurrentRoster);

  const isElevated = Boolean(assignmentScope?.ok && assignmentScope.isElevated);
  const activeCustomSubjectMode = isElevated && customSubjectMode;

  // Student IDs belonging to advisory sections (or full authorized roster when elevated)
  const advisoryOrElevatedStudentIds = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    if (assignmentScope.isElevated) {
      return rosterStudents.map(s => s.student_record_id).filter(id => id != null);
    }
    if (assignmentScope.advisorySections.length === 0) return [];
    return rosterStudents
      .filter(s => {
        const stuSecId = s.section_id != null ? String(s.section_id).trim() : '';
        return Boolean(stuSecId) && assignmentScope.advisorySectionIds.has(stuSecId);
      })
      .map(s => s.student_record_id)
      .filter(id => id != null);
  }, [assignmentScope, rosterStudents]);

  const advisoryOrElevatedIdsKey = useMemo(
    () => advisoryOrElevatedStudentIds.join(','),
    [advisoryOrElevatedStudentIds]
  );

  const needsAdvisoryOrElevatedCatalog = Boolean(
    isCurrentRoster &&
      assignmentScope?.ok &&
      rosterContext &&
      (assignmentScope.isElevated || assignmentScope.advisorySections.length > 0)
  );
  const catalogKey = needsAdvisoryOrElevatedCatalog
    ? `${contextKey}|${advisoryOrElevatedIdsKey}`
    : '';

  // 2. Load S.Y. subject catalog + recorded subjects ONLY for advisers (their advisory students) or elevated profiles
  // Regular subject-only teachers issue ZERO broad `subjects` or `grades.select('subject')` queries.
  useEffect(() => {
    const tracker = catalogTrackerRef.current;
    const reqId = tracker.next();

    if (!catalogKey) {
      return () => {
        tracker.invalidate();
      };
    }

    async function loadCatalogForAdvisoryOrElevated() {
      const advisoryGrades = Array.from(
        new Set(
          assignmentScope.advisorySections
            .map(sec => Number(sec.grade_level))
            .filter(g => g >= 1 && g <= 12)
        )
      );

      let subjQuery = supabase
        .from('subjects')
        .select('subject_id, subject_name, grade_level')
        .eq('status', 'Active');
      if (!assignmentScope.isElevated && advisoryGrades.length > 0) {
        subjQuery = subjQuery.in('grade_level', advisoryGrades);
      }

      const [subjRes, regRes, recRes] = await Promise.all([
        subjQuery,
        fetchTeacherSubjectRegistry(supabase),
        fetchScopedRecordedSubjects({
          supabase,
          profile,
          currentSy,
          isHistoricalYear,
          assignmentScope,
          rosterContext,
          studentIds: advisoryOrElevatedStudentIds,
        }),
      ]);
      if (!tracker.isCurrent(reqId)) return;

      let sySubjRows = [];
      let subjectRegistryAvailable = false;
      let subjectRegistryWarning = '';

      if (subjRes.error) {
        logDbError('TeacherGradesPage.loadCatalog(subjects)', subjRes.error);
        subjectRegistryWarning =
          'School-year subject catalog is unavailable. Showing assigned and recorded subjects only.';
      } else if (!regRes.ok || !regRes.available || !regRes.bySy) {
        subjectRegistryWarning =
          'School-year subject catalog is unavailable for this year. Showing assigned and recorded subjects only.';
      } else {
        subjectRegistryAvailable = true;
        sySubjRows = filterSubjectsForSyStrict(subjRes.data ?? [], regRes.bySy, currentSy);
      }

      setCatalogState({
        key: catalogKey,
        subjectRegistryAvailable,
        subjectRegistryWarning,
        dbSySubjects: sySubjRows,
        recordedSubjects: recRes.ok ? recRes.subjects : [],
        recordedSubjectsBySectionKey: recRes.ok ? recRes.subjectsBySectionKey : {},
        recordedSubjectsByGrade: recRes.ok ? recRes.subjectsByGrade : {},
      });
    }

    loadCatalogForAdvisoryOrElevated().catch(err => {
      logDbError('TeacherGradesPage.loadCatalog(catch)', err);
      if (!tracker.isCurrent(reqId)) return;
      setCatalogState({
        key: catalogKey,
        subjectRegistryAvailable: false,
        subjectRegistryWarning:
          'School-year subject catalog is unavailable. Showing assigned and recorded subjects only.',
        dbSySubjects: [],
        recordedSubjects: [],
        recordedSubjectsBySectionKey: {},
        recordedSubjectsByGrade: {},
      });
    });

    return () => {
      tracker.invalidate();
    };
  }, [supabase, profile, isHistoricalYear, assignmentScope, rosterContext, advisoryOrElevatedStudentIds, currentSy, catalogKey]);

  const isCurrentCatalog = !needsAdvisoryOrElevatedCatalog || catalogState.key === catalogKey;
  const subjectRegistryAvailable =
    needsAdvisoryOrElevatedCatalog && catalogState.key === catalogKey
      ? catalogState.subjectRegistryAvailable
      : false;
  const subjectRegistryWarning =
    needsAdvisoryOrElevatedCatalog && catalogState.key === catalogKey
      ? catalogState.subjectRegistryWarning
      : '';
  const dbSySubjects = useMemo(
    () => (needsAdvisoryOrElevatedCatalog && catalogState.key === catalogKey ? catalogState.dbSySubjects : []),
    [needsAdvisoryOrElevatedCatalog, catalogState.key, catalogState.dbSySubjects, catalogKey]
  );
  const recordedSubjects = useMemo(
    () => (needsAdvisoryOrElevatedCatalog && catalogState.key === catalogKey ? catalogState.recordedSubjects : []),
    [needsAdvisoryOrElevatedCatalog, catalogState.key, catalogState.recordedSubjects, catalogKey]
  );
  const recordedSubjectsBySectionKey = useMemo(
    () =>
      needsAdvisoryOrElevatedCatalog && catalogState.key === catalogKey
        ? catalogState.recordedSubjectsBySectionKey
        : {},
    [needsAdvisoryOrElevatedCatalog, catalogState.key, catalogState.recordedSubjectsBySectionKey, catalogKey]
  );
  const recordedSubjectsByGrade = useMemo(
    () =>
      needsAdvisoryOrElevatedCatalog && catalogState.key === catalogKey
        ? catalogState.recordedSubjectsByGrade
        : {},
    [needsAdvisoryOrElevatedCatalog, catalogState.key, catalogState.recordedSubjectsByGrade, catalogKey]
  );

  // Validate route-state presets (including presetSectionId & presetSchoolYearId) strictly against assignmentScope
  const validatedPreset = useMemo(
    () =>
      resolveAuthorizedRoutePreset({
        locationState: location.state,
        currentSy,
        assignmentScope,
      }),
    [location.state, currentSy, assignmentScope]
  );

  const rawGradeFilter =
    isCurrentFilters && filterState.userModified ? filterState.grade : validatedPreset.gradeFilter;
  const rawSectionFilter =
    isCurrentFilters && filterState.userModified ? filterState.section : validatedPreset.sectionFilter;
  const rawSubject =
    isCurrentFilters && filterState.userModified ? filterState.subject : validatedPreset.subject;

  // First sanitize Grade + Section synchronously against assignmentScope
  const sanitizedClassFilter = useMemo(
    () =>
      sanitizeTeacherSelection({
        assignmentScope,
        gradeFilter: rawGradeFilter,
        sectionFilter: rawSectionFilter,
      }),
    [assignmentScope, rawGradeFilter, rawSectionFilter]
  );
  const gradeFilter = sanitizedClassFilter.gradeFilter;
  const sectionFilter = sanitizedClassFilter.sectionFilter;

  const { grade: tokenGrade, section: activeSecLabel } = parseSectionFilterToken(sectionFilter);
  const effectiveGradeNum = gradeFilter ? Number(gradeFilter) : tokenGrade ? Number(tokenGrade) : null;

  // Catalog subjects for advisory grades or elevated users (only when S.Y. registry is verified available — never guesses!)
  const advisoryCatalogSubjects = useMemo(() => {
    if (!assignmentScope?.ok || assignmentScope.advisorySections.length === 0 || !subjectRegistryAvailable) {
      return [];
    }
    const targetGrades = effectiveGradeNum
      ? [effectiveGradeNum]
      : Array.from(new Set(assignmentScope.advisorySections.map(s => Number(s.grade_level)).filter(Boolean)));
    const curr = targetGrades.flatMap(g => getCurriculumSubjects(g));
    const dbNames = dbSySubjects
      .filter(s => !s.grade_level || targetGrades.includes(Number(s.grade_level)))
      .map(s => s.subject_name);
    return Array.from(new Set([...curr, ...dbNames].filter(Boolean)));
  }, [assignmentScope, effectiveGradeNum, dbSySubjects, subjectRegistryAvailable]);

  const elevatedCatalogSubjects = useMemo(() => {
    if (!assignmentScope?.ok || !assignmentScope.isElevated || !subjectRegistryAvailable) return [];
    const curr = effectiveGradeNum ? getCurriculumSubjects(effectiveGradeNum) : ALL_CURRICULUM_SUBJECTS;
    const dbNames = dbSySubjects
      .filter(s => !effectiveGradeNum || !s.grade_level || Number(s.grade_level) === effectiveGradeNum)
      .map(s => s.subject_name);
    return Array.from(new Set([...curr, ...dbNames].filter(Boolean)));
  }, [assignmentScope, effectiveGradeNum, dbSySubjects, subjectRegistryAvailable]);

  // Authorized subjects preserving exact (section, subject) pairing and per-section advisory recorded subjects
  const visibleSubjects = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    const raw = getAuthorizedSubjectsForScope({
      assignmentScope,
      gradeFilter,
      sectionFilter,
      advisoryCatalogSubjects,
      recordedAuthorizedSubjects: recordedSubjects,
      recordedSubjectsBySectionKey,
      recordedSubjectsByGrade,
      elevatedCatalogSubjects,
    });
    return effectiveGradeNum
      ? sortSubjectsByCurriculum(raw, effectiveGradeNum)
      : [...raw].sort((a, b) => a.localeCompare(b));
  }, [
    assignmentScope,
    gradeFilter,
    sectionFilter,
    advisoryCatalogSubjects,
    recordedSubjects,
    recordedSubjectsBySectionKey,
    recordedSubjectsByGrade,
    elevatedCatalogSubjects,
    effectiveGradeNum,
  ]);

  // Sanitize subject synchronously once catalog (if needed) is ready
  const sanitizedFullSelection = useMemo(
    () =>
      sanitizeTeacherSelection({
        assignmentScope,
        gradeFilter,
        sectionFilter,
        subject: rawSubject,
        allowedSubjects: isCurrentCatalog && !activeCustomSubjectMode ? visibleSubjects : null,
      }),
    [assignmentScope, gradeFilter, sectionFilter, rawSubject, isCurrentCatalog, activeCustomSubjectMode, visibleSubjects]
  );
  const subject = sanitizedFullSelection.subject;

  const teacherSchedules = useMemo(
    () =>
      assignmentScope?.ok
        ? resolveAuthorizedSchedules({
            teacherSchedules: assignmentScope.teacherSchedules,
            assignmentScope,
          })
        : [],
    [assignmentScope]
  );

  const authorizedGradeOptions = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    return assignmentScope.authorizedGradeLevels.map(g => ({
      value: String(g),
      label: `Grade ${g}`,
    }));
  }, [assignmentScope]);

  // Sections strictly scoped to teacher's assignments & selected subject (no cross-section Cartesian product)
  const visibleSections = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    return getAuthorizedSectionsForFilter({
      assignmentScope,
      gradeFilter,
      subject: activeCustomSubjectMode ? '' : subject,
    });
  }, [assignmentScope, gradeFilter, subject, activeCustomSubjectMode]);

  // Students authorized for the current Grade + Section + Subject filter (EXCLUDING search so typing never refetches DB)
  const gradesScopeStudents = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    const byClass = filterAuthorizedRoster(rosterStudents, {
      gradeFilter,
      sectionFilter,
    });
    return byClass.filter(s =>
      canTeacherViewGrade({
        assignmentScope,
        student: s,
        subject: subject || null,
      })
    );
  }, [assignmentScope, rosterStudents, gradeFilter, sectionFilter, subject]);

  const gradesScopeStudentIds = useMemo(
    () => gradesScopeStudents.map(s => s.student_record_id).filter(id => id != null),
    [gradesScopeStudents]
  );
  const gradesScopeStudentIdsKey = useMemo(
    () => gradesScopeStudentIds.join(','),
    [gradesScopeStudentIds]
  );

  const shouldLoadGrades = Boolean(
    contextKey &&
      isCurrentRoster &&
      assignmentScope?.ok &&
      rosterContext &&
      quarter &&
      gradesScopeStudentIds.length > 0
  );
  const gradesKey = shouldLoadGrades
    ? `${contextKey}|${quarter}|${subject}|${gradesScopeStudentIdsKey}|${reloadTick}`
    : '';

  // 3. Fetch grades strictly for authorized visible student IDs, selected quarter, optional subject, and selected S.Y.
  useEffect(() => {
    const tracker = gradesTrackerRef.current;
    const reqId = tracker.next();

    if (!gradesKey) {
      return () => {
        tracker.invalidate();
      };
    }

    fetchScopedGrades({
      supabase,
      profile,
      currentSy,
      isHistoricalYear,
      assignmentScope,
      rosterContext,
      studentIds: gradesScopeStudentIds,
      quarter,
      subject,
    })
      .then(res => {
        if (!tracker.isCurrent(reqId)) return;
        if (!res.ok) {
          setGradesState({
            key: gradesKey,
            gradeMap: {},
            summaryMap: {},
            error: res.error?.message || 'Failed to load grades from database.',
          });
          return;
        }

        const existing = res.data ?? [];
        const map = {};
        const summaries = {};

        if (subject) {
          const stuById = new Map(gradesScopeStudents.map(s => [s.student_record_id, s]));
          for (const g of existing) {
            const stu = stuById.get(g.student_record_id);
            if (!stu) continue;
            if (!canTeacherViewGrade({ assignmentScope, student: stu, subject: g.subject || subject })) {
              continue;
            }
            const gl = stu.grade_level || gradeFilter;
            const { wwWeight, ptWeight, qaWeight } = getDepEdSubjectWeights(gl, subject, activePolicy, academicPolicies);
            const computed = computeGradeRow(g, wwWeight, ptWeight, qaWeight);
            map[g.student_record_id] = {
              ...g,
              initial_grade: computed.initial_grade,
              quarter_grade: g.quarter_grade ?? computed.quarter_grade,
            };
          }
          for (const s of gradesScopeStudents) {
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
          }
        } else {
          const stuById = new Map(gradesScopeStudents.map(s => [s.student_record_id, s]));
          for (const g of existing) {
            const stu = stuById.get(g.student_record_id);
            if (!stu) continue;
            if (!canTeacherViewGrade({ assignmentScope, student: stu, subject: g.subject })) {
              continue;
            }
            if (!summaries[g.student_record_id]) summaries[g.student_record_id] = [];
            summaries[g.student_record_id].push({
              subject: g.subject,
              quarter_grade: g.quarter_grade,
            });
          }
        }

        setGradesState({
          key: gradesKey,
          gradeMap: map,
          summaryMap: summaries,
          error: '',
        });
      })
      .catch(err => {
        logDbError('TeacherGradesPage.loadScopedGrades(catch)', err);
        if (!tracker.isCurrent(reqId)) return;
        setGradesState({
          key: gradesKey,
          gradeMap: {},
          summaryMap: {},
          error: err?.message || 'Failed to load grades from database.',
        });
      });

    return () => {
      tracker.invalidate();
    };
  }, [
    supabase,
    profile,
    isHistoricalYear,
    assignmentScope,
    rosterContext,
    gradesScopeStudents,
    gradesScopeStudentIds,
    currentSy,
    quarter,
    subject,
    gradeFilter,
    activePolicy,
    academicPolicies,
    gradesKey,
  ]);

  const isCurrentGrades = Boolean(gradesKey) && gradesState.key === gradesKey;
  const gradeMap = useMemo(
    () => (isCurrentGrades ? gradesState.gradeMap : {}),
    [isCurrentGrades, gradesState.gradeMap]
  );
  const summaryMap = useMemo(
    () => (isCurrentGrades ? gradesState.summaryMap : {}),
    [isCurrentGrades, gradesState.summaryMap]
  );
  const gradesError = isCurrentGrades ? gradesState.error : '';
  const gradesLoading = shouldLoadGrades && !isCurrentGrades;

  const effectiveQuarterState = useMemo(() => {
    if (quartersStatus === 'error') {
      return { status: 'error', quarterRecord: null };
    }
    if (quartersStatus === 'empty') {
      return { status: 'missing', quarterRecord: null };
    }
    if (!quarterLockKey || quarterLockState.key !== quarterLockKey) {
      return { status: 'loading', quarterRecord: null };
    }
    return {
      status: quarterLockState.status,
      quarterRecord: quarterLockState.quarterRecord,
    };
  }, [quartersStatus, quarterLockKey, quarterLockState]);

  const effectiveGradingLocked =
    !pageContext.ok ||
    !pageContext.writable ||
    isHistoricalYear ||
    currentSy?.is_active !== true ||
    quartersStatus !== 'loaded' ||
    !quarter ||
    gradingLocked ||
    effectiveQuarterState.status !== 'open' ||
    effectiveQuarterState.quarterRecord?.is_grading_open !== true ||
    String(effectiveQuarterState.quarterRecord?.school_year_id ?? '').trim() !== syInfo.id;

  const saveContextKey = buildGradeMutationContextKey({
    profile,
    currentSy,
    isHistoricalYear,
    gradeFilter,
    sectionFilter,
    subject,
    quarter,
    pageContextStatus: pageContext.status,
    pageContextWritable: pageContext.writable,
    academicInfoLoading,
    academicInfoError,
    hasActiveSchoolYear,
  });

  useEffect(() => {
    const guard = saveGuardRef.current;
    saveContextKeyRef.current = saveContextKey;
    guard.invalidate();
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
    return () => {
      // T2-24 F: Immediately invalidate in-flight mutation sequences on unmount, logout, or context switch
      saveContextKeyRef.current = '';
      guard.invalidate();
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
    };
  }, [saveContextKey]);

  const saved = saveFeedback.key === saveContextKey && saveFeedback.saved;
  const saveError = saveFeedback.key === saveContextKey ? saveFeedback.error : '';
  const needsReload = saveFeedback.key === saveContextKey && saveFeedback.needsReload;

  function clearSaveFeedback() {
    setSaveFeedback({ key: saveContextKey, saved: false, error: '', needsReload: false });
  }

  // Apply search purely in-memory over the already-authorized class students (zero DB calls per keystroke)
  const visibleStudents = useMemo(
    () => filterAuthorizedRoster(gradesScopeStudents, { search }),
    [gradesScopeStudents, search]
  );

  // Overview summary map (already strictly authorized)
  const visibleSummaryMap = useMemo(() => {
    const filtered = {};
    for (const s of visibleStudents) {
      filtered[s.student_record_id] = summaryMap[s.student_record_id] ?? [];
    }
    return filtered;
  }, [visibleStudents, summaryMap]);

  // Edit authorization: strictly taught (matching schedules row) OR active Coverage Authorization / Administrator — NEVER advisory-only
  const authorizedStudentIds = useMemo(() => {
    const allowed = new Set();
    if (!subject || !assignmentScope?.ok) return allowed;
    for (const s of visibleStudents) {
      if (canTeacherEditGrade({ assignmentScope, student: s, subject })) {
        allowed.add(s.student_record_id);
      }
    }
    return allowed;
  }, [visibleStudents, subject, assignmentScope]);

  const advisoryOnlyStudentIds = useMemo(() => {
    const advOnly = new Set();
    if (!subject || !assignmentScope?.ok) return advOnly;
    for (const s of visibleStudents) {
      if (getTeacherGradeAccess({ assignmentScope, student: s, subject }) === 'view_advisory') {
        advOnly.add(s.student_record_id);
      }
    }
    return advOnly;
  }, [visibleStudents, subject, assignmentScope]);

  const isAdvisoryForSection = useMemo(() => {
    if (!assignmentScope?.ok || !effectiveGradeNum || !activeSecLabel) return false;
    const key = makeSectionKey(effectiveGradeNum, activeSecLabel);
    return Boolean(key) && assignmentScope.advisorySectionKeys.has(key);
  }, [assignmentScope, effectiveGradeNum, activeSecLabel]);

  const authorizedCount = authorizedStudentIds.size;
  const isAuthorizedToGrade = Boolean(subject && authorizedCount > 0 && !loadError && !gradesError && !quartersError);
  const isAdvisoryViewOnly = Boolean(subject && !isAuthorizedToGrade && advisoryOnlyStudentIds.size > 0);

  const passingMark = activePolicy?.passing_grade != null ? Number(activePolicy.passing_grade) : 75;

  // Per-subject completeness indicator for Class Advisers inspecting their advisory section
  const advisoryCompleteness = useMemo(() => {
    if (subject || !isAdvisoryForSection || visibleStudents.length === 0 || !assignmentScope?.ok) return [];
    return computeSectionSubjectCompleteness({
      students: visibleStudents,
      summaryMap: visibleSummaryMap,
      subjects: visibleSubjects,
      assignmentScope,
    });
  }, [subject, isAdvisoryForSection, visibleStudents, visibleSummaryMap, visibleSubjects, assignmentScope]);

  // Single-subject completeness count when viewing an advisory-only subject
  const currentSubjectCompleteness = useMemo(() => {
    if (!subject || visibleStudents.length === 0) return null;
    let graded = 0;
    for (const s of visibleStudents) {
      const qg = gradeMap[s.student_record_id]?.quarter_grade;
      if (qg !== '' && qg !== null && qg !== undefined && !Number.isNaN(Number(qg))) {
        graded++;
      }
    }
    return {
      graded,
      total: visibleStudents.length,
      isComplete: graded === visibleStudents.length,
    };
  }, [subject, visibleStudents, gradeMap]);

  // Determine uniform weights display (or per-grade label when mixed grades are visible)
  const displayWeights = useMemo(() => {
    if (!subject) return null;
    if (gradeFilter) {
      return {
        isUniform: true,
        ...getDepEdSubjectWeights(gradeFilter, subject, activePolicy, academicPolicies),
      };
    }
    const distinctGrades = Array.from(new Set(visibleStudents.map(s => Number(s.grade_level)).filter(Boolean)));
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
  }, [subject, gradeFilter, visibleStudents, activePolicy, academicPolicies]);

  function autoPickSingleSection(nextGrade, nextSubject) {
    if (!nextGrade || !nextSubject || isElevated || !assignmentScope?.ok) return '';
    const gl = Number(nextGrade);
    const cleanSubj = nextSubject.toLowerCase().trim();
    const matches = assignmentScope.taughtAssignments.filter(
      t => t.gradeLevel === gl && t.subjectNorm === cleanSubj && t.sectionName
    );
    const uniqueTokens = Array.from(new Set(matches.map(m => `${gl}::${m.sectionName}`)));
    if (uniqueTokens.length === 1) {
      return uniqueTokens[0];
    }
    return '';
  }

  function updateGrade(student, field, value) {
    if (effectiveGradingLocked || !authorizedStudentIds.has(student.student_record_id)) return;
    clearSaveFeedback();
    const studentId = student.student_record_id;
    const { wwWeight, ptWeight, qaWeight } = getDepEdSubjectWeights(
      student.grade_level || gradeFilter,
      subject,
      activePolicy,
      academicPolicies
    );
    setGradesState(prev => {
      const baseMap = prev.key === gradesKey ? prev.gradeMap : gradeMap;
      const updated = { ...baseMap[studentId], [field]: value };
      const computed = computeGradeRow(updated, wwWeight, ptWeight, qaWeight);
      updated.initial_grade = computed.initial_grade;
      updated.quarter_grade = computed.quarter_grade;
      return {
        ...prev,
        key: gradesKey,
        gradeMap: { ...baseMap, [studentId]: updated },
      };
    });
  }

  async function handleSave() {
    if (visibleStudents.length === 0 || !subject) return;
    if (saveGuardRef.current.isInFlight()) return;

    const submittedCtx = saveContextKey;
    const submittedGradesKey = gradesKey;
    saveContextKeyRef.current = submittedCtx;

    if (isHistoricalYear) {
      setSaveFeedback({
        key: submittedCtx,
        saved: false,
        error: 'This school year is read-only.',
        needsReload: false,
      });
      return;
    }

    if (effectiveGradingLocked) {
      setSaveFeedback({
        key: submittedCtx,
        saved: false,
        error: 'Grading is currently closed or could not be verified for this quarter.',
        needsReload: false,
      });
      return;
    }

    const targetStudents = visibleStudents.filter(
      s => authorizedStudentIds.has(s.student_record_id) && isStudentAccessibleInRoster(rosterStudents, s)
    );
    if (targetStudents.length === 0) {
      setSaveFeedback({
        key: submittedCtx,
        saved: false,
        error: 'You are not authorized to edit this subject.',
        needsReload: false,
      });
      return;
    }

    const entries = targetStudents.map(s => {
      const g = gradeMap[s.student_record_id] || {};
      return {
        student_record_id: s.student_record_id,
        grade_id: g.grade_id,
        existingRowSchoolYearId: g.school_year_id,
        existingRowSchoolYear: g.school_year,
        existingRowSubject: g.subject,
        existingRowQuarter: g.quarter,
        written_works: g.written_works,
        performance_tasks: g.performance_tasks,
        quarterly_assessment: g.quarterly_assessment,
        participation: g.participation,
        quarter_grade: g.quarter_grade,
        remarks: g.remarks,
      };
    });

    const gradesLoadState = {
      status: !shouldLoadGrades
        ? 'idle'
        : gradesLoading
          ? 'loading'
          : gradesError
            ? 'error'
            : 'loaded',
      key: gradesKey,
    };

    setSaving(true);
    setSaveFeedback({ key: submittedCtx, saved: false, error: '', needsReload: false });

    try {
      const result = await saveTeacherGrades({
        supabase,
        profile,
        currentSy,
        isHistoricalYear,
        academicInfoLoading,
        academicInfoError,
        hasActiveSchoolYear,
        pageContext,
        assignmentScope,
        rosterContext,
        subject,
        quarter,
        quarterState: effectiveQuarterState,
        quarterRecord: effectiveQuarterState.quarterRecord,
        gradingLocked: effectiveGradingLocked,
        gradesLoadState,
        entries,
        submissionGuard: saveGuardRef.current,
        getContextKey: () => saveContextKeyRef.current,
      });

      if (result.code === 'DUPLICATE_SUBMISSION') {
        return;
      }

      // Apply ONLY individually verified deletions and verified upserts strictly to the matching gradesKey
      if ((result.deletedIds.length > 0 || result.savedRows.length > 0) && !result.staleContext) {
        const deletedSet = new Set(result.deletedIds.map(id => String(id)));
        const savedByStu = new Map(
          result.savedRows.map(r => [String(r.student_record_id), r])
        );
        setGradesState(prev => {
          if (prev.key !== submittedGradesKey) return prev;
          const next = { ...prev.gradeMap };
          for (const [stuKey, rowVal] of Object.entries(next)) {
            if (rowVal?.grade_id != null && deletedSet.has(String(rowVal.grade_id))) {
              next[stuKey] = {
                ...rowVal,
                grade_id: undefined,
                school_year_id: undefined,
                school_year: undefined,
              };
            }
          }
          for (const [stuKey, savedRow] of savedByStu.entries()) {
            if (next[stuKey] && savedRow?.grade_id != null) {
              next[stuKey] = {
                ...next[stuKey],
                grade_id: savedRow.grade_id,
                school_year_id: savedRow.school_year_id ?? syInfo.id,
                school_year: savedRow.school_year ?? syInfo.yearLabel,
                subject: savedRow.subject ?? subject,
                quarter: savedRow.quarter ?? quarter,
              };
            }
          }
          return { ...prev, gradeMap: next };
        });
      }

      if (result.staleContext || saveContextKeyRef.current !== submittedCtx) {
        return;
      }

      if (result.ok && result.outcome === MUTATION_OUTCOMES.SUCCESS) {
        setSaveFeedback({ key: submittedCtx, saved: true, error: '', needsReload: false });
        if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
        savedTimerRef.current = setTimeout(() => {
          if (saveContextKeyRef.current === submittedCtx) {
            setSaveFeedback(prev => (prev.key === submittedCtx ? { ...prev, saved: false } : prev));
          }
        }, 2500);
      } else {
        setSaveFeedback({
          key: submittedCtx,
          saved: false,
          error: result.message || 'Some records could not be saved.',
          needsReload: Boolean(result.needsReload),
        });
      }
    } finally {
      setSaving(false);
    }
  }

  const activeQuarterLabel =
    availableQuarters.find(q => q.key === quarter)?.label ||
    (quarter ? (QUARTER_LABELS[quarter] || quarter) : 'No Quarter Available');
  const hasFilters = Boolean(gradeFilter || sectionFilter || subject || search.trim());
  const loading = rosterLoading || quartersStatus === 'loading' || gradesLoading;
  const noAssignedClasses =
    !rosterLoading &&
    !loadError &&
    Boolean(assignmentScope?.ok) &&
    !assignmentScope.isElevated &&
    !assignmentScope.hasAnyAssignment;
  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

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
                onClick={() => {
                  updateFilters({
                    userModified: true,
                    grade: '',
                    section: '',
                    subject: '',
                    search: '',
                    customSubjectMode: false,
                  });
                  clearSaveFeedback();
                }}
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
                  const schGrade = sch.resolvedGradeLevel || sch.grade_level;
                  const schSecClean = sch.resolvedSectionName || cleanSectionName(sch.section_name, schGrade);
                  const schToken = schSecClean && schGrade ? `${schGrade}::${schSecClean}` : '';
                  const isSelected =
                    String(gradeFilter) === String(schGrade) &&
                    subject === sch.subject &&
                    (!schSecClean || activeSecLabel.toLowerCase().trim() === schSecClean.toLowerCase().trim());
                  return (
                    <button
                      key={sch.schedule_id || `${schGrade}-${schSecClean}-${sch.subject}`}
                      type="button"
                      onClick={() => {
                        updateFilters({
                          userModified: true,
                          customSubjectMode: false,
                          grade: String(schGrade || ''),
                          subject: sch.subject || '',
                          section: schToken,
                        });
                        clearSaveFeedback();
                      }}
                      className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ fontSize: '12px', padding: '4px 10px' }}
                    >
                      {schGrade ? `Grade ${schGrade}` : ''}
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
                disabled={authorizedGradeOptions.length === 0}
                onChange={e => {
                  const newGrade = e.target.value;
                  const matchedSec =
                    subject && !activeCustomSubjectMode ? autoPickSingleSection(newGrade, subject) : '';
                  updateFilters({
                    userModified: true,
                    grade: newGrade,
                    section: matchedSec || '',
                    subject,
                  });
                  clearSaveFeedback();
                }}
              >
                <option value="">{isElevated ? 'All Grades' : 'My Assigned Grades'}</option>
                {authorizedGradeOptions.map(g => (
                  <option key={g.value} value={g.value}>{g.label}</option>
                ))}
              </select>
            </div>

            {/* Section Filter */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Section</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={sectionFilter}
                disabled={visibleSections.length === 0}
                onChange={e => {
                  const val = e.target.value;
                  const parsed = parseSectionFilterToken(val);
                  updateFilters({
                    userModified: true,
                    grade: !gradeFilter && parsed.grade ? parsed.grade : gradeFilter,
                    section: val,
                    subject,
                  });
                  clearSaveFeedback();
                }}
              >
                <option value="">
                  {isElevated ? 'All Sections' : 'My Assigned & Advisory Sections'}
                </option>
                {visibleSections.map(sec => {
                  const displayName = cleanSectionName(sec.section_name, sec.grade_level);
                  const token = `${sec.grade_level}::${displayName}`;
                  const labelBase = gradeFilter ? displayName : formatGradeSection(sec.grade_level, displayName);
                  let tag = '';
                  if (!isElevated && assignmentScope?.ok) {
                    const secId = sec.id != null ? String(sec.id).trim() : '';
                    const reqSubjNorm = subject ? subject.toLowerCase().trim() : '';
                    const isSecAssigned = assignmentScope.taughtAssignments.some(t => {
                      if (reqSubjNorm && t.subjectNorm !== reqSubjNorm) return false;
                      return Boolean(secId) && String(t.sectionId) === secId;
                    });
                    const isAdv = Boolean(secId) && assignmentScope.advisorySectionIds.has(secId);
                    if (isSecAssigned) tag = ' (Assigned)';
                    else if (isAdv) tag = subject ? ' (View only - advisory)' : ' (Advisory)';
                  }
                  return (
                    <option key={sec.id || token} value={token}>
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
                {isElevated && (
                  <button
                    type="button"
                    onClick={() => {
                      updateFilters({
                        userModified: true,
                        grade: gradeFilter,
                        section: sectionFilter,
                        customSubjectMode: !activeCustomSubjectMode,
                        subject: activeCustomSubjectMode ? '' : subject,
                      });
                      clearSaveFeedback();
                    }}
                    style={{ background: 'none', border: 'none', color: '#8B0000', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline' }}
                  >
                    {activeCustomSubjectMode ? 'Select from list' : '+ Enter custom'}
                  </button>
                )}
              </div>
              {activeCustomSubjectMode ? (
                <input
                  className="filter-select"
                  style={{ width: '100%' }}
                  placeholder="Type subject name..."
                  value={subject}
                  onChange={e => {
                    updateFilters({
                      userModified: true,
                      grade: gradeFilter,
                      section: sectionFilter,
                      subject: e.target.value,
                    });
                    clearSaveFeedback();
                  }}
                  autoFocus
                />
              ) : (
                <select
                  className="filter-select"
                  style={{ width: '100%' }}
                  value={subject}
                  disabled={!isElevated && visibleSubjects.length === 0}
                  onChange={e => {
                    const val = e.target.value;
                    clearSaveFeedback();
                    if (val === '__custom__' && isElevated) {
                      updateFilters({
                        userModified: true,
                        grade: gradeFilter,
                        section: sectionFilter,
                        customSubjectMode: true,
                        subject: '',
                      });
                    } else {
                      const matchedSec = !sectionFilter && gradeFilter && val
                        ? autoPickSingleSection(gradeFilter, val)
                        : sectionFilter;
                      updateFilters({
                        userModified: true,
                        grade: gradeFilter,
                        section: matchedSec || '',
                        subject: val,
                      });
                    }
                  }}
                >
                  <option value="">Select Subject</option>
                  {visibleSubjects.map(s => <option key={s} value={s}>{s}</option>)}
                  {isElevated && <option value="__custom__">+ Enter Custom Subject...</option>}
                </select>
              )}
            </div>

            {/* Quarter / Period */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Quarter / Period</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={quarter}
                disabled={availableQuarters.length === 0}
                onChange={e => {
                  updateFilters({ quarter: e.target.value });
                  clearSaveFeedback();
                }}
              >
                {availableQuarters.length === 0 ? (
                  <option value="">
                    {quartersStatus === 'loading'
                      ? 'Loading quarters...'
                      : quartersStatus === 'error'
                        ? 'Quarters unavailable'
                        : 'No quarters configured'}
                  </option>
                ) : (
                  availableQuarters.map(q => (
                    <option key={q.key} value={q.key}>
                      {q.label} {q.semester ? `(${q.semester})` : ''}
                    </option>
                  ))
                )}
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
                  onChange={e => updateFilters({ search: e.target.value })}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => updateFilters({ search: '' })}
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

        {/* Grades / Roster Card */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title">
              {gradeFilter ? `Grade ${gradeFilter}` : isElevated ? 'All Grades' : 'My Assigned Grades'}
              {activeSecLabel ? ` (${activeSecLabel})` : ''}
              {subject ? ` — ${subject}` : ' — Student Grade Overview'}
              {' — '}
              {activeQuarterLabel}
            </h2>
            <span style={{ fontSize: '13px', color: '#666', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {isAdvisoryViewOnly && (
                <span style={{
                  fontSize: '11px',
                  fontWeight: '700',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  background: '#fef3c7',
                  color: '#92400e',
                  border: '1px solid #fde68a',
                }}>
                  View only (advisory)
                </span>
              )}
              {isAdvisoryViewOnly && currentSubjectCompleteness && (
                <span style={{
                  fontSize: '11px',
                  fontWeight: '700',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  background: currentSubjectCompleteness.isComplete ? '#dcfce7' : '#fee2e2',
                  color: currentSubjectCompleteness.isComplete ? '#166534' : '#991b1b',
                }}>
                  {currentSubjectCompleteness.isComplete ? 'Complete' : 'Incomplete'} ({currentSubjectCompleteness.graded}/{currentSubjectCompleteness.total})
                </span>
              )}
              {!loading && !loadError && !gradesError && (
                <span>{visibleStudents.length} {visibleStudents.length === 1 ? 'student' : 'students'}</span>
              )}
            </span>
          </div>

          {loadError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              Unable to load grading roster: {loadError}
            </div>
          )}

          {gradesError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              Unable to load grades: {gradesError}
            </div>
          )}

          {quartersError && !loadError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              {quartersError}
            </div>
          )}

          {subjectRegistryWarning && !loadError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderLeft: '4px solid #d97706', borderRadius: '6px', color: '#92400e', fontSize: '12px' }}>
              {subjectRegistryWarning}
            </div>
          )}

          {/* Grading Lock Banner */}
          {effectiveGradingLocked && !loadError && effectiveQuarterState.status !== 'loading' && (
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
                ? `Archived School Year (${currentSy?.year_label}): This school year is read-only.`
                : quartersStatus === 'empty'
                  ? 'No grading quarters are configured for the selected school year. Grade inputs are read-only.'
                  : effectiveQuarterState.status === 'missing' || effectiveQuarterState.status === 'error'
                    ? `Grading lock status for ${activeQuarterLabel} could not be verified. Grade inputs are read-only.`
                    : `Grading for the ${activeQuarterLabel} is locked by the administrator. Grade inputs are read-only.`}
            </div>
          )}

          {/* Read-Only Advisory Notice (Generic — Decision D4: omits other teachers' names) */}
          {isAdvisoryViewOnly && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '10px 16px',
              backgroundColor: '#fffbeb',
              border: '1px solid #fde68a',
              borderLeft: '4px solid #d97706',
              borderRadius: '8px',
              margin: '0 16px 12px 16px',
              fontSize: '12px',
              color: '#92400e',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <IcoUserCheck />
                <span>
                  <strong>View only (advisory):</strong> You are viewing <strong>{subject}</strong> for your advisory section{activeSecLabel ? <> (<strong>{activeSecLabel}</strong>)</> : ''} to check grade completeness. Only the assigned subject teacher can edit these grades.
                </span>
              </div>
            </div>
          )}

          {/* Blanket coverage_authorized banner removed per Q9-B (TF-RC2) */}

          {loading ? (
            <p className="empty-message">Loading students...</p>
          ) : loadError || gradesError ? (
            <p className="empty-message">Grades could not be loaded. Please try refreshing.</p>
          ) : noAssignedClasses ? (
            <p className="empty-message">{NO_ASSIGNED_CLASSES_MESSAGE}</p>
          ) : visibleStudents.length === 0 ? (
            <p className="empty-message">
              No grades are visible for the selected filters. You can only view grades for subjects you teach or sections where you are the Class Adviser.
            </p>
          ) : !subject ? (
            /* ── Roster Overview Mode (Shown Before Picking a Subject) ── */
            <>
              {advisoryCompleteness.length > 0 && (
                <div style={{
                  padding: '12px 16px',
                  background: '#fffbeb',
                  borderBottom: '1px solid #fde68a',
                  fontSize: '12px',
                  color: '#78350f',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                    <strong>
                      Advisory Grade Completeness — {effectiveGradeNum ? `Grade ${effectiveGradeNum} ` : ''}{activeSecLabel} ({activeQuarterLabel})
                    </strong>
                    <span style={{ fontWeight: '600' }}>
                      {advisoryCompleteness.filter(c => c.isComplete).length}/{advisoryCompleteness.length} subjects complete
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {advisoryCompleteness.map(c => (
                      <button
                        key={c.subject}
                        type="button"
                        onClick={() => updateFilters({
                          userModified: true,
                          grade: gradeFilter,
                          section: sectionFilter,
                          subject: c.subject,
                        })}
                        style={{
                          background: c.isComplete ? '#f0fdf4' : '#ffffff',
                          border: `1px solid ${c.isComplete ? '#86efac' : '#fcd34d'}`,
                          color: c.isComplete ? '#166534' : '#92400e',
                          borderRadius: '6px',
                          padding: '3px 9px',
                          fontSize: '11.5px',
                          fontWeight: '600',
                          cursor: 'pointer',
                        }}
                        title={c.canEdit ? `Click to edit ${c.subject} grades` : `Click to inspect ${c.subject} (View only - advisory)`}
                      >
                        {c.subject}: {c.gradedCount}/{c.totalStudents} {c.isComplete ? '(Complete)' : '(Incomplete)'}{!c.canEdit ? ' · View only (advisory)' : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div style={{
                padding: '10px 16px',
                background: '#fff8f6',
                borderBottom: '1px solid #f2dede',
                fontSize: '13px',
                color: '#8B0000',
                fontWeight: '500',
              }}>
                Select a <strong>Subject</strong> above (or click any recorded subject pill below) to view or encode Written Works, Performance Tasks, and Quarterly Assessment scores.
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
                    {visibleStudents.map((s, i) => {
                      const recorded = visibleSummaryMap[s.student_record_id] ?? [];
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
                                      updateFilters({
                                        userModified: true,
                                        grade: !gradeFilter && s.grade_level ? String(s.grade_level) : gradeFilter,
                                        section: sectionFilter,
                                        subject: item.subject,
                                      });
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
                    {visibleStudents.map((s, i) => {
                      const g = gradeMap[s.student_record_id] ?? {};
                      const qg = parseFloat(g.quarter_grade);
                      const isPassing = !isNaN(qg) && qg >= passingMark;
                      const canEditRow = !effectiveGradingLocked && authorizedStudentIds.has(s.student_record_id);
                      const isAdvOnlyRow = advisoryOnlyStudentIds.has(s.student_record_id);
                      return (
                        <tr key={s.student_record_id} style={{ opacity: canEditRow || isElevated ? 1 : 0.85 }}>
                          <td style={{ color: '#888' }}>{i + 1}</td>
                          <td style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{s.lrn_id || s.student_id || '—'}</td>
                          <td style={{ fontWeight: '600', whiteSpace: 'nowrap' }}>
                            {s.first_name} {s.last_name}
                            {isAdvOnlyRow && (
                              <span style={{
                                marginLeft: '6px',
                                fontSize: '10px',
                                fontWeight: '700',
                                padding: '1px 6px',
                                borderRadius: '4px',
                                background: '#fef3c7',
                                color: '#92400e',
                                border: '1px solid #fde68a',
                              }}>
                                View only (advisory)
                              </span>
                            )}
                          </td>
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
                              onChange={e => {
                                if (!canEditRow) return;
                                const nextRemarks = e.target.value;
                                clearSaveFeedback();
                                setGradesState(prev => {
                                  const baseMap = prev.key === gradesKey ? prev.gradeMap : gradeMap;
                                  return {
                                    ...prev,
                                    key: gradesKey,
                                    gradeMap: {
                                      ...baseMap,
                                      [s.student_record_id]: {
                                        ...baseMap[s.student_record_id],
                                        remarks: nextRemarks,
                                      },
                                    },
                                  };
                                });
                              }}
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
                <div style={{ marginTop: '12px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                  <span>{saveError}</span>
                  {needsReload && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        clearSaveFeedback();
                        setReloadTick(t => t + 1);
                      }}
                    >
                      Reload Records
                    </button>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px', gap: '12px', alignItems: 'center' }}>
                {effectiveGradingLocked && (
                  <span style={{ fontSize: '13px', color: '#856404', fontWeight: '600' }}>
                    {isHistoricalYear ? 'This school year is read-only.' : 'Grading is locked'}
                  </span>
                )}
                {!effectiveGradingLocked && isAdvisoryViewOnly && (
                  <span style={{ fontSize: '13px', color: '#92400e', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <IcoUserCheck /> View only (advisory)
                  </span>
                )}
                {!effectiveGradingLocked && authorizedCount > 0 && authorizedCount < visibleStudents.length && (
                  <span style={{ fontSize: '12px', color: '#64748b' }}>
                    Saving will update your {authorizedCount} assigned {authorizedCount === 1 ? 'student' : 'students'}.
                  </span>
                )}
                {isAuthorizedToGrade && (
                  <button
                    className="btn btn-primary"
                    onClick={handleSave}
                    disabled={saving || effectiveGradingLocked || gradesLoading || needsReload}
                  >
                    <IcoSave /> {effectiveGradingLocked ? 'Locked' : saving ? 'Saving...' : saved ? 'Saved!' : 'Save Grades'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
