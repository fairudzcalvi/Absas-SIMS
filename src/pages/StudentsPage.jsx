import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { cleanSectionName, formatGradeSection } from '../utils/formatters';
import CreateLoginModal from '../components/CreateLoginModal';
import { normalizeEmailOrNull } from '../utils/email';
import { isStudentIdViolation, isLrnViolation } from '../utils/studentId';
import { calculateStackedDiscount, resolveAutoSiblingEligibility } from '../utils/financeRules';

function IcoKey() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 2l-2 2m-1.5 1.5L14 9l-1.5-1.5-1.5 1.5 1.5 1.5-3 3a5.5 5.5 0 1 1-2-2l3-3 1.5 1.5 1.5-1.5L12 7l3.5-3.5z"/>
    </svg>
  );
}

/* ── Icons ─────────────────────────────────────────────── */
function IcoStudents() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
    </svg>
  );
}
function IcoMale() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="14" r="5" />
      <line x1="14.5" y1="9.5" x2="21" y2="3" />
      <polyline points="16 3 21 3 21 8" />
    </svg>
  );
}
function IcoFemale() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="5" />
      <line x1="12" y1="13" x2="12" y2="21" />
      <line x1="9" y1="18" x2="15" y2="18" />
    </svg>
  );
}
function IcoSHS() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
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
function IcoGraduated() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
    </svg>
  );
}
function IcoAddStudent() {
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
function IcoRestore() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 .49-4" />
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

/* ── Grade Level Definitions (Grades 1 to 12) ───────────── */
const GRADE_OPTIONS = [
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
  student_id:               '',
  first_name:               '',
  last_name:                '',
  middle_name:              '',
  lrn_id:                   '',
  grade_level:              '',
  current_strand_id:        '',
  current_section_id:       '',
  section_name:             '',
  scholarship_id:           '',
  secondary_scholarship_id: '',
  student_type:             'Continuing',
  previous_school:          '',
  previous_school_address:  '',
  last_grade_completed:     '',
  last_school_year:         '',
  months_elapsed:           0,
  is_repeater:              false,
  completion_confirmed:     false,
  gender:                   '',
  birthdate:                '',
  age:                      '',
  email:                    '',
  contact_number:           '',
  address:                  '',
  guardian_name:            '',
  guardian_contact:         '',
  guardian_relation:        'Parent',
  status:                   'Active',
  is_archived:              false,
  photo_url:                '',
};

/* ── Main Students Page ─────────────────────────────────── */
export default function StudentsPage() {
  const { supabase, selectedSchoolYear, activeSchoolYear, activeQuarter, selectedQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const navigate = useNavigate();

  const [students, setStudents] = useState([]);
  const [sections, setSections] = useState([]);
  const [strands, setStrands] = useState([]);
  const [scholarships, setScholarships] = useState([]);
  const [schoolYears, setSchoolYears] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dbNotice, setDbNotice] = useState('');

  // Filters
  const [gradeFilter, setGradeFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [syFilter, setSyFilter] = useState('');
  const [statusTab, setStatusTab] = useState('active'); // 'active' | 'archived' | 'all'
  const [search, setSearch] = useState('');

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [viewStudent, setViewStudent] = useState(null);
  const [editStudent, setEditStudent] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null); // { student, shouldArchive }
  const [loginTarget, setLoginTarget]     = useState(null); // { name, email, role, id, type }
  const [promoteTarget, setPromoteTarget] = useState(null); // { student, loadingGrades, count, avg, failedCount, confirmed, saving, nextSectionId }

  /* Fetch all supporting masterdata & students */
  const fetchData = useCallback(async () => {
    setLoading(true);
    setDbNotice('');

    try {
      // 1. Fetch Students + All Enrollments + School Years
      const [stuRes, enrRes, syRes, secRes, strRes, schRes] = await Promise.all([
        supabase.from('students').select('*').order('created_at', { ascending: false }),
        supabase
          .from('enrollments')
          .select('id, student_record_id, school_year_id, grade_level, section_id, strand_id, scholarship_id, secondary_scholarship_id, enrollment_type, enrollment_status, created_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('school_years')
          .select('id, year_label, is_active, start_date')
          .order('year_label', { ascending: false }),
        (() => {
          let secQuery = supabase
            .from('sections')
            .select('id, grade_level, section_name, room_number, strand_id, max_capacity, status')
            .order('section_name', { ascending: true });
          if (currentSy?.id) secQuery = secQuery.eq('school_year_id', currentSy.id);
          return secQuery;
        })(),
        supabase.from('shs_strands').select('id, strand_code, strand_name').eq('status', 'Active').order('strand_code', { ascending: true }),
        supabase.from('scholarships').select('id, name, code, discount_type, discount_value, is_active').order('name', { ascending: true }),
      ]);

      const syList = syRes.data ?? [];
      setSchoolYears(syList);
      const syLabelById = new Map(syList.map(y => [String(y.id), y.year_label]));

      if (stuRes.error) {
        setDbNotice(stuRes.error.message);
        setStudents([]);
      } else {
        const allEnrs = enrRes.data ?? [];
        const stuSyMeta = new Map();
        for (const e of allEnrs) {
          if (!e.student_record_id) continue;
          const syId = e.school_year_id ? String(e.school_year_id) : '';
          const syLabel = syId ? (syLabelById.get(syId) || '') : '';
          if (!stuSyMeta.has(e.student_record_id)) {
            stuSyMeta.set(e.student_record_id, {
              syIds: new Set(),
              syLabels: new Set(),
              gradSyId: '',
              gradSyLabel: '',
              latestSyId: '',
              latestSyLabel: '',
            });
          }
          const meta = stuSyMeta.get(e.student_record_id);
          if (syId) meta.syIds.add(syId);
          if (syLabel) meta.syLabels.add(syLabel);
          if ((e.enrollment_status || '').toLowerCase() === 'graduated' && !meta.gradSyId && syId) {
            meta.gradSyId = syId;
            meta.gradSyLabel = syLabel;
          }
          if (syId && (!meta.latestSyLabel || (syLabel && syLabel > meta.latestSyLabel))) {
            meta.latestSyId = syId;
            meta.latestSyLabel = syLabel;
          }
        }

        const attachSyMeta = (s) => {
          const meta = stuSyMeta.get(s.student_record_id);
          const labels = new Set(meta ? Array.from(meta.syLabels) : []);
          const ids = new Set(meta ? Array.from(meta.syIds) : []);
          const isGrad = (s.status || '').toLowerCase() === 'graduated';
          if (isGrad && s.last_school_year) {
            labels.add(String(s.last_school_year).trim());
            const matchedSy = syList.find(y => y.year_label === String(s.last_school_year).trim());
            if (matchedSy?.id) ids.add(String(matchedSy.id));
          }
          const recordSyLabel = (isGrad ? (meta?.gradSyLabel || s.last_school_year) : '') || meta?.latestSyLabel || '';
          return {
            ...s,
            _syIds: Array.from(ids),
            _syLabels: Array.from(labels),
            _recordSyLabel: recordSyLabel,
          };
        };

        const syEnrs = currentSy?.id
          ? allEnrs.filter(e => String(e.school_year_id) === String(currentSy.id))
          : [];
        const sySecs = secRes.data ?? [];
        const secById = new Map(sySecs.map(sc => [String(sc.id), sc]));
        const latestEnrByStu = new Map();
        for (const e of syEnrs) {
          if (!e.student_record_id || latestEnrByStu.has(e.student_record_id)) continue;
          latestEnrByStu.set(e.student_record_id, e);
        }

        const isArchRow = (s) =>
          Boolean(s.is_archived) ||
          ['archived', 'graduated', 'inactive', 'dropped', 'transferred', 'transferred out'].includes((s.status ?? '').toLowerCase());
        let mappedStudents = (stuRes.data ?? []).map(attachSyMeta);
        if (currentSy?.id) {
          if (isHistoricalYear) {
            mappedStudents = mappedStudents
              .filter(s => latestEnrByStu.has(s.student_record_id))
              .map(s => {
                const e = latestEnrByStu.get(s.student_record_id);
                const secObj = e.section_id ? secById.get(String(e.section_id)) : null;
                const enrStLower = (e.enrollment_status || 'Enrolled').toLowerCase();
                const meta = stuSyMeta.get(s.student_record_id);
                const graduatedThisSy =
                  enrStLower === 'graduated' ||
                  ((s.status || '').toLowerCase() === 'graduated' && String(meta?.latestSyId || '') === String(currentSy.id));
                const histStatus =
                  graduatedThisSy ? 'Graduated' :
                  enrStLower === 'dropped' ? 'Dropped' :
                  enrStLower === 'transferred out' ? 'Transferred Out' : 'Active';
                const histArchived = ['dropped', 'transferred out'].includes(enrStLower);
                return {
                  ...s,
                  grade_level: e.grade_level ?? secObj?.grade_level ?? s.grade_level,
                  current_section_id: e.section_id ?? null,
                  section_name: secObj?.section_name || '',
                  current_strand_id: e.strand_id ?? s.current_strand_id,
                  scholarship_id: e.scholarship_id ?? null,
                  secondary_scholarship_id: e.secondary_scholarship_id ?? null,
                  student_type: e.enrollment_type || s.student_type,
                  status: histStatus,
                  is_archived: histArchived,
                  hasSyEnrollment: true,
                };
              });
          } else {
            mappedStudents = mappedStudents
              .filter(s => {
                const e = latestEnrByStu.get(s.student_record_id);
                if (isArchRow(s)) return true;
                if (!e) return false;
                return !['Dropped', 'Transferred Out'].includes(e.enrollment_status);
              })
              .map(s => {
                const e = latestEnrByStu.get(s.student_record_id);
                if (!e) {
                  return {
                    ...s,
                    current_section_id: null,
                    section_name: '',
                    hasSyEnrollment: false,
                  };
                }
                const secObj = e.section_id ? secById.get(String(e.section_id)) : null;
                return {
                  ...s,
                  grade_level: e.grade_level ?? secObj?.grade_level ?? s.grade_level,
                  current_section_id: e.section_id ?? s.current_section_id,
                  section_name: secObj?.section_name || s.section_name,
                  current_strand_id: e.strand_id ?? s.current_strand_id,
                  scholarship_id: e.scholarship_id ?? s.scholarship_id,
                  secondary_scholarship_id: e.secondary_scholarship_id ?? s.secondary_scholarship_id,
                  hasSyEnrollment: true,
                };
              });
          }
        }
        setStudents(mappedStudents);
        setSections(sySecs);
      }

      setStrands(strRes.data ?? []);
      setScholarships(schRes.data ?? []);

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

  /* Stats & Tabs classification (Graduated and Archived are strictly separated from each other and from Active Students) */
  const ARCHIVED_STATUSES = ['archived', 'inactive', 'dropped', 'transferred', 'transferred out'];
  const isGraduatedStudent = (s) => (s.status ?? '').toLowerCase() === 'graduated';
  const isArchivedStudent = (s) =>
    !isGraduatedStudent(s) &&
    (Boolean(s.is_archived) || ARCHIVED_STATUSES.includes((s.status ?? '').toLowerCase()));
  const isArchivedOrGraduated = (s) => isGraduatedStudent(s) || isArchivedStudent(s);
  const isActiveStudent = (s) => !isGraduatedStudent(s) && !isArchivedStudent(s);

  const activeStudentsList = students.filter(isActiveStudent);
  const totalActive    = activeStudentsList.length;
  const maleActive     = activeStudentsList.filter(s => (s.gender ?? '').toLowerCase() === 'male').length;
  const femaleActive   = activeStudentsList.filter(s => (s.gender ?? '').toLowerCase() === 'female').length;
  const shsCount       = activeStudentsList.filter(s => Number(s.grade_level) >= 11).length;
  const graduatedCount = students.filter(isGraduatedStudent).length;
  const archivedCount  = students.filter(isArchivedStudent).length;

  const siblingPool = isHistoricalYear ? students : activeStudentsList;
  const viewSiblingInfo = viewStudent
    ? resolveAutoSiblingEligibility({
        targetStudent: viewStudent,
        allStudents: siblingPool,
        scholarships,
        primaryGrantId: viewStudent.scholarship_id || '',
        secondaryGrantId: viewStudent.secondary_scholarship_id || '',
      })
    : null;
  const editSiblingInfo = modalOpen
    ? resolveAutoSiblingEligibility({
        targetStudent: { ...(editStudent || {}), ...form },
        allStudents: siblingPool,
        scholarships,
        primaryGrantId: form.scholarship_id || '',
        secondaryGrantId: form.secondary_scholarship_id || '',
      })
    : null;

  /* Filtered students list */
  const filteredStudents = students.filter(s => {
    // Status Tab filter
    if (statusTab === 'active' && !isActiveStudent(s)) return false;
    if (statusTab === 'graduated' && !isGraduatedStudent(s)) return false;
    if (statusTab === 'archived' && !isArchivedStudent(s)) return false;

    // School Year filter (applies in Graduated, Archived, and All Records views)
    if (statusTab !== 'active' && syFilter) {
      const targetSyLabel = schoolYears.find(y => String(y.id) === String(syFilter))?.year_label || '';
      const hasSyId = (s._syIds || []).includes(String(syFilter));
      const hasSyLabel = Boolean(targetSyLabel) && (s._syLabels || []).includes(targetSyLabel);
      if (!hasSyId && !hasSyLabel) return false;
    }

    // Grade filter
    if (gradeFilter && Number(s.grade_level) !== Number(gradeFilter)) return false;

    // Section filter
    if (sectionFilter) {
      const cleanSec = cleanSectionName(s.section_name, s.grade_level);
      if (`${s.grade_level}::${cleanSec}` !== sectionFilter) return false;
    }

    // Student / Enrollment type filter
    if (typeFilter && (s.student_type || 'New Enrollee') !== typeFilter) return false;

    // Gender filter
    if (genderFilter && (s.gender ?? '').toLowerCase() !== genderFilter.toLowerCase()) return false;

    // Search query
    if (search) {
      const searchLower = search.toLowerCase();
      const fullName = `${s.first_name || ''} ${s.middle_name || ''} ${s.last_name || ''}`.toLowerCase();
      const studentId = (s.student_id ?? '').toLowerCase();
      const lrnId = (s.lrn_id ?? '').toLowerCase();
      const secName = (s.section_name ?? '').toLowerCase();
      const syText = (s._syLabels || []).join(' ').toLowerCase();

      if (
        !fullName.includes(searchLower) &&
        !studentId.includes(searchLower) &&
        !lrnId.includes(searchLower) &&
        !secName.includes(searchLower) &&
        !syText.includes(searchLower)
      ) {
        return false;
      }
    }

    return true;
  });

  /* Open Edit Modal */
  function openEdit(student) {
    if (isHistoricalYear) {
      alert(`Switch back to the Active School Year before editing ${student.first_name} ${student.last_name}.`);
      return;
    }
    if (isGraduatedStudent(student)) {
      alert(`Graduated student records are permanent alumni records and cannot be edited.`);
      return;
    }
    if (isArchivedStudent(student)) {
      alert(`Archived student records are locked and cannot be edited. Restore ${student.first_name} ${student.last_name} first if updates are needed.`);
      return;
    }
    setEditStudent(student);
    setForm({
      student_id:               student.student_id         ?? '',
      first_name:               student.first_name         ?? '',
      last_name:                student.last_name          ?? '',
      middle_name:              student.middle_name        ?? '',
      lrn_id:                   student.lrn_id             ?? '',
      grade_level:              student.grade_level        ?? '',
      current_strand_id:        student.current_strand_id  ?? '',
      current_section_id:       student.current_section_id ?? '',
      section_name:             student.section_name       ?? '',
      scholarship_id:           student.scholarship_id     ?? '',
      secondary_scholarship_id: student.secondary_scholarship_id ?? '',
      student_type:             student.is_repeater ? 'Repeater' : (student.student_type ?? 'Continuing'),
      previous_school:          student.previous_school    ?? '',
      previous_school_address:  student.previous_school_address ?? '',
      last_grade_completed:     student.last_grade_completed ?? '',
      last_school_year:         student.last_school_year   ?? '',
      months_elapsed:           Number(student.months_elapsed ?? 0),
      is_repeater:              Boolean(student.is_repeater),
      completion_confirmed:     false,
      gender:                   student.gender             ?? '',
      birthdate:                student.birthdate          ?? '',
      age:                      student.age                ?? '',
      email:                    student.email              ?? '',
      contact_number:           student.contact_number     ?? '',
      address:                  student.address            ?? '',
      guardian_name:            student.guardian_name      ?? '',
      guardian_contact:         student.guardian_contact   ?? '',
      guardian_relation:        student.guardian_relation  ?? 'Parent',
      status:                   student.status             ?? 'Active',
      is_archived:              student.is_archived        ?? false,
      photo_url:                student.photo_url          ?? '',
    });
    setFormError('');
    setModalOpen(true);
  }

  /* Open Grade Completion Verification & Promotion Modal */
  async function openPromoteModal(student) {
    if (isHistoricalYear) {
      alert('Switch back to the Active School Year before promoting students.');
      return;
    }
    const curGrade = Number(student.grade_level || 1);
    if (curGrade >= 12) return;
    setPromoteTarget({
      student,
      loadingGrades: true,
      count: 0,
      avg: null,
      failedCount: 0,
      confirmed: false,
      saving: false,
      nextSectionId: '',
      strand_id: curGrade + 1 >= 11 ? (curGrade === 10 ? '' : (student.current_strand_id || '')) : '',
    });
    try {
      const { data: gData } = await supabase
        .from('grades')
        .select('grade_id, quarter_grade, school_year_id, school_year, created_at')
        .eq('student_record_id', student.student_record_id)
        .order('created_at', { ascending: false });
      const allValid = (gData ?? []).filter(g => g.quarter_grade != null && !Number.isNaN(Number(g.quarter_grade)));
      const latestSyKey = allValid[0] ? (allValid[0].school_year_id || allValid[0].school_year || '__all__') : '__all__';
      const valid = latestSyKey === '__all__'
        ? allValid
        : allValid.filter(g => (g.school_year_id || g.school_year || '__all__') === latestSyKey);
      const avg = valid.length > 0
        ? (valid.reduce((sum, g) => sum + Number(g.quarter_grade), 0) / valid.length).toFixed(2)
        : null;
      const failedCount = valid.filter(g => Number(g.quarter_grade) < 75).length;
      setPromoteTarget(prev => prev && prev.student.student_record_id === student.student_record_id
        ? { ...prev, loadingGrades: false, count: valid.length, avg, failedCount }
        : prev);
    } catch {
      setPromoteTarget(prev => prev ? { ...prev, loadingGrades: false } : prev);
    }
  }

  async function handleConfirmPromote() {
    if (!promoteTarget || !promoteTarget.confirmed) return;
    if (isHistoricalYear) {
      alert('Switch back to the Active School Year before promoting students.');
      return;
    }
    const s = promoteTarget.student;
    const nextGrade = Number(s.grade_level || 1) + 1;
    if (nextGrade >= 11 && !promoteTarget.strand_id) {
      alert('Please select a Senior High School (SHS) strand before promoting to Grade 11/12.');
      return;
    }
    setPromoteTarget(prev => ({ ...prev, saving: true }));
    try {
      const secObj = sections.find(sec => String(sec.id) === String(promoteTarget.nextSectionId));
      const secName = secObj ? cleanSectionName(secObj.section_name, nextGrade) : null;

      if (secObj) {
        const cap = Number(secObj.max_capacity || 45);
        const currentCount = students.filter(st =>
          !st.is_archived &&
          !['archived', 'inactive', 'graduated', 'dropped', 'transferred', 'transferred out'].includes((st.status || 'Active').toLowerCase()) &&
          st.student_record_id !== s.student_record_id &&
          Number(st.grade_level) === nextGrade &&
          (String(st.current_section_id) === String(secObj.id) || cleanSectionName(st.section_name, nextGrade).toLowerCase().trim() === secName.toLowerCase().trim())
        ).length;
        if (currentCount >= cap) {
          throw new Error(`Section "${secName}" (Grade ${nextGrade}) is already at max capacity (${currentCount}/${cap}).`);
        }
      }

      const coreUpdate = {
        grade_level: nextGrade,
        current_section_id: secObj ? secObj.id : null,
        current_strand_id: nextGrade >= 11 ? (promoteTarget.strand_id || null) : null,
        section_name: secName,
        student_type: 'Continuing',
      };
      const extUpdate = {
        ...coreUpdate,
        months_elapsed: 0,
        completion_confirmed: true,
        is_repeater: false,
      };
      let { error } = await supabase
        .from('students')
        .update(extUpdate)
        .eq('student_record_id', s.student_record_id);
      if (error && /column|schema cache|42703/i.test(error.message || '')) {
        ({ error } = await supabase
          .from('students')
          .update(coreUpdate)
          .eq('student_record_id', s.student_record_id));
      }
      if (error) throw error;

      if (activeSchoolYear?.id) {
        const { data: targetEnrs } = await supabase
          .from('enrollments')
          .select('id, enrollment_status, created_at')
          .eq('student_record_id', s.student_record_id)
          .eq('school_year_id', activeSchoolYear.id)
          .order('created_at', { ascending: false });
        const targetEnr = (targetEnrs ?? []).find(e => !['Dropped', 'Transferred Out'].includes(e.enrollment_status)) || (targetEnrs ?? [])[0];
        if (targetEnr?.id) {
          const enrUpd = await supabase
            .from('enrollments')
            .update({
              grade_level: nextGrade,
              section_id: secObj ? secObj.id : null,
              strand_id: nextGrade >= 11 ? (promoteTarget.strand_id || null) : null,
            })
            .eq('id', targetEnr.id);
          if (enrUpd.error && /strand_id|42703|column/i.test(enrUpd.error.message || '')) {
            await supabase
              .from('enrollments')
              .update({ grade_level: nextGrade, section_id: secObj ? secObj.id : null })
              .eq('id', targetEnr.id);
          }
        }
      }
      setPromoteTarget(null);
      fetchData();
    } catch (err) {
      alert(`Error promoting student: ${err.message}`);
      setPromoteTarget(prev => prev ? { ...prev, saving: false } : null);
    }
  }

  /* Handle Student Photo Upload & Compression */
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

  /* Handle Save / Update Student */
  async function handleSave(e) {
    e.preventDefault();
    if (isHistoricalYear) {
      setFormError(`Cannot modify student records while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    if (!form.first_name || !form.last_name || !form.grade_level || !form.gender) {
      setFormError('First name, last name, grade level, and gender are required.');
      return;
    }
    if (form.lrn_id && form.lrn_id.length !== 12) {
      setFormError('Learner Reference Number (LRN) must be exactly 12 digits.');
      return;
    }
    if (Number(form.grade_level) >= 11 && !form.current_strand_id) {
      setFormError('Please select a Senior High School Strand for Grades 11 and 12.');
      return;
    }
    if (form.student_type === 'New Enrollee' && ![1, 7].includes(Number(form.grade_level))) {
      setFormError('New regular enrollees are restricted to Grade 1 and Grade 7 only. Change type to Transferee, Continuing, or Repeater for other grades.');
      return;
    }
    if (form.student_type === 'Transferee' && !form.previous_school?.trim()) {
      setFormError('Please specify the Previous School Name for a Transferee.');
      return;
    }
    if (editStudent && form.student_type === 'Repeater' && Number(form.grade_level) > Number(editStudent.grade_level)) {
      setFormError(`Repeater category cannot raise grade level above Grade ${editStudent.grade_level}. Change Student Type to Continuing to promote.`);
      return;
    }
    if (
      editStudent &&
      form.student_type !== 'Repeater' &&
      Number(form.grade_level) > Number(editStudent.grade_level) &&
      !form.completion_confirmed
    ) {
      setFormError(`Please confirm Grade ${editStudent.grade_level} completion before promoting this student to Grade ${form.grade_level}.`);
      return;
    }

    setSaving(true);
    setFormError('');

    // Determine section name if selected from dropdown
    let sectionDisplayName = form.section_name;
    if (form.current_section_id) {
      const matchedSec = sections.find(sec => String(sec.id) === String(form.current_section_id));
      if (matchedSec) sectionDisplayName = cleanSectionName(matchedSec.section_name, form.grade_level);
    } else if (sectionDisplayName) {
      sectionDisplayName = cleanSectionName(sectionDisplayName, form.grade_level);
    }

    // Auto-maintain student_id for database schema compatibility
    const cleanId = form.student_id || (form.lrn_id ? form.lrn_id : `STU-${Date.now()}`);

    const payload = {
      student_id:         cleanId,
      first_name:         form.first_name.trim(),
      last_name:          form.last_name.trim(),
      middle_name:        form.middle_name        ? form.middle_name.trim() : null,
      lrn_id:             form.lrn_id             ? form.lrn_id.trim() : null,
      grade_level:              Number(form.grade_level),
      current_strand_id:        Number(form.grade_level) >= 11 && form.current_strand_id ? form.current_strand_id : null,
      current_section_id:       form.current_section_id || null,
      section_name:             sectionDisplayName     || null,
      scholarship_id:           form.scholarship_id     || null,
      secondary_scholarship_id: form.secondary_scholarship_id || null,
      student_type:             form.student_type       || 'Continuing',
      previous_school:          form.student_type === 'Transferee' ? (form.previous_school?.trim() || null) : null,
      previous_school_address:  form.student_type === 'Transferee' ? (form.previous_school_address?.trim() || null) : null,
      last_grade_completed:     form.student_type === 'Transferee' ? (form.last_grade_completed?.trim() || null) : null,
      last_school_year:         form.status === 'Graduated'
        ? (form.last_school_year?.trim() || activeSchoolYear?.year_label || currentSy?.year_label || null)
        : form.student_type === 'Transferee'
          ? (form.last_school_year?.trim() || null)
          : null,
      months_elapsed:           form.student_type === 'Transferee' ? Math.min(9, Math.max(0, Number(form.months_elapsed) || 0)) : 0,
      is_repeater:              form.student_type === 'Repeater',
      completion_confirmed:     editStudent
        ? (Number(form.grade_level) > Number(editStudent.grade_level)
          ? Boolean(form.completion_confirmed)
          : form.student_type === 'Repeater'
            ? false
            : Boolean(editStudent.completion_confirmed))
        : Boolean(form.completion_confirmed),
      gender:                   form.gender,
      birthdate:          form.birthdate          || null,
      age:                form.age                ? Number(form.age) : null,
      email:              normalizeEmailOrNull(form.email),
      contact_number:     form.contact_number     ? form.contact_number.trim() : null,
      address:            form.address            ? form.address.trim() : null,
      guardian_name:      form.guardian_name      ? form.guardian_name.trim() : null,
      guardian_contact:   form.guardian_contact   ? form.guardian_contact.trim() : null,
      guardian_relation:  form.guardian_relation  || 'Parent',
      status:             form.status             || 'Active',
      is_archived:        form.status === 'Archived',
      photo_url:          form.photo_url          || null,
    };

    async function executeSave(cleanPayload) {
      if (editStudent) {
        return await supabase
          .from('students')
          .update(cleanPayload)
          .eq('student_record_id', editStudent.student_record_id);
      } else {
        return await supabase.from('students').insert([cleanPayload]);
      }
    }

    try {
      // Enforce section max_capacity when assigning an active student to a section
      const stuStatusLower = (form.status || 'Active').toLowerCase();
      const willBeActive = !['archived', 'inactive', 'graduated', 'dropped', 'transferred', 'transferred out'].includes(stuStatusLower);
      if (willBeActive && form.current_section_id) {
        const targetSec = sections.find(sec => String(sec.id) === String(form.current_section_id));
        const maxCap = Number(targetSec?.max_capacity || 0);
        if (maxCap > 0) {
          const cleanTargetSec = cleanSectionName(targetSec.section_name, form.grade_level).toLowerCase().trim();
          const currentFilled = students.filter(st =>
            isActiveStudent(st) &&
            String(st.student_record_id) !== String(editStudent?.student_record_id || '') &&
            Number(st.grade_level) === Number(form.grade_level) &&
            (String(st.current_section_id || '') === String(targetSec.id) || cleanSectionName(st.section_name, st.grade_level).toLowerCase().trim() === cleanTargetSec)
          ).length;
          if (currentFilled >= maxCap) {
            throw new Error(`Section Full: ${targetSec.section_name} has reached its max capacity (${currentFilled}/${maxCap} students).`);
          }
        }
      }

      let res = await executeSave(payload);

      // Handle legacy INT last_grade_completed before SQL patch re-run
      if (res.error && /22P02|invalid input syntax/i.test(res.error.message || '') && payload.last_grade_completed != null) {
        const digits = String(payload.last_grade_completed).replace(/\D/g, '');
        payload.last_grade_completed = digits ? Number(digits) : null;
        res = await executeSave(payload);
      }

      // If Supabase schema cache lacks recently added revision columns, strip only those optional fields
      if (res.error && res.error.message && (res.error.message.includes('schema cache') || res.error.message.includes('column') || res.error.code === '42703')) {
        const fallbackPayload = { ...payload };
        delete fallbackPayload.secondary_scholarship_id;
        delete fallbackPayload.previous_school;
        delete fallbackPayload.previous_school_address;
        delete fallbackPayload.last_grade_completed;
        delete fallbackPayload.last_school_year;
        delete fallbackPayload.months_elapsed;
        delete fallbackPayload.is_repeater;
        delete fallbackPayload.completion_confirmed;

        res = await executeSave(fallbackPayload);
      }

      if (res.error) throw res.error;

      // Keep student's latest active-SY enrollment row aligned across placement, grants, and lifecycle status
      const targetSyId = activeSchoolYear?.id || currentSy?.id;
      if (editStudent && targetSyId) {
        const { data: targetEnrs } = await supabase
          .from('enrollments')
          .select('id, enrollment_status, created_at')
          .eq('student_record_id', editStudent.student_record_id)
          .eq('school_year_id', targetSyId)
          .order('created_at', { ascending: false });
        const targetEnr = (targetEnrs ?? []).find(e => !['Dropped', 'Transferred Out'].includes(e.enrollment_status)) || (targetEnrs ?? [])[0];
        if (targetEnr?.id) {
          const stuSt = (form.status || 'Active').toLowerCase();
          const mappedEnrStatus =
            stuSt === 'graduated' ? 'Graduated' :
            (stuSt === 'transferred' || stuSt === 'transferred out') ? 'Transferred Out' :
            (stuSt === 'archived' || stuSt === 'dropped' || stuSt === 'inactive') ? 'Dropped' : 'Enrolled';

          const enrSyncFull = {
            section_id: form.current_section_id || null,
            grade_level: Number(form.grade_level),
            strand_id: Number(form.grade_level) >= 11 && form.current_strand_id ? form.current_strand_id : null,
            scholarship_id: form.scholarship_id || null,
            secondary_scholarship_id: form.secondary_scholarship_id || null,
            enrollment_type: form.student_type || 'Continuing',
            enrollment_status: mappedEnrStatus,
          };
          const enrSyncRes = await supabase
            .from('enrollments')
            .update(enrSyncFull)
            .eq('id', targetEnr.id);
          if (enrSyncRes.error && /column|schema cache|42703|check/i.test(enrSyncRes.error.message || '')) {
            await supabase
              .from('enrollments')
              .update({
                section_id: form.current_section_id || null,
                grade_level: Number(form.grade_level),
                scholarship_id: form.scholarship_id || null,
                enrollment_status: mappedEnrStatus,
              })
              .eq('id', targetEnr.id);
          }
        }

        const { data: exFins } = await supabase
          .from('student_finances')
          .select('*')
          .eq('student_record_id', editStudent.student_record_id)
          .eq('school_year_id', targetSyId)
          .limit(1);
        const exFin = (exFins ?? [])[0];
        if (exFin) {
          const priSch = scholarships.find(sc => String(sc.id) === String(form.scholarship_id)) || null;
          const secSch = scholarships.find(sc => String(sc.id) === String(form.secondary_scholarship_id)) || null;
          const fTuition = Number(exFin.tuition_fee || 0);
          const fMisc = Number(exFin.miscellaneous_fee || 0);
          const stacked = calculateStackedDiscount({
            tuition: fTuition,
            grossTotal: fTuition + fMisc,
            primaryScholarship: priSch,
            secondaryScholarship: secSch,
          });
          const paidAmt = Number(exFin.amount_paid || 0);
          const netDue = Math.max(0, (fTuition + fMisc) - stacked.discount);
          const updSt = (netDue <= 0 || paidAmt >= netDue) ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid';
          const keyCol = exFin.finance_id ? 'finance_id' : 'id';
          const keyVal = exFin.finance_id || exFin.id;
          let finUpdQ = supabase.from('student_finances').update({
            scholarship_id: priSch?.id || null,
            secondary_scholarship_id: secSch?.id || null,
            discount_amount: stacked.discount,
            discount_breakdown: stacked.breakdown,
            status: updSt,
          });
          finUpdQ = keyVal ? finUpdQ.eq(keyCol, keyVal) : finUpdQ.eq('student_record_id', editStudent.student_record_id);
          const finUpdRes = await finUpdQ;
          if (finUpdRes.error && /column|schema cache|42703/i.test(finUpdRes.error.message || '')) {
            let finFbQ = supabase.from('student_finances').update({
              scholarship_id: priSch?.id || null,
              discount_amount: stacked.discount,
              status: updSt,
            });
            finFbQ = keyVal ? finFbQ.eq(keyCol, keyVal) : finFbQ.eq('student_record_id', editStudent.student_record_id);
            await finFbQ;
          }
        }
      }

      setModalOpen(false);
      fetchData();
    } catch (err) {
      setFormError(isStudentIdViolation(err) ? 'That Student ID already exists. Please use a different Student ID.' : isLrnViolation(err) ? 'That LRN is already registered to another student.' : (err.message || 'Error saving student record.'));
    } finally {
      setSaving(false);
    }
  }

  /* Open Archive / Restore Modal */
  function openArchiveModal(student, shouldArchive) {
    if (isHistoricalYear) {
      alert(`Switch back to the Active School Year before modifying ${student.first_name} ${student.last_name}.`);
      return;
    }
    setArchiveTarget({ student, shouldArchive });
  }

  async function confirmArchive() {
    if (!archiveTarget) return;
    const { student, shouldArchive } = archiveTarget;
    if (!shouldArchive && currentSy?.id && student.hasSyEnrollment === false) {
      setArchiveTarget(null);
      navigate(`/dashboard/enrollment?continuing=true&student=${student.student_record_id}`);
      return;
    }
    try {
      const { error } = await supabase
        .from('students')
        .update({
          is_archived: shouldArchive,
          status: shouldArchive ? 'Archived' : 'Active',
        })
        .eq('student_record_id', student.student_record_id);
      if (error) throw error;

      const targetSyId = activeSchoolYear?.id || currentSy?.id;
      if (targetSyId) {
        const { data: latestEnrs } = await supabase
          .from('enrollments')
          .select('id')
          .eq('student_record_id', student.student_record_id)
          .eq('school_year_id', targetSyId)
          .order('created_at', { ascending: false })
          .limit(1);
        if (latestEnrs?.[0]?.id) {
          await supabase
            .from('enrollments')
            .update({ enrollment_status: shouldArchive ? 'Dropped' : 'Enrolled' })
            .eq('id', latestEnrs[0].id);
        }
      }
      setArchiveTarget(null);
      fetchData();
    } catch (err) {
      console.error('Error archiving student:', err);
      alert(err?.message || 'Failed to update archive status.');
    }
  }

  /* Permanent Delete */
  async function handleDelete() {
    if (!deleteTarget) return;
    if (isHistoricalYear) {
      alert('Switch back to the Active School Year before deleting student records.');
      return;
    }
    if (isArchivedOrGraduated(deleteTarget)) {
      alert('Archived and graduated student records are retained for audit history and cannot be deleted.');
      setDeleteTarget(null);
      return;
    }
    const { error } = await supabase.from('students').delete().eq('student_record_id', deleteTarget.student_record_id);
    if (error) {
      alert(`Failed to delete student record: ${error.message}`);
      return;
    }
    setDeleteTarget(null);
    fetchData();
  }

  /* Export CSV */
  function exportCSV() {
    const headers = ['DepEd LRN', 'Full Name', 'Grade Level', 'Strand', 'Section', 'Gender', 'Scholarship', 'Student Type', 'Status', 'Contact', 'Guardian'];
    const rows = filteredStudents.map(s => {
      const strandCode = strands.find(st => st.id === s.current_strand_id)?.strand_code || '—';
      const schNames = [
        scholarships.find(sc => String(sc.id) === String(s.scholarship_id))?.name,
        scholarships.find(sc => String(sc.id) === String(s.secondary_scholarship_id))?.name,
      ].filter(Boolean).join(' + ') || 'None';
      return [
        s.lrn_id ?? s.student_id ?? '—',
        `${s.first_name} ${s.middle_name ? s.middle_name + ' ' : ''}${s.last_name}`,
        s.grade_level ? `Grade ${s.grade_level}` : '—',
        strandCode,
        s.section_name ?? '—',
        s.gender ?? '—',
        schNames,
        s.is_repeater ? 'Repeater' : (s.student_type ?? 'Continuing'),
        s.status ?? 'Active',
        s.contact_number ?? '—',
        s.guardian_name ?? '—',
      ];
    });
    const csv = [headers, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `students_masterlist_${statusTab}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  // Filter and deduplicate active sections dynamically for the current selected grade level in the modal
  const availableSections = (() => {
    const list = sections.filter(sec => (sec.status || 'Active') === 'Active' && Number(sec.grade_level) === Number(form.grade_level));
    const seen = new Set();
    return list.filter(sec => {
      const key = cleanSectionName(sec.section_name, sec.grade_level).toLowerCase().trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })();

  return (
    <>
      {/* Top Header */}
      <div className="top-header">
        <h1><IcoStudents /> Student Information & Records</h1>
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
            <span>{currentSy?.year_label ? `S.Y. ${currentSy.year_label}` : 'S.Y. 2025-2026'}</span>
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
            <div className="stat-icon"><IcoStudents /></div>
            <div className="stat-info">
              <div className="stat-number">{totalActive}</div>
              <div className="stat-label">Active Enrollees</div>
            </div>
          </div>
          <div className="stat-card blue">
            <div className="stat-icon"><IcoMale /></div>
            <div className="stat-info">
              <div className="stat-number">{maleActive}</div>
              <div className="stat-label">Male Students</div>
            </div>
          </div>
          <div className="stat-card gold">
            <div className="stat-icon"><IcoFemale /></div>
            <div className="stat-info">
              <div className="stat-number">{femaleActive}</div>
              <div className="stat-label">Female Students</div>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon" style={{ color: '#0056b3' }}><IcoSHS /></div>
            <div className="stat-info">
              <div className="stat-number">{shsCount}</div>
              <div className="stat-label">Senior High (Gr 11–12)</div>
            </div>
          </div>
        </div>

        {/* Filter & Action Card */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
            {/* Status View Switcher Tabs */}
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                className={`btn btn-sm ${statusTab === 'active' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setStatusTab('active');
                  setSyFilter('');
                }}
              >
                Active Students ({totalActive})
              </button>
              <button
                className={`btn btn-sm ${statusTab === 'graduated' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusTab('graduated')}
              >
                <IcoGraduated /> Graduated ({graduatedCount})
              </button>
              <button
                className={`btn btn-sm ${statusTab === 'archived' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusTab('archived')}
              >
                <IcoArchive /> Archived ({archivedCount})
              </button>
              <button
                className={`btn btn-sm ${statusTab === 'all' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setStatusTab('all')}
              >
                All Records ({students.length})
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <button className="btn btn-secondary btn-sm" onClick={exportCSV}>
                <IcoExport /> Export CSV
              </button>
              <button className="btn btn-primary btn-sm" disabled={isHistoricalYear} onClick={() => navigate('/dashboard/enrollment?new=true')}>
                <IcoAddStudent /> + Enroll New Student
              </button>
            </div>
          </div>

          <div className="form-grid" style={{ alignItems: 'flex-end', marginTop: '14px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Grade Level</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={gradeFilter}
                onChange={e => {
                  setGradeFilter(e.target.value);
                  setSectionFilter('');
                }}
              >
                <option value="">All Grade Levels (1–12)</option>
                {GRADE_OPTIONS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Section</label>
              <select className="filter-select" style={{ width: '100%' }} value={sectionFilter} onChange={e => setSectionFilter(e.target.value)}>
                <option value="">All Sections</option>
                {(() => {
                  const seen = new Set();
                  return [
                    ...sections.map(sc => ({ grade_level: sc.grade_level, section_name: sc.section_name })),
                    ...students.map(st => ({ grade_level: st.grade_level, section_name: st.section_name })),
                  ]
                    .filter(item => item.section_name && (!gradeFilter || Number(item.grade_level) === Number(gradeFilter)))
                    .map(item => {
                      const clean = cleanSectionName(item.section_name, item.grade_level);
                      return { key: `${item.grade_level}::${clean}`, grade_level: Number(item.grade_level), clean };
                    })
                    .filter(item => {
                      if (!item.clean || seen.has(item.key)) return false;
                      seen.add(item.key);
                      return true;
                    })
                    .sort((a, b) => a.grade_level - b.grade_level || a.clean.localeCompare(b.clean))
                    .map(item => (
                      <option key={item.key} value={item.key}>
                        {gradeFilter ? item.clean : `Grade ${item.grade_level} — ${item.clean}`}
                      </option>
                    ));
                })()}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Gender</label>
              <select className="filter-select" style={{ width: '100%' }} value={genderFilter} onChange={e => setGenderFilter(e.target.value)}>
                <option value="">All Genders</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Student Type</label>
              <select className="filter-select" style={{ width: '100%' }} value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
                <option value="">All Types</option>
                <option value="New Enrollee">New Enrollee</option>
                <option value="Continuing">Continuing</option>
                <option value="Repeater">Repeater</option>
                <option value="Transferee">Transferee</option>
                <option value="Returnee">Returnee</option>
              </select>
            </div>
            {statusTab !== 'active' && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>
                  {statusTab === 'graduated'
                    ? 'Graduation School Year'
                    : statusTab === 'archived'
                      ? 'Archived School Year'
                      : 'School Year (Graduated / Record)'}
                </label>
                <select className="filter-select" style={{ width: '100%' }} value={syFilter} onChange={e => setSyFilter(e.target.value)}>
                  <option value="">All School Years</option>
                  {schoolYears.map(sy => (
                    <option key={sy.id} value={sy.id}>
                      S.Y. {sy.year_label}{sy.is_active ? ' (Active)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Search Student</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className="search-input"
                  style={{ width: '100%', paddingRight: search ? '32px' : '10px' }}
                  placeholder={statusTab === 'active' ? 'Name, LRN, ID, or Section...' : 'Name, LRN, ID, Section, or S.Y. (e.g. 2025-2026)...'}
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
            {(gradeFilter || sectionFilter || genderFilter || typeFilter || (statusTab !== 'active' && syFilter) || search.trim()) && (
              <div className="form-group" style={{ marginBottom: 0, display: 'flex', alignItems: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ height: '38px' }}
                  onClick={() => {
                    setGradeFilter('');
                    setSectionFilter('');
                    setGenderFilter('');
                    setTypeFilter('');
                    setSyFilter('');
                    setSearch('');
                  }}
                >
                  Clear Filters
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Students Table */}
        <div className="card">
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>DepEd LRN</th>
                  <th>Student Name</th>
                  <th>Grade &amp; Section</th>
                  <th>SHS Strand</th>
                  <th>Scholarship</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={8} className="empty-message">Loading student records...</td></tr>
                ) : filteredStudents.length === 0 ? (
                  <tr><td colSpan={8} className="empty-message">No student records found matching the filters.</td></tr>
                ) : (
                  filteredStudents.map(s => {
                    const strand = strands.find(st => st.id === s.current_strand_id);
                    const sch = scholarships.find(sc => sc.id === s.scholarship_id);
                    const isGrad = isGraduatedStudent(s);
                    const isArch = isArchivedStudent(s);

                    return (
                      <tr key={s.student_record_id} style={{ opacity: isArch ? 0.75 : 1 }}>
                        <td style={{ fontFamily: 'monospace', fontSize: '13px', fontWeight: '700', color: '#8B0000' }}>{s.lrn_id || s.student_id || '—'}</td>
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
                              color: '#8B0000'
                            }}>
                              {s.photo_url ? (
                                <img src={s.photo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                              ) : (
                                `${s.first_name?.[0] ?? ''}${s.last_name?.[0] ?? ''}`
                              )}
                            </div>
                            <div>
                              <div>{s.first_name} {s.middle_name ? s.middle_name[0] + '. ' : ''}{s.last_name}</div>
                              {(!s.photo_url || !s.middle_name || !s.birthdate || !s.address || !s.guardian_name) ? (
                                <span
                                  title="Click to complete post-enrollment profile (Photo, Middle Name, Address, Guardian)"
                                  style={{
                                    display: 'inline-block',
                                    fontSize: '10px',
                                    fontWeight: '600',
                                    color: '#856404',
                                    background: '#fff3cd',
                                    border: '1px solid #ffeeba',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    marginTop: '2px',
                                    cursor: 'pointer'
                                  }}
                                  onClick={() => openEdit(s)}
                                >
                                  Incomplete Profile
                                </span>
                              ) : (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    fontSize: '10px',
                                    fontWeight: '600',
                                    color: '#155724',
                                    background: '#d4edda',
                                    border: '1px solid #c3e6cb',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    marginTop: '2px'
                                  }}
                                >
                                  Profile Complete
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          {formatGradeSection(s.grade_level, s.section_name)}
                        </td>
                        <td>
                          {strand ? (
                            <span style={styles.badgeNeutral}>{strand.strand_code}</span>
                          ) : Number(s.grade_level) >= 11 ? (
                            <span style={{ color: '#dc3545', fontSize: '12px' }}>Unassigned</span>
                          ) : (
                            <span style={{ color: '#aaa' }}>—</span>
                          )}
                        </td>
                        <td>
                          {sch || s.secondary_scholarship_id ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
                              {sch && <span style={styles.badgeScholarship}>{sch.code}</span>}
                              {s.secondary_scholarship_id && (() => {
                                const secS = scholarships.find(sc => String(sc.id) === String(s.secondary_scholarship_id));
                                return secS ? (
                                  <span style={{ ...styles.badgeScholarship, background: '#e0f2fe', color: '#0369a1' }}>
                                    + {secS.code}
                                  </span>
                                ) : null;
                              })()}
                            </div>
                          ) : (
                            <span style={{ color: '#888', fontSize: '12px' }}>None</span>
                          )}
                        </td>
                        <td>
                          {(() => {
                            const t = s.is_repeater ? 'Repeater' : (s.student_type || 'Continuing');
                            const st =
                              t === 'Transferee' ? styles.badgeTransferee :
                              t === 'Repeater' ? styles.badgeRepeater :
                              t === 'New Enrollee' ? styles.badgeNew : null;
                            return st ? <span style={st}>{t}</span> : <span style={{ fontSize: '12px', color: '#555' }}>{t}</span>;
                          })()}
                        </td>
                        <td>
                          <StatusBadge status={s.status} isArchived={isArch} />
                          {(isArch || (s.status || '').toLowerCase() === 'graduated') && s._recordSyLabel && (
                            <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px', fontWeight: '600' }}>
                              S.Y. {s._recordSyLabel}
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button className="btn btn-secondary btn-sm" onClick={() => setViewStudent(s)} title="View Profile">
                              <IcoView />
                            </button>
                            {!isHistoricalYear && !isArch && !isGrad && (
                              <button className="btn btn-secondary btn-sm" onClick={() => openEdit(s)} title="Edit Record">
                                <IcoEdit />
                              </button>
                            )}
                            {!isArch &&
                              !isGrad &&
                              !isHistoricalYear &&
                              !['graduated', 'transferred', 'transferred out', 'dropped', 'inactive'].includes((s.status || 'Active').toLowerCase()) &&
                              Number(s.grade_level) < 12 && (
                              <button
                                className="btn btn-sm"
                                style={{ background: '#15803d', color: '#fff', border: 'none', borderRadius: '4px', padding: '4px 8px', fontSize: '11px', cursor: 'pointer' }}
                                onClick={() => openPromoteModal(s)}
                                title="Verify Grade Completion & Promote to Next Grade"
                              >
                                Promote
                              </button>
                            )}
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => setLoginTarget({
                                name: `${s.first_name} ${s.last_name}`,
                                email: s.email,
                                role: 'student',
                                id: s.student_record_id,
                                type: 'student',
                              })}
                              title="Create Student Portal Login"
                            >
                              <IcoKey />
                            </button>
                            {!isHistoricalYear && !isGrad && (isArch ? (
                              <button className="btn btn-secondary btn-sm" onClick={() => openArchiveModal(s, false)} title="Restore Student">
                                <IcoRestore />
                              </button>
                            ) : (
                              <button className="btn btn-secondary btn-sm" onClick={() => openArchiveModal(s, true)} title="Archive Record">
                                <IcoArchive />
                              </button>
                            ))}
                            {!isHistoricalYear && statusTab !== 'graduated' && statusTab !== 'archived' && !isArchivedOrGraduated(s) && (
                              <button className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(s)} title="Delete Record">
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
      {viewStudent && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setViewStudent(null); }}>
          <div className="modal-content" style={{ maxWidth: '650px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoStudents /> Student Profile: {viewStudent.first_name} {viewStudent.last_name}
              </h3>
              <button className="modal-close" onClick={() => setViewStudent(null)}><IcoClose /></button>
            </div>
            <div className="modal-body" style={{ fontSize: '14px', lineHeight: '1.7' }}>
              {/* Student Photo Header Frame */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                padding: '12px 16px',
                backgroundColor: '#fff8f6',
                border: '1px solid #f2dede',
                borderRadius: '8px',
                marginBottom: '16px'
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
                  flexShrink: 0
                }}>
                  {viewStudent.photo_url ? (
                    <img src={viewStudent.photo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', color: '#8B0000', fontSize: '11px' }}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                      </svg>
                      <span>No Photo</span>
                    </div>
                  )}
                </div>
                <div>
                  <h4 style={{ margin: '0 0 4px 0', color: '#8B0000', fontSize: '17px' }}>
                    {viewStudent.first_name} {viewStudent.middle_name ? viewStudent.middle_name + ' ' : ''}{viewStudent.last_name}
                  </h4>
                  <div style={{ fontSize: '13px', color: '#555' }}>
                    <strong>DepEd LRN:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>{viewStudent.lrn_id || 'Not assigned'}</span>
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 20px', paddingBottom: '16px', borderBottom: '1px solid #eee' }}>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Grade Level:</span> Grade {viewStudent.grade_level}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Section:</span> {cleanSectionName(viewStudent.section_name, viewStudent.grade_level) || 'Unassigned'}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Senior High Strand:</span> {strands.find(st => st.id === viewStudent.current_strand_id)?.strand_name || 'N/A'}</div>
                <div>
                  <span style={{ fontWeight: '600', color: '#8B0000' }}>Scholarship / Grants:</span>{' '}
                  {[
                    scholarships.find(sc => String(sc.id) === String(viewStudent.scholarship_id))?.name,
                    scholarships.find(sc => String(sc.id) === String(viewStudent.secondary_scholarship_id))?.name,
                  ].filter(Boolean).join(' + ') || 'None'}
                </div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Student Category:</span> {viewStudent.is_repeater ? 'Repeater' : (viewStudent.student_type || 'Continuing')}</div>
                <div><span style={{ fontWeight: '600', color: '#8B0000' }}>Enrollment Status:</span> {viewStudent.status || 'Active'}</div>
                {(viewStudent.student_type === 'Transferee' || viewStudent.previous_school) && (
                  <div style={{ gridColumn: '1 / -1', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px', padding: '8px 10px', fontSize: '12px', color: '#78350f' }}>
                    <strong>Previous School Record:</strong> {viewStudent.previous_school || '—'}
                    {viewStudent.previous_school_address ? ` (${viewStudent.previous_school_address})` : ''}
                    {viewStudent.last_grade_completed ? ` • Completed: ${viewStudent.last_grade_completed}` : ''}
                    {viewStudent.last_school_year ? ` (${viewStudent.last_school_year})` : ''}
                  </div>
                )}
              </div>

              <h4 style={{ margin: '14px 0 8px 0', color: '#8B0000' }}>Personal &amp; Contact Information</h4>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 20px' }}>
                <div><span style={{ fontWeight: '600' }}>Gender:</span> {viewStudent.gender || '—'}</div>
                <div><span style={{ fontWeight: '600' }}>Birthdate:</span> {viewStudent.birthdate || '—'} ({viewStudent.age ? `${viewStudent.age} yrs` : '—'})</div>
                <div><span style={{ fontWeight: '600' }}>Email:</span> {viewStudent.email || '—'}</div>
                <div><span style={{ fontWeight: '600' }}>Contact #:</span> {viewStudent.contact_number || '—'}</div>
                <div style={{ gridColumn: '1 / -1' }}><span style={{ fontWeight: '600' }}>Home Address:</span> {viewStudent.address || '—'}</div>
              </div>

              <h4 style={{ margin: '14px 0 8px 0', color: '#8B0000' }}>Parent / Guardian Details</h4>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 20px' }}>
                <div><span style={{ fontWeight: '600' }}>Guardian Name:</span> {viewStudent.guardian_name || '—'}</div>
                <div><span style={{ fontWeight: '600' }}>Relationship:</span> {viewStudent.guardian_relation || 'Parent'}</div>
                <div><span style={{ fontWeight: '600' }}>Emergency Contact:</span> {viewStudent.guardian_contact || '—'}</div>
              </div>
              {viewSiblingInfo && viewSiblingInfo.matchedSiblings.length > 0 && (
                <div style={{ marginTop: '12px', padding: '10px 12px', borderRadius: '6px', background: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: '12.5px', color: '#166534' }}>
                  <div style={{ fontWeight: '700', marginBottom: '4px' }}>
                    Detected Sibling Record(s) ({viewSiblingInfo.matchedSiblings.length})
                  </div>
                  <div style={{ marginBottom: '4px' }}>
                    {viewSiblingInfo.matchedSiblings
                      .map(s => `${s.first_name} ${s.last_name} (Grade ${s.grade_level || '-'}, ${s.student_id || 'Pending ID'})`)
                      .join(', ')}
                  </div>
                  <div style={{ fontSize: '12px' }}>
                    {viewSiblingInfo.alreadyHasSibling
                      ? 'Status: 10% Sibling Discount is currently applied.'
                      : viewSiblingInfo.hasFullWaiver
                        ? 'Status: Ineligible for additional sibling discount (student holds a 100% tuition waiver).'
                        : viewSiblingInfo.eligible
                          ? 'Status: Eligible for 10% Sibling Discount (assignable in Edit Profile, Finance, or Scholarships & Grants).'
                          : 'Status: Siblings matched under same parent/guardian record.'}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setViewStudent(null)}>Close</button>
              {Number(viewStudent.grade_level) < 12 &&
                !viewStudent.is_archived &&
                !isHistoricalYear &&
                !['graduated', 'transferred', 'transferred out', 'dropped', 'inactive'].includes((viewStudent.status || 'Active').toLowerCase()) && (
                <button
                  className="btn btn-secondary"
                  style={{ borderColor: '#15803d', color: '#15803d' }}
                  onClick={() => {
                    const target = viewStudent;
                    setViewStudent(null);
                    openPromoteModal(target);
                  }}
                >
                  Verify Completion &amp; Promote
                </button>
              )}
              {!isHistoricalYear && !(Boolean(viewStudent.is_archived) || ['archived', 'inactive', 'dropped', 'transferred', 'transferred out'].includes((viewStudent.status || '').toLowerCase())) && (
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    const target = viewStudent;
                    setLoginTarget({
                      name: `${target.first_name} ${target.last_name}`,
                      email: target.email,
                      role: 'student',
                      id: target.student_record_id,
                      type: 'student',
                    });
                  }}
                >
                  <IcoKey /> Create Portal Login
                </button>
              )}
              {!isHistoricalYear && !(Boolean(viewStudent.is_archived) || (viewStudent.status || '').toLowerCase() === 'archived') && (
                <button className="btn btn-primary" onClick={() => { const target = viewStudent; setViewStudent(null); openEdit(target); }}>
                  <IcoEdit /> Edit Profile
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Add / Edit Student Modal ── */}
      {modalOpen && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setModalOpen(false); }}>
          <div className="modal-content" style={{ maxWidth: '750px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoAddStudent /> {editStudent ? 'Edit & Complete Student Profile' : 'Register Student Record'}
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

                {editStudent && (
                  <div style={{
                    background: '#e8f4fd',
                    border: '1px solid #b8daff',
                    color: '#004085',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    marginBottom: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    lineHeight: '1.4'
                  }}>
                    <div>
                      <strong>Post-Enrollment Profile Completion:</strong> You can update the student's portrait photo, middle name, residential address, parent/guardian details, or academic section here anytime after initial enrollment intake.
                    </div>
                  </div>
                )}

                {/* Student Photo Upload Frame */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '20px',
                  padding: '14px 18px',
                  backgroundColor: '#fff8f6',
                  border: '1px solid #f2dede',
                  borderRadius: '10px',
                  marginBottom: '20px',
                }}>
                  <div style={{
                    width: '80px',
                    height: '80px',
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
                      <img src={form.photo_url} alt="Student Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', color: '#8B0000', fontSize: '11px' }}>
                        <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                        </svg>
                        <span>No Photo</span>
                      </div>
                    )}
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#8B0000', marginBottom: '4px' }}>
                      Student ID Picture / Portrait (Teacher &amp; Admin)
                    </label>
                    <div style={{ fontSize: '12px', color: '#666', marginBottom: '8px' }}>
                      Upload 2x2 or portrait photo (JPEG / PNG, max 5MB). Photo will be visible on the Student Portal and Transcripts.
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
                        Upload Photo
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handlePhotoUpload}
                          style={{ display: 'none' }}
                        />
                      </label>
                      {form.photo_url && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ background: '#dc3545', color: '#fff', border: 'none' }}
                          onClick={() => setForm(f => ({ ...f, photo_url: '' }))}
                        >
                          Remove Photo
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Section 1: Identification & Registration Type */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    1. DepEd Identification &amp; Enrollment Type
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>DepEd LRN (12 Digits)</label>
                      <input
                        value={form.lrn_id}
                        onChange={e => setForm(f => ({ ...f, lrn_id: e.target.value.replace(/\D/g, '') }))}
                        placeholder="12-digit Learner Reference Number"
                        maxLength={12}
                      />
                    </div>
                    <div className="form-group">
                      <label>Student Enrollment Type</label>
                      <select
                        value={form.student_type}
                        onChange={e => setForm(f => ({ ...f, student_type: e.target.value, is_repeater: e.target.value === 'Repeater' }))}
                      >
                        <option value="New Enrollee">New Enrollee (Grade 1 &amp; Grade 7 Only)</option>
                        <option value="Continuing">Continuing (Old Student)</option>
                        <option value="Repeater">Repeater (Retained in Current Grade)</option>
                        <option value="Transferee">Transferee</option>
                        <option value="Returnee">Returnee</option>
                      </select>
                    </div>
                  </div>
                  {form.student_type === 'Transferee' && (
                    <div style={{ marginTop: '12px', padding: '12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px' }}>
                      <div style={{ fontSize: '12px', fontWeight: '700', color: '#92400e', marginBottom: '8px' }}>Transferee Previous School Records</div>
                      <div className="form-grid">
                        <div className="form-group">
                          <label>Previous School Name *</label>
                          <input
                            value={form.previous_school}
                            onChange={e => setForm(f => ({ ...f, previous_school: e.target.value }))}
                            placeholder="Previous school attended"
                            required
                          />
                        </div>
                        <div className="form-group">
                          <label>Previous School Address</label>
                          <input
                            value={form.previous_school_address}
                            onChange={e => setForm(f => ({ ...f, previous_school_address: e.target.value }))}
                          />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label>Last Grade Completed</label>
                          <input
                            value={form.last_grade_completed}
                            onChange={e => setForm(f => ({ ...f, last_grade_completed: e.target.value }))}
                          />
                        </div>
                        <div className="form-group">
                          <label>Last School Year</label>
                          <input
                            value={form.last_school_year}
                            onChange={e => setForm(f => ({ ...f, last_school_year: e.target.value }))}
                          />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label>School Months Elapsed Before Transfer (0–9)</label>
                          <input
                            type="number"
                            min={0}
                            max={9}
                            value={form.months_elapsed}
                            onChange={e => setForm(f => ({ ...f, months_elapsed: e.target.value }))}
                          />
                        </div>
                      </div>
                    </div>
                  )}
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
                      <label>Gender *</label>
                      <select value={form.gender} onChange={e => setForm(f => ({ ...f, gender: e.target.value }))} required>
                        <option value="">Select gender</option>
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Birthdate (DD/MM/YYYY)</label>
                      <input type="date" value={form.birthdate} onChange={e => setForm(f => ({ ...f, birthdate: e.target.value }))} />
                    </div>
                    <div className="form-group">
                      <label>Age</label>
                      <input type="number" min="3" max="30" value={form.age} onChange={e => setForm(f => ({ ...f, age: e.target.value }))} />
                    </div>
                  </div>
                </div>

                {/* Section 3: Academic Placement & Section */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    3. Academic Placement &amp; Grants
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Grade Level (1–12) *</label>
                      <select
                        value={form.grade_level}
                        onChange={e => setForm(f => ({ ...f, grade_level: e.target.value, current_section_id: '', section_name: '', current_strand_id: '' }))}
                        required
                      >
                        <option value="">Select Grade Level...</option>
                        {GRADE_OPTIONS.map(g => (
                          <option key={g.value} value={g.value}>{g.label}</option>
                        ))}
                      </select>
                    </div>

                    {/* Section Selector */}
                    <div className="form-group">
                      <label>Assigned Section</label>
                      {availableSections.length > 0 ? (
                        <select
                          value={form.current_section_id}
                          onChange={e => {
                            const secId = e.target.value;
                            const secObj = sections.find(s => String(s.id) === String(secId));
                            setForm(f => ({
                              ...f,
                              current_section_id: secId,
                              section_name: secObj ? cleanSectionName(secObj.section_name, form.grade_level) : '',
                            }));
                          }}
                        >
                          <option value="">Select Section...</option>
                          {availableSections.map(sec => (
                            <option key={sec.id} value={sec.id}>
                              {cleanSectionName(sec.section_name, form.grade_level)} {sec.room_number ? `(${sec.room_number})` : ''}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={form.section_name}
                          onChange={e => setForm(f => ({ ...f, section_name: e.target.value }))}
                          placeholder="e.g. Diamond, Emerald"
                        />
                      )}
                    </div>

                    {/* SHS Strand (If Grade 11 or 12) */}
                    {Number(form.grade_level) >= 11 && (
                      <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                        <label style={{ color: '#0056b3', fontWeight: '600' }}>Senior High School (SHS) Strand *</label>
                        <select
                          value={form.current_strand_id}
                          onChange={e => setForm(f => ({ ...f, current_strand_id: e.target.value }))}
                          required
                        >
                          <option value="">Select SHS Strand...</option>
                          {strands.map(st => (
                            <option key={st.id} value={st.id}>{st.strand_code} — {st.strand_name}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Stacked Scholarships / Grants */}
                    <div className="form-group">
                      <label>Primary Scholarship Grant (e.g. ESC)</label>
                      <select
                        value={form.scholarship_id}
                        onChange={e => setForm(f => ({ ...f, scholarship_id: e.target.value }))}
                      >
                        <option value="">No Scholarship (Standard Tuition)</option>
                        {scholarships.map(sc => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name} ({sc.discount_type === 'percentage' ? `${sc.discount_value}% OFF` : `₱${sc.discount_value} Subsidy`})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Secondary Stackable Discount (e.g. Sibling Discount)</label>
                      <select
                        value={form.secondary_scholarship_id}
                        onChange={e => setForm(f => ({ ...f, secondary_scholarship_id: e.target.value }))}
                      >
                        <option value="">None</option>
                        {scholarships
                          .filter(sc => String(sc.id) !== String(form.scholarship_id))
                          .map(sc => (
                            <option key={sc.id} value={sc.id}>
                              {sc.name} ({sc.discount_type === 'percentage' ? `${sc.discount_value}% OFF` : `₱${sc.discount_value} Subsidy`})
                            </option>
                          ))}
                      </select>
                    </div>

                    {editStudent && form.student_type !== 'Repeater' && Number(form.grade_level) > Number(editStudent.grade_level) && (
                      <div className="form-group" style={{ gridColumn: '1 / -1', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '10px 12px' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', color: '#991b1b', margin: 0, fontWeight: '600' }}>
                          <input
                            type="checkbox"
                            checked={Boolean(form.completion_confirmed)}
                            onChange={e => setForm(f => ({ ...f, completion_confirmed: e.target.checked }))}
                          />
                          Confirm Grade {editStudent.grade_level} Completion &amp; Authorize Promotion to Grade {form.grade_level}
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {/* Section 4: Contact & Guardian Details */}
                <div style={{ marginBottom: '20px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    4. Contact &amp; Guardian Information
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Student Email</label>
                      <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="student@gmail.com" />
                    </div>
                    <div className="form-group">
                      <label>Student Mobile Contact</label>
                      <input value={form.contact_number} onChange={e => setForm(f => ({ ...f, contact_number: e.target.value }))} placeholder="09XX-XXX-XXXX" />
                    </div>
                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <label>Home Address</label>
                      <input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Barangay, City, Province" />
                    </div>
                    <div className="form-group">
                      <label>Parent / Guardian Name</label>
                      <input value={form.guardian_name} onChange={e => setForm(f => ({ ...f, guardian_name: e.target.value }))} placeholder="Full Name" />
                    </div>
                    <div className="form-group">
                      <label>Relationship</label>
                      <select value={form.guardian_relation} onChange={e => setForm(f => ({ ...f, guardian_relation: e.target.value }))}>
                        <option value="Parent">Parent (Mother/Father)</option>
                        <option value="Guardian">Legal Guardian</option>
                        <option value="Grandparent">Grandparent</option>
                        <option value="Sibling">Elder Sibling</option>
                        <option value="Relative">Relative</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Guardian Emergency Contact</label>
                      <input value={form.guardian_contact} onChange={e => setForm(f => ({ ...f, guardian_contact: e.target.value }))} placeholder="09XX-XXX-XXXX" />
                    </div>
                  </div>
                  {editSiblingInfo && editSiblingInfo.matchedSiblings.length > 0 && (
                    <div style={{ marginTop: '12px', padding: '10px 12px', borderRadius: '6px', background: '#f0fdf4', border: '1px solid #bbf7d0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <div style={{ fontSize: '12.5px', color: '#166534' }}>
                        <div style={{ fontWeight: '700' }}>
                          Sibling Record Detected ({editSiblingInfo.matchedSiblings.length})
                        </div>
                        <div>
                          Matches {editSiblingInfo.matchedSiblings.map(s => `${s.first_name} ${s.last_name} (Gr. ${s.grade_level || '-'})`).join(', ')} under the same parent/guardian record.
                        </div>
                        <div style={{ fontSize: '12px', marginTop: '2px' }}>
                          {editSiblingInfo.alreadyHasSibling
                            ? '10% Sibling Discount is selected in Academic Placement & Grants above.'
                            : editSiblingInfo.hasFullWaiver
                              ? 'Skipped by policy: student already has a 100% tuition waiver.'
                              : editSiblingInfo.eligible
                                ? 'Eligible for 10% Sibling Discount.'
                                : 'No active Sibling Discount program configured in Scholarships.'}
                        </div>
                      </div>
                      {editSiblingInfo.eligible && !editSiblingInfo.alreadyHasSibling && editSiblingInfo.siblingGrant && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ borderColor: '#15803d', color: '#15803d', background: '#fff' }}
                          onClick={() => {
                            const grantId = String(editSiblingInfo.siblingGrant.id);
                            setForm(f => ({
                              ...f,
                              secondary_scholarship_id: !f.secondary_scholarship_id || f.scholarship_id ? grantId : f.secondary_scholarship_id,
                              scholarship_id: f.secondary_scholarship_id && !f.scholarship_id ? grantId : f.scholarship_id,
                            }));
                          }}
                        >
                          Apply 10% Sibling Discount
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Section 5: Account Status & Lifecycle */}
                <div style={{ marginBottom: '10px' }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#8B0000', borderBottom: '2px solid #e9ecef', paddingBottom: '6px' }}>
                    5. Student Lifecycle &amp; Archiving
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Status</label>
                      <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value, is_archived: e.target.value === 'Archived' }))}>
                        <option value="Active">Active Enrollee</option>
                        <option value="Inactive">Inactive</option>
                        <option value="Dropped">Dropped</option>
                        <option value="Graduated">Graduated (Completed)</option>
                        <option value="Transferred">Transferred Out</option>
                        <option value="Archived">Archived</option>
                      </select>
                    </div>
                  </div>
                </div>

              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving Record...' : editStudent ? 'Save Changes' : 'Register Student'}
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
                  <><IcoArchive /> Archive Student Record</>
                ) : (
                  <><IcoRestore /> Restore Student Record</>
                )}
              </h3>
              <button className="modal-close" onClick={() => setArchiveTarget(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '15px', color: '#222', lineHeight: '1.6' }}>
                Are you sure you want to {archiveTarget.shouldArchive ? 'archive' : 'restore'}{' '}
                <strong>{archiveTarget.student.first_name} {archiveTarget.student.last_name}</strong>?
              </p>
              <div style={{ fontSize: '13px', color: '#555', marginTop: '12px', background: '#f8f9fa', padding: '12px 14px', borderRadius: '8px', border: '1px solid #e9ecef', lineHeight: '1.5' }}>
                {archiveTarget.shouldArchive ? (
                  <>
                    <strong>What happens when archived:</strong> The student is removed from active class lists, but their full academic history, past grades, and payment receipts are <strong>permanently preserved</strong>.
                  </>
                ) : archiveTarget.student.hasSyEnrollment === false ? (
                  <>
                    <strong>Re-Enrollment Required:</strong> This student was archived from a previous school year and is not yet enrolled in <strong>S.Y. {currentSy?.year_label || 'Active'}</strong>. Continuing will open <strong>Enrollment Intake</strong> so you can promote or re-enroll them into the active school year.
                  </>
                ) : (
                  <>
                    <strong>What happens when restored:</strong> The student returns to the active enrollment roster.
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
                {archiveTarget.shouldArchive
                  ? 'Yes, Archive Student'
                  : archiveTarget.student.hasSyEnrollment === false
                    ? 'Restore & Re-Enroll Student'
                    : 'Yes, Restore Student'}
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
              <h3 className="modal-title"><IcoTrash /> Delete Student Record</h3>
              <button className="modal-close" onClick={() => setDeleteTarget(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '14px', color: '#444', lineHeight: '1.6' }}>
                Are you sure you want to permanently delete <strong>{deleteTarget.first_name} {deleteTarget.last_name}</strong>?
              </p>
              <p style={{ fontSize: '12px', color: '#dc3545', marginTop: '8px' }}>
                <em>Tip: If this student has graduated or transferred, use the <strong>Archive</strong> button instead to preserve their historical transcript.</em>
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

      {/* ── Grade Completion Confirmation & Promotion Modal ── */}
      {promoteTarget && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget && !promoteTarget.saving) setPromoteTarget(null); }}>
          <div className="modal-content" style={{ maxWidth: '520px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoStudents /> Verify Grade Completion &amp; Promote</h3>
              <button className="modal-close" onClick={() => !promoteTarget.saving && setPromoteTarget(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              <div style={{ background: '#f8f9fa', border: '1px solid #e9ecef', borderRadius: '8px', padding: '12px 14px', marginBottom: '14px' }}>
                <div style={{ fontWeight: '700', color: '#8B0000', fontSize: '15px' }}>
                  {promoteTarget.student.first_name} {promoteTarget.student.last_name}
                </div>
                <div style={{ fontSize: '13px', color: '#555', marginTop: '3px' }}>
                  Current Level: <strong>Grade {promoteTarget.student.grade_level}</strong> &rarr; Promoting to:{' '}
                  <strong>Grade {Number(promoteTarget.student.grade_level || 1) + 1}</strong>
                </div>
              </div>

              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '12px 14px', marginBottom: '14px', fontSize: '13px', color: '#1e3a8a' }}>
                {promoteTarget.loadingGrades
                  ? 'Inspecting student academic grade records...'
                  : promoteTarget.count > 0
                    ? `Grade Records Found: ${promoteTarget.count} entry(s) | Average: ${promoteTarget.avg} | Passed: ${promoteTarget.count - promoteTarget.failedCount}, Failing (<75): ${promoteTarget.failedCount}`
                    : 'No digital grade entries found on file. Confirm physical Form 138 / Report Card before approving promotion.'}
              </div>

              {(() => {
                const nextGrade = Number(promoteTarget.student.grade_level || 1) + 1;
                const nextSections = sections.filter(sec => Number(sec.grade_level) === nextGrade);
                return (
                  <>
                    {nextGrade >= 11 && (
                      <div className="form-group">
                        <label style={{ color: '#0056b3', fontWeight: '600' }}>Senior High School (SHS) Strand *</label>
                        <select
                          value={promoteTarget.strand_id || ''}
                          onChange={e => setPromoteTarget(prev => ({ ...prev, strand_id: e.target.value }))}
                          required
                        >
                          <option value="">Select SHS Strand...</option>
                          {strands.map(st => (
                            <option key={st.id} value={st.id}>{st.strand_code} — {st.strand_name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {nextSections.length > 0 && (
                      <div className="form-group">
                        <label>Assign Next Grade Section (One Section Only — Optional)</label>
                        <select
                          value={promoteTarget.nextSectionId}
                          onChange={e => setPromoteTarget(prev => ({ ...prev, nextSectionId: e.target.value }))}
                        >
                          <option value="">Assign section later...</option>
                          {nextSections.map(sec => (
                            <option key={sec.id} value={sec.id}>
                              {cleanSectionName(sec.section_name, nextGrade)} {sec.room_number ? `(${sec.room_number})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                );
              })()}

              <label style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '12px',
                background: promoteTarget.confirmed ? '#f0fdf4' : '#fef2f2',
                border: `1px solid ${promoteTarget.confirmed ? '#86efac' : '#fecaca'}`,
                borderRadius: '8px',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: '600',
                color: promoteTarget.confirmed ? '#166534' : '#991b1b',
              }}>
                <input
                  type="checkbox"
                  checked={promoteTarget.confirmed}
                  onChange={e => setPromoteTarget(prev => ({ ...prev, confirmed: e.target.checked }))}
                />
                I confirm that this student has completed Grade {promoteTarget.student.grade_level} requirements and authorize promotion to Grade {Number(promoteTarget.student.grade_level || 1) + 1}.
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPromoteTarget(null)}
                disabled={promoteTarget.saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  !promoteTarget.confirmed ||
                  promoteTarget.saving ||
                  (Number(promoteTarget.student.grade_level || 1) + 1 >= 11 && !promoteTarget.strand_id)
                }
                onClick={handleConfirmPromote}
              >
                {promoteTarget.saving ? 'Promoting...' : `Confirm & Promote to Grade ${Number(promoteTarget.student.grade_level || 1) + 1}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ── Status Badge Subcomponent ── */
function StatusBadge({ status, isArchived }) {
  if (isArchived) return <span style={styles.badgeArchived}>Archived</span>;

  const s = (status ?? 'active').toLowerCase();
  if (s === 'active') return <span style={styles.badgeActive}>Active</span>;
  if (s === 'graduated') return <span style={styles.badgeGraduated}>Graduated</span>;
  if (s === 'transferred') return <span style={styles.badgeTransferred}>Transferred</span>;
  if (s === 'inactive') return <span style={styles.badgeInactive}>Inactive</span>;
  return <span style={styles.badgeInactive}>{status ?? 'Active'}</span>;
}

/* ── Inline Styles ── */
const styles = {
  badgeActive: {
    display: 'inline-block',
    background: '#e6f4ea',
    color: '#137333',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeGraduated: {
    display: 'inline-block',
    background: '#e8f0fe',
    color: '#1a73e8',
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
  badgeNeutral: {
    display: 'inline-block',
    background: '#e8f0fe',
    color: '#1a73e8',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeScholarship: {
    display: 'inline-block',
    background: '#e6f4ea',
    color: '#0d652d',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '700',
  },
  badgeTransferee: {
    display: 'inline-block',
    background: '#fef3c7',
    color: '#92400e',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '700',
  },
  badgeRepeater: {
    display: 'inline-block',
    background: '#ede9fe',
    color: '#5b21b6',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '700',
  },
  badgeNew: {
    display: 'inline-block',
    background: '#e8f0fe',
    color: '#1a73e8',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '11px',
    fontWeight: '600',
  },
};
