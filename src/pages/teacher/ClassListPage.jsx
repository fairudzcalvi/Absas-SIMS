import { useEffect, useState, useMemo, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { cleanSectionName, formatGradeSection } from '../../utils/formatters';
import {
  NO_ASSIGNED_CLASSES_MESSAGE,
  resolveSchoolYearIdentity,
  createLatestRequestTracker,
  resolveTeacherAssignmentScope,
  fetchScopedStudents,
  getAuthorizedSectionsForFilter,
  sanitizeTeacherSelection,
  filterAuthorizedRoster,
  isStudentAccessibleInRoster,
  canTeacherEditStudent,
  parseSectionFilterToken,
} from '../../utils/teacherRoster';

/* ── Icons (Strictly Zero Emojis) ── */
function IcoStudents() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
function IcoFilter() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}
function IcoExport() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}
function IcoView() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
    </svg>
  );
}
function IcoEdit() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}
function IcoClose() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

const PAGE_SIZE = 50;

const GRADE_COLORS = {
  1: '#e74c3c', 2: '#e67e22', 3: '#f1c40f', 4: '#2ecc71',
  5: '#1abc9c', 6: '#3498db', 7: '#9b59b6', 8: '#e91e63',
  9: '#00bcd4', 10: '#ff5722', 11: '#673ab7', 12: '#3f51b5',
};

const EMPTY_FORM = {
  student_id: '', lrn_id: '', first_name: '', last_name: '', middle_name: '',
  grade_level: '', section_name: '', gender: '', age: '', birthdate: '',
  contact_number: '', guardian_name: '', guardian_contact: '', status: 'Active',
  photo_url: '',
};

