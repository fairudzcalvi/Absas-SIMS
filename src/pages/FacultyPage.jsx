import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import CreateLoginModal from '../components/CreateLoginModal';
import { normalizeEmail } from '../utils/email';
import { getNextFacultyId, findFacultyByFacultyId, isFacultyIdViolation, duplicateFacultyIdMessage } from '../utils/facultyId';
import { isFacultyAssignedInSy } from '../utils/teacherRoster';
import {
  fetchSubjectRegistry,
  filterSubjectsForSy,
  formatFacultySubjectLabel,
  isFacultySubjectEntrySelected,
  sortSubjectsByNameAndGrade,
} from '../utils/subjectSyRegistry';
import { getSchoolYearStartYear } from '../utils/formatters';

function IcoKey() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 2l-2 2m-1.5 1.5L14 9l-1.5-1.5-1.5 1.5 1.5 1.5-3 3a5.5 5.5 0 1 1-2-2l3-3 1.5 1.5 1.5-1.5L12 7l3.5-3.5z"/>
    </svg>
  );
}

function IcoCalendar() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

/* ── Icons ─────────────────────────────────────────────── */
function IcoFaculty() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
function IcoPrincipal() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2L2 7l10 5 10-5-10-5z" />
      <path d="M2 17l10 5 10-5" />
      <path d="M2 12l10 5 10-5" />
    </svg>
  );
}
function IcoDeptHead() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  );
}
function IcoAdviser() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
      <polyline points="16 11 18 13 22 9" />
    </svg>
  );
}
function IcoArchive() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="21 8 21 21 3 21 3 8" />
      <rect x="1" y="3" width="22" height="5" />
      <line x1="10" y1="12" x2="14" y2="12" />
    </svg>
  );
}
function IcoRestore() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 .49-4" />
    </svg>
  );
}
function IcoAdd() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="19" y1="8" x2="19" y2="14" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  );
}
function IcoExport() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}
function IcoEdit() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}
function IcoTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}
function IcoView() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
function IcoClose() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

/* ── Constants ─────────────────────────────────────────── */
const DEPARTMENTS = [
  'Elementary Department',
  'Junior High School',
  'Senior High School',
  'Administrative & Support Staff',
];

const POSITIONS = [
  'Principal / School Head',
  'Department Head',
  'Academic Coordinator / Coverage Lead',
  'Section Adviser',
  'Subject Teacher',
  'Subject Teacher (Coverage Authorized)',
  'Registrar / Academic Head',
  'Finance / Cashier Officer',
  'Guidance Counselor',
];

const ROLES = ['Teacher', 'Adviser', 'Both', 'Administrator'];

const GRADE_LEVELS = [
  { value: 1,  label: 'Grade 1 (Elementary)' },
  { value: 2,  label: 'Grade 2 (Elementary)' },
  { value: 3,  label: 'Grade 3 (Elementary)' },
  { value: 4,  label: 'Grade 4 (Elementary)' },
  { value: 5,  label: 'Grade 5 (Elementary)' },
  { value: 6,  label: 'Grade 6 (Elementary)' },
  { value: 7,  label: 'Grade 7 (Junior High)' },
  { value: 8,  label: 'Grade 8 (Junior High)' },
  { value: 9,  label: 'Grade 9 (Junior High)' },
  { value: 10, label: 'Grade 10 (Junior High)' },
  { value: 11, label: 'Grade 11 (Senior High)' },
  { value: 12, label: 'Grade 12 (Senior High)' },
];

const EMPTY_FORM = {
  faculty_id:          '',
  first_name:          '',
  last_name:           '',
  middle_name:         '',
  email:               '',
  contact_number:      '',
  birthdate:           '',
  address:             '',
  department:          'Junior High School',
  position:            'Subject Teacher',
  role:                'Teacher',
  coverage_authorized: false,
  adviser_grade_level: '',
  subjects_taught:     '',
  employment_status:   'Active',
  hire_date:           '',
  is_archived:         false,
};

