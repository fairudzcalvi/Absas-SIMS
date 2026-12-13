import { useState, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { cleanSectionName, formatGradeSection } from '../../utils/formatters';
import { formatDaysShort } from '../../utils/scheduleDays';
import {
  isLeadershipProfile,
  fetchTeacherSchedules,
  fetchSySections,
  canTeacherEditStudent,
  parseSectionFilterToken,
  fetchScopedStudents,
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

const GRADE_OPTIONS = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: `Grade ${i + 1}` }));
const STATUS_OPTIONS = ['Present', 'Absent', 'Late', 'Excused'];

const STATUS_COLORS = {
  present: '#28a745', absent: '#dc3545', late: '#ffc107', excused: '#17a2b8',
};

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function TeacherAttendancePage() {
  const { supabase, profile, selectedSchoolYear, activeSchoolYear, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const location = useLocation();

  const initialGrade = location.state?.presetGrade ? String(location.state.presetGrade) : '';
  const initialSecClean = location.state?.presetSection
    ? cleanSectionName(location.state.presetSection, location.state?.presetGrade)
    : '';
  const initialSecToken = initialSecClean
    ? (initialGrade ? `${initialGrade}::${initialSecClean}` : initialSecClean)
    : '';

  const [date, setDate]                   = useState(todayISO());
  const [gradeFilter, setGrade]           = useState(initialGrade);
  const [sectionFilter, setSectionFilter] = useState(initialSecToken);
  const [statusFilter, setStatusFilter]   = useState('');
  const [search, setSearch]               = useState('');
  const [availableSections, setAvailableSections] = useState([]);
  const [teacherSchedules, setTeacherSchedules]   = useState([]);
  const [students, setStudents]           = useState([]);
  const [attendance, setAttendance]       = useState({}); // { student_record_id: status }
  const [loading, setLoading]             = useState(true);
  const [saving, setSaving]               = useState(false);
  const [saved, setSaved]                 = useState(false);
  const [saveError, setSaveError]         = useState('');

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

  // Load sections (for selected grade, or all active sections when "All Grades" is active)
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

  const isLeadership = useMemo(() => isLeadershipProfile(profile), [profile]);

  // Immediately load matching students (including All Grades by default) and existing attendance for date
  useEffect(() => {
    let ignore = false;
    async function loadRosterAndAttendance() {
      const studs = await fetchScopedStudents({
        supabase,
        currentSy,
        isHistoricalYear,
        gradeFilter,
        sectionFilter,
        search,
      });

      const map = {};
      if (studs.length > 0 && date) {
        const { data: existing } = await supabase
          .from('attendance')
          .select('student_record_id, status')
          .eq('date', date)
          .in('student_record_id', studs.map(s => s.student_record_id));

        (existing ?? []).forEach(r => { map[r.student_record_id] = r.status; });
        studs.forEach(s => { if (!map[s.student_record_id]) map[s.student_record_id] = 'Present'; });
      }

      if (!ignore) {
        setStudents(studs);
        setAttendance(map);
        setSaveError('');
        setLoading(false);
      }
    }

    loadRosterAndAttendance().catch(() => {
      if (!ignore) setLoading(false);
    });
    return () => { ignore = true; };
  }, [supabase, gradeFilter, sectionFilter, search, date, currentSy, isHistoricalYear]);

  const authorizedStudentIds = useMemo(() => {
    const allowed = new Set();
    for (const s of students) {
      if (canTeacherEditStudent({
        profile,
        teacherSchedules,
        sectionsList: availableSections,
        student: s,
      })) {
        allowed.add(s.student_record_id);
      }
    }
    return allowed;
  }, [students, profile, teacherSchedules, availableSections]);

  const authorizedCount = authorizedStudentIds.size;
  const isAuthorizedToRecord = authorizedCount > 0;

  async function handleSave() {
    if (students.length === 0) return;
    if (!date) {
      setSaveError('Please select a valid date before saving attendance.');
      return;
    }
    if (isHistoricalYear) {
      alert(`Attendance cannot be modified for archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    const targetStudents = students.filter(s => authorizedStudentIds.has(s.student_record_id));
    if (targetStudents.length === 0) {
      alert('Attendance recording is restricted to assigned class teachers or advisers. Please select your assigned section or request coverage authorization.');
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
        school_year_id: currentSy?.id || null,
        school_year: currentSy?.year_label || '2026-2027',
      }));

      let { error: finalError } = await supabase
        .from('attendance')
        .upsert(rowsWithSy, { onConflict: 'student_record_id,date' });

      if (finalError && /column|schema cache|42703/i.test(finalError.message || '')) {
        const baseRows = rowsWithSy.map(({ student_record_id, date: d, status }) => ({ student_record_id, date: d, status }));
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

  const counts = students.reduce((acc, s) => {
    const st = (attendance[s.student_record_id] ?? 'Present').toLowerCase();
    acc[st] = (acc[st] ?? 0) + 1;
    return acc;
  }, {});

  const displayedStudents = useMemo(() => {
    if (!statusFilter) return students;
    return students.filter(s => (attendance[s.student_record_id] ?? 'Present') === statusFilter);
  }, [students, attendance, statusFilter]);

  const { section: activeSecLabel } = parseSectionFilterToken(sectionFilter);
  const hasFilters = Boolean(gradeFilter || sectionFilter || statusFilter || search.trim());
  const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });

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
                {teacherSchedules.map(sch => {
                  const schSecClean = sch.section_name ? cleanSectionName(sch.section_name, sch.grade_level) : '';
                  const schToken = schSecClean ? `${sch.grade_level}::${schSecClean}` : '';
                  const isSelected =
                    String(gradeFilter) === String(sch.grade_level) &&
                    (!schSecClean || activeSecLabel.toLowerCase().trim() === schSecClean.toLowerCase().trim());
                  return (
                    <button
                      key={sch.schedule_id}
                      type="button"
                      onClick={() => {
                        setGrade(String(sch.grade_level || ''));
                        setSectionFilter(schToken);
                      }}
                      className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ fontSize: '12px', padding: '4px 10px' }}
                    >
                      {sch.grade_level ? `Grade ${sch.grade_level}` : ''}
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
              <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ width: '100%' }} />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Grade Level</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={gradeFilter}
                onChange={e => {
                  setGrade(e.target.value);
                  setSectionFilter('');
                }}
              >
                <option value="">All Grades</option>
                {GRADE_OPTIONS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </div>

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
                <option value="">All Sections</option>
                {availableSections.map(sec => {
                  const displayName = cleanSectionName(sec.section_name, sec.grade_level);
                  const token = `${sec.grade_level}::${displayName}`;
                  const label = gradeFilter ? displayName : formatGradeSection(sec.grade_level, displayName);
                  return (
                    <option key={sec.id} value={token}>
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
              {gradeFilter ? `Grade ${gradeFilter}${activeSecLabel ? ` — ${activeSecLabel}` : ''}` : 'All Students'} —{' '}
              {date ? new Date(date + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : 'Select Date'}
            </h2>
            {students.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                {Object.entries(counts).map(([s, n]) => (
                  <span key={s} className="badge" style={{ backgroundColor: STATUS_COLORS[s] ?? '#888', color: s === 'late' ? '#000' : '#fff' }}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}: {n}
                  </span>
                ))}
              </div>
            )}
          </div>

          {!isHistoricalYear && students.length > 0 && !isAuthorizedToRecord && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fff8f6', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px' }}>
              <strong>Read-Only Mode:</strong> You are not scheduled or assigned as adviser for {gradeFilter ? 'this grade/section' : 'the displayed students'}. Select your assigned section or contact leadership for coverage authorization.
            </div>
          )}

          {loading ? (
            <p className="empty-message">Loading students...</p>
          ) : displayedStudents.length === 0 ? (
            <p className="empty-message">No students found matching the selected filters.</p>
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
                        <tr key={s.student_record_id} style={{ opacity: canEditRow || isLeadership ? 1 : 0.78 }}>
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
                                    if (status === opt) {
                                      setAttendance(a => ({ ...a, [s.student_record_id]: 'Present' }));
                                    } else {
                                      setAttendance(a => ({ ...a, [s.student_record_id]: opt }));
                                    }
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
                                  title={canEditRow ? `Click to set as ${opt}` : 'Read-Only (not assigned to this section)'}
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
                {!isHistoricalYear && authorizedCount > 0 && authorizedCount < students.length && (
                  <span style={{ fontSize: '12px', color: '#64748b' }}>
                    Saving will update your {authorizedCount} assigned {authorizedCount === 1 ? 'student' : 'students'}.
                  </span>
                )}
                <button className="btn btn-primary" onClick={handleSave} disabled={saving || isHistoricalYear || !isAuthorizedToRecord || !date}>
                  <IcoSave />{' '}
                  {isHistoricalYear
                    ? 'Locked (Archived S.Y.)'
                    : !isAuthorizedToRecord
                      ? 'Read-Only (Unauthorized)'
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
