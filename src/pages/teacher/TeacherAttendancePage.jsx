import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { cleanSectionName, formatGradeSection } from '../../utils/formatters';
import { formatDaysShort } from '../../utils/scheduleDays';
import {
  NO_ASSIGNED_CLASSES_MESSAGE,
  resolveTeacherPageContext,
  createLatestRequestTracker,
  resolveTeacherAssignmentScope,
  resolveAuthorizedSchedules,
  fetchScopedStudents,
  fetchScopedAttendance,
  getAuthorizedSectionsForFilter,
  sanitizeTeacherSelection,
  resolveAuthorizedRoutePreset,
  filterAuthorizedRoster,
  isStudentAccessibleInRoster,
  canTeacherEditStudent,
  parseSectionFilterToken,
} from '../../utils/teacherRoster';
import {
  MUTATION_OUTCOMES,
  createMutationSubmissionGuard,
  buildAttendanceMutationContextKey,
  validateAttendanceDateForSchoolYear,
  saveTeacherAttendance,
} from '../../utils/teacherMutationGuards';

/* ── Icons (Strictly Zero Emojis) ────────────────────────── */
function IcoAttendance() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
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

const STATUS_OPTIONS = ['Present', 'Absent', 'Late', 'Excused'];

const STATUS_COLORS = {
  present: '#28a745', absent: '#dc3545', late: '#ffc107', excused: '#17a2b8', unmarked: '#64748b',
};

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function TeacherAttendancePage() {
  const {
    supabase,
    profile,
    selectedSchoolYear,
    isHistoricalYear,
    academicInfoLoading,
    academicInfoError,
    hasActiveSchoolYear,
  } = useAuth();
  const currentSy = selectedSchoolYear || null;
  const location = useLocation();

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

  const [date, setDate] = useState(todayISO());
  const [filterState, setFilterState] = useState({
    key: '',
    userModified: false,
    grade: '',
    section: '',
    status: '',
    search: '',
  });

  const [rosterState, setRosterState] = useState({
    key: '',
    scope: null,
    rosterContext: null,
    students: [],
    error: '',
  });
  const [attState, setAttState] = useState({
    key: '',
    status: 'idle',
    existingMap: {},
    draftMap: {},
    error: '',
    compatWarning: '',
  });
  const [reloadTick, setReloadTick] = useState(0);

  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState({
    key: '',
    saved: false,
    error: '',
    needsReload: false,
  });

  const rosterTrackerRef  = useRef(createLatestRequestTracker());
  const attTrackerRef     = useRef(createLatestRequestTracker());
  const saveGuardRef      = useRef(createMutationSubmissionGuard());
  const saveContextKeyRef = useRef('');
  const savedTimerRef     = useRef(null);

  const isCurrentFilters = Boolean(contextKey) && filterState.key === contextKey;
  const statusFilter = isCurrentFilters ? filterState.status : '';
  const search       = isCurrentFilters ? filterState.search : '';

  function updateFilters(patch) {
    setFilterState(prev => {
      const base = prev.key === contextKey
        ? prev
        : { key: contextKey, userModified: false, grade: '', section: '', status: '', search: '' };
      return { ...base, ...patch, key: contextKey };
    });
  }

  // 1. Resolve teacher assignments and authorized roster for the selected school year
  useEffect(() => {
    const tracker = rosterTrackerRef.current;
    const reqId = tracker.next();

    if (!contextKey) {
      return () => {
        tracker.invalidate();
      };
    }

    async function loadAuthorizedRoster() {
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

    loadAuthorizedRoster().catch(err => {
      if (!tracker.isCurrent(reqId)) return;
      setRosterState({
        key: contextKey,
        scope: null,
        rosterContext: null,
        students: [],
        error: err?.message || 'Unexpected error while loading attendance roster.',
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

  // Validate route-state preset (including presetSectionId & presetSchoolYearId) strictly against assignmentScope
  const validatedPreset = useMemo(
    () =>
      resolveAuthorizedRoutePreset({
        locationState: location.state,
        currentSy,
        assignmentScope,
      }),
    [location.state, currentSy, assignmentScope]
  );

  const effectiveRawGrade =
    isCurrentFilters && filterState.userModified ? filterState.grade : validatedPreset.gradeFilter;
  const effectiveRawSection =
    isCurrentFilters && filterState.userModified ? filterState.section : validatedPreset.sectionFilter;

  // Derive sanitized dropdown filters synchronously so stale cross-year/unauthorized presets clear immediately
  const sanitizedSelection = useMemo(
    () =>
      sanitizeTeacherSelection({
        assignmentScope,
        gradeFilter: effectiveRawGrade,
        sectionFilter: effectiveRawSection,
      }),
    [assignmentScope, effectiveRawGrade, effectiveRawSection]
  );
  const gradeFilter = sanitizedSelection.gradeFilter;
  const sectionFilter = sanitizedSelection.sectionFilter;

  const authorizedRosterIds = useMemo(
    () => rosterStudents.map(s => s.student_record_id).filter(id => id != null),
    [rosterStudents]
  );
  const authorizedRosterIdsKey = useMemo(
    () => authorizedRosterIds.join(','),
    [authorizedRosterIds]
  );

  const dateValidation = syInfo.id
    ? validateAttendanceDateForSchoolYear(date, syInfo)
    : { ok: false, code: 'MISSING_SCHOOL_YEAR_ID', message: '' };

  const shouldLoadAttendance = Boolean(
    contextKey &&
      isCurrentRoster &&
      assignmentScope?.ok &&
      rosterContext &&
      date &&
      dateValidation.ok &&
      authorizedRosterIds.length > 0
  );
  const attKey = shouldLoadAttendance
    ? `${contextKey}|${date}|${authorizedRosterIdsKey}|${reloadTick}`
    : '';

  // 2. Load attendance strictly for authorized student IDs, selected date, and selected school year
  // Never fabricates Present for unmarked students or after a failed/incomplete fetch.
  useEffect(() => {
    const tracker = attTrackerRef.current;
    const reqId = tracker.next();

    if (!attKey) {
      return () => {
        tracker.invalidate();
      };
    }

    fetchScopedAttendance({
      supabase,
      profile,
      currentSy,
      isHistoricalYear,
      assignmentScope,
      rosterContext,
      studentIds: authorizedRosterIds,
      date,
    })
      .then(res => {
        if (!tracker.isCurrent(reqId)) return;
        if (!res.ok) {
          setAttState({
            key: attKey,
            status: 'error',
            existingMap: {},
            draftMap: {},
            error: 'Attendance data could not be verified.',
            compatWarning: res.compatibilityWarning || '',
          });
          return;
        }
        const existingMap = {};
        for (const r of res.data ?? []) {
          if (!r || r.student_record_id == null || !r.status) continue;
          existingMap[r.student_record_id] = {
            status: r.status,
            school_year_id: r.school_year_id ?? null,
            school_year: r.school_year ?? null,
          };
        }
        setAttState({
          key: attKey,
          status: 'loaded',
          existingMap,
          draftMap: {},
          error: '',
          compatWarning: res.compatibilityWarning || '',
        });
      })
      .catch(() => {
        if (!tracker.isCurrent(reqId)) return;
        setAttState({
          key: attKey,
          status: 'error',
          existingMap: {},
          draftMap: {},
          error: 'Attendance data could not be verified.',
          compatWarning: '',
        });
      });

    return () => {
      tracker.invalidate();
    };
  }, [supabase, profile, currentSy, isHistoricalYear, assignmentScope, rosterContext, authorizedRosterIds, date, attKey]);

  const isCurrentAtt = Boolean(attKey) && attState.key === attKey;
  const existingAttMap = useMemo(
    () => (isCurrentAtt && attState.status === 'loaded' ? attState.existingMap : {}),
    [isCurrentAtt, attState.status, attState.existingMap]
  );
  const draftAttMap = useMemo(
    () => (isCurrentAtt && attState.status === 'loaded' ? attState.draftMap : {}),
    [isCurrentAtt, attState.status, attState.draftMap]
  );
  const attError = isCurrentAtt ? attState.error : '';
  const compatWarning = isCurrentAtt ? attState.compatWarning : '';
  const attLoading = shouldLoadAttendance && !isCurrentAtt;
  const attendanceLoadState = useMemo(
    () => ({
      status: !shouldLoadAttendance
        ? 'idle'
        : !isCurrentAtt
          ? 'loading'
          : attState.status,
      key: attKey,
    }),
    [shouldLoadAttendance, isCurrentAtt, attState.status, attKey]
  );

  const saveContextKey = buildAttendanceMutationContextKey({
    profile,
    currentSy,
    isHistoricalYear,
    gradeFilter,
    sectionFilter,
    date,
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

  const availableSections = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    return getAuthorizedSectionsForFilter({ assignmentScope, gradeFilter });
  }, [assignmentScope, gradeFilter]);

  // Apply grade, section, and search filters strictly inside the authorized roster (zero DB hits per keystroke)
  const scopedStudents = useMemo(
    () =>
      filterAuthorizedRoster(rosterStudents, {
        gradeFilter,
        sectionFilter,
        search,
      }),
    [rosterStudents, gradeFilter, sectionFilter, search]
  );

  const authorizedStudentIds = useMemo(() => {
    const allowed = new Set();
    if (!assignmentScope?.ok) return allowed;
    for (const s of scopedStudents) {
      if (canTeacherEditStudent({ assignmentScope, student: s })) {
        allowed.add(s.student_record_id);
      }
    }
    return allowed;
  }, [scopedStudents, assignmentScope]);

  const authorizedCount = authorizedStudentIds.size;
  const isAuthorizedToRecord =
    authorizedCount > 0 &&
    !loadError &&
    !attError &&
    attendanceLoadState.status === 'loaded' &&
    dateValidation.ok;

  const unmarkedEditableStudents = useMemo(() => {
    if (attendanceLoadState.status !== 'loaded') return [];
    return scopedStudents.filter(s => {
      if (!authorizedStudentIds.has(s.student_record_id)) return false;
      const id = s.student_record_id;
      return !draftAttMap[id] && !existingAttMap[id]?.status;
    });
  }, [attendanceLoadState.status, scopedStudents, authorizedStudentIds, draftAttMap, existingAttMap]);

  function markAllUnmarkedPresent() {
    if (isHistoricalYear || !pageContext.ok || !pageContext.writable || !isAuthorizedToRecord || unmarkedEditableStudents.length === 0) return;
    clearSaveFeedback();
    setAttState(prev => {
      if (prev.key !== attKey || prev.status !== 'loaded') return prev;
      const nextDraft = { ...prev.draftMap };
      for (const s of unmarkedEditableStudents) {
        if (!nextDraft[s.student_record_id] && !prev.existingMap[s.student_record_id]?.status) {
          nextDraft[s.student_record_id] = 'Present';
        }
      }
      return { ...prev, draftMap: nextDraft };
    });
  }

  async function handleSave() {
    if (scopedStudents.length === 0) return;
    if (saveGuardRef.current.isInFlight()) return;
    // T2.3.1: block ALL mutations while the academic context is unverified, errored or read-only.
    if (!pageContext.ok || !pageContext.writable) return;

    const submittedCtx = saveContextKey;
    const submittedAttKey = attKey;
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

    if (attendanceLoadState.status !== 'loaded') {
      setSaveFeedback({
        key: submittedCtx,
        saved: false,
        error: 'Attendance data could not be verified.',
        needsReload: false,
      });
      return;
    }

    const targetStudents = scopedStudents.filter(
      s => authorizedStudentIds.has(s.student_record_id) && isStudentAccessibleInRoster(rosterStudents, s)
    );
    if (targetStudents.length === 0) {
      setSaveFeedback({
        key: submittedCtx,
        saved: false,
        error: 'You are not authorized to record attendance for this class.',
        needsReload: false,
      });
      return;
    }

    const recordsToSave = [];
    for (const s of targetStudents) {
      const id = s.student_record_id;
      if (draftAttMap[id]) {
        recordsToSave.push({ student_record_id: id, status: draftAttMap[id], source: 'explicit' });
      } else if (existingAttMap[id]?.status) {
        recordsToSave.push({ student_record_id: id, status: existingAttMap[id].status, source: 'existing' });
      }
    }

    if (recordsToSave.length === 0) {
      setSaveFeedback({
        key: submittedCtx,
        saved: false,
        error: 'Mark attendance for at least one student before saving.',
        needsReload: false,
      });
      return;
    }

    setSaving(true);
    setSaveFeedback({ key: submittedCtx, saved: false, error: '', needsReload: false });

    try {
      const result = await saveTeacherAttendance({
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
        date,
        attendanceLoadState,
        records: recordsToSave,
        submissionGuard: saveGuardRef.current,
        getContextKey: () => saveContextKeyRef.current,
      });

      if (result.code === 'DUPLICATE_SUBMISSION') {
        return;
      }

      if (result.savedRecords.length > 0 && !result.staleContext) {
        setAttState(prev => {
          if (prev.key !== submittedAttKey) return prev;
          const nextExisting = { ...prev.existingMap };
          const nextDraft = { ...prev.draftMap };
          for (const rec of result.savedRecords) {
            if (!rec || rec.student_record_id == null) continue;
            nextExisting[rec.student_record_id] = {
              status: rec.status,
              school_year_id: rec.school_year_id ?? syInfo.id,
              school_year: rec.school_year ?? syInfo.yearLabel,
            };
            delete nextDraft[rec.student_record_id];
          }
          return { ...prev, existingMap: nextExisting, draftMap: nextDraft };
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

  const counts = useMemo(
    () =>
      scopedStudents.reduce((acc, s) => {
        const id = s.student_record_id;
        const resolved = draftAttMap[id] || existingAttMap[id]?.status || '';
        const key = resolved ? resolved.toLowerCase() : 'unmarked';
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {}),
    [scopedStudents, draftAttMap, existingAttMap]
  );

  const displayedStudents = useMemo(() => {
    if (!statusFilter) return scopedStudents;
    return scopedStudents.filter(s => {
      const id = s.student_record_id;
      const resolved = draftAttMap[id] || existingAttMap[id]?.status || '';
      if (statusFilter === '__unmarked__') return !resolved;
      return resolved === statusFilter;
    });
  }, [scopedStudents, draftAttMap, existingAttMap, statusFilter]);

  const { section: activeSecLabel } = parseSectionFilterToken(sectionFilter);
  const hasFilters = Boolean(gradeFilter || sectionFilter || statusFilter || search.trim());
  const loading = rosterLoading || attLoading;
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
        <h1><IcoAttendance /> Students Attendance</h1>
        <span className="date-time">{dateStr}</span>
      </div>

      <div className="content-area">
        {/* Filter Card */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <IcoAttendance /> Record Attendance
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
                onClick={() => updateFilters({ userModified: true, grade: '', section: '', status: '', search: '' })}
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
                    (!schSecClean || activeSecLabel.toLowerCase().trim() === schSecClean.toLowerCase().trim());
                  return (
                    <button
                      key={sch.schedule_id || `${schGrade}-${schSecClean}-${sch.subject}`}
                      type="button"
                      onClick={() => {
                        updateFilters({
                          userModified: true,
                          grade: String(schGrade || ''),
                          section: schToken,
                        });
                      }}
                      className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ fontSize: '12px', padding: '4px 10px' }}
                    >
                      {schGrade ? `Grade ${schGrade}` : ''}
                      {schSecClean ? ` (${schSecClean})` : ''} — {sch.subject}
                      {sch.day_of_week ? ` [${formatDaysShort(sch.day_of_week)}]` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', alignItems: 'flex-end' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Date</label>
              <input
                type="date"
                value={date}
                onChange={e => {
                  setDate(e.target.value);
                  clearSaveFeedback();
                }}
                style={{ width: '100%' }}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Grade Level</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={gradeFilter}
                disabled={authorizedGradeOptions.length === 0}
                onChange={e => updateFilters({ userModified: true, grade: e.target.value, section: '' })}
              >
                <option value="">{assignmentScope?.isElevated ? 'All Grades' : 'My Assigned Grades'}</option>
                {authorizedGradeOptions.map(g => (
                  <option key={g.value} value={g.value}>{g.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Section</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={sectionFilter}
                disabled={availableSections.length === 0}
                onChange={e => {
                  const val = e.target.value;
                  const parsed = parseSectionFilterToken(val);
                  updateFilters({
                    userModified: true,
                    grade: !gradeFilter && parsed.grade ? parsed.grade : gradeFilter,
                    section: val,
                  });
                }}
              >
                <option value="">{assignmentScope?.isElevated ? 'All Sections' : 'My Assigned Sections'}</option>
                {availableSections.map(sec => {
                  const displayName = cleanSectionName(sec.section_name, sec.grade_level);
                  const token = `${sec.grade_level}::${displayName}`;
                  const label = gradeFilter ? displayName : formatGradeSection(sec.grade_level, displayName);
                  return (
                    <option key={sec.id || token} value={token}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Attendance Status</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={statusFilter}
                onChange={e => updateFilters({ status: e.target.value })}
              >
                <option value="">All Statuses</option>
                {STATUS_OPTIONS.map(opt => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
                <option value="__unmarked__">Unmarked</option>
              </select>
            </div>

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

        {/* Attendance Table */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
            <h2 className="card-title">
              {gradeFilter
                ? `Grade ${gradeFilter}${activeSecLabel ? ` — ${activeSecLabel}` : ''}`
                : assignmentScope?.isElevated
                  ? 'All Students'
                  : 'My Assigned Students'}{' '}
              —{' '}
              {date ? new Date(date + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : 'Select Date'}
            </h2>
            {!loading && !loadError && !attError && scopedStudents.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                {Object.entries(counts).map(([s, n]) => (
                  <span key={s} className="badge" style={{ backgroundColor: STATUS_COLORS[s] ?? '#888', color: s === 'late' ? '#000' : '#fff' }}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}: {n}
                  </span>
                ))}
              </div>
            )}
          </div>

          {date && syInfo.id && !dateValidation.ok && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderLeft: '4px solid #d97706', borderRadius: '6px', color: '#92400e', fontSize: '13px', fontWeight: '600' }}>
              {dateValidation.message || 'Please select a valid attendance date within the active school year.'}
            </div>
          )}

          {loadError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              Unable to load attendance roster: {loadError}
            </div>
          )}

          {attError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <span>{attError}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  clearSaveFeedback();
                  setReloadTick(t => t + 1);
                }}
              >
                Retry Loading
              </button>
            </div>
          )}

          {compatWarning && !attError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderLeft: '4px solid #d97706', borderRadius: '6px', color: '#92400e', fontSize: '12px' }}>
              {compatWarning}
            </div>
          )}

          {loading ? (
            <p className="empty-message">Loading students...</p>
          ) : loadError || attError ? (
            <p className="empty-message">Attendance data could not be verified. Please try refreshing.</p>
          ) : !dateValidation.ok ? (
            <p className="empty-message">{dateValidation.message || 'Please select a valid attendance date.'}</p>
          ) : noAssignedClasses ? (
            <p className="empty-message">{NO_ASSIGNED_CLASSES_MESSAGE}</p>
          ) : displayedStudents.length === 0 ? (
            <p className="empty-message">
              {hasFilters
                ? 'No students found matching the selected filters.'
                : 'No enrolled students found in your assigned classes for the selected school year.'}
            </p>
          ) : (
            <>
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>DepEd LRN</th>
                      <th>Student Name</th>
                      <th>Grade &amp; Section</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedStudents.map((s, i) => {
                      const stuId = s.student_record_id;
                      const draftStatus = draftAttMap[stuId] || '';
                      const existingStatus = existingAttMap[stuId]?.status || '';
                      const status = draftStatus || existingStatus;
                      const canEditRow =
                        !isHistoricalYear && authorizedStudentIds.has(stuId) &&
                        pageContext.ok && pageContext.writable &&
                        attendanceLoadState.status === 'loaded' &&
                        dateValidation.ok;
                      return (
                        <tr key={stuId}>
                          <td style={{ color: '#888', width: '36px' }}>{i + 1}</td>
                          <td style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{s.lrn_id || s.student_id || '—'}</td>
                          <td style={{ fontWeight: '600' }}>{s.first_name} {s.last_name}</td>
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
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                              {STATUS_OPTIONS.map(opt => (
                                <button
                                  key={opt}
                                  type="button"
                                  disabled={!canEditRow}
                                  onClick={() => {
                                    if (!canEditRow) return;
                                    clearSaveFeedback();
                                    setAttState(prev => {
                                      if (prev.key !== attKey || prev.status !== 'loaded') return prev;
                                      return {
                                        ...prev,
                                        draftMap: {
                                          ...prev.draftMap,
                                          [stuId]: opt,
                                        },
                                      };
                                    });
                                  }}
                                  onMouseEnter={(e) => {
                                    if (canEditRow && status !== opt) {
                                      e.currentTarget.style.backgroundColor = `${STATUS_COLORS[opt.toLowerCase()]}20`;
                                    }
                                  }}
                                  onMouseLeave={(e) => {
                                    if (canEditRow && status !== opt) {
                                      e.currentTarget.style.backgroundColor = 'transparent';
                                    }
                                  }}
                                  style={{
                                    padding: '6px 12px',
                                    borderRadius: '20px',
                                    border: '2px solid',
                                    fontSize: '12px',
                                    fontWeight: '600',
                                    cursor: canEditRow ? 'pointer' : 'not-allowed',
                                    opacity: canEditRow ? 1 : 0.6,
                                    borderColor: STATUS_COLORS[opt.toLowerCase()] ?? '#888',
                                    backgroundColor: status === opt ? STATUS_COLORS[opt.toLowerCase()] : 'transparent',
                                    color: status === opt ? (opt === 'Late' ? '#000' : '#fff') : STATUS_COLORS[opt.toLowerCase()],
                                    transition: 'all 0.15s',
                                  }}
                                  title={canEditRow ? `Click to set as ${opt}` : 'Read-Only (Archived School Year)'}
                                >
                                  {opt}
                                </button>
                              ))}
                              {!status && (
                                <span style={{ fontSize: '11px', fontWeight: '600', color: '#64748b', marginLeft: '4px' }}>
                                  Unmarked
                                </span>
                              )}
                            </div>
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
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                {isHistoricalYear && (
                  <span style={{ fontSize: '13px', color: '#856404', fontWeight: '600' }}>
                    This school year is read-only.
                  </span>
                )}
                {!isHistoricalYear && isAuthorizedToRecord && unmarkedEditableStudents.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={markAllUnmarkedPresent}
                    disabled={saving || needsReload}
                  >
                    Mark Unmarked Present ({unmarkedEditableStudents.length})
                  </button>
                )}
                <button
                  className="btn btn-primary"
                  onClick={handleSave}
                  disabled={saving || isHistoricalYear || !pageContext.ok || !pageContext.writable || !isAuthorizedToRecord || !date || !dateValidation.ok || needsReload}
                >
                  <IcoSave />{' '}
                  {isHistoricalYear
                    ? 'Locked (Archived S.Y.)'
                    : saving
                      ? 'Saving...'
                      : saved
                        ? 'Saved!'
                        : 'Save Attendance'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