export default function ClassListPage() {
  const { supabase, profile, selectedSchoolYear, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || null;

  const [reloadTick, setReloadTick] = useState(0);
  const [rosterState, setRosterState] = useState({
    key: '',
    scope: null,
    students: [],
    error: '',
  });

  const [rawGradeFilter, setGrade]           = useState('');
  const [rawSectionFilter, setSectionFilter] = useState('');
  const [genderFilter, setGender]            = useState('');
  const [search, setSearch]                  = useState('');
  const [page, setPage]                      = useState(1);

  const [modalOpen, setModalOpen]     = useState(false);
  const [viewStudent, setViewStudent] = useState(null);
  const [editStudent, setEditStudent] = useState(null);
  const [form, setForm]               = useState(EMPTY_FORM);
  const [saving, setSaving]           = useState(false);
  const [formError, setFormError]     = useState('');

  const requestTrackerRef = useRef(createLatestRequestTracker());

  const syInfo = resolveSchoolYearIdentity(currentSy);
  const teacherKey =
    profile?.faculty_record_id ?? profile?.faculty_id ?? profile?.email ?? '';
  const contextKey =
    supabase && teacherKey && syInfo.id
      ? `${teacherKey}|${syInfo.id}|${isHistoricalYear ? '1' : '0'}|${reloadTick}`
      : '';

  // Resolve teacher's assignment scope and load strictly authorized students for the selected school year
  useEffect(() => {
    const tracker = requestTrackerRef.current;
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
          students: [],
          error: scope.error || 'Failed to load assigned classes for the selected school year.',
        });
        return;
      }

      if (!scope.isElevated && !scope.hasAnyAssignment) {
        setRosterState({
          key: contextKey,
          scope,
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
        includeFullProfile: true,
        returnResult: true,
      });
      if (!tracker.isCurrent(reqId)) return;

      if (!rosterRes.ok) {
        setRosterState({
          key: contextKey,
          scope,
          students: [],
          error: rosterRes.error || 'Failed to load class roster from database.',
        });
        return;
      }

      setRosterState({
        key: contextKey,
        scope,
        students: rosterRes.students,
        error: '',
      });
    }

    loadAuthorizedRoster().catch(err => {
      if (!tracker.isCurrent(reqId)) return;
      setRosterState({
        key: contextKey,
        scope: null,
        students: [],
        error: err?.message || 'Unexpected error while loading class list.',
      });
    });

    return () => {
      tracker.invalidate();
    };
  }, [supabase, profile, currentSy, isHistoricalYear, contextKey]);

  // Synchronously invalidate previous teacher/S.Y. data on the very first render of a new contextKey
  const isCurrentRoster = Boolean(contextKey) && rosterState.key === contextKey;
  const assignmentScope = isCurrentRoster ? rosterState.scope : null;
  const rosterStudents = useMemo(
    () => (isCurrentRoster ? rosterState.students : []),
    [isCurrentRoster, rosterState.students]
  );
  const loadError = isCurrentRoster ? rosterState.error : '';
  const loading = !isCurrentRoster;

  // Derive sanitized dropdown selections immediately without stale cross-year carryover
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

  const authorizedGradeOptions = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    return assignmentScope.authorizedGradeLevels.map(g => ({
      value: String(g),
      label: `Grade ${g}`,
    }));
  }, [assignmentScope]);

  const authorizedSectionOptions = useMemo(() => {
    if (!assignmentScope?.ok) return [];
    return getAuthorizedSectionsForFilter({ assignmentScope, gradeFilter });
  }, [assignmentScope, gradeFilter]);

  // All search and filter controls run strictly inside the already-authorized roster (zero DB hits per keystroke)
  const filteredStudents = useMemo(
    () =>
      filterAuthorizedRoster(rosterStudents, {
        gradeFilter,
        sectionFilter,
        genderFilter,
        search,
      }),
    [rosterStudents, gradeFilter, sectionFilter, genderFilter, search]
  );

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedStudents = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredStudents.slice(start, start + PAGE_SIZE);
  }, [filteredStudents, safePage]);

  function openView(s) {
    if (!isStudentAccessibleInRoster(rosterStudents, s)) return;
    setViewStudent(s);
  }

  function openEdit(s) {
    if (isHistoricalYear) {
      alert(`Archived School Year (${currentSy?.year_label}): Student records are read-only.`);
      return;
    }
    if (
      !isStudentAccessibleInRoster(rosterStudents, s) ||
      !canTeacherEditStudent({ assignmentScope, student: s })
    ) {
      alert('You are only authorized to update students in your assigned or advised classes.');
      return;
    }
    setEditStudent(s);
    setForm({
      student_id:       s.student_id       ?? '',
      lrn_id:           s.lrn_id           ?? '',
      first_name:       s.first_name       ?? '',
      last_name:        s.last_name        ?? '',
      middle_name:      s.middle_name      ?? '',
      grade_level:      s.grade_level      ?? '',
      section_name:     s.section_name     ?? '',
      gender:           s.gender           ?? '',
      age:              s.age              ?? '',
      birthdate:        s.birthdate        ?? '',
      contact_number:   s.contact_number   ?? '',
      guardian_name:    s.guardian_name    ?? '',
      guardian_contact: s.guardian_contact ?? '',
      status:           s.status           ?? 'Active',
      photo_url:        s.photo_url        ?? '',
    });
    setFormError('');
    setModalOpen(true);
  }

  /* Handle Student Photo Upload */
  function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      alert('Photo file is too large. Please select an image under 5MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 320;
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxDim) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          }
        } else {
          if (height > maxDim) {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        setForm(f => ({ ...f, photo_url: dataUrl }));
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!editStudent) return;
    if (isHistoricalYear) {
      setFormError(`Cannot edit students while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    if (
      !isStudentAccessibleInRoster(rosterStudents, editStudent) ||
      !canTeacherEditStudent({ assignmentScope, student: editStudent })
    ) {
      setFormError('You are only authorized to update students in your advised sections or assigned classes.');
      return;
    }
    if (!form.first_name || !form.last_name) { setFormError('First and last name required.'); return; }
    setSaving(true);
    // Teachers can only update contact, guardian, demographic details & portrait photo;
    // admissions fields (grade, section, enrollment type, LRN, status) are locked to Admin/Registrar.
    const payload = {
      age:              form.age ? Number(form.age) : null,
      birthdate:        form.birthdate || null,
      contact_number:   form.contact_number ? form.contact_number.trim() : null,
      guardian_name:    form.guardian_name ? form.guardian_name.trim() : null,
      guardian_contact: form.guardian_contact ? form.guardian_contact.trim() : null,
      photo_url:        form.photo_url || null,
    };
    const { error } = await supabase
      .from('students')
      .update(payload)
      .eq('student_record_id', editStudent.student_record_id);
    if (error) { setFormError(error.message); setSaving(false); return; }
    setSaving(false);
    setModalOpen(false);
    setEditStudent(null);
    setReloadTick(t => t + 1);
  }

  function exportCSV() {
    if (filteredStudents.length === 0) return;
    const headers = ['Student ID', 'LRN', 'Name', 'Grade', 'Section', 'Gender', 'Age', 'Contact', 'Guardian', 'Status'];
    const rows = filteredStudents.map(s => [
      s.student_id,
      s.lrn_id,
      `${s.first_name} ${s.last_name}`,
      s.grade_level,
      s.section_name,
      s.gender,
      s.age,
      s.contact_number,
      s.guardian_name,
      s.status,
    ]);
    const csv = [headers, ...rows]
      .map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `class_list_${currentSy?.year_label || 'roster'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const hasFilters = Boolean(gradeFilter || sectionFilter || genderFilter || search.trim());
  const noAssignedClasses =
    !loading &&
    !loadError &&
    Boolean(assignmentScope?.ok) &&
    !assignmentScope.isElevated &&
    !assignmentScope.hasAnyAssignment;

  const activeViewStudent = isStudentAccessibleInRoster(rosterStudents, viewStudent) ? viewStudent : null;
  const activeEditStudent =
    !isHistoricalYear &&
    isStudentAccessibleInRoster(rosterStudents, editStudent) &&
    canTeacherEditStudent({ assignmentScope, student: editStudent })
      ? editStudent
      : null;

  return (
    <>
      <div className="top-header">
        <h1><IcoStudents /> Student Informations</h1>
        <span className="date-time">{dateStr}</span>
      </div>

      <div className="content-area">
        {/* Filters */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <IcoFilter /> Filter Students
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
                  setGrade('');
                  setSectionFilter('');
                  setGender('');
                  setSearch('');
                  setPage(1);
                }}
              >
                Clear Filters
              </button>
            )}
          </div>
          <div className="form-grid" style={{ alignItems: 'flex-end' }}>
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
                  setPage(1);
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
                disabled={authorizedSectionOptions.length === 0}
                onChange={e => {
                  const val = e.target.value;
                  const parsed = parseSectionFilterToken(val);
                  if (!gradeFilter && parsed.grade) setGrade(parsed.grade);
                  setSectionFilter(val);
                  setPage(1);
                }}
              >
                <option value="">{assignmentScope?.isElevated ? 'All Sections' : 'My Assigned Sections'}</option>
                {authorizedSectionOptions.map(sec => {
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
              <label>Gender</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={genderFilter}
                onChange={e => { setGender(e.target.value); setPage(1); }}
              >
                <option value="">All Genders</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Search</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className="search-input"
                  style={{ width: '100%', paddingRight: search ? '32px' : '10px' }}
                  placeholder="Name, LRN, or ID..."
                  value={search}
                  onChange={e => { setSearch(e.target.value); setPage(1); }}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => { setSearch(''); setPage(1); }}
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
                      transition: 'all 0.15s ease',
                    }}
                    onMouseOver={e => { e.currentTarget.style.background = '#8B0000'; e.currentTarget.style.color = '#fff'; }}
                    onMouseOut={e => { e.currentTarget.style.background = '#e9ecef'; e.currentTarget.style.color = '#666'; }}
                    title="Clear search"
                  >
                    x
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="card-title"><IcoStudents /> Class List Students</h2>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
              {!loading && !loadError && (
                <span style={{ fontSize: '13px', color: '#666', fontWeight: '600' }}>
                  {filteredStudents.length} {filteredStudents.length === 1 ? 'student' : 'students'}
                </span>
              )}
              <button
                className="btn btn-secondary btn-sm"
                onClick={exportCSV}
                disabled={loading || filteredStudents.length === 0}
              >
                <IcoExport /> Export
              </button>
            </div>
          </div>

          {loadError && (
            <div style={{ margin: '0 16px 12px 16px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderLeft: '4px solid #b91c1c', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
              Unable to load class list: {loadError}
            </div>
          )}

          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>DepEd LRN</th><th>Name</th>
                  <th>Grade &amp; Section</th><th>Gender</th><th>Age</th>
                  <th>Guardian</th><th>Contact</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={8} className="empty-message">Loading students...</td></tr>
                ) : loadError ? (
                  <tr><td colSpan={8} className="empty-message">Class roster could not be loaded. Please try refreshing.</td></tr>
                ) : noAssignedClasses ? (
                  <tr><td colSpan={8} className="empty-message">{NO_ASSIGNED_CLASSES_MESSAGE}</td></tr>
                ) : paginatedStudents.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="empty-message">
                      {hasFilters
                        ? 'No students found matching the selected filters.'
                        : 'No enrolled students found in your assigned classes for the selected school year.'}
                    </td>
                  </tr>
                ) : paginatedStudents.map(s => (
                  <tr key={s.student_record_id}>
                    <td style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{s.lrn_id || s.student_id || '—'}</td>
                    <td style={{ fontWeight: '600' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '50%',
                          border: '1.5px solid #8B0000',
                          backgroundColor: '#fff8f6',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                          flexShrink: 0,
                          fontSize: '10px',
                          fontWeight: 'bold',
                          color: '#8B0000',
                        }}>
                          {s.photo_url ? (
                            <img src={s.photo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            `${s.first_name?.[0] ?? ''}${s.last_name?.[0] ?? ''}`
                          )}
                        </div>
                        <span>{s.first_name} {s.middle_name ? s.middle_name[0] + '. ' : ''}{s.last_name}</span>
                      </div>
                    </td>
                    <td>
                      {s.grade_level && (
                        <span style={{
                          backgroundColor: GRADE_COLORS[s.grade_level] ?? '#8B0000',
                          color: '#fff',
                          padding: '3px 10px',
                          borderRadius: '12px',
                          fontSize: '12px',
                          fontWeight: '600',
                          whiteSpace: 'nowrap',
                        }}>
                          Grade {s.grade_level}{s.section_name ? ` - ${cleanSectionName(s.section_name, s.grade_level).toUpperCase()}` : ''}
                        </span>
                      )}
                    </td>
                    <td>
                      <span style={{ fontSize: '13px' }}>
                        {s.gender || '—'}
                      </span>
                    </td>
                    <td>{s.age ?? '—'}</td>
                    <td>{s.guardian_name ?? 'N/A'}</td>
                    <td>{s.contact_number ?? 'N/A'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button className="btn btn-secondary btn-sm" style={{ padding: '5px 8px' }} onClick={() => openView(s)} title="View"><IcoView /></button>
                        {!isHistoricalYear && canTeacherEditStudent({ assignmentScope, student: s }) && (
                          <button className="btn btn-secondary btn-sm" style={{ padding: '5px 8px' }} onClick={() => openEdit(s)} title="Update Contact & Photo"><IcoEdit /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!loading && !loadError && totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderTop: '1px solid #e2e8f0', fontSize: '13px' }}>
              <span style={{ color: '#64748b' }}>
                Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredStudents.length)} of {filteredStudents.length}
              </span>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span style={{ fontWeight: '600' }}>Page {safePage} of {totalPages}</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* View Modal */}
      {activeViewStudent && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setViewStudent(null); }}>
          <div className="modal-content" style={{ maxWidth: '560px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoStudents /> Student Details</h3>
              <button className="modal-close" onClick={() => setViewStudent(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              {/* Photo Header */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                padding: '12px 16px',
                backgroundColor: '#fff8f6',
                border: '1px solid #f2dede',
                borderRadius: '8px',
                marginBottom: '16px',
              }}>
                <div style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '8px',
                  border: '2px solid #8B0000',
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#fff',
                  flexShrink: 0,
                }}>
                  {activeViewStudent.photo_url ? (
                    <img src={activeViewStudent.photo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', color: '#8B0000', fontSize: '10px' }}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
                      </svg>
                      <span>No Photo</span>
                    </div>
                  )}
                </div>
                <div>
                  <h4 style={{ margin: '0 0 4px 0', color: '#8B0000', fontSize: '16px' }}>
                    {activeViewStudent.first_name} {activeViewStudent.middle_name ? activeViewStudent.middle_name + ' ' : ''}{activeViewStudent.last_name}
                  </h4>
                  <div style={{ fontSize: '12px', color: '#555' }}>
                    <strong>DepEd LRN:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{activeViewStudent.lrn_id || 'Not assigned'}</span>
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 24px', fontSize: '14px' }}>
                {[
                  ['DepEd LRN', activeViewStudent.lrn_id || activeViewStudent.student_id || 'N/A'],
                  ['Full Name', `${activeViewStudent.first_name} ${activeViewStudent.middle_name ? activeViewStudent.middle_name + ' ' : ''}${activeViewStudent.last_name}`],
                  ['Grade Level', activeViewStudent.grade_level ? `Grade ${activeViewStudent.grade_level}` : '—'],
                  ['Section', cleanSectionName(activeViewStudent.section_name, activeViewStudent.grade_level)],
                  ['Gender', activeViewStudent.gender],
                  ['Age', activeViewStudent.age],
                  ['Birthdate', activeViewStudent.birthdate],
                  ['Contact', activeViewStudent.contact_number],
                  ['Email', activeViewStudent.email],
                  ['Guardian', activeViewStudent.guardian_name],
                  ['Guardian Contact', activeViewStudent.guardian_contact],
                  ['Status', activeViewStudent.status],
                ].map(([label, val]) => (
                  <div key={label}>
                    <span style={{ color: '#8B0000', fontWeight: '600' }}>{label}: </span>
                    <span>{val ?? '—'}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setViewStudent(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {modalOpen && activeEditStudent && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setModalOpen(false); }}>
          <div className="modal-content" style={{ maxWidth: '680px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoEdit /> Edit Student</h3>
              <button className="modal-close" onClick={() => setModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSave}>
              <div className="modal-body">
                {formError && <p style={{ color: '#dc3545', fontSize: '14px', marginBottom: '12px' }}>{formError}</p>}

                {/* Photo Upload Section */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '16px',
                  padding: '12px 16px',
                  backgroundColor: '#fff8f6',
                  border: '1px solid #f2dede',
                  borderRadius: '8px',
                  marginBottom: '16px',
                }}>
                  <div style={{
                    width: '70px',
                    height: '70px',
                    borderRadius: '8px',
                    border: '2px solid #8B0000',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#fff',
                    flexShrink: 0,
                  }}>
                    {form.photo_url ? (
                      <img src={form.photo_url} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', color: '#8B0000', fontSize: '10px' }}>
                        <svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
                        </svg>
                        <span>No Photo</span>
                      </div>
                    )}
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#8B0000', marginBottom: '2px' }}>
                      Student ID Picture (Portrait)
                    </label>
                    <div style={{ fontSize: '12px', color: '#666', marginBottom: '6px' }}>
                      Upload student 2x2 portrait photo.
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                        Upload Photo
                        <input type="file" accept="image/*" onChange={handlePhotoUpload} style={{ display: 'none' }} />
                      </label>
                      {form.photo_url && (
                        <button type="button" className="btn btn-sm" style={{ background: '#dc3545', color: '#fff', border: 'none' }} onClick={() => setForm(f => ({ ...f, photo_url: '' }))}>
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '8px 12px', borderRadius: '6px', marginBottom: '14px', fontSize: '12px' }}>
                  <strong>Note:</strong> Enrollment, Grade Level, and Section changes are managed by the Registrar/Admin in Enrollment &amp; Student Records. Teachers may update student portrait photos and parent/guardian contact info here.
                </div>

                <div className="form-grid">
                  {[
                    ['DepEd LRN (Read-Only)', 'lrn_id', 'text', '', true],
                    ['First Name (Read-Only)', 'first_name', 'text', '', true],
                    ['Last Name (Read-Only)', 'last_name', 'text', '', true],
                    ['Age', 'age', 'number', 'Age', false],
                    ['Birthdate', 'birthdate', 'date', '', false],
                    ['Contact Number', 'contact_number', 'text', 'Contact', false],
                    ['Guardian Name', 'guardian_name', 'text', 'Guardian full name', false],
                    ['Guardian Contact', 'guardian_contact', 'text', 'Guardian contact', false],
                  ].map(([label, field, type, placeholder, locked]) => (
                    <div className="form-group" key={field}>
                      <label>{label}</label>
                      <input
                        type={type}
                        value={form[field]}
                        placeholder={placeholder}
                        disabled={locked}
                        onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))}
                      />
                    </div>
                  ))}
                  <div className="form-group">
                    <label>Grade &amp; Section (Read-Only)</label>
                    <input
                      value={`${form.grade_level ? `Grade ${form.grade_level}` : '—'}${form.section_name ? ` - ${cleanSectionName(form.section_name, form.grade_level)}` : ''}`}
                      disabled
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save Contact Info'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
