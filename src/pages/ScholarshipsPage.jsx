import { useEffect, useState, useCallback, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { logDbError } from '../lib/supabaseClient';
import { formatGradeSection } from '../utils/formatters';
import { fetchFeeMatrix } from '../utils/feeMatrix';
import {
  findMatchedSiblings,
  findSiblingGrant,
  isFullTuitionWaiver,
  isSiblingDiscount,
  calculateProratedGrantValue,
} from '../utils/financeRules';
import {
  ASSISTANCE_CATEGORIES,
  ASSISTANCE_STATUS_OPTIONS,
  VALIDITY_PERIOD_OPTIONS,
  inferGrantCategory,
  fetchAssistanceRegistry,
  saveAssistanceRegistry,
  syncStudentAssistanceToFinance,
} from '../utils/assistanceRegistry';

/* ── SVG Icons ─────────────────────────────────────────── */
function IcoGrant() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="6" />
      <path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" />
    </svg>
  );
}
function IcoAdd() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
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
function IcoEdit() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}
function IcoTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" /><path d="M14 11v6" />
    </svg>
  );
}
function IcoExport() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

const peso = (n) =>
  `₱${Number(n ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const EMPTY_ASSIGNMENT_FORM = {
  student_record_id: '',
  scholarship_id: '',
  grant_category: 'ESC Grantee',
  assistance_name: '',
  assistance_code: '',
  discount_type: 'fixed_amount',
  discount_value: '',
  eligibility_requirements: '',
  requirements_verified: true,
  validity_period: 'Full School Year',
  valid_from: '',
  valid_until: '',
  status: 'Approved',
  remarks: '',
  is_carried_over: false,
  prorate_with_transferee: false,
  previous_school: '',
  certificate_number: '',
};

const EMPTY_PROGRAM_FORM = {
  name: '',
  code: '',
  discount_type: 'percentage',
  discount_value: 100,
  description: '',
  is_active: true,
};

export default function ScholarshipsPage() {
  const { supabase, selectedSchoolYear, activeSchoolYear, selectedQuarter, activeQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;

  const [activeTab, setActiveTab] = useState('recipients'); // 'recipients' | 'programs'
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [errorBanner, setErrorBanner] = useState('');

  // Core data
  const [students, setStudents] = useState([]);
  const [allStudentsRaw, setAllStudentsRaw] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [finances, setFinances] = useState([]);
  const [scholarships, setScholarships] = useState([]);
  const [feeMatrix, setFeeMatrix] = useState(null);
  const [registryEntries, setRegistryEntries] = useState([]);

  // Filters
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [verifiedFilter, setVerifiedFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [programSearch, setProgramSearch] = useState('');
  const [programStatusFilter, setProgramStatusFilter] = useState('');

  // Assign / Edit Student Assistance Modal
  const [assignModal, setAssignModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [assignForm, setAssignForm] = useState(EMPTY_ASSIGNMENT_FORM);
  const [savingAssign, setSavingAssign] = useState(false);
  const [assignError, setAssignError] = useState('');

  // Program Catalog Modal
  const [programModal, setProgramModal] = useState(false);
  const [editingProgram, setEditingProgram] = useState(null);
  const [programForm, setProgramForm] = useState(EMPTY_PROGRAM_FORM);
  const [savingProgram, setSavingProgram] = useState(false);
  const [programError, setProgramError] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorBanner('');
    try {
      const [stuRes, enrRes, secRes, finRes, schRes, feesData, regData] = await Promise.all([
        supabase.from('students').select('*').order('last_name', { ascending: true }),
        currentSy?.id
          ? supabase.from('enrollments').select('*').eq('school_year_id', currentSy.id).order('created_at', { ascending: false })
          : Promise.resolve({ data: [] }),
        currentSy?.id
          ? supabase.from('sections').select('id, section_name, grade_level').eq('school_year_id', currentSy.id)
          : Promise.resolve({ data: [] }),
        currentSy?.id
          ? (currentSy?.year_label
              ? supabase.from('student_finances').select('*').or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`)
              : supabase.from('student_finances').select('*').eq('school_year_id', currentSy.id))
          : supabase.from('student_finances').select('*'),
        supabase.from('scholarships').select('*').order('name', { ascending: true }),
        fetchFeeMatrix(supabase),
        fetchAssistanceRegistry(supabase),
      ]);

      const queryErrors = [
        stuRes.error && { label: 'students', err: stuRes.error },
        enrRes.error && { label: 'enrollments', err: enrRes.error },
        secRes.error && { label: 'sections', err: secRes.error },
        finRes.error && { label: 'student_finances', err: finRes.error },
        schRes.error && { label: 'scholarships', err: schRes.error },
      ].filter(Boolean);
      if (queryErrors.length > 0) {
        queryErrors.forEach(({ label, err }) => logDbError(`ScholarshipsPage.${label}`, err));
        setErrorBanner(
          `Database read error (${queryErrors.map(q => `${q.label}: ${q.err.message}`).join('; ')})`
        );
      }

      const rawStu = stuRes.data ?? [];
      setAllStudentsRaw(rawStu);

      const enrList = (enrRes.data ?? []).filter(e => !['Dropped', 'Transferred Out'].includes(e.enrollment_status));
      const latestEnrByStu = new Map();
      for (const e of enrList) {
        if (!e.student_record_id || latestEnrByStu.has(e.student_record_id)) continue;
        latestEnrByStu.set(e.student_record_id, e);
      }

      const secById = new Map((secRes.data ?? []).map(sc => [String(sc.id), sc]));
      const syStudents = currentSy?.id
        ? rawStu
            .filter(s => latestEnrByStu.has(s.student_record_id))
            .map(s => {
              const e = latestEnrByStu.get(s.student_record_id);
              const secObj = e.section_id ? secById.get(String(e.section_id)) : null;
              return {
                ...s,
                grade_level: e.grade_level ?? secObj?.grade_level ?? s.grade_level,
                section_name: secObj?.section_name || (isHistoricalYear ? '' : s.section_name),
                scholarship_id: e.scholarship_id ?? s.scholarship_id,
                secondary_scholarship_id: e.secondary_scholarship_id ?? s.secondary_scholarship_id,
              };
            })
        : rawStu;

      setStudents(syStudents);
      setEnrollments(Array.from(latestEnrByStu.values()));
      setFinances(finRes.data ?? []);
      setScholarships(schRes.data ?? []);
      setFeeMatrix(feesData);
      setRegistryEntries(regData ?? []);
    } catch (err) {
      setErrorBanner(err.message || 'Failed to load financial assistance records.');
    } finally {
      setLoading(false);
    }
  }, [supabase, currentSy, isHistoricalYear]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs when S.Y. changes
    fetchData();
  }, [fetchData]);

  /* Build combined S.Y.-scoped assistance rows (explicit registry entries + existing finance/enrollment links not yet detailed in registry) */
  const syEntries = useMemo(() => {
    const syId = currentSy?.id ? String(currentSy.id) : '';
    const syLabel = currentSy?.year_label || '';

    const explicitForSy = (registryEntries ?? []).filter(entry => {
      if (syId && entry.school_year_id) return String(entry.school_year_id) === syId;
      if (syLabel && entry.school_year) return entry.school_year === syLabel;
      return !currentSy;
    });

    const seenKeys = new Set(
      explicitForSy.map(r => `${r.student_record_id}::${r.scholarship_id || r.assistance_code || r.assistance_name}`)
    );

    // Derive fallback cards for seeded / enrollment-created scholarships so every scholar appears immediately
    const derived = [];
    for (const stu of students) {
      const enr = enrollments.find(e => e.student_record_id === stu.student_record_id) || null;
      const fin = finances.find(f => f.student_record_id === stu.student_record_id) || null;
      const priId = fin ? fin.scholarship_id : (enr?.scholarship_id ?? stu.scholarship_id);
      const secId = fin ? fin.secondary_scholarship_id : (enr?.secondary_scholarship_id ?? stu.secondary_scholarship_id);

      [priId, secId].filter(Boolean).forEach((grantId, idx) => {
        const key = `${stu.student_record_id}::${grantId}`;
        if (seenKeys.has(key)) return;
        const sch = scholarships.find(sc => String(sc.id) === String(grantId));
        if (!sch) return;
        seenKeys.add(key);
        derived.push({
          id: `linked-${stu.student_record_id}-${sch.id}-${idx}`,
          isDerived: true,
          student_record_id: stu.student_record_id,
          school_year_id: currentSy?.id || null,
          school_year: syLabel,
          scholarship_id: sch.id,
          grant_category: inferGrantCategory(sch),
          assistance_name: sch.name,
          assistance_code: sch.code,
          discount_type: sch.discount_type,
          discount_value: sch.discount_value,
          eligibility_requirements: sch.description || 'Verified at Enrollment / Cashier Assessment',
          requirements_verified: true,
          validity_period: 'Full School Year',
          valid_from: currentSy?.start_date || '',
          valid_until: currentSy?.end_date || '',
          status: 'Approved',
          remarks: 'Linked from Enrollment / Finance record',
        });
      });
    }

    return [...explicitForSy, ...derived].map(entry => {
      const stu = students.find(s => String(s.student_record_id) === String(entry.student_record_id))
        || allStudentsRaw.find(s => String(s.student_record_id) === String(entry.student_record_id))
        || null;
      const fin = finances.find(f => String(f.student_record_id) === String(entry.student_record_id)) || null;
      const matchedSiblings = stu ? findMatchedSiblings(stu, students.length > 0 ? students : allStudentsRaw) : [];
      return { ...entry, student: stu, finance: fin, matchedSiblings };
    });
  }, [registryEntries, currentSy, students, allStudentsRaw, enrollments, finances, scholarships]);

  /* Eligible siblings in the selected S.Y. that do not yet have a 10% sibling discount applied */
  const eligibleSiblingCandidates = useMemo(() => {
    const siblingGrant = findSiblingGrant(scholarships);
    if (!siblingGrant) return [];
    const out = [];
    for (const stu of students) {
      const siblings = findMatchedSiblings(stu, students);
      if (siblings.length === 0) continue;
      const stuEntries = syEntries.filter(
        e => String(e.student_record_id) === String(stu.student_record_id) && e.status === 'Approved'
      );
      const alreadyHasSib = stuEntries.some(
        e => isSiblingDiscount({ code: e.assistance_code, name: e.assistance_name }) || e.grant_category === 'Sibling Discount'
      );
      const hasFullWaiver = stuEntries.some(e => isFullTuitionWaiver(e));
      if (!alreadyHasSib && !hasFullWaiver) {
        out.push({ student: stu, siblings, siblingGrant });
      }
    }
    return out;
  }, [students, syEntries, scholarships]);

  const filteredEntries = syEntries.filter(entry => {
    if (categoryFilter && entry.grant_category !== categoryFilter) return false;
    if (statusFilter && entry.status !== statusFilter) return false;
    if (verifiedFilter === 'verified' && !entry.requirements_verified) return false;
    if (verifiedFilter === 'pending' && entry.requirements_verified) return false;
    if (gradeFilter && Number(entry.student?.grade_level) !== Number(gradeFilter)) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const s = entry.student;
      const hay = [
        s ? `${s.first_name || ''} ${s.last_name || ''}` : '',
        s?.lrn_id || '',
        s?.student_id || '',
        s?.section_name || '',
        entry.assistance_name || '',
        entry.assistance_code || '',
        entry.grant_category || '',
        entry.previous_school || '',
        entry.certificate_number || '',
        entry.remarks || '',
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredPrograms = scholarships.filter(s => {
    if (s.is_archived) return false;
    if (programStatusFilter === 'active' && s.is_active === false) return false;
    if (programStatusFilter === 'inactive' && s.is_active !== false) return false;
    if (programSearch.trim()) {
      const q = programSearch.trim().toLowerCase();
      const hay = `${s.name || ''} ${s.code || ''} ${s.description || ''} ${inferGrantCategory(s)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // KPIs
  const approvedEntries = syEntries.filter(e => e.status === 'Approved');
  const uniqueRecipientCount = new Set(approvedEntries.map(e => e.student_record_id)).size;
  const escVoucherCount = approvedEntries.filter(e =>
    ['ESC Grantee', 'SHS Voucher Beneficiary'].includes(e.grant_category)
  ).length;
  const scholarOtherCount = approvedEntries.filter(e =>
    !['ESC Grantee', 'SHS Voucher Beneficiary'].includes(e.grant_category)
  ).length;
  const totalAppliedValue = approvedEntries.reduce((sum, e) => {
    const fin = e.finance;
    if (fin && Array.isArray(fin.discount_breakdown)) {
      const b = fin.discount_breakdown.find(
        x => String(x.code || '').toLowerCase() === String(e.assistance_code || '').toLowerCase() ||
             String(x.name || '').toLowerCase() === String(e.assistance_name || '').toLowerCase()
      );
      if (b) return sum + Number(b.amount || 0);
    }
    return sum + (e.discount_type === 'fixed_amount' ? Number(e.discount_value || 0) : 0);
  }, 0);

  function openAssignModal(entry = null) {
    if (isHistoricalYear) {
      alert(`Switch back to the Active School Year before modifying assistance grants.`);
      return;
    }
    setAssignError('');
    if (entry) {
      const matchedStudent = students.find(s => String(s.student_record_id) === String(entry.student_record_id));
      const isCarry = Boolean(entry.is_carried_over || entry.grant_category === 'Carried-Over Grant (Transferee)');
      setEditingEntry(entry);
      setAssignForm({
        student_record_id: String(entry.student_record_id),
        scholarship_id: entry.scholarship_id ? String(entry.scholarship_id) : 'custom',
        grant_category: entry.grant_category || 'ESC Grantee',
        assistance_name: entry.assistance_name || '',
        assistance_code: entry.assistance_code || '',
        discount_type: entry.discount_type || 'fixed_amount',
        discount_value: String(entry.discount_value ?? ''),
        eligibility_requirements: entry.eligibility_requirements || '',
        requirements_verified: entry.requirements_verified !== false,
        validity_period: entry.validity_period || 'Full School Year',
        valid_from: entry.valid_from || currentSy?.start_date || '',
        valid_until: entry.valid_until || currentSy?.end_date || '',
        status: entry.status || 'Approved',
        remarks: entry.remarks || '',
        is_carried_over: isCarry,
        prorate_with_transferee: Boolean(entry.prorate_with_transferee ?? isCarry),
        previous_school: entry.previous_school || matchedStudent?.previous_school || '',
        certificate_number: entry.certificate_number || '',
      });
    } else {
      const firstActiveSch = scholarships.find(s => !s.is_archived && s.is_active !== false) || null;
      setEditingEntry(null);
      setAssignForm({
        ...EMPTY_ASSIGNMENT_FORM,
        scholarship_id: firstActiveSch ? String(firstActiveSch.id) : 'custom',
        grant_category: firstActiveSch ? inferGrantCategory(firstActiveSch) : 'ESC Grantee',
        assistance_name: firstActiveSch?.name || '',
        assistance_code: firstActiveSch?.code || '',
        discount_type: firstActiveSch?.discount_type || 'fixed_amount',
        discount_value: firstActiveSch ? String(firstActiveSch.discount_value) : '',
        eligibility_requirements: firstActiveSch?.description || '',
        valid_from: currentSy?.start_date || '',
        valid_until: currentSy?.end_date || '',
      });
    }
    setAssignModal(true);
  }

  function handleProgramPick(schId) {
    if (schId === 'custom') {
      setAssignForm(f => ({ ...f, scholarship_id: 'custom' }));
      return;
    }
    const sch = scholarships.find(s => String(s.id) === String(schId));
    if (!sch) return;
    setAssignForm(f => ({
      ...f,
      scholarship_id: String(sch.id),
      grant_category: inferGrantCategory(sch),
      assistance_name: sch.name,
      assistance_code: sch.code,
      discount_type: sch.discount_type,
      discount_value: String(sch.discount_value),
      eligibility_requirements: f.eligibility_requirements || sch.description || '',
    }));
  }

  async function persistAndSync(nextRegistry, targetStudentId) {
    await saveAssistanceRegistry(supabase, nextRegistry);
    const syId = currentSy?.id ? String(currentSy.id) : '';
    const syLabel = currentSy?.year_label || '';

    const stu = students.find(s => String(s.student_record_id) === String(targetStudentId))
      || allStudentsRaw.find(s => String(s.student_record_id) === String(targetStudentId));
    const enr = enrollments.find(e => String(e.student_record_id) === String(targetStudentId)) || null;
    const fin = finances.find(f => String(f.student_record_id) === String(targetStudentId)) || null;

    const stuSyGrants = nextRegistry.filter(
      r => String(r.student_record_id) === String(targetStudentId) &&
        ((syId && String(r.school_year_id || '') === syId) || (syLabel && r.school_year === syLabel))
    );

    // Also include derived non-overridden linked grants if any remain on the finance/enrollment row outside this registry edit
    if (stu && currentSy?.id) {
      await syncStudentAssistanceToFinance({
        supabase,
        student: stu,
        enrollment: enr,
        financeRow: fin,
        schoolYear: currentSy,
        isActiveSchoolYear: !isHistoricalYear,
        syAssignments: stuSyGrants,
        scholarships,
        feeMatrix,
      });
    }
  }

  async function handleVerifyAndApprove(entry) {
    if (isHistoricalYear || !entry) return;
    setErrorBanner('');
    setNotice('');
    try {
      const stuIdNum = Number(entry.student_record_id);
      const syId = currentSy?.id ? String(currentSy.id) : '';
      const syLabel = currentSy?.year_label || '';
      const approvedRecord = {
        ...entry,
        isDerived: undefined,
        student: undefined,
        finance: undefined,
        matchedSiblings: undefined,
        school_year_id: entry.school_year_id || (currentSy?.id || null),
        school_year: entry.school_year || syLabel,
        requirements_verified: true,
        status: 'Approved',
        updated_at: new Date().toISOString(),
      };
      const derivedToKeep = syEntries
        .filter(x => x.isDerived && String(x.student_record_id) === String(stuIdNum) && x.id !== entry.id)
        .map(d => ({
          ...d,
          isDerived: undefined,
          student: undefined,
          finance: undefined,
          matchedSiblings: undefined,
          id: `asst-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          school_year_id: syId || d.school_year_id,
          school_year: syLabel || d.school_year,
        }));
      const withoutOld = registryEntries.filter(r => r.id !== entry.id);
      const nextRegistry = [...withoutOld, ...derivedToKeep, approvedRecord];
      await persistAndSync(nextRegistry, stuIdNum);
      await fetchData();
      const sName = entry.student ? `${entry.student.first_name} ${entry.student.last_name}` : `Student #${stuIdNum}`;
      setNotice(`Verified and approved "${entry.assistance_name}" for ${sName}. Tuition discount synced with Finance.`);
    } catch (err) {
      setErrorBanner(err?.message || 'Failed to verify and approve grant.');
    }
  }

  async function handleSaveAssignment(e) {
    e.preventDefault();
    setAssignError('');
    if (!assignForm.student_record_id) {
      setAssignError('Please select a student enrolled in this school year.');
      return;
    }
    if (!assignForm.assistance_name.trim()) {
      setAssignError('Assistance / grant name is required.');
      return;
    }
    const valNum = Number(assignForm.discount_value);
    if (Number.isNaN(valNum) || valNum < 0) {
      setAssignError('Amount or percentage cannot be negative.');
      return;
    }
    if (assignForm.discount_type === 'percentage' && valNum > 100) {
      setAssignError('Percentage discount cannot exceed 100%.');
      return;
    }
    if (assignForm.valid_from && assignForm.valid_until && assignForm.valid_until < assignForm.valid_from) {
      setAssignError('Validity end date must not be earlier than start date.');
      return;
    }

    setSavingAssign(true);
    try {
      const stuIdNum = Number(assignForm.student_record_id);
      const recordId = editingEntry && !editingEntry.isDerived
        ? editingEntry.id
        : `asst-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

      const isCarry = Boolean(
        assignForm.is_carried_over || assignForm.grant_category === 'Carried-Over Grant (Transferee)'
      );
      const newRecord = {
        id: recordId,
        student_record_id: stuIdNum,
        school_year_id: currentSy?.id || null,
        school_year: currentSy?.year_label || '',
        scholarship_id: assignForm.scholarship_id !== 'custom' ? assignForm.scholarship_id : null,
        grant_category: assignForm.grant_category,
        assistance_name: assignForm.assistance_name.trim(),
        assistance_code: (assignForm.assistance_code || assignForm.grant_category.slice(0, 8)).trim().toUpperCase(),
        discount_type: assignForm.discount_type,
        discount_value: valNum,
        eligibility_requirements: assignForm.eligibility_requirements.trim(),
        requirements_verified: Boolean(assignForm.requirements_verified),
        validity_period: assignForm.validity_period,
        valid_from: assignForm.valid_from || '',
        valid_until: assignForm.valid_until || '',
        status: assignForm.status,
        remarks: assignForm.remarks.trim(),
        is_carried_over: isCarry,
        prorate_with_transferee: isCarry ? Boolean(assignForm.prorate_with_transferee) : false,
        previous_school: isCarry ? (assignForm.previous_school || '').trim() : '',
        certificate_number: isCarry ? (assignForm.certificate_number || '').trim() : '',
        updated_at: new Date().toISOString(),
      };

      // Materialize any derived sibling/primary grants for this student in this S.Y. so editing one doesn't drop the other
      const syId = currentSy?.id ? String(currentSy.id) : '';
      const syLabel = currentSy?.year_label || '';
      const derivedToKeep = syEntries
        .filter(
          x => x.isDerived &&
            String(x.student_record_id) === String(stuIdNum) &&
            (!editingEntry || x.id !== editingEntry.id)
        )
        .map(d => ({
          ...d,
          isDerived: undefined,
          student: undefined,
          finance: undefined,
          matchedSiblings: undefined,
          id: `asst-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          school_year_id: syId || d.school_year_id,
          school_year: syLabel || d.school_year,
        }));

      const withoutOld = registryEntries.filter(r => r.id !== recordId);
      const nextRegistry = [...withoutOld, ...derivedToKeep, newRecord];

      await persistAndSync(nextRegistry, stuIdNum);
      setAssignModal(false);
      setNotice(`Saved "${newRecord.assistance_name}" for S.Y. ${currentSy?.year_label || 'Active'} and synchronized Finance balance.`);
      await fetchData();
    } catch (err) {
      setAssignError(err.message || 'Failed to save student assistance record.');
    } finally {
      setSavingAssign(false);
    }
  }

  async function handleRemoveAssignment(entry) {
    if (isHistoricalYear) return;
    if (!window.confirm(`Remove "${entry.assistance_name}" from ${entry.student?.first_name || 'this student'} for S.Y. ${currentSy?.year_label}?`)) {
      return;
    }
    try {
      const stuIdNum = Number(entry.student_record_id);
      const syId = currentSy?.id ? String(currentSy.id) : '';
      const syLabel = currentSy?.year_label || '';

      const derivedToKeep = syEntries
        .filter(
          x => x.isDerived &&
            String(x.student_record_id) === String(stuIdNum) &&
            x.id !== entry.id
        )
        .map(d => ({
          ...d,
          isDerived: undefined,
          student: undefined,
          finance: undefined,
          matchedSiblings: undefined,
          id: `asst-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          school_year_id: syId || d.school_year_id,
          school_year: syLabel || d.school_year,
        }));

      const nextRegistry = [
        ...registryEntries.filter(r => r.id !== entry.id),
        ...derivedToKeep,
      ];
      await persistAndSync(nextRegistry, stuIdNum);
      setNotice(`Removed "${entry.assistance_name}" and updated Finance assessment.`);
      await fetchData();
    } catch (err) {
      setErrorBanner(err.message || 'Failed to remove assistance record.');
    }
  }

  async function handleAutoApplySiblings() {
    if (isHistoricalYear || eligibleSiblingCandidates.length === 0) return;
    setLoading(true);
    try {
      let nextRegistry = [...registryEntries];
      const impactedStudentIds = [];

      for (const cand of eligibleSiblingCandidates) {
        const stu = cand.student;
        const sch = cand.siblingGrant;
        // Preserve any derived non-sibling grant already attached on the student's ledger
        const derivedOther = syEntries
          .filter(x => x.isDerived && String(x.student_record_id) === String(stu.student_record_id))
          .map(d => ({
            ...d,
            isDerived: undefined,
            student: undefined,
            finance: undefined,
            matchedSiblings: undefined,
            id: `asst-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          }));

        const sibNames = cand.siblings.map(s => `${s.first_name} ${s.last_name}`).join(', ');
        const newSibRecord = {
          id: `asst-sib-${stu.student_record_id}-${Date.now()}`,
          student_record_id: stu.student_record_id,
          school_year_id: currentSy?.id || null,
          school_year: currentSy?.year_label || '',
          scholarship_id: sch.id,
          grant_category: 'Sibling Discount',
          assistance_name: sch.name,
          assistance_code: sch.code,
          discount_type: sch.discount_type,
          discount_value: sch.discount_value,
          eligibility_requirements: `Matched registered parent/guardian (${stu.guardian_name || stu.guardian_contact}) with sibling(s): ${sibNames}`,
          requirements_verified: true,
          validity_period: 'Full School Year',
          valid_from: currentSy?.start_date || '',
          valid_until: currentSy?.end_date || '',
          status: 'Approved',
          remarks: 'Auto-detected by sibling verification engine',
          updated_at: new Date().toISOString(),
        };
        nextRegistry = [...nextRegistry, ...derivedOther, newSibRecord];
        impactedStudentIds.push(stu.student_record_id);
      }

      await saveAssistanceRegistry(supabase, nextRegistry);
      for (const sid of impactedStudentIds) {
        const stu = students.find(s => String(s.student_record_id) === String(sid));
        const enr = enrollments.find(e => String(e.student_record_id) === String(sid)) || null;
        const fin = finances.find(f => String(f.student_record_id) === String(sid)) || null;
        const stuSyGrants = nextRegistry.filter(
          r => String(r.student_record_id) === String(sid) &&
            (!currentSy?.id || String(r.school_year_id || '') === String(currentSy.id))
        );
        if (stu && currentSy?.id) {
          await syncStudentAssistanceToFinance({
            supabase,
            student: stu,
            enrollment: enr,
            financeRow: fin,
            schoolYear: currentSy,
            isActiveSchoolYear: !isHistoricalYear,
            syAssignments: stuSyGrants,
            scholarships,
            feeMatrix,
          });
        }
      }

      setNotice(`Applied 10% Sibling Discount to ${impactedStudentIds.length} eligible sibling account(s) for S.Y. ${currentSy?.year_label}.`);
      await fetchData();
    } catch (err) {
      setErrorBanner(err.message || 'Failed to apply sibling discounts.');
      setLoading(false);
    }
  }

  /* Program Catalog Save / Archive */
  function openProgramModal(sch = null) {
    setProgramError('');
    if (sch) {
      setEditingProgram(sch);
      setProgramForm({
        name: sch.name,
        code: sch.code,
        discount_type: sch.discount_type,
        discount_value: sch.discount_value,
        description: sch.description || '',
        is_active: sch.is_active !== false,
      });
    } else {
      setEditingProgram(null);
      setProgramForm(EMPTY_PROGRAM_FORM);
    }
    setProgramModal(true);
  }

  async function handleSaveProgram(e) {
    e.preventDefault();
    setProgramError('');
    const val = Number(programForm.discount_value);
    if (!programForm.name.trim() || !programForm.code.trim()) {
      setProgramError('Program name and code are required.');
      return;
    }
    if (Number.isNaN(val) || val < 0 || (programForm.discount_type === 'percentage' && val > 100)) {
      setProgramError('Enter a valid non-negative amount or percentage (<= 100%).');
      return;
    }
    setSavingProgram(true);
    try {
      const payload = {
        name: programForm.name.trim(),
        code: programForm.code.trim().toUpperCase(),
        discount_type: programForm.discount_type,
        discount_value: val,
        description: programForm.description.trim(),
        is_active: Boolean(programForm.is_active),
      };
      const { error } = editingProgram
        ? await supabase.from('scholarships').update(payload).eq('id', editingProgram.id)
        : await supabase.from('scholarships').insert([payload]);
      if (error) throw error;
      setProgramModal(false);
      setNotice(`Saved assistance program "${payload.name}".`);
      await fetchData();
    } catch (err) {
      setProgramError(err.message || 'Failed to save program.');
    } finally {
      setSavingProgram(false);
    }
  }

  function exportCSV() {
    const headers = ['DepEd LRN / ID', 'Student Name', 'Grade & Section', 'Category', 'Program / Assistance', 'Code', 'Value', 'Eligibility Requirements', 'Verified', 'Validity', 'Status', 'School Year'];
    const rows = filteredEntries.map(e => [
      e.student?.lrn_id || e.student?.student_id || '—',
      e.student ? `${e.student.first_name} ${e.student.last_name}` : '—',
      e.student ? formatGradeSection(e.student.grade_level, e.student.section_name) : '—',
      e.grant_category,
      e.assistance_name,
      e.assistance_code,
      e.discount_type === 'percentage' ? `${e.discount_value}%` : `PHP ${Number(e.discount_value || 0).toFixed(2)}`,
      e.eligibility_requirements || '—',
      e.requirements_verified ? 'Yes' : 'Pending',
      `${e.validity_period || 'Full School Year'}${e.valid_until ? ` (Until ${e.valid_until})` : ''}`,
      e.status,
      e.school_year || currentSy?.year_label || '',
    ]);
    const csv = [headers, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scholarships_assistance_${currentSy?.year_label || 'active'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const selectedModalStudent = useMemo(
    () => students.find(s => String(s.student_record_id) === String(assignForm.student_record_id)) || null,
    [students, assignForm.student_record_id]
  );
  const selectedModalSiblings = useMemo(
    () => (selectedModalStudent ? findMatchedSiblings(selectedModalStudent, students) : []),
    [selectedModalStudent, students]
  );

  return (
    <>
      {/* Top Header */}
      <div className="top-header">
        <h1><IcoGrant /> Scholarships, Vouchers &amp; Financial Assistance</h1>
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
            <span>{currentSy?.year_label ? `S.Y. ${currentSy.year_label}` : 'S.Y. 2026-2027'}</span>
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
          <span className="date-time">
            {new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}
          </span>
        </div>
      </div>

      <div className="content-area">
        {notice && (
          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', padding: '10px 14px', borderRadius: '8px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: '700', color: '#166534' }}>x</button>
          </div>
        )}
        {errorBanner && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 14px', borderRadius: '8px', marginBottom: '16px' }}>
            {errorBanner}
          </div>
        )}

        {/* KPI Stat Cards */}
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon"><IcoGrant /></div>
            <div className="stat-info">
              <div className="stat-number">{uniqueRecipientCount}</div>
              <div className="stat-label">Approved Recipients ({currentSy?.year_label || 'S.Y.'})</div>
            </div>
          </div>
          <div className="stat-card blue">
            <div className="stat-icon"><IcoGrant /></div>
            <div className="stat-info">
              <div className="stat-number">{escVoucherCount}</div>
              <div className="stat-label">ESC &amp; SHS Vouchers</div>
            </div>
          </div>
          <div className="stat-card gold">
            <div className="stat-icon"><IcoGrant /></div>
            <div className="stat-info">
              <div className="stat-number">{scholarOtherCount}</div>
              <div className="stat-label">Academic, Sibling &amp; Other Grants</div>
            </div>
          </div>
          <div className="stat-card green">
            <div className="stat-icon"><IcoGrant /></div>
            <div className="stat-info">
              <div className="stat-number" style={{ fontSize: '20px' }}>{peso(totalAppliedValue)}</div>
              <div className="stat-label">Applied Fixed/Tracked Savings</div>
            </div>
          </div>
        </div>

        {/* Auto-Detected Sibling Discount Banner */}
        {!isHistoricalYear && eligibleSiblingCandidates.length > 0 && (
          <div style={{
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: '10px',
            padding: '12px 16px',
            marginBottom: '18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}>
            <div style={{ fontSize: '13px', color: '#1e3a8a' }}>
              <strong>Sibling Discount Auto-Detection:</strong>{' '}
              Found <strong>{eligibleSiblingCandidates.length}</strong> enrolled student(s) sharing registered parent/guardian details with a sibling in{' '}
              <strong>S.Y. {currentSy?.year_label}</strong> who are eligible for the <strong>10% Sibling Discount</strong>:{' '}
              {eligibleSiblingCandidates.map(c => `${c.student.first_name} ${c.student.last_name}`).join(', ')}.
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleAutoApplySiblings}>
              Apply 10% Sibling Discount ({eligibleSiblingCandidates.length})
            </button>
          </div>
        )}

        {/* Sub-Tabs & Main Card */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className={`btn btn-sm ${activeTab === 'recipients' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setActiveTab('recipients')}
              >
                Student Assistance Recipients ({syEntries.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${activeTab === 'programs' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setActiveTab('programs')}
              >
                Assistance Programs &amp; Vouchers ({scholarships.filter(s => !s.is_archived).length})
              </button>
            </div>

            {activeTab === 'recipients' ? (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={exportCSV}>
                  <IcoExport /> Export Grants CSV
                </button>
                <button type="button" className="btn btn-primary btn-sm" disabled={isHistoricalYear} onClick={() => openAssignModal(null)}>
                  <IcoAdd /> Assign Student Assistance
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" disabled={isHistoricalYear} onClick={() => openProgramModal(null)}>
                <IcoAdd /> Add Assistance Program
              </button>
            )}
          </div>

          {activeTab === 'recipients' ? (
            <>
              <div className="form-grid" style={{ alignItems: 'flex-end', marginTop: '14px', marginBottom: '14px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Assistance Category</label>
                  <select className="filter-select" style={{ width: '100%' }} value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                    <option value="">All Categories</option>
                    {ASSISTANCE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Approval Status</label>
                  <select className="filter-select" style={{ width: '100%' }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                    <option value="">All Statuses</option>
                    {ASSISTANCE_STATUS_OPTIONS.map(st => <option key={st} value={st}>{st}</option>)}
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Document Verification</label>
                  <select className="filter-select" style={{ width: '100%' }} value={verifiedFilter} onChange={e => setVerifiedFilter(e.target.value)}>
                    <option value="">All Verification States</option>
                    <option value="verified">Requirements Verified</option>
                    <option value="pending">Pending Verification</option>
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Grade Level</label>
                  <select className="filter-select" style={{ width: '100%' }} value={gradeFilter} onChange={e => setGradeFilter(e.target.value)}>
                    <option value="">All Grades (1–12)</option>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(g => (
                      <option key={g} value={g}>Grade {g}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Search Student, Grant, or School</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      className="search-input"
                      style={{ width: '100%', paddingRight: search ? '32px' : '10px' }}
                      placeholder="Name, LRN, code, cert #, prev school..."
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch('')}
                        title="Clear search"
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
                      >
                        x
                      </button>
                    )}
                  </div>
                </div>
                {(categoryFilter || statusFilter || verifiedFilter || gradeFilter || search.trim()) && (
                  <div className="form-group" style={{ marginBottom: 0, display: 'flex', alignItems: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ height: '38px' }}
                      onClick={() => {
                        setCategoryFilter('');
                        setStatusFilter('');
                        setVerifiedFilter('');
                        setGradeFilter('');
                        setSearch('');
                      }}
                    >
                      Clear Filters
                    </button>
                  </div>
                )}
              </div>

              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Student &amp; Grade</th>
                      <th>Category</th>
                      <th>Specific Assistance</th>
                      <th>Amount / %</th>
                      <th>Eligibility Requirements</th>
                      <th>Validity &amp; S.Y.</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr><td colSpan={8} className="empty-message">Loading student financial assistance records...</td></tr>
                    ) : filteredEntries.length === 0 ? (
                      <tr><td colSpan={8} className="empty-message">No student assistance assignments found for S.Y. {currentSy?.year_label || 'Active'}.</td></tr>
                    ) : (
                      filteredEntries.map(entry => {
                        const s = entry.student;
                        return (
                          <tr key={entry.id}>
                            <td>
                              <div style={{ fontWeight: '700', color: '#8B0000' }}>
                                {s ? `${s.first_name} ${s.last_name}` : `Student #${entry.student_record_id}`}
                              </div>
                              <div style={{ fontSize: '12px', color: '#555' }}>
                                {s?.lrn_id || s?.student_id || '—'} • {s ? formatGradeSection(s.grade_level, s.section_name) : '—'}
                              </div>
                              {entry.matchedSiblings?.length > 0 && (
                                <span style={{ display: 'inline-block', marginTop: '3px', background: '#e0f2fe', color: '#0369a1', fontSize: '10px', fontWeight: '700', padding: '1px 6px', borderRadius: '4px' }}>
                                  Sibling Match: {entry.matchedSiblings.map(x => x.first_name).join(', ')}
                                </span>
                              )}
                            </td>
                            <td>
                              <span style={{ display: 'inline-block', background: '#f3f4f6', color: '#374151', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: '700' }}>
                                {entry.grant_category}
                              </span>
                              {(entry.is_carried_over || entry.grant_category === 'Carried-Over Grant (Transferee)') && (
                                <div style={{ fontSize: '10.5px', color: '#92400e', marginTop: '4px', fontWeight: '600' }}>
                                  Transfer Carry-Over
                                  {entry.previous_school ? ` (${entry.previous_school})` : ''}
                                </div>
                              )}
                            </td>
                            <td>
                              <div style={{ fontWeight: '600' }}>{entry.assistance_name}</div>
                              <div style={{ fontSize: '11px', fontFamily: 'monospace', color: '#666' }}>{entry.assistance_code}</div>
                              {entry.certificate_number && (
                                <div style={{ fontSize: '10.5px', color: '#4b5563', marginTop: '2px' }}>
                                  Cert/Ref: {entry.certificate_number}
                                </div>
                              )}
                            </td>
                            <td style={{ fontWeight: '700', color: '#15803d' }}>
                              {entry.discount_type === 'percentage'
                                ? `${entry.discount_value}% Tuition`
                                : peso(entry.discount_value)}
                              {(() => {
                                const elapsedMonths = Number(entry.finance?.months_elapsed ?? entry.student?.months_elapsed ?? 0);
                                const isTransf = Boolean(
                                  entry.finance?.is_transferee_prorated ||
                                  (entry.student?.student_type === 'Transferee') ||
                                  entry.is_carried_over
                                );
                                if (!isTransf || elapsedMonths <= 0 || !entry.prorate_with_transferee || entry.discount_type === 'percentage') {
                                  return null;
                                }
                                const pr = calculateProratedGrantValue({
                                  discountType: entry.discount_type,
                                  discountValue: entry.discount_value,
                                  monthsElapsed: elapsedMonths,
                                  prorateWithTransferee: true,
                                });
                                return (
                                  <div style={{ fontSize: '10.5px', color: '#92400e', fontWeight: '600', marginTop: '2px' }}>
                                    Prorated: {peso(pr.effectiveValue)} ({pr.remainingMonths}/10 mos)
                                  </div>
                                );
                              })()}
                            </td>
                            <td style={{ maxWidth: '220px', fontSize: '12px', color: '#444' }}>
                              <div>{entry.eligibility_requirements || '—'}</div>
                              <span style={{
                                display: 'inline-block',
                                marginTop: '4px',
                                fontSize: '10px',
                                fontWeight: '700',
                                padding: '1px 6px',
                                borderRadius: '4px',
                                background: entry.requirements_verified ? '#dcfce7' : '#fef3c7',
                                color: entry.requirements_verified ? '#15803d' : '#b45309',
                              }}>
                                {entry.requirements_verified ? 'Requirements Verified' : 'Pending Verification'}
                              </span>
                            </td>
                            <td style={{ fontSize: '12px' }}>
                              <div style={{ fontWeight: '600' }}>{entry.validity_period || 'Full School Year'}</div>
                              <div style={{ color: '#666', fontSize: '11px' }}>
                                S.Y. {entry.school_year || currentSy?.year_label || 'Active'}
                                {(entry.valid_from || entry.valid_until) ? ` (${entry.valid_from || 'Start'} to ${entry.valid_until || 'End'})` : ''}
                              </div>
                            </td>
                            <td>
                              <span style={{
                                display: 'inline-block',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: '700',
                                background:
                                  entry.status === 'Approved' ? '#dcfce7' :
                                  entry.status === 'Pending' ? '#fef3c7' : '#fee2e2',
                                color:
                                  entry.status === 'Approved' ? '#166534' :
                                  entry.status === 'Pending' ? '#92400e' : '#991b1b',
                              }}>
                                {entry.status}
                              </span>
                            </td>
                            <td>
                              {!isHistoricalYear && (
                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                  {(entry.status === 'Pending' || !entry.requirements_verified) && (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      style={{ background: '#166534', color: '#fff', border: 'none', padding: '4px 8px', fontSize: '11px', fontWeight: '700', borderRadius: '6px', cursor: 'pointer' }}
                                      title="Mark requirements verified, approve grant, and sync discount to Finance"
                                      onClick={() => handleVerifyAndApprove(entry)}
                                    >
                                      Verify &amp; Approve
                                    </button>
                                  )}
                                  <button type="button" className="btn btn-secondary btn-sm" title="Edit Assignment" onClick={() => openAssignModal(entry)}>
                                    <IcoEdit />
                                  </button>
                                  <button type="button" className="btn btn-danger btn-sm" title="Remove Grant" onClick={() => handleRemoveAssignment(entry)}>
                                    <IcoTrash />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div className="form-grid" style={{ alignItems: 'flex-end', marginTop: '14px', marginBottom: '12px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Program Status</label>
                  <select className="filter-select" style={{ width: '100%' }} value={programStatusFilter} onChange={e => setProgramStatusFilter(e.target.value)}>
                    <option value="">All Program Statuses</option>
                    <option value="active">Active Only</option>
                    <option value="inactive">Inactive Only</option>
                  </select>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Search Programs</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      className="search-input"
                      style={{ width: '100%', paddingRight: programSearch ? '32px' : '10px' }}
                      placeholder="Program name, code, category..."
                      value={programSearch}
                      onChange={e => setProgramSearch(e.target.value)}
                    />
                    {programSearch && (
                      <button
                        type="button"
                        onClick={() => setProgramSearch('')}
                        title="Clear search"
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
                      >
                        x
                      </button>
                    )}
                  </div>
                </div>
                {(programStatusFilter || programSearch.trim()) && (
                  <div className="form-group" style={{ marginBottom: 0, display: 'flex', alignItems: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ height: '38px' }}
                      onClick={() => {
                        setProgramStatusFilter('');
                        setProgramSearch('');
                      }}
                    >
                      Clear Filters
                    </button>
                  </div>
                )}
              </div>
              <div className="table-container" style={{ marginTop: '6px' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Program / Voucher Name</th>
                      <th>Category</th>
                      <th>Discount Type</th>
                      <th>Value</th>
                      <th>Default Eligibility Notes</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPrograms.length === 0 ? (
                      <tr><td colSpan={8} className="empty-message">No scholarship or voucher programs match your filters.</td></tr>
                    ) : (
                      filteredPrograms.map(sch => (
                        <tr key={sch.id}>
                          <td style={{ fontFamily: 'monospace', fontWeight: '700', color: '#8B0000' }}>{sch.code}</td>
                          <td style={{ fontWeight: '600' }}>{sch.name}</td>
                          <td>{inferGrantCategory(sch)}</td>
                          <td>{sch.discount_type === 'percentage' ? 'Percentage Waiver' : 'Fixed Amount Grant'}</td>
                          <td style={{ fontWeight: '700', color: '#15803d' }}>
                            {sch.discount_type === 'percentage' ? `${sch.discount_value}%` : peso(sch.discount_value)}
                          </td>
                          <td style={{ fontSize: '12px', color: '#555' }}>{sch.description || '—'}</td>
                          <td>
                            <span style={{
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '11px',
                              fontWeight: '700',
                              background: sch.is_active !== false ? '#dcfce7' : '#f3f4f6',
                              color: sch.is_active !== false ? '#166534' : '#6b7280',
                            }}>
                              {sch.is_active !== false ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td>
                            {!isHistoricalYear && (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openProgramModal(sch)} title="Edit Program">
                                <IcoEdit />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Modal: Assign / Edit Student-Specific Assistance */}
      {assignModal && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget && !savingAssign) setAssignModal(false); }}>
          <div className="modal-content" style={{ maxWidth: '660px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoGrant /> {editingEntry ? 'Edit Student Financial Assistance' : 'Assign Student Financial Assistance'}</h3>
              <button className="modal-close" onClick={() => !savingAssign && setAssignModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveAssignment}>
              <div className="modal-body">
                {assignError && (
                  <div style={{ color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', padding: '10px 14px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {assignError}
                  </div>
                )}

                <div className="form-grid">
                  <div className="form-group">
                    <label>Enrolled Student (S.Y. {currentSy?.year_label}) *</label>
                    <select
                      value={assignForm.student_record_id}
                      onChange={e => setAssignForm(f => ({ ...f, student_record_id: e.target.value }))}
                      disabled={Boolean(editingEntry)}
                      required
                    >
                      <option value="">Select Student...</option>
                      {students.map(s => (
                        <option key={s.student_record_id} value={s.student_record_id}>
                          {s.last_name}, {s.first_name} — {formatGradeSection(s.grade_level, s.section_name)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>School Year</label>
                    <input value={`S.Y. ${currentSy?.year_label || 'Active'}`} readOnly style={{ background: '#f8fafc', fontWeight: '600' }} />
                  </div>
                </div>

                {selectedModalSiblings.length > 0 && (
                  <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', padding: '10px 12px', borderRadius: '6px', marginBottom: '14px', fontSize: '12px', color: '#1e3a8a' }}>
                    <strong>Matched Sibling(s) Under Same Parent/Guardian ({selectedModalStudent?.guardian_name || selectedModalStudent?.guardian_contact}):</strong>{' '}
                    {selectedModalSiblings.map(s => `${s.first_name} ${s.last_name} (Gr ${s.grade_level})`).join(', ')} — eligible for the 10% Sibling Discount.
                  </div>
                )}

                <div className="form-grid">
                  <div className="form-group">
                    <label>Assistance Program / Template</label>
                    <select value={assignForm.scholarship_id} onChange={e => handleProgramPick(e.target.value)}>
                      {scholarships
                        .filter(s => !s.is_archived && s.is_active !== false)
                        .map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.discount_type === 'percentage' ? `${s.discount_value}%` : peso(s.discount_value)})
                          </option>
                        ))}
                      <option value="custom">Custom Student-Specific Assistance</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Beneficiary Category *</label>
                    <select
                      value={assignForm.grant_category}
                      onChange={e => {
                        const cat = e.target.value;
                        const carry = cat === 'Carried-Over Grant (Transferee)';
                        const pickedStu = students.find(st => String(st.student_record_id) === String(assignForm.student_record_id));
                        setAssignForm(f => ({
                          ...f,
                          grant_category: cat,
                          is_carried_over: carry,
                          prorate_with_transferee: carry ? Boolean(pickedStu?.student_type === 'Transferee' || f.prorate_with_transferee) : f.prorate_with_transferee,
                          previous_school: carry && !f.previous_school ? (pickedStu?.previous_school || '') : f.previous_school,
                        }));
                      }}
                      required
                    >
                      {ASSISTANCE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Specific Assistance Title *</label>
                    <input
                      value={assignForm.assistance_name}
                      onChange={e => setAssignForm(f => ({ ...f, assistance_name: e.target.value }))}
                      placeholder="e.g. DepEd ESC Grant / SHS Voucher / Honor Scholar"
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>Program Code</label>
                    <input
                      value={assignForm.assistance_code}
                      onChange={e => setAssignForm(f => ({ ...f, assistance_code: e.target.value }))}
                      placeholder="e.g. ESC-GRANT"
                    />
                  </div>

                  <div className="form-group">
                    <label>Benefit Type *</label>
                    <select value={assignForm.discount_type} onChange={e => setAssignForm(f => ({ ...f, discount_type: e.target.value }))}>
                      <option value="fixed_amount">Fixed Amount Grant (PHP)</option>
                      <option value="percentage">Percentage Discount (%)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label>{assignForm.discount_type === 'percentage' ? 'Discount Percentage (%) *' : 'Grant Amount (PHP) *'}</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={assignForm.discount_type === 'percentage' ? '100' : undefined}
                      value={assignForm.discount_value}
                      onChange={e => setAssignForm(f => ({ ...f, discount_value: e.target.value }))}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>Validity Term *</label>
                    <select value={assignForm.validity_period} onChange={e => setAssignForm(f => ({ ...f, validity_period: e.target.value }))}>
                      {VALIDITY_PERIOD_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Approval Status *</label>
                    <select value={assignForm.status} onChange={e => setAssignForm(f => ({ ...f, status: e.target.value }))}>
                      {ASSISTANCE_STATUS_OPTIONS.map(st => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Valid From</label>
                    <input type="date" value={assignForm.valid_from} onChange={e => setAssignForm(f => ({ ...f, valid_from: e.target.value }))} />
                  </div>

                  <div className="form-group">
                    <label>Valid Until</label>
                    <input type="date" value={assignForm.valid_until} onChange={e => setAssignForm(f => ({ ...f, valid_until: e.target.value }))} />
                  </div>

                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label>Eligibility Requirements &amp; Supporting Documents</label>
                    <textarea
                      rows={2}
                      value={assignForm.eligibility_requirements}
                      onChange={e => setAssignForm(f => ({ ...f, eligibility_requirements: e.target.value }))}
                      placeholder="e.g. DepEd ESC / QVR Voucher Certificate, Form 138 GWA >= 90%, Certificate of Good Moral"
                    />
                  </div>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: '600', color: '#166534', cursor: 'pointer', marginBottom: '12px' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(assignForm.requirements_verified)}
                    onChange={e => setAssignForm(f => ({ ...f, requirements_verified: e.target.checked }))}
                  />
                  Eligibility requirements verified and on file
                </label>

                {(assignForm.grant_category === 'Carried-Over Grant (Transferee)' || assignForm.is_carried_over) && (
                  <div style={{ padding: '12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', marginBottom: '12px' }}>
                    <div style={{ fontSize: '12px', fontWeight: '700', color: '#92400e', marginBottom: '8px' }}>
                      Carried-Over Transferee Scholarship Details
                    </div>
                    <div className="form-grid" style={{ gap: '10px' }}>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label>Previous School Name</label>
                        <input
                          value={assignForm.previous_school}
                          onChange={e => setAssignForm(f => ({ ...f, previous_school: e.target.value }))}
                          placeholder="Name of previous school"
                        />
                      </div>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label>Prior Grant Certificate / Reference #</label>
                        <input
                          value={assignForm.certificate_number}
                          onChange={e => setAssignForm(f => ({ ...f, certificate_number: e.target.value }))}
                          placeholder="ESC / QVR / Endorsement Ref #"
                        />
                      </div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#78350f', cursor: 'pointer', marginTop: '10px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(assignForm.prorate_with_transferee)}
                        onChange={e => setAssignForm(f => ({ ...f, prorate_with_transferee: e.target.checked }))}
                        style={{ width: 'auto' }}
                      />
                      Prorate fixed-amount benefit across remaining school months for Transferees
                    </label>
                    {assignForm.prorate_with_transferee && assignForm.discount_type === 'fixed_amount' && Number(assignForm.discount_value) > 0 && (() => {
                      const pickedStudent = students.find(st => String(st.student_record_id) === String(assignForm.student_record_id));
                      if (!pickedStudent) return null;
                      const finRec = finances.find(x => String(x.student_record_id) === String(pickedStudent.student_record_id));
                      const elapsedM = Number(finRec?.months_elapsed ?? pickedStudent.months_elapsed ?? 0);
                      if (elapsedM <= 0) return null;
                      const pr = calculateProratedGrantValue({
                        discountType: assignForm.discount_type,
                        discountValue: assignForm.discount_value,
                        monthsElapsed: elapsedM,
                        prorateWithTransferee: true,
                      });
                      return (
                        <div style={{ marginTop: '6px', fontSize: '11.5px', color: '#92400e', fontWeight: '600' }}>
                          Effective Prorated Grant ({pr.remainingMonths}/10 mos): {peso(pr.effectiveValue)} (from annual {peso(pr.originalValue)})
                        </div>
                      );
                    })()}
                  </div>
                )}

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Committee / Admin Remarks</label>
                  <input
                    value={assignForm.remarks}
                    onChange={e => setAssignForm(f => ({ ...f, remarks: e.target.value }))}
                    placeholder="Optional approval notes or renewal condition"
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setAssignModal(false)} disabled={savingAssign}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingAssign}>
                  {savingAssign ? 'Saving & Syncing...' : 'Save & Sync to Finance'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add / Edit Assistance Program Template */}
      {programModal && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget && !savingProgram) setProgramModal(false); }}>
          <div className="modal-content" style={{ maxWidth: '520px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoGrant /> {editingProgram ? 'Edit Assistance Program' : 'Add Assistance Program / Voucher'}</h3>
              <button className="modal-close" onClick={() => !savingProgram && setProgramModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveProgram}>
              <div className="modal-body">
                {programError && (
                  <div style={{ color: '#b91c1c', background: '#fef2f2', padding: '10px', borderRadius: '6px', marginBottom: '12px', fontSize: '13px' }}>
                    {programError}
                  </div>
                )}
                <div className="form-grid">
                  <div className="form-group">
                    <label>Program Name *</label>
                    <input value={programForm.name} onChange={e => setProgramForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. DepEd SHS Voucher (QVR)" required />
                  </div>
                  <div className="form-group">
                    <label>Program Code *</label>
                    <input value={programForm.code} onChange={e => setProgramForm(f => ({ ...f, code: e.target.value }))} placeholder="e.g. SHS-VOUCHER" required />
                  </div>
                  <div className="form-group">
                    <label>Benefit Type *</label>
                    <select value={programForm.discount_type} onChange={e => setProgramForm(f => ({ ...f, discount_type: e.target.value }))}>
                      <option value="fixed_amount">Fixed Amount Grant (PHP)</option>
                      <option value="percentage">Percentage Discount (%)</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Default Amount / % *</label>
                    <input type="number" step="0.01" min="0" value={programForm.discount_value} onChange={e => setProgramForm(f => ({ ...f, discount_value: e.target.value }))} required />
                  </div>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label>Default Eligibility Description</label>
                    <textarea rows={2} value={programForm.description} onChange={e => setProgramForm(f => ({ ...f, description: e.target.value }))} placeholder="Eligibility guidelines & required documents..." />
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
                  <input type="checkbox" checked={Boolean(programForm.is_active)} onChange={e => setProgramForm(f => ({ ...f, is_active: e.target.checked }))} />
                  Active Program (available for student assignment)
                </label>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setProgramModal(false)} disabled={savingProgram}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingProgram}>
                  {savingProgram ? 'Saving...' : 'Save Program'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