/* ── Main Faculty Page ─────────────────────────────────── */
export default function FacultyPage() {
  const { supabase, selectedSchoolYear, activeSchoolYear, activeQuarter, selectedQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const activeSyYear = getSchoolYearStartYear(activeSchoolYear || currentSy);
  const navigate = useNavigate();

  const [faculty, setFaculty]               = useState([]);
  const [sections, setSections]             = useState([]);
  const [availableSubjects, setAvailableSubjects] = useState([]);
  const [loading, setLoading]               = useState(true);
  const [dbNotice, setDbNotice]             = useState('');

  // Filters
  const [deptFilter, setDeptFilter]         = useState('');
  const [positionFilter, setPositionFilter] = useState('');
  const [roleFilter, setRoleFilter]         = useState('');
  const [statusTab, setStatusTab]           = useState('active'); // 'active' | 'archived' | 'all'
  const [search, setSearch]                 = useState('');

  // Modals
  const [modalOpen, setModalOpen]         = useState(false);
  const [viewFaculty, setViewFaculty]     = useState(null);
  const [editItem, setEditItem]           = useState(null);
  const [form, setForm]                   = useState(EMPTY_FORM);
  const [customSubjectInput, setCustomSubjectInput] = useState('');
  const [customSubjectGrade, setCustomSubjectGrade] = useState('');
  const [showCustomInput, setShowCustomInput]       = useState(false);
  const [saving, setSaving]               = useState(false);
  const [formError, setFormError]         = useState('');
  const [facultyIdAuto, setFacultyIdAuto] = useState(true);
  const [deleteTarget, setDeleteTarget]   = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null); // { faculty, shouldArchive }
  const [loginTarget, setLoginTarget]     = useState(null); // { name, email, role, id, type }

  /* Fetch faculty, sections & subjects */
  const fetchData = useCallback(async () => {
    setLoading(true);
    setDbNotice('');

    try {
      // 1. Fetch Faculty
      const { data: facData, error: facErr } = await supabase
        .from('faculty')
        .select('*')
        .order('last_name', { ascending: true });

      if (facErr) {
        setDbNotice(facErr.message);
        setFaculty([]);
      }

      // 2. Fetch Sections for advisory class lookup (scoped by selected S.Y.)
      let secQuery = supabase
        .from('sections')
        .select('id, grade_level, section_name, adviser_id, room_number')
        .eq('status', 'Active');
      if (currentSy?.id) {
        secQuery = secQuery.eq('school_year_id', currentSy.id);
      }
      const { data: secData, error: secErr } = await secQuery;
      if (secErr) console.error('Error loading sections:', secErr);
      setSections(secData ?? []);

      // 2b. Fetch Schedules for historical faculty assignment resolution
      let sySchedules = [];
      if (currentSy?.id) {
        let schedQuery = supabase
          .from('schedules')
          .select('faculty_id, faculty_record_id, teacher, teacher_name');
        schedQuery = currentSy?.year_label
          ? schedQuery.or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`)
          : schedQuery.eq('school_year_id', currentSy.id);
        const { data: schedData } = await schedQuery;
        sySchedules = schedData ?? [];
      }

      // Apply historical S.Y. scoping after sections and schedules load
      if (!facErr) {
        let mappedFac = facData ?? [];
        if (isHistoricalYear && currentSy?.id) {
          const permanentExit = ['resigned', 'retired', 'terminated', 'transferred'];
          mappedFac = mappedFac
            .filter(f => isFacultyAssignedInSy(f, sySchedules, secData ?? []))
            .map(f => {
              const empLower = (f.employment_status || 'Active').toLowerCase();
              if (permanentExit.includes(empLower)) return f;
              return { ...f, is_archived: false, employment_status: 'Active' };
            });
        }
        setFaculty(mappedFac);
      }

      // 3. Fetch Subjects catalog for multi-select dropdown (scoped to selected S.Y.)
      const { data: subData, error: subErr } = await supabase
        .from('subjects')
        .select('subject_id, subject_name, subject_code, grade_level')
        .order('subject_name', { ascending: true });
      if (subErr) console.error('Error loading subjects:', subErr);
      const subReg = await fetchSubjectRegistry(supabase, subData ?? []);
      setAvailableSubjects(
        sortSubjectsByNameAndGrade(filterSubjectsForSy(subData ?? [], subReg, currentSy))
      );

    } catch (err) {
      setDbNotice(err.message);
    } finally {
      setLoading(false);
    }
  }, [supabase, currentSy, isHistoricalYear]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs only when deps change
    fetchData();
  }, [fetchData]);

  /* Stats calculation */
  const INACTIVE_FAC_STATUSES = ['archived', 'inactive', 'resigned', 'terminated', 'retired', 'transferred'];
  const isFacultyArchived = (f) =>
    Boolean(f.is_archived) || INACTIVE_FAC_STATUSES.includes((f.employment_status ?? 'Active').toLowerCase());

  const totalActive   = faculty.filter(f => !isFacultyArchived(f)).length;
  const principals    = faculty.filter(f => !isFacultyArchived(f) && (f.position ?? '').toLowerCase().includes('principal')).length;
  const deptHeads     = faculty.filter(f => !isFacultyArchived(f) && (f.position ?? '').toLowerCase().includes('head')).length;
  const advisers      = faculty.filter(f => !isFacultyArchived(f) && ((f.role ?? '').toLowerCase() === 'adviser' || (f.role ?? '').toLowerCase() === 'both' || (f.position ?? '').toLowerCase().includes('adviser'))).length;
  const archivedCount = faculty.filter(isFacultyArchived).length;

  /* Filtered Faculty List */
  const filteredFaculty = faculty.filter(f => {
    const isArch = isFacultyArchived(f);

    // Status Tab filter
    if (statusTab === 'active' && isArch) return false;
    if (statusTab === 'archived' && !isArch) return false;

    // Department filter
    if (deptFilter && f.department !== deptFilter) return false;

    // Position filter
    if (positionFilter && f.position !== positionFilter) return false;

    // Role / Authorization filter
    if (roleFilter === 'coverage') {
      if (!f.coverage_authorized) return false;
    } else if (roleFilter && (f.role || 'Teacher') !== roleFilter) {
      return false;
    }

    // Search query
    if (search) {
      const searchLower = search.toLowerCase();
      const fullName = `${f.first_name || ''} ${f.middle_name || ''} ${f.last_name || ''}`.toLowerCase();
      const facId = (f.faculty_id ?? '').toLowerCase();
      const email = (f.email ?? '').toLowerCase();
      const subjects = (f.subjects_taught ?? '').toLowerCase();

      if (!fullName.includes(searchLower) && !facId.includes(searchLower) && !email.includes(searchLower) && !subjects.includes(searchLower)) {
        return false;
      }
    }

    return true;
  });

  /* Open Add Modal */
  function openAdd() {
    if (isHistoricalYear) {
      alert(`Switch back to the Active School Year before adding faculty records.`);
      return;
    }
    setEditItem(null);
    setForm(EMPTY_FORM);
    setFacultyIdAuto(true);
    setCustomSubjectInput('');
    setCustomSubjectGrade('');
    setShowCustomInput(false);
    setFormError('');
    setModalOpen(true);
    getNextFacultyId(supabase, activeSyYear)
      .then(id => setForm(f => (f.faculty_id ? f : { ...f, faculty_id: id })))
      .catch(() => { /* ID will be generated on save instead */ });
  }

  /* Open Edit Modal */
  function openEdit(item) {
    if (isHistoricalYear) {
      alert(`Switch back to the Active School Year before editing ${item.first_name} ${item.last_name}.`);
      return;
    }
    if (isFacultyArchived(item)) {
      alert(`Archived faculty records are locked and cannot be edited. Restore ${item.first_name} ${item.last_name} first if changes are needed.`);
      return;
    }
    setEditItem(item);
    setFacultyIdAuto(false);
    setForm({
      faculty_id:          item.faculty_id          ?? '',
      first_name:          item.first_name          ?? '',
      last_name:           item.last_name           ?? '',
      middle_name:         item.middle_name         ?? '',
      email:               item.email               ?? '',
      contact_number:      item.contact_number      ?? '',
      birthdate:           item.birthdate           ?? '',
      address:             item.address             ?? '',
      department:          item.department          ?? 'Junior High School',
      position:            item.position            ?? 'Subject Teacher',
      role:                item.role                ?? 'Teacher',
      coverage_authorized: Boolean(
        item.coverage_authorized ||
        (item.position || '').toLowerCase().includes('coverage') ||
        (item.position || '').toLowerCase().includes('coordinator')
      ),
      adviser_grade_level: item.adviser_grade_level ?? '',
      subjects_taught:     item.subjects_taught     ?? '',
      employment_status:   item.employment_status   ?? 'Active',
      hire_date:           item.hire_date           ?? '',
      is_archived:         item.is_archived         ?? false,
    });
    setCustomSubjectInput('');
    setCustomSubjectGrade('');
    setShowCustomInput(false);
    setFormError('');
    setModalOpen(true);
  }

  /* Subject multi-select helpers */
  function getSubjectList() {
    if (!form.subjects_taught) return [];
    return form.subjects_taught.split(',').map(s => s.trim()).filter(Boolean);
  }

  function handleAddSubject(subjectLabel) {
    const clean = String(subjectLabel ?? '').trim();
    if (!clean) return;
    const current = getSubjectList();
    if (!current.some(s => s.toLowerCase() === clean.toLowerCase())) {
      const updated = [...current, clean];
      setForm(f => ({ ...f, subjects_taught: updated.join(', ') }));
    }
  }

  function handleRemoveSubject(subjectName) {
    const current = getSubjectList();
    const updated = current.filter(s => s !== subjectName);
    setForm(f => ({ ...f, subjects_taught: updated.join(', ') }));
  }

  function submitCustomSubject() {
    if (!customSubjectInput.trim()) return;
    handleAddSubject(formatFacultySubjectLabel(customSubjectInput.trim(), customSubjectGrade));
    setCustomSubjectInput('');
    setCustomSubjectGrade('');
    setShowCustomInput(false);
  }

  /* Handle Save / Update Faculty */
  async function handleSave(e) {
    e.preventDefault();
    if (isHistoricalYear) {
      setFormError(`Cannot modify faculty records while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    if (editItem && isFacultyArchived(editItem)) {
      setFormError('Archived faculty records cannot be edited. Restore the faculty record first.');
      return;
    }
    if (!form.first_name || !form.last_name || !form.position) {
      setFormError('First name, last name, and faculty position are required.');
      return;
    }

    setSaving(true);
    setFormError('');

    // Resolve Faculty ID: auto-generate if blank; reject manual duplicates clearly
    let facultyIdFinal = (form.faculty_id || '').trim();
    const autoId = !editItem && facultyIdAuto;
    try {
      if (!facultyIdFinal) facultyIdFinal = await getNextFacultyId(supabase, activeSyYear);
      const clash = await findFacultyByFacultyId(supabase, facultyIdFinal, editItem?.faculty_record_id);
      if (clash) {
        if (autoId) {
          facultyIdFinal = await getNextFacultyId(supabase, activeSyYear);
        } else {
          setFormError(duplicateFacultyIdMessage(facultyIdFinal, clash));
          setSaving(false);
          return;
        }
      }
    } catch (idErr) {
      setFormError(idErr.message || 'Could not verify the Faculty ID.');
      setSaving(false);
      return;
    }

    const trimmedEmail = (form.email || '').trim();
    if (!trimmedEmail) {
      setFormError('Official Email Address is required.');
      setSaving(false);
      return;
    }
    const finalEmail = normalizeEmail(trimmedEmail);
    const emailDup = faculty.find(
      f =>
        f.faculty_record_id !== editItem?.faculty_record_id &&
        normalizeEmail(f.email || '') === finalEmail
    );
    if (emailDup) {
      setFormError(`Email "${finalEmail}" is already assigned to ${emailDup.first_name} ${emailDup.last_name}.`);
      setSaving(false);
      return;
    }

    const willBeArchived = form.employment_status === 'Archived';
    const payload = {
      faculty_id:          facultyIdFinal || null,
      first_name:          form.first_name.trim(),
      last_name:           form.last_name.trim(),
      middle_name:         form.middle_name         ? form.middle_name.trim() : null,
      email:               finalEmail,
      contact_number:      form.contact_number      || null,
      birthdate:           form.birthdate           || null,
      address:             form.address             || null,
      department:          form.department          || null,
      position:            form.position            || 'Subject Teacher',
      role:                form.role                || 'Teacher',
      coverage_authorized: Boolean(form.coverage_authorized),
      adviser_grade_level: form.adviser_grade_level ? Number(form.adviser_grade_level) : null,
      subjects_taught:     form.subjects_taught     || null,
      employment_status:   form.employment_status   || 'Active',
      hire_date:           form.hire_date           || null,
      is_archived:         willBeArchived,
    };

    async function executeSave(cleanPayload) {
      if (editItem) {
        return await supabase
          .from('faculty')
          .update(cleanPayload)
          .eq('faculty_record_id', editItem.faculty_record_id);
      } else {
        return await supabase.from('faculty').insert([cleanPayload]);
      }
    }

    try {
      let res = await executeSave(payload);

      // Another admin may have taken the ID between check and save: retry with the next free one
      for (let attempt = 0; res.error && isFacultyIdViolation(res.error) && attempt < 5; attempt++) {
        if (!autoId) throw new Error(duplicateFacultyIdMessage(facultyIdFinal, await findFacultyByFacultyId(supabase, facultyIdFinal, editItem?.faculty_record_id).catch(() => null)));
        facultyIdFinal = await getNextFacultyId(supabase, activeSyYear, attempt);
        payload.faculty_id = facultyIdFinal;
        res = await executeSave(payload);
      }

      // Resilient fallback if schema cache lacks optional columns or old check constraint is present
      if (res.error && res.error.message) {
        if (res.error.message.includes('faculty_adviser_grade_level_check')) {
          const fallback = { ...payload };
          fallback.adviser_grade_level = null;
          res = await executeSave(fallback);
        } else if (res.error.message.includes('faculty_department_check')) {
          const fallback = { ...payload };
          fallback.department = 'Junior High School';
          res = await executeSave(fallback);
        } else if (res.error.message.includes('faculty_employment_status_check')) {
          const fallback = { ...payload };
          fallback.employment_status = willBeArchived ? 'Archived' : 'Active';
          res = await executeSave(fallback);
        } else if (/schema cache|column/i.test(res.error.message)) {
          const fallback = { ...payload };
          for (let i = 0; i < 3 && res.error && /schema cache|column/i.test(res.error.message || ''); i++) {
            const msg = res.error.message || '';
            if (msg.includes('coverage_authorized')) {
              delete fallback.coverage_authorized;
              if (payload.coverage_authorized && !String(fallback.position || '').toLowerCase().includes('coverage')) {
                fallback.position = `${fallback.position || 'Subject Teacher'} (Coverage Authorized)`;
              }
            } else if (msg.includes('is_archived')) {
              delete fallback.is_archived;
            } else {
              delete fallback.coverage_authorized;
              delete fallback.is_archived;
            }
            res = await executeSave(fallback);
          }
        }
      }

      if (res.error) throw res.error;

      // Cascade email & full-name changes to existing schedules & clear advisory assignments if archived
      const updatedFullName = `${form.first_name.trim()} ${form.last_name.trim()}`.trim();
      const oldEmail = editItem?.email ? normalizeEmail(editItem.email) : '';
      const oldFullName = editItem ? `${editItem.first_name || ''} ${editItem.last_name || ''}`.trim() : '';
      if (editItem && (oldEmail !== finalEmail || oldFullName !== updatedFullName)) {
        const schedUpdates = { teacher: finalEmail, teacher_name: updatedFullName };
        if (editItem.faculty_record_id) {
          await supabase.from('schedules').update(schedUpdates).eq('faculty_id', editItem.faculty_record_id);
          await supabase.from('schedules').update(schedUpdates).eq('faculty_record_id', editItem.faculty_record_id);
        }
        if (oldEmail) {
          await supabase.from('schedules').update(schedUpdates).ilike('teacher', oldEmail);
        }
      }
      if (editItem && willBeArchived) {
        let advClear = supabase.from('sections').update({ adviser_id: null }).eq('adviser_id', editItem.faculty_record_id);
        if (currentSy?.id) advClear = advClear.eq('school_year_id', currentSy.id);
        const { error: advErr } = await advClear;
        if (advErr) throw advErr;
      }

      setModalOpen(false);
      fetchData();
    } catch (err) {
      setFormError(err.message || 'Error saving faculty record.');
    } finally {
      setSaving(false);
    }
  }

  /* Open Archive / Restore Modal */
  function openArchiveModal(fac, shouldArchive) {
    if (isHistoricalYear) {
      alert('Switch back to the Active School Year before changing faculty archive status.');
      return;
    }
    setArchiveTarget({ faculty: fac, shouldArchive });
  }

  async function confirmArchive() {
    if (!archiveTarget) return;
    const { faculty: fac, shouldArchive } = archiveTarget;
    try {
      const { error } = await supabase
        .from('faculty')
        .update({
          is_archived: shouldArchive,
          employment_status: shouldArchive ? 'Archived' : 'Active',
        })
        .eq('faculty_record_id', fac.faculty_record_id);
      if (error) throw error;

      if (shouldArchive) {
        let advClear = supabase.from('sections').update({ adviser_id: null }).eq('adviser_id', fac.faculty_record_id);
        if (currentSy?.id) advClear = advClear.eq('school_year_id', currentSy.id);
        await advClear;
      }
      setArchiveTarget(null);
      fetchData();
    } catch (err) {
      console.error('Error archiving faculty:', err);
      alert(err?.message || 'Failed to update faculty archive status.');
    }
  }

  /* Permanent Delete */
  async function handleDelete() {
    if (!deleteTarget) return;
    if (isHistoricalYear) {
      alert('Switch back to the Active School Year before deleting faculty records.');
      return;
    }
    if (isFacultyArchived(deleteTarget)) {
      alert('Archived faculty records cannot be deleted.');
      setDeleteTarget(null);
      return;
    }
    const { error: advErr } = await supabase
      .from('sections')
      .update({ adviser_id: null })
      .eq('adviser_id', deleteTarget.faculty_record_id);
    if (advErr) {
      alert(`Failed to unassign advisory section: ${advErr.message}`);
      return;
    }
    await supabase
      .from('schedules')
      .update({ faculty_id: null, teacher: null, teacher_name: null })
      .eq('faculty_id', deleteTarget.faculty_record_id);
    if (deleteTarget.email) {
      await supabase
        .from('schedules')
        .update({ faculty_id: null, teacher: null, teacher_name: null })
        .ilike('teacher', normalizeEmail(deleteTarget.email));
    }
    const { error } = await supabase.from('faculty').delete().eq('faculty_record_id', deleteTarget.faculty_record_id);
    if (error) {
      alert(`Failed to delete faculty record: ${error.message}`);
      return;
    }
    setDeleteTarget(null);
    fetchData();
  }

  /* Export CSV */
  function exportCSV() {
    const headers = ['Faculty ID', 'Full Name', 'Position', 'Department', 'Role', 'Adviser Grade', 'Subjects', 'Email', 'Contact', 'Status'];
    const rows = filteredFaculty.map(f => [
      f.faculty_id ?? f.faculty_record_id,
      `${f.first_name} ${f.middle_name ? f.middle_name + ' ' : ''}${f.last_name}`,
      f.position ?? 'Subject Teacher',
      f.department ?? 'Junior High School',
      f.role ?? 'Teacher',
      f.adviser_grade_level ? `Grade ${f.adviser_grade_level}` : '—',
      f.subjects_taught ?? '—',
      f.email ?? '—',
      f.contact_number ?? '—',
      f.employment_status ?? 'Active',
    ]);
    const csv = [headers, ...rows].map(r => r.map(v => `"${v ?? ''}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `faculty_roster_${statusTab}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      {/* Top Header */}
      <div className="top-header">
        <h1><IcoFaculty /> Faculty &amp; Staff Directory</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            background: '#8B0000',
            color: '#FFD700',
            padding: '5px 12px',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: '600',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            boxShadow: '0 2px 6px rgba(139,0,0,0.15)',
          }}>
            <span>{currentSy?.year_label ? `S.Y. ${currentSy.year_label}` : activeSchoolYear?.year_label ? `S.Y. ${activeSchoolYear.year_label}` : 'S.Y. 2025-2026'}</span>
            {!isHistoricalYear && (selectedQuarter || activeQuarter) && (
              <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                {(selectedQuarter || activeQuarter).quarter_name}
              </span>
            )}
            {isHistoricalYear && (
              <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                Archived
              </span>
            )}
          </div>
          <span className="date-time">{new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}</span>
        </div>
      </div>

      <div className="content-area">
        {/* Database Warning */}
        {dbNotice && (
          <div style={{ background: '#fff3cd', border: '1px solid #ffeeba', color: '#856404', padding: '12px 16px', borderRadius: '8px', marginBottom: '16px' }}>
            <strong>Notice:</strong> {dbNotice}
          </div>
        )}

        {/* Stat Cards */}
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon"><IcoFaculty /></div>
            <div className="stat-info">
              <div className="stat-number">{totalActive}</div>
              <div className="stat-label">Active Faculty &amp; Staff</div>
            </div>
          </div>
          <div className="stat-card" style={{ borderLeftColor: '#8B0000' }}>
            <div className="stat-icon" style={{ background: 'linear-gradient(135deg, #a71d2a, #6d0000)', color: '#ffffff' }}>
              <IcoPrincipal />
            </div>
            <div className="stat-info">
              <div className="stat-number" style={{ color: '#8B0000' }}>{principals}</div>
              <div className="stat-label">School Heads &amp; Principals</div>
            </div>
          </div>
          <div className="stat-card blue">
            <div className="stat-icon"><IcoDeptHead /></div>
            <div className="stat-info">
              <div className="stat-number">{deptHeads}</div>
              <div className="stat-label">Department Heads</div>
            </div>
          </div>
          <div className="stat-card gold">
            <div className="stat-icon"><IcoAdviser /></div>
            <div className="stat-info">
              <div className="stat-number">{advisers}</div>
              <div className="stat-label">Class Advisers</div>
            </div>
          </div>
        </div>

        {/* Filters & Actions Card */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
            {/* Status View Switcher */}
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                className={`btn btn-sm ${statusTab === 'active' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusTab('active')}
              >
                Active Faculty ({totalActive})
              </button>
              <button
                className={`btn btn-sm ${statusTab === 'archived' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusTab('archived')}
              >
                <IcoArchive /> Archived &amp; Retired ({archivedCount})
              </button>
              <button
                className={`btn btn-sm ${statusTab === 'all' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusTab('all')}
              >
                All Records ({faculty.length})
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <button className="btn btn-secondary btn-sm" onClick={exportCSV}>
                <IcoExport /> Export CSV
              </button>
              <button className="btn btn-primary btn-sm" disabled={isHistoricalYear} onClick={openAdd}>
                <IcoAdd /> Register Faculty Member
              </button>
            </div>
          </div>

          <div className="form-grid" style={{ alignItems: 'flex-end', marginTop: '14px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Department</label>
              <select className="filter-select" style={{ width: '100%' }} value={deptFilter} onChange={e => setDeptFilter(e.target.value)}>
                <option value="">All Departments</option>
                {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Position</label>
              <select className="filter-select" style={{ width: '100%' }} value={positionFilter} onChange={e => setPositionFilter(e.target.value)}>
                <option value="">All Positions</option>
                {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Role / Authorization</label>
              <select className="filter-select" style={{ width: '100%' }} value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
                <option value="">All Roles</option>
                <option value="Teacher">Teacher</option>
                <option value="Adviser">Adviser</option>
                <option value="Both">Both (Teacher &amp; Adviser)</option>
                <option value="Administrator">Administrator</option>
                <option value="coverage">Coverage Authorized</option>
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Search Directory</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className="search-input"
                  style={{ width: '100%', paddingRight: search ? '32px' : '10px' }}
                  placeholder="Name, Faculty ID, Email, Subjects..."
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
            {(deptFilter || positionFilter || roleFilter || search.trim()) && (
              <div className="form-group" style={{ marginBottom: 0, display: 'flex', alignItems: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ height: '38px' }}
                  onClick={() => {
                    setDeptFilter('');
                    setPositionFilter('');
                    setRoleFilter('');
                    setSearch('');
                  }}
                >
                  Clear Filters
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Faculty Table */}
        <div className="card">
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Faculty ID</th>
                  <th>Faculty Name</th>
                  <th>Position &amp; Role</th>
                  <th>Department</th>
                  <th>Advisory / Teaching</th>
                  <th>Contact</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={8} className="empty-message">Loading faculty directory...</td></tr>
                ) : filteredFaculty.length === 0 ? (
                  <tr><td colSpan={8} className="empty-message">No faculty members found matching the filters.</td></tr>
                ) : (
                  filteredFaculty.map(f => {
                    const isArch = isFacultyArchived(f);
                    const isPrincipal = (f.position ?? '').toLowerCase().includes('principal');
                    const isDeptHead = (f.position ?? '').toLowerCase().includes('head');
                    const isCoverageAuth = Boolean(f.coverage_authorized) || (f.position ?? '').toLowerCase().includes('coverage') || (f.position ?? '').toLowerCase().includes('coordinator') || (f.role ?? '').toLowerCase() === 'administrator';

                    // Find assigned section(s)
                    const advisedSection = sections.find(s =>
                      String(s.adviser_id ?? '') === String(f.faculty_record_id) ||
                      (f.faculty_id && String(s.adviser_id ?? '').toLowerCase() === String(f.faculty_id).toLowerCase())
                    );

                    return (
                      <tr key={f.faculty_record_id} style={{ opacity: isArch ? 0.75 : 1 }}>
                        <td style={{ fontWeight: '700', color: '#8B0000' }}>{f.faculty_id ?? '—'}</td>
                        <td style={{ fontWeight: '600' }}>
                          {f.first_name} {f.middle_name ? f.middle_name[0] + '. ' : ''}{f.last_name}
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                            <span style={isPrincipal ? styles.badgePrincipal : isDeptHead ? styles.badgeDeptHead : styles.badgePosition}>
                              {f.position || 'Subject Teacher'}
                            </span>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <span style={{ fontSize: '11px', color: '#666' }}>Role: {f.role || 'Teacher'}</span>
                              {isCoverageAuth && (
                                <span style={{
                                  fontSize: '10px',
                                  fontWeight: '700',
                                  color: '#15803d',
                                  background: '#dcfce7',
                                  border: '1px solid #bbf7d0',
                                  padding: '1px 5px',
                                  borderRadius: '4px',
                                }}>
                                  Coverage Authorized
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          <span style={{ fontSize: '12px', color: '#444' }}>{f.department || '—'}</span>
                        </td>
                        <td>
                          {advisedSection ? (
                            <span style={styles.badgeAdviser}>
                              Adviser: Gr {advisedSection.grade_level} - {advisedSection.section_name}
                            </span>
                          ) : f.adviser_grade_level ? (
                            <span style={styles.badgeAdviser}>Adviser: Grade {f.adviser_grade_level}</span>
                          ) : f.subjects_taught ? (
                            <span style={{ fontSize: '12px', color: '#333' }}>{f.subjects_taught}</span>
                          ) : (
                            <span style={{ color: '#aaa', fontSize: '12px' }}>—</span>
                          )}
                        </td>
                        <td>
                          <div style={{ fontSize: '12px' }}>
                            <div>{f.contact_number || '—'}</div>
                            <div style={{ color: '#777', fontSize: '11px' }}>{f.email || ''}</div>
                          </div>
                        </td>
                        <td><StatusBadge status={f.employment_status} isArchived={isArch} /></td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button className="btn btn-secondary btn-sm" onClick={() => setViewFaculty(f)} title="View Profile">
                              <IcoView />
                            </button>
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => navigate(`/dashboard/schedules?teacher=${encodeURIComponent(f.email || f.faculty_id || '')}`)}
                              title="View Teaching Schedule"
                            >
                              <IcoCalendar />
                            </button>
                            {!isHistoricalYear && !isArch && (
                              <button className="btn btn-secondary btn-sm" onClick={() => openEdit(f)} title="Edit Record">
                                <IcoEdit />
                              </button>
                            )}
                            {!isHistoricalYear && (
                              <button
                                className="btn btn-secondary btn-sm"
                                disabled={isArch}
                                style={isArch ? { opacity: 0.45, cursor: 'not-allowed' } : {}}
                                onClick={() => setLoginTarget({
                                  name: `${f.first_name} ${f.last_name}`,
                                  email: f.email,
                                  role: f.role || 'Teacher',
                                  id: f.faculty_record_id,
                                  type: 'faculty',
                                })}
                                title={isArch ? 'Restore active faculty before creating portal login' : 'Create Portal Login'}
                              >
                                <IcoKey />
                              </button>
                            )}
                            {!isHistoricalYear && (isArch ? (
                              <button className="btn btn-secondary btn-sm" onClick={() => openArchiveModal(f, false)} title="Restore Faculty">
                                <IcoRestore />
                              </button>
                            ) : (
                              <button className="btn btn-secondary btn-sm" onClick={() => openArchiveModal(f, true)} title="Archive Record">
                                <IcoArchive />
                              </button>
                            ))}
                            {!isHistoricalYear && !isArch && statusTab !== 'archived' && (
                              <button className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(f)} title="Delete Record">
                                <IcoTrash />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>

      {/* ── View Profile Modal ── */}
      {viewFaculty && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setViewFaculty(null); }}>
          <div className="modal-content" style={{ maxWidth: '650px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoFaculty /> Faculty Profile: {viewFaculty.first_name} {viewFaculty.last_name}
              </h3>
              <button className="modal-close" onClick={() => setViewFaculty(null)}><IcoClose /></button>
            </div>
            <div className="modal-body" style={{ fontSize: '14px', lineHeight: '1.7' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 20px', paddingBottom: '16px', borderBottom: '1px solid #eee' }}>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Faculty ID:</span> {viewFaculty.faculty_id || 'Not assigned'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Position:</span> {viewFaculty.position || 'Subject Teacher'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Department:</span> {viewFaculty.department || '—'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Academic Role:</span> {viewFaculty.role || 'Teacher'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Advisory Grade:</span> {viewFaculty.adviser_grade_level ? `Grade ${viewFaculty.adviser_grade_level}` : 'None'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Employment Status:</span> {viewFaculty.employment_status || 'Active'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Date of Employment:</span> {viewFaculty.hire_date || '—'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Subjects Handled:</span> {viewFaculty.subjects_taught || '—'}</div>
              </div>

              <h4 style={{ margin: '14px 0 8px 0', color: '#8B0000' }}>Personal &amp; Contact Details</h4>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 20px' }}>
                <div><span style={{ fontWeight: '600' }}>Email Address:</span> {viewFaculty.email || '—'}</div>
                <div><span style={{ fontWeight: '600' }}>Mobile Contact:</span> {viewFaculty.contact_number || '—'}</div>
                <div><span style={{ fontWeight: '600' }}>Birthdate:</span> {viewFaculty.birthdate || '—'}</div>
                <div style={{ gridColumn: '1 / -1' }}><span style={{ fontWeight: '600' }}>Home Address:</span> {viewFaculty.address || '—'}</div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setViewFaculty(null)}>Close</button>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  const target = viewFaculty;
                  setViewFaculty(null);
                  navigate(`/dashboard/schedules?teacher=${encodeURIComponent(target.email || target.faculty_id || '')}`);
                }}
              >
                <IcoCalendar /> View Schedules
              </button>
              {!isHistoricalYear && !(viewFaculty.is_archived || ['archived', 'inactive', 'resigned', 'terminated', 'retired', 'transferred'].includes((viewFaculty.employment_status || '').toLowerCase())) && (
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    const target = viewFaculty;
                    setLoginTarget({
                      name: `${target.first_name} ${target.last_name}`,
                      email: target.email,
                      role: target.role || 'Teacher',
                      id: target.faculty_record_id,
                      type: 'faculty',
                    });
                  }}
                >
                  <IcoKey /> Create Portal Login
                </button>
              )}
              {!isHistoricalYear && !isFacultyArchived(viewFaculty) && (
                <button className="btn btn-primary" onClick={() => { const target = viewFaculty; setViewFaculty(null); openEdit(target); }}>
                  <IcoEdit /> Edit Profile
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Add / Edit Faculty Modal ── */}
      {modalOpen && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setModalOpen(false); }}>
          <div className="modal-content" style={{ maxWidth: '720px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoAdd /> {editItem ? 'Edit Faculty Member' : 'Register Faculty Member (First-Timer)'}
              </h3>
              <button className="modal-close" onClick={() => setModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSave}>
              <div className="modal-body">
                {formError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px 14px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {formError}
                  </div>
                )}

                {/* Section 1: Identification */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    1. Faculty Identification
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Faculty ID (Permanent) *</label>
                      <input
                        value={form.faculty_id}
                        onChange={e => { setFormError(''); setFacultyIdAuto(false); setForm(f => ({ ...f, faculty_id: e.target.value })); }}
                        placeholder={`Auto-generated (e.g. FAC-${activeSyYear}-001)`}
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label>Hire / Appointment Date</label>
                      <input type="date" value={form.hire_date} onChange={e => setForm(f => ({ ...f, hire_date: e.target.value }))} />
                    </div>
                  </div>
                </div>

                {/* Section 2: Personal Information */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    2. Personal Demographics
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>First Name *</label>
                      <input value={form.first_name} onChange={e => setForm(f => ({ ...f, first_name: e.target.value }))} required />
                    </div>
                    <div className="form-group">
                      <label>Middle Name</label>
                      <input value={form.middle_name} onChange={e => setForm(f => ({ ...f, middle_name: e.target.value }))} />
                    </div>
                    <div className="form-group">
                      <label>Last Name *</label>
                      <input value={form.last_name} onChange={e => setForm(f => ({ ...f, last_name: e.target.value }))} required />
                    </div>
                    <div className="form-group">
                      <label>Birthdate</label>
                      <input type="date" value={form.birthdate} onChange={e => setForm(f => ({ ...f, birthdate: e.target.value }))} />
                    </div>
                    <div className="form-group">
                      <label>Email Address *</label>
                      <input
                        type="email"
                        value={form.email}
                        onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                        placeholder="e.g. maria.santos@absas.edu"
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label>Mobile Contact Number</label>
                      <input value={form.contact_number} onChange={e => setForm(f => ({ ...f, contact_number: e.target.value }))} placeholder="09XX-XXX-XXXX" />
                    </div>
                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <label>Residential Address</label>
                      <input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Barangay, Municipality, Province" />
                    </div>
                  </div>
                </div>

                {/* Section 3: Academic Position & Department Hierarchy */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    3. Academic Position &amp; Department Hierarchy
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Faculty Position *</label>
                      <select value={form.position} onChange={e => setForm(f => ({ ...f, position: e.target.value }))} required>
                        {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Department Assigned *</label>
                      <select value={form.department} onChange={e => setForm(f => ({ ...f, department: e.target.value }))} required>
                        {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Role Designation *</label>
                      <select value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))} required>
                        {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Advisory Grade Level (If Adviser)</label>
                      <select value={form.adviser_grade_level} onChange={e => setForm(f => ({ ...f, adviser_grade_level: e.target.value }))}>
                        <option value="">No Advisory Class</option>
                        {GRADE_LEVELS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
                      </select>
                    </div>

                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <div style={{
                        background: '#f8fafc',
                        border: '1px solid #cbd5e1',
                        borderRadius: '8px',
                        padding: '12px 14px',
                      }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: form.role === 'Administrator' ? 'not-allowed' : 'pointer', margin: 0, fontWeight: '600', color: '#1e293b' }}>
                          <input
                            type="checkbox"
                            checked={Boolean(form.coverage_authorized || form.role === 'Administrator')}
                            disabled={form.role === 'Administrator'}
                            onChange={e => setForm(f => ({ ...f, coverage_authorized: e.target.checked }))}
                            style={{ width: '16px', height: '16px' }}
                          />
                          <span>Authorize for Administrative Grade Editing &amp; Coverage Duties</span>
                        </label>
                        <p style={{ margin: '6px 0 0 24px', fontSize: '12px', color: '#64748b', lineHeight: '1.4' }}>
                          Explicitly authorizes this teacher to view and input grades for sections and subjects they are not normally assigned to, for substitute coverage or administrative oversight.
                        </p>
                      </div>
                    </div>
                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Subjects Taught (Multi-Select Dropdown)</span>
                        <span style={{ fontSize: '12px', color: '#666', fontWeight: 'normal' }}>
                          {getSubjectList().length} subject(s) assigned
                        </span>
                      </label>

                      {/* Active Subject Pills */}
                      {getSubjectList().length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px', background: '#f8f9fa', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e9ecef' }}>
                          {getSubjectList().map((sub, idx) => (
                            <span
                              key={idx}
                              style={{
                                background: '#8B0000',
                                color: '#FFD700',
                                padding: '4px 10px',
                                borderRadius: '20px',
                                fontSize: '12px',
                                fontWeight: '600',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 1px 3px rgba(139,0,0,0.2)',
                              }}
                            >
                              {sub}
                              <button
                                type="button"
                                onClick={() => handleRemoveSubject(sub)}
                                style={{
                                  background: 'rgba(255,255,255,0.25)',
                                  border: 'none',
                                  borderRadius: '50%',
                                  width: '16px',
                                  height: '16px',
                                  color: '#fff',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: '10px',
                                  lineHeight: 1,
                                  padding: 0,
                                }}
                                title={`Remove ${sub}`}
                              >
                                x
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Subject Picker Controls */}
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <select
                          style={{ flex: '1', minWidth: '220px' }}
                          value=""
                          onChange={e => {
                            if (e.target.value) handleAddSubject(e.target.value);
                          }}
                        >
                          <option value="">+ Choose a subject from catalog to add...</option>
                          {availableSubjects.map(sub => {
                            const entryLabel = formatFacultySubjectLabel(sub.subject_name, sub.grade_level);
                            const isSelected = isFacultySubjectEntrySelected(getSubjectList(), sub);
                            return (
                              <option key={sub.subject_id} value={entryLabel} disabled={isSelected}>
                                {isSelected ? '[Added] ' : ''}{sub.subject_name} {sub.subject_code ? `(${sub.subject_code})` : ''} {sub.grade_level ? `• Gr ${sub.grade_level}` : ''}
                              </option>
                            );
                          })}
                        </select>

                        {/* Custom Subject Adder */}
                        {!showCustomInput ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setShowCustomInput(true)}
                          >
                            + Type Custom Subject
                          </button>
                        ) : (
                          <div style={{ display: 'flex', gap: '6px', flex: '1', minWidth: '280px', flexWrap: 'wrap' }}>
                            <input
                              style={{ flex: '1', minWidth: '140px' }}
                              placeholder="Enter subject name..."
                              value={customSubjectInput}
                              onChange={e => setCustomSubjectInput(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  submitCustomSubject();
                                }
                              }}
                            />
                            <select
                              value={customSubjectGrade}
                              onChange={e => setCustomSubjectGrade(e.target.value)}
                              style={{ width: '120px' }}
                              aria-label="Grade level for custom subject"
                            >
                              <option value="">Any Grade</option>
                              {GRADE_LEVELS.map(g => (
                                <option key={g.value} value={g.value}>Grade {g.value}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={submitCustomSubject}
                            >
                              Add
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setCustomSubjectInput('');
                                setCustomSubjectGrade('');
                                setShowCustomInput(false);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section 4: Lifecycle & Employment Status */}
                <div style={{ marginBottom: '10px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    4. Employment Status &amp; Archiving
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Employment Status</label>
                      <select
                        value={form.employment_status}
                        onChange={e => setForm(f => ({
                          ...f,
                          employment_status: e.target.value,
                          is_archived: e.target.value === 'Archived',
                        }))}
                      >
                        <option value="Active">Active (Full-Time)</option>
                        <option value="Part-Time">Part-Time</option>
                        <option value="On Leave">On Leave</option>
                        <option value="Transferred">Transferred Out</option>
                        <option value="Retired">Retired</option>
                        <option value="Archived">Archived</option>
                      </select>
                    </div>
                  </div>
                </div>

              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving Record...' : editItem ? 'Save Changes' : 'Register Faculty Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Archive / Restore Confirm Modal ── */}
      {archiveTarget && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setArchiveTarget(null); }}>
          <div className="modal-content" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                {archiveTarget.shouldArchive ? (
                  <><IcoArchive /> Archive Faculty Member</>
                ) : (
                  <><IcoRestore /> Restore Faculty Member</>
                )}
              </h3>
              <button className="modal-close" onClick={() => setArchiveTarget(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '15px', color: '#222', lineHeight: '1.6' }}>
                Are you sure you want to {archiveTarget.shouldArchive ? 'archive' : 'restore'}{' '}
                <strong>{archiveTarget.faculty.first_name} {archiveTarget.faculty.last_name}</strong>?
              </p>
              <div style={{ fontSize: '13px', color: '#555', marginTop: '12px', background: '#f8f9fa', padding: '12px 14px', borderRadius: '8px', border: '1px solid #e9ecef', lineHeight: '1.5' }}>
                {archiveTarget.shouldArchive ? (
                  <>
                    <strong>Historical Preservation:</strong> Archiving removes the faculty member from active teaching rosters while <strong>permanently preserving</strong> past schedules, student grades they submitted, and class records.
                  </>
                ) : (
                  <>
                    <strong>Restoration:</strong> Restoring returns the faculty member back to active teaching assignments.
                  </>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setArchiveTarget(null)}>Cancel</button>
              <button
                className="btn btn-primary"
                onClick={confirmArchive}
              >
                {archiveTarget.shouldArchive ? 'Yes, Archive Faculty' : 'Yes, Restore Faculty'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Permanent Delete Confirm Modal ── */}
      {deleteTarget && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setDeleteTarget(null); }}>
          <div className="modal-content" style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoTrash /> Delete Faculty Record</h3>
              <button className="modal-close" onClick={() => setDeleteTarget(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '14px', color: '#444', lineHeight: '1.6' }}>
                Are you sure you want to permanently delete <strong>{deleteTarget.first_name} {deleteTarget.last_name}</strong>?
              </p>
              <p style={{ fontSize: '12px', color: '#dc3545', marginTop: '8px' }}>
                <em>Tip: If this teacher has retired or transferred, use the <strong>Archive</strong> button instead so historical student grades remain intact.</em>
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={handleDelete}>Delete Permanently</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Create Portal Login Modal ── */}
      {loginTarget && (
        <CreateLoginModal
          target={loginTarget}
          onClose={() => setLoginTarget(null)}
          onSuccess={() => {
            fetchData();
          }}
        />
      )}
    </>
  );
}

/* ── Status Badge Subcomponent ── */
function StatusBadge({ status, isArchived }) {
  if (isArchived) return <span style={styles.badgeArchived}>Archived</span>;

  const s = (status ?? 'active').toLowerCase();
  if (s === 'active' || s === 'full-time') return <span style={styles.badgeActive}>Active</span>;
  if (s === 'part-time') return <span style={styles.badgePartTime}>Part-Time</span>;
  if (s === 'on leave') return <span style={styles.badgeOnLeave}>On Leave</span>;
  if (s === 'retired') return <span style={styles.badgeRetired}>Retired</span>;
  if (s === 'transferred') return <span style={styles.badgeTransferred}>Transferred</span>;
  return <span style={styles.badgeInactive}>{status ?? 'Active'}</span>;
}

/* ── Inline Styles ── */
const styles = {
  badgePrincipal: {
    display: 'inline-block',
    background: '#8B0000',
    color: '#FFD700',
    padding: '2px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '700',
    width: 'fit-content',
  },
  badgeDeptHead: {
    display: 'inline-block',
    background: '#e8f0fe',
    color: '#1a73e8',
    padding: '2px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '700',
    width: 'fit-content',
  },
  badgePosition: {
    display: 'inline-block',
    background: '#f1f3f4',
    color: '#333',
    padding: '2px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '600',
    width: 'fit-content',
  },
  badgeAdviser: {
    display: 'inline-block',
    background: '#fef7e0',
    color: '#b06000',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeActive: {
    display: 'inline-block',
    background: '#e6f4ea',
    color: '#137333',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgePartTime: {
    display: 'inline-block',
    background: '#e8f0fe',
    color: '#1a73e8',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeOnLeave: {
    display: 'inline-block',
    background: '#fef7e0',
    color: '#b06000',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeRetired: {
    display: 'inline-block',
    background: '#e8eaed',
    color: '#3c4043',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeTransferred: {
    display: 'inline-block',
    background: '#fef7e0',
    color: '#b06000',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeInactive: {
    display: 'inline-block',
    background: '#f1f3f4',
    color: '#5f6368',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '500',
  },
  badgeArchived: {
    display: 'inline-block',
    background: '#f8d7da',
    color: '#721c24',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
};
