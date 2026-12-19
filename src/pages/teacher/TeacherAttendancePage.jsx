import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { cleanSectionName, formatGradeSection } from '../../utils/formatters';
import { formatDaysShort } from '../../utils/scheduleDays';
import {
  NO_ASSIGNED_CLASSES_MESSAGE,
  resolveSchoolYearIdentity,
  createLatestRequestTracker,
  makeSectionKey,
  resolveTeacherAssignmentScope,
  fetchScopedStudents,
  fetchScopedAttendance,
  getAuthorizedSectionsForFilter,
  sanitizeTeacherSelection,
  filterAuthorizedRoster,
  isStudentAccessibleInRoster,
  canTeacherEditStudent,
  parseSectionFilterToken,
} from '../../utils/teacherRoster';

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
  present: '#28a745', absent: '#dc3545', late: '#ffc107', excused: '#17a2b8',
};

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function TeacherAttendancePage() {
  const { supabase, profile, selectedSchoolYear, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || null;
  const location = useLocation();

  const syInfo = resolveSchoolYearIdentity(currentSy);
  const presetSyMatches =
    !location.state?.presetSchoolYearId ||
    !syInfo.id ||
    String(location.state.presetSchoolYearId) === syInfo.id;

  const initialGrade =
    presetSyMatches && location.state?.presetGrade ? String(location.state.presetGrade) : '';
  const initialSecClean =
    presetSyMatches && location.state?.presetSection
      ? cleanSectionName(location.state.presetSection, location.state?.presetGrade)
      : '';
  const initialSecToken = initialSecClean
    ? (initialGrade ? `${initialGrade}::${initialSecClean}` : initialSecClean)
    : '';

  const [date, setDate]                      = useState(todayISO());
  const [rawGradeFilter, setGrade]           = useState(initialGrade);
  const [rawSectionFilter, setSectionFilter] = useState(initialSecToken);
  const [statusFilter, setStatusFilter]      = useState('');
  const [search, setSearch]                  = useState('');

  const [rosterState, setRosterState] = useState({
    key: '',
    scope: null,
    rosterContext: null,
    students: [],
    error: '',
  });
  const [attState, setAttState] = useState({
    key: '',
    map: {},
    error: '',
    compatWarning: '',
  });

  const [saving, setSaving]       = useState(false);
  const [saved, setSaved]         = useState(false);
  const [saveError, setSaveError] = useState('');

  const rosterTrackerRef = useRef(createLatestRequestTracker());
  const attTrackerRef    = useRef(createLatestRequestTracker());

  const teacherKey =
    profile?.faculty_record_id ?? profile?.faculty_id ?? profile?.email ?? '';
  const contextKey =
    supabase && teacherKey && syInfo.id
      ? `${teacherKey}|${syInfo.id}|${isHistoricalYear ? '1' : '0'}`
      : '';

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
  const loadError = isCurrentRoster ? rosterState.error : '';
  const rosterLoading = !isCurrentRoster;

  // Derive sanitized dropdown filters synchronously so stale cross-year/unauthorized presets clear immediately
  const sanitizedSelection = useMemo(
    () =>
      sanitizeTeacherSelection({
        assignmentScope,
        gradeFilter: rawGradeFilter,
        sectionFilter: rawSectionFilter,
      }),
    [assignmentScope, rawGradeFilter, rawSectionFilter]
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

  const shouldLoadAttendance = Boolean(
    contextKey &&
      isCurrentRoster &&
      assignmentScope?.ok &&
      rosterContext &&
      date &&
      authorizedRosterIds.length > 0
  );
  const attKey = shouldLoadAttendance
    ? `${contextKey}|${date}|${authorizedRosterIdsKey}`
    : '';

  // 2. Load attendance strictly for authorized student IDs, selected date, and selected school year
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
            map: {},
            error: res.error?.message || 'Failed to load attendance from database.',
            compatWarning: res.compatibilityWarning || '',
          });
          return;
        }
        const map = {};
        for (const r of res.data ?? []) {
          map[r.student_record_id] = r.status;
        }
        for (const id of authorizedRosterIds) {
          if (!map[id]) map[id] = 'Present';
        }
        setAttState({
          key: attKey,
          map,
          error: '',
          compatWarning: res.compatibilityWarning || '',
        });
      })
      .catch(err => {
        if (!tracker.isCurrent(reqId)) return;
        setAttState({
          key: attKey,
          map: {},
          error: err?.message || 'Failed to load attendance from database.',
          compatWarning: '',
        });
      });

    return () => {
      tracker.invalidate();
    };
  }, [supabase, profile, currentSy, isHistoricalYear, assignmentScope, rosterContext, authorizedRosterIds, date, attKey]);

  const isCurrentAtt = Boolean(attKey) && attState.key === attKey;
  const attendance = useMemo(
    () => (isCurrentAtt ? attState.map : {}),
    [isCurrentAtt, attState.map]
  );
  const attError = isCurrentAtt ? attState.error : '';
  const compatWarning = isCurrentAtt ? attState.compatWarning : '';
  const attLoading = shouldLoadAttendance && !isCurrentAtt;

  const teacherSchedules = useMemo(
    () => (assignmentScope?.ok ? assignmentScope.teacherSchedules : []),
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
  const isAuthorizedToRecord = authorizedCount > 0 && !loadError && !attError;

  async function handleSave() {
    if (scopedStudents.length === 0) return;
    if (!date) {
      setSaveError('Please select a valid date before saving attendance.');
      return;
    }
    if (!syInfo.valid) {
      setSaveError('Selected school year is not resolved yet. Please try again.');
      return;
    }
    if (isHistoricalYear) {
      alert(`Attendance cannot be modified for archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    const targetStudents = scopedStudents.filter(
      s => authorizedStudentIds.has(s.student_record_id) && isStudentAccessibleInRoster(rosterStudents, s)
    );
    if (targetStudents.length === 0) {
      alert('Attendance recording is restricted to assigned class teachers or advisers.');
      return;
    }

    setSaving(true);
    setSaved(false);
    setSaveError('');
    try {
      const rowsWithSy = targetStudents.map(s => ({
        student_record_id: s.student_record_id,
        date,
        status: attendance[s.student_record_id] ?? 'Present',
        school_year_id: syInfo.id || null,
        school_year: syInfo.yearLabel || null,
      }));

      let { error: finalError } = await supabase
        .from('attendance')
        .upsert(rowsWithSy, { onConflict: 'student_record_id,date' });

      if (finalError && /column|schema cache|42703/i.test(finalError.message || '')) {
        const baseRows = rowsWithSy.map(({ student_record_id, date: d, status }) => ({
          student_record_id,
          date: d,
          status,
        }));
        const fbRes = await supabase
          .from('attendance')
          .upsert(baseRows, { onConflict: 'student_record_id,date' });
        finalError = fbRes.error;
      }

      if (finalError) throw finalError;
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      console.error('Error saving attendance:', err);
      setSaveError(err?.message || 'Failed to save attendance to database.');
    } finally {
      setSaving(false);
    }
  }

  const counts = useMemo(
    () =>
      scopedStudents.reduce((acc, s) => {
        const st = (attendance[s.student_record_id] ?? 'Present').toLowerCase();
        acc[st] = (acc[st] ?? 0) + 1;
        return acc;
      }, {}),
    [scopedStudents, attendance]
  );

  const displayedStudents = useMemo(() => {
    if (!statusFilter) return scopedStudents;
    return scopedStudents.filter(s => (attendance[s.student_record_id] ?? 'Present') === statusFilter);
  }, [scopedStudents, attendance, statusFilter]);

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
                onClick={() => { setGrade(''); setSectionFilter(''); setStatusFilter(''); setSearch(''); }}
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
                {teacherSchedules
                  .filter(sch => {
                    const secId = sch.section_id ? String(sch.section_id).trim() : '';
                    if (secId) return assignmentScope?.authorizedSectionIdSet?.has(secId);
                    const key = makeSectionKey(sch.grade_level, sch.section_name);
                    return Boolean(key) && assignmentScope?.authorizedSectionKeySet?.has(key);
                  })
                  .map(sch => {
                  const matchedSec = sch.section_id
                    ? assignmentScope?.sectionById?.get(String(sch.section_id).trim())
                    : null;
                  const rawSecName = matchedSec?.section_name || sch.section_name || '';
                  const schGrade = matchedSec?.grade_level || sch.grade_level;
                  const schSecClean = rawSecName ? cleanSectionName(rawSecName, schGrade) : '';
                  const schToken = schSecClean && schGrade ? `${schGrade}::${schSecClean}` : '';
                  const isSelected =
                    String(gradeFilter) === String(schGrade) &&
                    (!schSecClean || activeSecLabel.toLowerCase().trim() === schSecClean.toLowerCase().trim());
                  return (
                    <button
                      key={sch.schedule_id || `${schGrade}-${schSecClean}-${sch.subject}`}
                      type="button"
                      onClick={() => {
                        setGrade(String(schGrade || ''));
                        setSectionFilter(schToken);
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
                  setSaveError('');
                  setSaved(false);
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
                onChange={e => {
                  setGrade(e.target.value);
                  setSectionFilter('');
                }}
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
                  if (!gradeFilter && parsed.grade) setGrade(parsed.grade);
                  setSectionFilter(val);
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
                onChange={e => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                {STATUS_OPTIONS.map(opt => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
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

          {loadError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              Unable to load attendance roster: {loadError}
            </div>
          )}

          {attError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              Unable to load attendance records: {attError}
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
            <p className="empty-message">Attendance data could not be loaded. Please try refreshing.</p>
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
                      const status = attendance[s.student_record_id] ?? 'Present';
                      const canEditRow = !isHistoricalYear && authorizedStudentIds.has(s.student_record_id);
                      return (
                        <tr key={s.student_record_id}>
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
                                    const nextStatus = status === opt ? 'Present' : opt;
                                    setSaveError('');
                                    setSaved(false);
                                    setAttState(prev => ({
                                      ...prev,
                                      key: attKey,
                                      map: {
                                        ...(prev.key === attKey ? prev.map : attendance),
                                        [s.student_record_id]: nextStatus,
                                      },
                                    }));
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
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {saveError && (
                <div style={{ marginTop: '12px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
                  Error saving attendance: {saveError}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px', gap: '12px', alignItems: 'center' }}>
                {isHistoricalYear && (
                  <span style={{ fontSize: '13px', color: '#856404', fontWeight: '600' }}>
                    Read-Only (Archived School Year)
                  </span>
                )}
                <button className="btn btn-primary" onClick={handleSave} disabled={saving || isHistoricalYear || !isAuthorizedToRecord || !date}>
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
