import { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { logDbError } from '../lib/supabaseClient';
import { formatGradeSection, getSchoolYearStartYear } from '../utils/formatters';
import { getBaseFees, fetchFeeMatrix, normalizeFeeArray } from '../utils/feeMatrix';
import {
  NO_REFUND_DISCLAIMER,
  calculateStackedDiscount,
  calculateProratedTuition,
  getRemainingSchoolMonths,
  calculateMonthlyInstallment,
  resolveAutoSiblingEligibility,
  computeQuarterlyBreakdown,
  evaluateFinancialHold,
} from '../utils/financeRules';
import {
  FEE_SCOPE_OPTIONS,
  FEE_FILTER_OPTIONS,
  formatFeeScopeLabel,
  createSchoolFeeChargeRecord,
  resolveTargetFeeAccounts,
  getStudentFeeChargesForSy,
  matchesFeeScopeFilter,
  fetchSchoolFeesRegistry,
  saveSchoolFeesRegistry,
} from '../utils/schoolFeesRegistry';

/* ── SVG Icons ─────────────────────────────────────────── */
function IcoFinance() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
      <path d="M6 14h.01M10 14h4" />
    </svg>
  );
}
function IcoTuition() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
    </svg>
  );
}
function IcoOtherFees() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}
function IcoQuarterly() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="9" y1="21" x2="9" y2="9" />
    </svg>
  );
}
function IcoCollected() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}
function IcoBalance() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}
function IcoPaid() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}
function IcoReceipt() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1z" />
      <line x1="8" y1="7" x2="16" y2="7" /><line x1="8" y1="11" x2="16" y2="11" /><line x1="8" y1="15" x2="12" y2="15" />
    </svg>
  );
}
function IcoSOA() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  );
}
function IcoExport() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}
function IcoHistory() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 .49-4" />
      <polyline points="12 7 12 12 15 15" />
    </svg>
  );
}
function IcoPrint() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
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
function IcoVoid() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
    </svg>
  );
}

/* ── Standard DepEd & ABSAS Fee Matrix ──────────────────── */


const GRADE_OPTIONS = [
  { value: 1,  label: 'Grade 1' },
  { value: 2,  label: 'Grade 2' },
  { value: 3,  label: 'Grade 3' },
  { value: 4,  label: 'Grade 4' },
  { value: 5,  label: 'Grade 5' },
  { value: 6,  label: 'Grade 6' },
  { value: 7,  label: 'Grade 7' },
  { value: 8,  label: 'Grade 8' },
  { value: 9,  label: 'Grade 9' },
  { value: 10, label: 'Grade 10' },
  { value: 11, label: 'Grade 11' },
  { value: 12, label: 'Grade 12' },
];

function peso(n) {
  return '₱' + Number(n ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ── Other School Fees Catalog ──────────────────────────── */
const OTHER_FEES_CATALOG = [
  { id: 'books',   name: 'Books & Learning Materials',           defaultAmount: 3500, category: 'Academic' },
  { id: 'uniform', name: 'School Uniform / PE Attire',           defaultAmount: 1200, category: 'Apparel' },
  { id: 'lab',     name: 'Science & Computer Laboratory Fee',    defaultAmount: 1500, category: 'Facility' },
  { id: 'grad',    name: 'Graduation & Moving Up Fee',           defaultAmount: 2500, category: 'Commencement' },
  { id: 'retreat', name: 'Spiritual Retreat / Recollection Fee', defaultAmount: 1800, category: 'Activities' },
  { id: 'id',      name: 'Student ID & Lanyard Replacement',     defaultAmount: 250,  category: 'Administrative' },
  { id: 'cert',    name: 'Certificates / Transcript of Records', defaultAmount: 200,  category: 'Documents' },
  { id: 'custom',  name: 'Custom / Miscellaneous Fee',          defaultAmount: '',   category: 'Miscellaneous' },
];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/* ── Main Finance Page ─────────────────────────────────── */
export default function FinancePage() {
  const { supabase, schoolYears, selectedSchoolYear, activeSchoolYear, activeQuarter, selectedQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;

  const [students, setStudents]         = useState([]);
  const [finances, setFinances]         = useState([]);
  const [scholarships, setScholarships] = useState([]);
  const [strands, setStrands]           = useState([]);
  const [sections, setSections]         = useState([]);
  const [enrollments, setEnrollments]   = useState([]);
  const [feeCharges, setFeeCharges]     = useState([]);
  const [schoolSettings, setSchoolSettings] = useState(null);
  const [loading, setLoading]           = useState(true);
  const [dbNotice, setDbNotice]         = useState('');

  // Filters (tie local S.Y. override to current sidebar S.Y. so sidebar changes always take effect)
  const [syFilterState, setSyFilterState] = useState({ baseId: '', value: '' });
  const schoolYearFilter = syFilterState.baseId === (currentSy?.id || '') ? syFilterState.value : '';
  const setSchoolYearFilter = (val) => setSyFilterState({ baseId: currentSy?.id || '', value: val });
  const [gradeFilter, setGradeFilter]           = useState('');
  const [sectionFilter, setSectionFilter]       = useState('');
  const [studentFilter, setStudentFilter]       = useState('');
  const [statusFilter, setStatusFilter]         = useState('');
  const [feeScopeFilter, setFeeScopeFilter]     = useState('');
  const [search, setSearch]                     = useState('');

  const effectiveSy = (schoolYears || []).find(sy => String(sy.id) === String(schoolYearFilter)) || currentSy;
  const activeOrYear = getSchoolYearStartYear(effectiveSy || activeSchoolYear);

  // Record Payment Modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent]   = useState(null);
  const [payForm, setPayForm] = useState(() => ({
    amount:           '',
    payment_date:     new Date().toISOString().split('T')[0],
    payment_method:   'Cash',
    payment_for:      'Tuition Fee',
    or_number:        `OR-${activeOrYear}-${Math.floor(1000 + Math.random() * 9000)}`,
    reference_number: '',
    remarks:          '',
  }));
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError]   = useState('');

  // ── Button 2: Other School Fees State ───────────────────────
  const [otherFeesModalOpen, setOtherFeesModalOpen] = useState(false);
  const [otherFeesTab, setOtherFeesTab]             = useState('add'); // 'add' | 'log'
  const [otherFeesLogFilter, setOtherFeesLogFilter] = useState('');
  const [reverseFeeTarget, setReverseFeeTarget]     = useState(null);
  const [reversingFee, setReversingFee]             = useState(false);
  const [otherFeesStudent, setOtherFeesStudent]     = useState(null);
  const [otherFeesForm, setOtherFeesForm]           = useState(() => ({
    billing_mode:     'assess',
    scope:            'all',
    target_grade:     '',
    target_section_id:'',
    fee_catalog_id:   'books',
    fee_name:         'Books & Learning Materials',
    unit_price:       3500,
    quantity:         1,
    total_amount:     3500,
    payment_date:     new Date().toISOString().split('T')[0],
    payment_method:   'Cash',
    or_number:        `OR-${activeOrYear}-${Math.floor(1000 + Math.random() * 9000)}`,
    reference_number: '',
    remarks:          '',
    openReceiptNow:   false,
  }));
  const [savingOtherFees, setSavingOtherFees]       = useState(false);
  const [otherFeesError, setOtherFeesError]         = useState('');

  // ── Button 3: Quarterly Breakdown State ─────────────────────
  const [quarterlyModalOpen, setQuarterlyModalOpen] = useState(false);
  const [quarterlyAccount, setQuarterlyAccount]     = useState(null);
  const [feeMatrix, setFeeMatrix]                   = useState(null);

  // ── Assess / Edit Fees, Discounts & Proration Modal State ──
  const [assessModalOpen, setAssessModalOpen] = useState(false);
  const [assessAccount, setAssessAccount]     = useState(null);
  const [assessForm, setAssessForm]           = useState({
    tuition_fee: '',
    miscellaneous_fee: '',
    scholarship_id: '',
    secondary_scholarship_id: '',
    is_transferee_prorated: false,
    months_elapsed: 0,
  });
  const [savingAssess, setSavingAssess]       = useState(false);
  const [assessError, setAssessError]         = useState('');

  // Modals for Printing
  const [viewReceipt, setViewReceipt] = useState(null); // { payment, student, finance }
  const [viewSOA, setViewSOA]         = useState(null);     // { student, finance, payments }
  const [viewHistory, setViewHistory] = useState(null); // { student, payments }
  const [historyLoading, setHistoryLoading] = useState(false);
  const [successNotice, setSuccessNotice] = useState(null); // { text, payment, student, finance }

  /* Fetch all financial and student records */
  const fetchData = useCallback(async () => {
    setLoading(true);
    setDbNotice('');

    const targetSy = (schoolYears || []).find(sy => String(sy.id) === String(schoolYearFilter)) || currentSy;

    try {
      // 1. Fetch Students
      const { data: stuData } = await supabase
        .from('students')
        .select('*')
        .order('last_name', { ascending: true });
      setStudents(stuData ?? []);

      // 2. Fetch Scholarships
      const { data: schData } = await supabase
        .from('scholarships')
        .select('*');
      setScholarships(schData ?? []);

      // 3. Fetch Strands
      const { data: strData } = await supabase
        .from('shs_strands')
        .select('*');
      setStrands(strData ?? []);

      // 3b. Fetch Sections for selected School Year
      let secQuery = supabase
        .from('sections')
        .select('id, section_name, grade_level, school_year_id')
        .order('grade_level', { ascending: true })
        .order('section_name', { ascending: true });
      if (targetSy?.id) {
        secQuery = secQuery.eq('school_year_id', targetSy.id);
      }
      const { data: secData } = await secQuery;
      setSections(secData ?? []);

      // 3c. Fetch Enrollments for selected School Year ordered newest-first so re-enrollments take precedence
      let enrData = [];
      if (targetSy?.id) {
        const { data } = await supabase
          .from('enrollments')
          .select('*')
          .eq('school_year_id', targetSy.id)
          .order('created_at', { ascending: false });
        enrData = data ?? [];
      }
      setEnrollments(enrData);

      // 4. Fetch Student Finances (filtered by selected/current school year if available)
      let finQuery = supabase.from('student_finances').select('*').order('finance_id', { ascending: false });
      if (targetSy?.id && targetSy?.year_label) {
        finQuery = finQuery.or(`school_year_id.eq.${targetSy.id},school_year.eq.${targetSy.year_label}`);
      } else if (targetSy?.id) {
        finQuery = finQuery.eq('school_year_id', targetSy.id);
      } else if (targetSy?.year_label) {
        finQuery = finQuery.eq('school_year', targetSy.year_label);
      }
      const { data: finData, error: finErr } = await finQuery;

      if (finErr) {
        // Fallback if schema differs: filter client-side strictly by selected S.Y.
        const { data: baseFin } = await supabase.from('student_finances').select('*');
        const scopedBaseFin = (baseFin ?? []).filter(f => {
          if (!targetSy?.id && !targetSy?.year_label) return true;
          if (targetSy?.id && f.school_year_id) return String(f.school_year_id) === String(targetSy.id);
          if (targetSy?.year_label && f.school_year) return f.school_year === targetSy.year_label;
          return !f.school_year_id && !f.school_year && !isHistoricalYear;
        });
        setFinances(scopedBaseFin);
      } else {
        setFinances(finData ?? []);
      }

      // 5. Fetch Dynamic Fee Matrix, Additional Fee Charges Registry & School Profile Settings
      const [feesData, chargesData, settingsRes] = await Promise.all([
        fetchFeeMatrix(supabase),
        fetchSchoolFeesRegistry(supabase),
        supabase.from('school_settings').select('school_name, address').limit(1).maybeSingle(),
      ]);
      if (settingsRes?.error) logDbError('FinancePage.school_settings', settingsRes.error);
      setFeeMatrix(feesData);
      setFeeCharges(chargesData);
      setSchoolSettings(settingsRes?.data || null);

    } catch (err) {
      setDbNotice(err.message);
    } finally {
      setLoading(false);
    }
  }, [supabase, currentSy, schoolYears, schoolYearFilter, isHistoricalYear]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs only when deps change
    fetchData();
  }, [fetchData]);

  /* Build unified student account ledger rows */
  const remainingSchoolMonths = getRemainingSchoolMonths(effectiveSy);
  const isViewingActiveSy = !activeSchoolYear?.id || !effectiveSy?.id || String(effectiveSy.id) === String(activeSchoolYear.id);
  const isReadOnlySy = Boolean(isHistoricalYear || !isViewingActiveSy);

  const siblingPool = students.filter(s => {
    const st = (s.status || 'Active').toLowerCase();
    const hasFinOrEnr =
      finances.some(f => f.student_record_id === s.student_record_id) ||
      enrollments.some(e => e.student_record_id === s.student_record_id && !['Dropped', 'Transferred Out'].includes(e.enrollment_status));
    return hasFinOrEnr || (!s.is_archived && !['archived', 'inactive', 'graduated', 'dropped', 'transferred', 'transferred out'].includes(st));
  });

  const pickActiveEnrollment = (stuId) => {
    const matches = enrollments.filter(e => e.student_record_id === stuId);
    const activeEnr = matches.find(e => !['Dropped', 'Transferred Out'].includes(e.enrollment_status)) || null;
    return {
      activeEnr,
      droppedOnly: matches.length > 0 && !activeEnr,
    };
  };

  const studentAccounts = students
    .filter(student => {
      const fin = finances.find(f => f.student_record_id === student.student_record_id);
      const { activeEnr, droppedOnly } = pickActiveEnrollment(student.student_record_id);
      if (droppedOnly && !fin) return false;
      const st = (student.status || 'Active').toLowerCase();
      const isInactiveRecord = Boolean(student.is_archived) || ['archived', 'inactive', 'graduated', 'dropped', 'transferred', 'transferred out'].includes(st);
      // Only include inactive/archived records if they actually have a finance/active enrollment entry for the selected S.Y.
      return !isInactiveRecord || Boolean(fin) || Boolean(activeEnr);
    })
    .map(student => {
    const fin = finances.find(f => f.student_record_id === student.student_record_id);
    const { activeEnr: enrRow, droppedOnly } = pickActiveEnrollment(student.student_record_id);

    const sectionId = enrRow?.section_id || (isViewingActiveSy ? student.current_section_id : '') || '';
    const secObj = sections.find(sec => String(sec.id) === String(sectionId));
    const sectionName = secObj?.section_name || (isViewingActiveSy ? student.section_name : '') || '';
    const gradeLevel = enrRow?.grade_level || student.grade_level;

    const enrollmentType = enrRow?.enrollment_type || student.student_type || 'New Enrollee';
    const isTransferee = Boolean(fin?.is_transferee_prorated || enrollmentType === 'Transferee');
    const monthsElapsed = isTransferee
      ? Number(fin?.months_elapsed ?? enrRow?.months_elapsed ?? (isViewingActiveSy ? student.months_elapsed : 0) ?? 0)
      : 0;

    // Treat fin row as authoritative once created for this S.Y. so cleared grants don't snap back from enrollment/student profile
    const schId = fin
      ? (fin.scholarship_id || '')
      : (enrRow?.scholarship_id || (isViewingActiveSy ? student.scholarship_id : '') || '');
    const secSchId = fin
      ? (fin.secondary_scholarship_id || '')
      : (enrRow?.secondary_scholarship_id || (isViewingActiveSy ? student.secondary_scholarship_id : '') || '');
    const sch = scholarships.find(s => String(s.id) === String(schId)) || null;
    const secSch = scholarships.find(s => String(s.id) === String(secSchId)) || null;
    const strandId = enrRow?.strand_id || (isViewingActiveSy ? student.current_strand_id : '');
    const str = strands.find(st => String(st.id) === String(strandId)) || null;

    const base = getBaseFees(gradeLevel, feeMatrix);
    const proration = calculateProratedTuition(base.tuition, monthsElapsed);
    const tuition =
      fin?.tuition_fee != null && fin?.tuition_fee !== ''
        ? Number(fin.tuition_fee)
        : (isTransferee && monthsElapsed > 0 ? proration.proratedTuition : base.tuition);
    const misc =
      fin?.miscellaneous_fee != null && fin?.miscellaneous_fee !== ''
        ? Number(fin.miscellaneous_fee)
        : base.misc;
    const grossTotal = round2(tuition + misc);

    // Stacked scholarship / discount calculation (e.g. ESC Grant + Sibling Discount)
    const stacked = calculateStackedDiscount({
      tuition,
      grossTotal,
      primaryScholarship: sch,
      secondaryScholarship: secSch,
    });
    const storedBdLen = Array.isArray(fin?.discount_breakdown) ? fin.discount_breakdown.length : 0;
    const hasFinDiscount = fin?.discount_amount != null && Number(fin.discount_amount) > 0;
    const mismatchExternalSec = Boolean(secSch && storedBdLen < stacked.breakdown.length && Number(fin?.discount_amount || 0) < stacked.discount);
    const useStoredDiscount = hasFinDiscount && !mismatchExternalSec;
    const discount = round2(useStoredDiscount ? Number(fin.discount_amount) : stacked.discount);
    const discountBreakdown = (!mismatchExternalSec && storedBdLen > 0)
      ? fin.discount_breakdown
      : stacked.breakdown;

    const netAssessment = Math.max(0, round2(grossTotal - discount));
    const amountPaid = round2(fin?.amount_paid ?? 0);
    const balance = Math.max(0, round2(netAssessment - amountPaid));

    const remainingMonths = fin?.prorated_months
      ? Math.min(remainingSchoolMonths, Math.max(1, Number(fin.prorated_months)))
      : (isTransferee && monthsElapsed > 0
        ? Math.min(remainingSchoolMonths, Math.max(1, 10 - monthsElapsed))
        : remainingSchoolMonths);
    const monthlyPlan = calculateMonthlyInstallment(balance, remainingMonths);

    let status = 'Unpaid';
    if (netAssessment <= 0 || balance <= 0.005) {
      status = 'Paid';
    } else if (amountPaid > 0) {
      status = 'Partial';
    }

    const hasSelectedSy = Boolean(effectiveSy?.id || effectiveSy?.year_label);
    const inSelectedSy = hasSelectedSy
      ? (Boolean(enrRow) || Boolean(fin))
      : !droppedOnly;

    const financialHold = inSelectedSy
      ? evaluateFinancialHold({
          financeRow: fin || (isTransferee && monthsElapsed > 0 ? { months_elapsed: monthsElapsed, prorated_months: remainingMonths } : null),
          baseFees: { tuition, misc },
          primaryScholarship: sch,
          secondaryScholarship: secSch,
          activeQuarterNumber: (selectedQuarter || activeQuarter)?.quarter_number || 1,
          schoolYear: effectiveSy,
        })
      : { isOverdue: false, overdueAmount: 0, expectedCumulativeDue: 0, balance: 0, netAssessment: 0, amountPaid: 0 };

    const siblingInfo = resolveAutoSiblingEligibility({
      targetStudent: student,
      allStudents: siblingPool,
      scholarships,
      primaryGrantId: schId,
      secondaryGrantId: secSchId,
    });

    return {
      student,
      finance_id: fin?.finance_id || null,
      gradeLevel,
      sectionId,
      sectionName,
      enrollmentType,
      isTransferee,
      monthsElapsed,
      baseTuition: base.tuition,
      baseMisc: base.misc,
      tuition,
      misc,
      grossTotal,
      discount,
      discountBreakdown,
      netAssessment,
      amountPaid,
      balance,
      remainingMonths,
      monthlyPlan,
      status,
      financialHold,
      scholarship: sch,
      secondaryScholarship: secSch,
      strand: str,
      feeCharges: getStudentFeeChargesForSy(feeCharges, student.student_record_id, effectiveSy),
      inSelectedSy,
      siblingInfo,
    };
  });

  const syFeeCharges = (feeCharges ?? [])
    .filter(c => {
      if (effectiveSy?.id && c.school_year_id) return String(c.school_year_id) === String(effectiveSy.id);
      if (effectiveSy?.year_label && c.school_year_label) return c.school_year_label === effectiveSy.year_label;
      return true;
    })
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

  /* Filtered list (Receivables by School Year, Grade, Section, Individual Student, Status, Fee Scope, Search) */
  const filteredAccounts = studentAccounts.filter(acc => {
    const s = acc.student;
    if (!acc.inSelectedSy) return false;
    if (gradeFilter && Number(acc.gradeLevel) !== Number(gradeFilter)) return false;

    if (sectionFilter) {
      const selSec = sections.find(sec => String(sec.id) === String(sectionFilter));
      const matchId = String(acc.sectionId) === String(sectionFilter);
      const matchName = selSec && acc.sectionName && acc.sectionName.toLowerCase() === selSec.section_name.toLowerCase();
      if (!matchId && !matchName) return false;
    }

    if (studentFilter && String(s.student_record_id) !== String(studentFilter)) return false;

    if (statusFilter) {
      const sf = statusFilter.toLowerCase();
      if (sf === 'pending') {
        if (acc.balance <= 0) return false;
      } else if (sf === 'hold') {
        if (!acc.financialHold?.isOverdue) return false;
      } else if (acc.status.toLowerCase() !== sf) {
        return false;
      }
    }

    if (feeScopeFilter && !matchesFeeScopeFilter(acc.feeCharges, feeScopeFilter)) return false;

    if (search) {
      const q = search.toLowerCase();
      const name = `${s.first_name || ''} ${s.last_name || ''}`.toLowerCase();
      const stuId = (s.student_id || '').toLowerCase();
      const lrn = (s.lrn_id || '').toLowerCase();
      if (!name.includes(q) && !stuId.includes(q) && !lrn.includes(q)) return false;
    }

    return true;
  });

  /* School-year-scoped accounts & Financial Metrics */
  const syScopedAccounts = studentAccounts.filter(a => a.inSelectedSy);
  const totalRevenue     = syScopedAccounts.reduce((sum, a) => sum + a.netAssessment, 0);
  const totalCollected   = syScopedAccounts.reduce((sum, a) => sum + a.amountPaid, 0);
  const totalReceivable  = syScopedAccounts.reduce((sum, a) => sum + a.balance, 0);
  const fullyPaidCount   = syScopedAccounts.filter(a => a.status === 'Paid').length;

  /* ── 1. Open Pay Tuition Modal ───────────────────────── */
  function openPaymentModal(acc = null, presetAmount = null, allocationDesc = null) {
    if (isReadOnlySy) {
      alert(`Read-Only View: Switch back to Active S.Y. (${activeSchoolYear?.year_label || 'Current'}) before posting new payments.`);
      return;
    }
    const fallbackAcc = filteredAccounts[0] || syScopedAccounts[0] || null;
    const chosenAcc = acc || fallbackAcc;
    const targetStudent = chosenAcc ? chosenAcc.student : null;
    setSelectedStudent(targetStudent);

    let initialAmount = '';
    if (presetAmount !== null && presetAmount !== undefined) {
      initialAmount = String(presetAmount);
    } else if (chosenAcc && chosenAcc.balance > 0) {
      initialAmount = String(chosenAcc.balance);
    }

    setPayForm({
      amount:           initialAmount,
      payment_date:     new Date().toISOString().split('T')[0],
      payment_method:   'Cash',
      payment_for:      allocationDesc || 'Tuition Fee',
      or_number:        `OR-${activeOrYear}-${Math.floor(1000 + Math.random() * 9000)}`,
      reference_number: '',
      remarks:          '',
    });
    setPaymentError('');
    setPaymentModalOpen(true);
  }

  /* ── 2. Open Other School Fees Modal ──────────────────── */
  function openOtherFeesModal(acc = null, initialTab = 'add') {
    if (isReadOnlySy && initialTab === 'add') {
      alert(`Read-Only View: Switch back to Active S.Y. (${activeSchoolYear?.year_label || 'Current'}) before adding or recording fees.`);
      return;
    }
    const fallbackAcc = filteredAccounts[0] || syScopedAccounts[0] || null;
    const isRowSpecific = Boolean(acc);
    const chosenAcc = acc || fallbackAcc;
    const targetStudent = chosenAcc ? chosenAcc.student : null;
    setOtherFeesStudent(targetStudent);
    setOtherFeesTab(initialTab);
    setReverseFeeTarget(null);
    const defaultCatalog = OTHER_FEES_CATALOG[0];
    setOtherFeesForm({
      billing_mode:      isRowSpecific ? 'paid' : 'assess',
      scope:             isRowSpecific ? 'student' : (gradeFilter ? 'grade' : sectionFilter ? 'section' : 'all'),
      target_grade:      gradeFilter || String(chosenAcc?.gradeLevel || ''),
      target_section_id: sectionFilter || String(chosenAcc?.sectionId || ''),
      fee_catalog_id:    defaultCatalog.id,
      fee_name:          defaultCatalog.name,
      unit_price:        defaultCatalog.defaultAmount,
      quantity:          1,
      total_amount:      defaultCatalog.defaultAmount,
      payment_date:      new Date().toISOString().split('T')[0],
      payment_method:    'Cash',
      or_number:         `OR-${activeOrYear}-${Math.floor(1000 + Math.random() * 9000)}`,
      reference_number:  '',
      remarks:           '',
      openReceiptNow:    false,
    });
    setOtherFeesError('');
    setOtherFeesModalOpen(true);
  }

  /* Handle Selection of Other Fee Item */
  function handleSelectOtherFeeItem(catalogId) {
    const item = OTHER_FEES_CATALOG.find(c => c.id === catalogId);
    if (!item) return;
    setOtherFeesForm(f => {
      const isCustom = item.id === 'custom';
      const unit = isCustom ? '' : item.defaultAmount;
      const qty = Number(f.quantity || 1);
      return {
        ...f,
        fee_catalog_id: item.id,
        fee_name:       isCustom ? '' : item.name,
        unit_price:     unit,
        total_amount:   unit === '' ? '' : Number(unit) * qty,
      };
    });
  }

  /* ── Open Assess / Edit Custom Fees, Discounts & Proration Modal ── */
  function openAssessModal(acc) {
    if (!acc) return;
    if (isReadOnlySy) {
      alert(`Read-Only View: Switch back to Active S.Y. (${activeSchoolYear?.year_label || 'Current'}) before editing assessments.`);
      return;
    }
    setAssessAccount(acc);
    setAssessForm({
      tuition_fee: String(acc.tuition),
      miscellaneous_fee: String(acc.misc),
      scholarship_id: acc.scholarship?.id ? String(acc.scholarship.id) : '',
      secondary_scholarship_id: acc.secondaryScholarship?.id ? String(acc.secondaryScholarship.id) : '',
      is_transferee_prorated: Boolean(acc.isTransferee || acc.monthsElapsed > 0),
      months_elapsed: acc.monthsElapsed || 0,
    });
    setAssessError('');
    setAssessModalOpen(true);
  }

  async function handleSaveAssess(e) {
    e.preventDefault();
    if (!assessAccount) return;
    setSavingAssess(true);
    setAssessError('');

    try {
      const student = assessAccount.student;
      const studentId = student.student_record_id;
      const syObj = effectiveSy || currentSy || activeSchoolYear;

      const tuitionVal = Math.max(0, Number(assessForm.tuition_fee) || 0);
      const miscVal = Math.max(0, Number(assessForm.miscellaneous_fee) || 0);
      const grossTotal = tuitionVal + miscVal;

      const priSch = scholarships.find(s => String(s.id) === String(assessForm.scholarship_id)) || null;
      const secSch = scholarships.find(s => String(s.id) === String(assessForm.secondary_scholarship_id)) || null;
      const stacked = calculateStackedDiscount({
        tuition: tuitionVal,
        grossTotal,
        primaryScholarship: priSch,
        secondaryScholarship: secSch,
      });

      const netAssessment = Math.max(0, grossTotal - stacked.discount);
      const existingFin = finances.find(f => f.student_record_id === studentId);
      const amountPaid = Number(existingFin?.amount_paid ?? assessAccount.amountPaid ?? 0);
      const newStatus = (netAssessment <= 0 || amountPaid >= netAssessment) ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';

      const elapsed = assessForm.is_transferee_prorated ? Math.min(9, Math.max(0, Number(assessForm.months_elapsed) || 0)) : 0;
      const proratedMonths = Math.max(1, 10 - elapsed);

      const corePayload = {
        tuition_fee: tuitionVal,
        miscellaneous_fee: miscVal,
        scholarship_id: priSch?.id || null,
        discount_amount: stacked.discount,
        status: newStatus,
      };
      const extendedPayload = {
        ...corePayload,
        secondary_scholarship_id: secSch?.id || null,
        is_transferee_prorated: Boolean(assessForm.is_transferee_prorated && elapsed > 0),
        months_elapsed: elapsed,
        prorated_months: proratedMonths,
        discount_breakdown: stacked.breakdown,
      };

      const saveFinanceWithFallback = async (fullObj, fallbackObj) => {
        if (existingFin) {
          const idCol = existingFin.finance_id ? 'finance_id' : 'id';
          const idVal = existingFin.finance_id || existingFin.id;
          let res = idVal
            ? await supabase.from('student_finances').update(fullObj).eq(idCol, idVal)
            : await supabase.from('student_finances').update(fullObj).eq('student_record_id', studentId);
          if (res.error && /column|schema cache|42703/i.test(res.error.message || '')) {
            res = idVal
              ? await supabase.from('student_finances').update(fallbackObj).eq(idCol, idVal)
              : await supabase.from('student_finances').update(fallbackObj).eq('student_record_id', studentId);
          }
          if (res.error) throw res.error;
        } else {
          const insertFull = {
            ...fullObj,
            student_record_id: studentId,
            amount_paid: 0,
            school_year: syObj?.year_label || '2026-2027',
            school_year_id: syObj?.id || null,
          };
          const insertFallback = {
            ...fallbackObj,
            student_record_id: studentId,
            amount_paid: 0,
            school_year: syObj?.year_label || '2026-2027',
          };
          let res = await supabase.from('student_finances').insert([insertFull]);
          if (res.error && /column|schema cache|42703/i.test(res.error.message || '')) {
            res = await supabase.from('student_finances').insert([insertFallback]);
          }
          if (res.error) throw res.error;
        }
      };

      await saveFinanceWithFallback(extendedPayload, corePayload);

      // Keep current-year student & S.Y. enrollment scholarship references aligned
      if (syObj?.id) {
        const enrUpd = await supabase
          .from('enrollments')
          .update({ scholarship_id: priSch?.id || null, secondary_scholarship_id: secSch?.id || null })
          .eq('student_record_id', studentId)
          .eq('school_year_id', syObj.id);
        if (enrUpd.error && /column|schema cache|42703/i.test(enrUpd.error.message || '')) {
          await supabase
            .from('enrollments')
            .update({ scholarship_id: priSch?.id || null })
            .eq('student_record_id', studentId)
            .eq('school_year_id', syObj.id);
        }
      }
      const isEditingActiveSy = !activeSchoolYear?.id || String(syObj?.id) === String(activeSchoolYear.id);
      if (isEditingActiveSy) {
        const stuPatchFull = { scholarship_id: priSch?.id || null, secondary_scholarship_id: secSch?.id || null, months_elapsed: elapsed };
        const stuRes = await supabase.from('students').update(stuPatchFull).eq('student_record_id', studentId);
        if (stuRes.error && /column|schema cache|42703/i.test(stuRes.error.message || '')) {
          await supabase.from('students').update({ scholarship_id: priSch?.id || null }).eq('student_record_id', studentId);
        }
      }

      setAssessModalOpen(false);
      await fetchData();
      setSuccessNotice({
        text: `Updated fee assessment & discounts for ${student.first_name} ${student.last_name} (Net: ${peso(netAssessment)}).`,
      });
    } catch (err) {
      setAssessError(err.message || 'Error saving student assessment.');
    } finally {
      setSavingAssess(false);
    }
  }

  /* Shared payments insert helper (persists both school_year_id UUID and school_year label when supported) */
  async function insertPaymentRecord(fields) {
    const { school_year_id, school_year, ...coreFields } = fields;
    const primaryPayload = {
      ...coreFields,
      ...(school_year_id ? { school_year_id } : {}),
      ...(school_year ? { school_year } : {}),
    };
    let res = await supabase.from('payments').insert([primaryPayload]).select().single();
    if (res.error && /column|schema cache|42703/i.test(res.error.message || '')) {
      const syIdOnly = school_year_id ? { ...coreFields, school_year_id } : coreFields;
      res = await supabase.from('payments').insert([syIdOnly]).select().single();
      if (res.error && /column|schema cache|42703/i.test(res.error.message || '')) {
        res = await supabase.from('payments').insert([coreFields]).select().single();
      }
    }
    if (res.error) throw res.error;
    return res.data;
  }

  /* Submit Other School Fee (Individual, Grade Level, Section, or All Students) */
  async function handleSaveOtherFees(e) {
    e.preventDefault();
    const amount = round2(otherFeesForm.total_amount);
    if (!otherFeesForm.fee_name?.trim() || !amount || amount <= 0) {
      setOtherFeesError('Please enter a valid fee description and amount greater than 0.');
      return;
    }

    const targets = resolveTargetFeeAccounts({
      accounts: studentAccounts,
      scope: otherFeesForm.scope,
      studentId: otherFeesStudent?.student_record_id || '',
      gradeLevel: otherFeesForm.target_grade,
      sectionId: otherFeesForm.target_section_id,
      sections,
    });
    if (targets.length === 0) {
      setOtherFeesError('No enrolled students match the selected fee target scope.');
      return;
    }

    setSavingOtherFees(true);
    setOtherFeesError('');

    try {
      const syId = effectiveSy?.id || activeSchoolYear?.id || null;
      const syLabel = effectiveSy?.year_label || activeSchoolYear?.year_label || '2026-2027';
      const cleanName = otherFeesForm.fee_name.trim();
      const selSecObj = sections.find(sc => String(sc.id) === String(otherFeesForm.target_section_id));
      const secLabel = selSecObj ? `Grade ${selSecObj.grade_level} - ${selSecObj.section_name}` : '';
      const chargeRecord = createSchoolFeeChargeRecord({
        school_year_id: syId || null,
        school_year_label: syLabel,
        fee_catalog_id: otherFeesForm.fee_catalog_id,
        fee_name: cleanName,
        unit_price: Number(otherFeesForm.unit_price || 0),
        quantity: Number(otherFeesForm.quantity || 1),
        total_amount: amount,
        scope: otherFeesForm.scope,
        target_grade: otherFeesForm.scope === 'grade' ? Number(otherFeesForm.target_grade) : null,
        target_section_id: otherFeesForm.scope === 'section' ? otherFeesForm.target_section_id : null,
        target_section_label: otherFeesForm.scope === 'section' ? secLabel : '',
        student_record_ids: targets.map(t => Number(t.student.student_record_id)),
        billing_mode: otherFeesForm.billing_mode,
        remarks: otherFeesForm.remarks?.trim() || '',
      });
      const scopeLabel = formatFeeScopeLabel(chargeRecord);

      if (otherFeesForm.billing_mode === 'assess') {
        // Bill / Add fee directly onto each targeted student's S.Y. miscellaneous_fee balance
        let liveFinQuery = supabase.from('student_finances').select('*');
        if (syId && syLabel) {
          liveFinQuery = liveFinQuery.or(`school_year_id.eq.${syId},school_year.eq.${syLabel}`);
        } else if (syId) {
          liveFinQuery = liveFinQuery.eq('school_year_id', syId);
        }
        const { data: liveFinRows, error: liveFinErr } = await liveFinQuery;
        if (liveFinErr) throw liveFinErr;

        for (const acc of targets) {
          const stuId = acc.student.student_record_id;
          const liveFin = (liveFinRows ?? []).find(f => String(f.student_record_id) === String(stuId));
          if (liveFin) {
            const newMisc = round2(Number(liveFin.miscellaneous_fee || 0) + amount);
            const tuitionVal = Number(liveFin.tuition_fee ?? acc.tuition);
            const discountVal = Number(liveFin.discount_amount ?? acc.discount);
            const paidAmt = Number(liveFin.amount_paid || 0);
            const netNew = Math.max(0, round2(tuitionVal + newMisc - discountVal));
            const newStatus = (netNew <= 0 || paidAmt >= netNew) ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid';
            const idCol = liveFin.finance_id ? 'finance_id' : 'id';
            const idVal = liveFin.finance_id || liveFin.id;
            let upd = supabase.from('student_finances').update({ miscellaneous_fee: newMisc, status: newStatus });
            upd = idVal ? upd.eq(idCol, idVal) : upd.eq('student_record_id', stuId);
            const { error: uErr } = await upd;
            if (uErr) throw uErr;
          } else {
            const newMisc = round2(Number(acc.misc || 0) + amount);
            const netNew = Math.max(0, round2(Number(acc.tuition || 0) + newMisc - Number(acc.discount || 0)));
            const newStatus = netNew <= 0 ? 'paid' : 'unpaid';
            const finFull = {
              student_record_id:        stuId,
              tuition_fee:              acc.tuition,
              miscellaneous_fee:        newMisc,
              scholarship_id:           acc.scholarship?.id || acc.student.scholarship_id || null,
              secondary_scholarship_id: acc.secondaryScholarship?.id || null,
              discount_amount:          acc.discount || 0,
              discount_breakdown:       acc.discountBreakdown || [],
              is_transferee_prorated:   Boolean(acc.isTransferee && acc.monthsElapsed > 0),
              months_elapsed:           acc.monthsElapsed || 0,
              prorated_months:          acc.remainingMonths || 10,
              amount_paid:              0,
              status:                   newStatus,
              school_year:              syLabel,
              school_year_id:           syId,
            };
            let { error: insErr } = await supabase.from('student_finances').insert([finFull]);
            if (insErr && /column|schema cache|42703/i.test(insErr.message || '')) {
              ({ error: insErr } = await supabase.from('student_finances').insert([{
                student_record_id: stuId,
                tuition_fee:       acc.tuition,
                miscellaneous_fee: newMisc,
                scholarship_id:    acc.scholarship?.id || acc.student.scholarship_id || null,
                discount_amount:   acc.discount || 0,
                amount_paid:       0,
                status:            newStatus,
                school_year:       syLabel,
              }]));
            }
            if (insErr) throw insErr;
          }
        }

        const existingReg = await fetchSchoolFeesRegistry(supabase);
        await saveSchoolFeesRegistry(supabase, [...existingReg, chargeRecord]);

        setOtherFeesModalOpen(false);
        await fetchData();
        setSuccessNotice({
          text: `Added ${cleanName} (${peso(amount)} per student) to ${targets.length} student balance(s) [${scopeLabel}].`,
        });
      } else {
        // Record paid receipt(s) for single or bulk target students
        const rawItemDesc = `${cleanName} (${otherFeesForm.quantity}x @ ₱${Number(otherFeesForm.unit_price).toLocaleString()})`;
        const itemDesc = rawItemDesc.length > 150 ? `${rawItemDesc.slice(0, 147)}...` : rawItemDesc;
        const remarksWithTag = `${otherFeesForm.remarks?.trim() ? `${otherFeesForm.remarks.trim()} ` : ''}[other_fee] [scope:${otherFeesForm.scope}]`;

        let lastPayment = null;
        for (let i = 0; i < targets.length; i++) {
          const acc = targets[i];
          const orNum = targets.length === 1
            ? otherFeesForm.or_number
            : `${otherFeesForm.or_number}-${i + 1}`;
          lastPayment = await insertPaymentRecord({
            student_record_id: acc.student.student_record_id,
            amount,
            payment_date:      otherFeesForm.payment_date,
            payment_method:    otherFeesForm.payment_method,
            payment_for:       itemDesc,
            or_number:         orNum,
            reference_number:  otherFeesForm.reference_number || null,
            remarks:           remarksWithTag,
            school_year_id:    syId,
            school_year:       syLabel || null,
          });
        }

        const existingReg = await fetchSchoolFeesRegistry(supabase);
        await saveSchoolFeesRegistry(supabase, [...existingReg, chargeRecord]);

        setOtherFeesModalOpen(false);
        await fetchData();

        if (targets.length === 1) {
          const singleAcc = targets[0];
          setSuccessNotice({
            text: `Fee payment of ${peso(amount)} for ${singleAcc.student.first_name} ${singleAcc.student.last_name} (${cleanName}) has been confirmed and posted.`,
            payment: lastPayment,
            student: singleAcc.student,
            finance: singleAcc,
          });
          if (otherFeesForm.openReceiptNow) {
            setViewReceipt({
              payment: lastPayment,
              student: singleAcc.student,
              finance: singleAcc,
            });
          }
        } else {
          setSuccessNotice({
            text: `Recorded paid fee receipts (${cleanName}, ${peso(amount)} each) for ${targets.length} student(s) [${scopeLabel}].`,
          });
        }
      }
    } catch (err) {
      setOtherFeesError(err.message || 'Error saving other school fee.');
    } finally {
      setSavingOtherFees(false);
    }
  }

  /* Reverse an assessed fee batch across affected students */
  async function handleConfirmReverseFee(charge) {
    if (!charge || isReadOnlySy) return;
    setReversingFee(true);
    setOtherFeesError('');
    try {
      const syId = effectiveSy?.id || activeSchoolYear?.id || null;
      const syLabel = effectiveSy?.year_label || activeSchoolYear?.year_label || '';

      if (charge.billing_mode === 'assess') {
        let liveFinQuery = supabase.from('student_finances').select('*');
        if (syId && syLabel) {
          liveFinQuery = liveFinQuery.or(`school_year_id.eq.${syId},school_year.eq.${syLabel}`);
        } else if (syId) {
          liveFinQuery = liveFinQuery.eq('school_year_id', syId);
        }
        const { data: liveFinRows, error: liveFinErr } = await liveFinQuery;
        if (liveFinErr) throw liveFinErr;

        const targetIds = new Set((charge.student_record_ids || []).map(String));
        for (const fin of liveFinRows ?? []) {
          if (!targetIds.has(String(fin.student_record_id))) continue;
          const newMisc = Math.max(0, round2(Number(fin.miscellaneous_fee || 0) - Number(charge.total_amount || 0)));
          const tuitionVal = Number(fin.tuition_fee || 0);
          const discountVal = Number(fin.discount_amount || 0);
          const paidAmt = Number(fin.amount_paid || 0);
          const netNew = Math.max(0, round2(tuitionVal + newMisc - discountVal));
          const newStatus = (netNew <= 0 || paidAmt >= netNew) ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid';
          const idCol = fin.finance_id ? 'finance_id' : 'id';
          const idVal = fin.finance_id || fin.id;
          let upd = supabase.from('student_finances').update({ miscellaneous_fee: newMisc, status: newStatus });
          upd = idVal ? upd.eq(idCol, idVal) : upd.eq('student_record_id', fin.student_record_id);
          const { error: uErr } = await upd;
          if (uErr) throw uErr;
        }
      }

      const existingReg = await fetchSchoolFeesRegistry(supabase);
      const nextReg = existingReg.filter(c => String(c.id) !== String(charge.id));
      await saveSchoolFeesRegistry(supabase, nextReg);
      setReverseFeeTarget(null);
      await fetchData();
      setSuccessNotice({
        text: `Removed fee "${charge.fee_name}" (${formatFeeScopeLabel(charge)}) and updated affected student balances.`,
      });
    } catch (err) {
      setOtherFeesError(err.message || 'Error reversing added fee.');
    } finally {
      setReversingFee(false);
    }
  }

  /* ── 3. Open Quarterly Breakdown Modal ─────────────────── */
  function openQuarterlyModal(acc = null) {
    setQuarterlyAccount(acc);
    setQuarterlyModalOpen(true);
  }

  /* Submit Payment and generate Official Receipt */
  async function handleSavePayment(e) {
    e.preventDefault();
    if (!selectedStudent || !payForm.amount || Number(payForm.amount) <= 0) {
      setPaymentError('Please select a student and enter a valid payment amount.');
      return;
    }

    setSavingPayment(true);
    setPaymentError('');

    try {
      const studentId = selectedStudent.student_record_id;
      const paymentAmount = round2(payForm.amount);
      const acc = studentAccounts.find(a => a.student.student_record_id === studentId);
      const syId = effectiveSy?.id || activeSchoolYear?.id || null;
      const syLabel = effectiveSy?.year_label || activeSchoolYear?.year_label || '2026-2027';

      // Fetch live student_finances row for this student & S.Y. so rapid consecutive payments never overwrite or duplicate rows
      let liveFinQuery = supabase.from('student_finances').select('*').eq('student_record_id', studentId).order('finance_id', { ascending: false });
      if (syId && syLabel) {
        liveFinQuery = liveFinQuery.or(`school_year_id.eq.${syId},school_year.eq.${syLabel}`);
      } else if (syId) {
        liveFinQuery = liveFinQuery.eq('school_year_id', syId);
      } else if (syLabel) {
        liveFinQuery = liveFinQuery.eq('school_year', syLabel);
      }
      const { data: liveFinRows, error: liveFinErr } = await liveFinQuery.limit(1);
      if (liveFinErr) throw liveFinErr;
      const liveFin = (liveFinRows || [])[0] || finances.find(f => f.student_record_id === studentId) || null;

      const currentPaid = round2(liveFin?.amount_paid ?? acc?.amountPaid ?? 0);
      const netAssessment = liveFin
        ? Math.max(0, round2(Number(liveFin.tuition_fee || 0) + Number(liveFin.miscellaneous_fee || 0) - Number(liveFin.discount_amount || 0)))
        : (acc ? acc.netAssessment : 0);
      const currentBalance = Math.max(0, round2(netAssessment - currentPaid));

      if (currentBalance <= 0.005) {
        throw new Error('This student already has ₱0.00 remaining assessment balance. Use "Other School Fees" for extra non-tuition items.');
      }
      if (paymentAmount > currentBalance + 0.01) {
        throw new Error(`Payment amount (${peso(paymentAmount)}) exceeds the remaining assessment balance (${peso(currentBalance)}).`);
      }

      const newAmountPaid = round2(currentPaid + paymentAmount);
      const newStatus = (netAssessment <= 0 || (netAssessment - newAmountPaid) <= 0.005) ? 'paid' : newAmountPaid > 0 ? 'partial' : 'unpaid';

      // 1. Insert into payments transaction log FIRST so a DB validation error
      //    never leaves student_finances credited without a matching receipt.
      const createdPayment = await insertPaymentRecord({
        student_record_id: studentId,
        amount:            paymentAmount,
        payment_date:      payForm.payment_date,
        payment_method:    payForm.payment_method,
        payment_for:       payForm.payment_for,
        or_number:         payForm.or_number,
        reference_number:  payForm.reference_number || null,
        remarks:           payForm.remarks || null,
        school_year_id:    syId,
        school_year:       syLabel || null,
      });

      // 2. Update or insert into student_finances after payment is recorded
      if (liveFin) {
        const finKeyCol = liveFin.finance_id ? 'finance_id' : 'id';
        const finKeyVal = liveFin.finance_id || liveFin.id;
        let finUpd = supabase
          .from('student_finances')
          .update({
            amount_paid: newAmountPaid,
            status:      newStatus,
          });
        finUpd = finKeyVal ? finUpd.eq(finKeyCol, finKeyVal) : finUpd.eq('student_record_id', studentId);
        const { error: finErr } = await finUpd;
        if (finErr) throw finErr;
      } else {
        const base = getBaseFees(acc?.gradeLevel || selectedStudent.grade_level, feeMatrix);
        const finFull = {
          student_record_id:        studentId,
          tuition_fee:              acc ? acc.tuition : base.tuition,
          miscellaneous_fee:        acc ? acc.misc : base.misc,
          scholarship_id:           acc?.scholarship?.id || selectedStudent.scholarship_id || null,
          secondary_scholarship_id: acc?.secondaryScholarship?.id || null,
          discount_amount:          acc?.discount || 0,
          discount_breakdown:       acc?.discountBreakdown || [],
          is_transferee_prorated:   Boolean(acc?.isTransferee && acc?.monthsElapsed > 0),
          months_elapsed:           acc?.monthsElapsed || 0,
          prorated_months:          acc?.remainingMonths || 10,
          amount_paid:              paymentAmount,
          status:                   newStatus,
          school_year:              syLabel,
          school_year_id:           syId,
        };
        let { error: finErr } = await supabase.from('student_finances').insert([finFull]);
        if (finErr && /column|schema cache|42703/i.test(finErr.message || '')) {
          ({ error: finErr } = await supabase
            .from('student_finances')
            .insert([{
              student_record_id: studentId,
              tuition_fee:       acc ? acc.tuition : base.tuition,
              miscellaneous_fee: acc ? acc.misc : base.misc,
              scholarship_id:    acc?.scholarship?.id || selectedStudent.scholarship_id || null,
              discount_amount:   acc?.discount || 0,
              amount_paid:       paymentAmount,
              status:            newStatus,
              school_year:       syLabel,
            }]));
        }
        if (finErr) throw finErr;
      }

      const updatedAccSnapshot = acc ? {
        ...acc,
        amountPaid: newAmountPaid,
        balance: Math.max(0, round2(netAssessment - newAmountPaid)),
        status: newStatus === 'paid' ? 'Paid' : 'Partial',
      } : acc;

      setPaymentModalOpen(false);
      await fetchData();

      // Show confirmation notice with optional receipt viewer
      setSuccessNotice({
        text: `Tuition payment of ${peso(paymentAmount)} for ${selectedStudent.first_name} ${selectedStudent.last_name} (OR #${payForm.or_number}) has been confirmed and posted.`,
        payment: createdPayment,
        student: selectedStudent,
        finance: updatedAccSnapshot,
      });

      if (payForm.openReceiptNow) {
        setViewReceipt({
          payment: createdPayment,
          student: selectedStudent,
          finance: updatedAccSnapshot,
        });
      }

    } catch (err) {
      setPaymentError(err.message || 'Error recording payment.');
    } finally {
      setSavingPayment(false);
    }
  }

  /* ── Void / Reverse a Payment Transaction ─────────────── */
  const [voidTarget, setVoidTarget]             = useState(null); // { payment, student, fromReceiptModal }
  const [voidingPaymentId, setVoidingPaymentId] = useState(null);

  function handleVoidPayment(payment, targetStudent = null, fromReceiptModal = false) {
    if (!payment) return;
    if (isReadOnlySy) {
      alert(`Read-Only View: Switch back to Active S.Y. (${activeSchoolYear?.year_label || 'Current'}) before voiding historical payments.`);
      return;
    }
    const stu = targetStudent || (viewHistory ? viewHistory.student : null);
    setVoidTarget({ payment, student: stu, fromReceiptModal });
  }

  async function confirmExecuteVoid() {
    if (!voidTarget || !voidTarget.payment) return;
    const { payment, student: stu, fromReceiptModal } = voidTarget;
    const orLabel = payment.or_number ? `OR #${payment.or_number}` : 'this transaction';
    const amountStr = peso(payment.amount);

    const pId = payment.payment_id || payment.id;
    setVoidingPaymentId(pId);

    try {
      const studentId = payment.student_record_id || (stu ? stu.student_record_id : null);
      const paymentAmount = Number(payment.amount) || 0;

      // 1. Delete payment record from Supabase (never allow an unkeyed delete)
      let delQuery = supabase.from('payments').delete();
      if (payment.payment_id) {
        delQuery = delQuery.eq('payment_id', payment.payment_id);
      } else if (payment.or_number && studentId) {
        delQuery = delQuery.eq('or_number', payment.or_number).eq('student_record_id', studentId);
      } else if (payment.or_number) {
        delQuery = delQuery.eq('or_number', payment.or_number);
      } else {
        throw new Error('Cannot void payment: missing payment ID and OR number.');
      }
      const { error: delErr } = await delQuery;
      if (delErr) throw delErr;

      // 2. Only deduct from student_finances if this was an assessment/tuition payment (not an ad-hoc Other Fee item)
      const pf = (payment.payment_for || '').toLowerCase();
      const rem = (payment.remarks || '').toLowerCase();
      const isAdHocOtherFee = /\(\d+x @ ₱/i.test(payment.payment_for || '') || rem.includes('[other_fee]');
      const isTuition = !isAdHocOtherFee && (
        !pf ||
        pf.includes('tuition') ||
        pf.includes('downpayment') ||
        pf.includes('enrollment fee') ||
        pf.includes('installment') ||
        pf.includes('quarter') ||
        pf.includes('full settlement') ||
        pf.includes('miscellaneous') ||
        pf.includes('assessment')
      );

      let recomputedHistoryFinance = null;
      if (isTuition && studentId) {
        // Fetch live student_finances from DB instead of relying on potentially stale React state
        let liveFinQ = supabase.from('student_finances').select('*').eq('student_record_id', studentId);
        if (effectiveSy?.id && effectiveSy?.year_label) {
          liveFinQ = liveFinQ.or(`school_year_id.eq.${effectiveSy.id},school_year.eq.${effectiveSy.year_label}`);
        } else if (effectiveSy?.id) {
          liveFinQ = liveFinQ.eq('school_year_id', effectiveSy.id);
        } else if (effectiveSy?.year_label) {
          liveFinQ = liveFinQ.eq('school_year', effectiveSy.year_label);
        }
        const { data: liveFinRows, error: liveFinLookupErr } = await liveFinQ.limit(1);
        if (liveFinLookupErr) throw liveFinLookupErr;
        const existingFin = (liveFinRows && liveFinRows[0]) || finances.find(f => f.student_record_id === studentId);
        if (existingFin) {
          const acc = studentAccounts.find(a => a.student.student_record_id === studentId);
          const newAmountPaid = Math.max(0, round2((Number(existingFin.amount_paid) || 0) - paymentAmount));
          const netAssessment = acc ? acc.netAssessment : round2(Number(existingFin.tuition_fee || 0) + Number(existingFin.miscellaneous_fee || 0) - Number(existingFin.discount_amount || 0));
          const newBalance = Math.max(0, round2(netAssessment - newAmountPaid));
          const newStatus = (netAssessment <= 0 || newBalance <= 0.005) ? 'paid' : newAmountPaid > 0 ? 'partial' : 'unpaid';

          let finQuery = supabase.from('student_finances').update({
            amount_paid: newAmountPaid,
            status:      newStatus,
          });

          if (existingFin.finance_id) {
            finQuery = finQuery.eq('finance_id', existingFin.finance_id);
          } else if (effectiveSy?.id) {
            finQuery = finQuery.eq('student_record_id', studentId).eq('school_year_id', effectiveSy.id);
          } else if (effectiveSy?.year_label) {
            finQuery = finQuery.eq('student_record_id', studentId).eq('school_year', effectiveSy.year_label);
          } else {
            finQuery = finQuery.eq('student_record_id', studentId);
          }

          const { error: finErr } = await finQuery;
          if (finErr) throw new Error(`Payment voided, but updating student balance failed: ${finErr.message}`);

          if (acc) {
            recomputedHistoryFinance = {
              ...acc,
              amountPaid: newAmountPaid,
              balance: newBalance,
              status: newStatus === 'paid' ? 'Paid' : newStatus === 'partial' ? 'Partial' : 'Unpaid',
              monthlyPlan: calculateMonthlyInstallment(newBalance, acc.remainingMonths),
            };
          }
        }
      }

      // 3. If called from Receipt modal, close it
      if (fromReceiptModal) {
        setViewReceipt(null);
      }

      // 4. Close the void confirmation modal
      setVoidTarget(null);

      // 5. Refresh global page data
      await fetchData();

      // 6. If viewing payment history, update both history list and balance snapshot
      if (viewHistory && viewHistory.student) {
        const { data: updatedPayments } = await supabase
          .from('payments')
          .select('*')
          .eq('student_record_id', viewHistory.student.student_record_id)
          .order('payment_date', { ascending: false });

        setViewHistory(prev => ({
          ...prev,
          payments: filterPaymentsBySelectedSy(updatedPayments),
          finance: recomputedHistoryFinance || prev.finance,
        }));
      }

      setSuccessNotice({
        text: `Payment ${orLabel} for ${amountStr} has been successfully voided and reversed. The student's balance has been restored.`,
      });
    } catch (err) {
      alert(`Error voiding payment: ${err.message}`);
    } finally {
      setVoidingPaymentId(null);
    }
  }

  function filterPaymentsBySelectedSy(list) {
    if (!effectiveSy?.id && !effectiveSy?.year_label) return list ?? [];
    return (list ?? []).filter(p => {
      if (effectiveSy?.id && p.school_year_id) {
        return String(p.school_year_id) === String(effectiveSy.id);
      }
      if (effectiveSy?.year_label && p.school_year) {
        return p.school_year === effectiveSy.year_label;
      }
      return !isHistoricalYear && !isReadOnlySy;
    });
  }

  /* Open Payment History */
  async function openHistoryModal(acc) {
    setViewHistory({ student: acc.student, payments: [], finance: acc });
    setHistoryLoading(true);

    const { data } = await supabase
      .from('payments')
      .select('*')
      .eq('student_record_id', acc.student.student_record_id)
      .order('payment_date', { ascending: false });

    setViewHistory({ student: acc.student, payments: filterPaymentsBySelectedSy(data), finance: acc });
    setHistoryLoading(false);
  }

  /* Open Statement of Account (SOA) */
  async function openSOAModal(acc) {
    const { data } = await supabase
      .from('payments')
      .select('*')
      .eq('student_record_id', acc.student.student_record_id)
      .order('payment_date', { ascending: false });

    setViewSOA({
      student: acc.student,
      finance: acc,
      payments: filterPaymentsBySelectedSy(data),
    });
  }

  /* Export CSV */
  function exportCSV() {
    const headers = ['DepEd LRN', 'Student Name', 'Grade & Section', 'Scholarships / Grants', 'Gross Fees', 'Total Discount', 'Net Assessment', 'Amount Paid', 'Balance', 'Monthly Installment', 'Remaining Months', 'Status'];
    const rows = filteredAccounts.map(a => {
      const schLabels = [a.scholarship?.name, a.secondaryScholarship?.name].filter(Boolean).join(' + ') || 'Regular';
      return [
        a.student.lrn_id || a.student.student_id || '—',
        `${a.student.first_name} ${a.student.last_name}`,
        `${formatGradeSection(a.gradeLevel, a.sectionName)} ${a.strand ? `(${a.strand.strand_code})` : ''}`.trim(),
        schLabels,
        a.grossTotal,
        a.discount,
        a.netAssessment,
        a.amountPaid,
        a.balance,
        a.monthlyPlan?.perMonth ?? 0,
        a.remainingMonths,
        a.status,
      ];
    });
    const csv = [headers, ...rows].map(r => r.map(v => `"${v ?? ''}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `student_finance_summary_${effectiveSy?.year_label || 'active'}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      {/* Top Header */}
      <div className="top-header">
        <h1><IcoFinance /> Finance, Billing &amp; Official Receipts</h1>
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
            <span>{effectiveSy?.year_label ? `S.Y. ${effectiveSy.year_label}` : 'S.Y. 2026-2027'}</span>
            {(!isHistoricalYear && effectiveSy?.id === activeSchoolYear?.id) ? (
              (selectedQuarter || activeQuarter) && (
                <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                  {(selectedQuarter || activeQuarter).quarter_name}
                </span>
              )
            ) : (
              <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                Archived
              </span>
            )}
          </div>
          <span className="date-time">{new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}</span>
        </div>
      </div>

      <div className="content-area">
        {/* Notice */}
        {dbNotice && (
          <div style={{ background: '#fff3cd', border: '1px solid #ffeeba', color: '#856404', padding: '12px 16px', borderRadius: '8px', marginBottom: '16px' }}>
            <strong>Notice:</strong> {dbNotice}
          </div>
        )}

        {/* Payment Confirmation Banner */}
        {successNotice && (
          <div style={{
            background: '#d4edda',
            color: '#155724',
            border: '1px solid #c3e6cb',
            padding: '12px 18px',
            borderRadius: '8px',
            marginBottom: '16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '13px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.04)',
          }}>
            <div>
              <strong>Payment Confirmed:</strong> {successNotice.text}
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              {successNotice.payment && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ fontSize: '12px', padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                  onClick={() => {
                    setViewReceipt({
                      payment: successNotice.payment,
                      student: successNotice.student,
                      finance: successNotice.finance,
                    });
                  }}
                >
                  <IcoReceipt /> View / Print Receipt
                </button>
              )}
              <button
                type="button"
                onClick={() => setSuccessNotice(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#155724', fontWeight: 'bold', fontSize: '16px', padding: '0 4px', lineHeight: 1 }}
                title="Dismiss"
              >
                x
              </button>
            </div>
          </div>
        )}

        {/* Financial Stat Cards */}
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon"><IcoFinance /></div>
            <div className="stat-info">
              <div className="stat-number" style={{ fontSize: '22px' }}>{peso(totalRevenue)}</div>
              <div className="stat-label">Total Assessed Revenue</div>
            </div>
          </div>
          <div className="stat-card blue">
            <div className="stat-icon"><IcoCollected /></div>
            <div className="stat-info">
              <div className="stat-number" style={{ fontSize: '22px' }}>{peso(totalCollected)}</div>
              <div className="stat-label">Collected Collections</div>
            </div>
          </div>
          <div className="stat-card gold">
            <div className="stat-icon"><IcoBalance /></div>
            <div className="stat-info">
              <div className="stat-number" style={{ fontSize: '22px' }}>{peso(totalReceivable)}</div>
              <div className="stat-label">Outstanding Balance</div>
            </div>
          </div>
          <div className="stat-card green">
            <div className="stat-icon"><IcoPaid /></div>
            <div className="stat-info">
              <div className="stat-number">{fullyPaidCount} / {syScopedAccounts.length}</div>
              <div className="stat-label">Fully Paid Students</div>
            </div>
          </div>
        </div>

        {/* Action Bar & Filters */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button className="btn btn-primary" disabled={isReadOnlySy} onClick={() => openPaymentModal(null)}>
                <IcoTuition /> Pay Tuition
              </button>
              <button
                className="btn btn-primary"
                style={{ background: '#b45309', borderColor: '#b45309' }}
                disabled={isReadOnlySy}
                onClick={() => openOtherFeesModal(null)}
              >
                <IcoOtherFees /> Other School Fees
              </button>
              <button
                className="btn btn-primary"
                style={{ background: '#1d4ed8', borderColor: '#1d4ed8' }}
                onClick={() => openQuarterlyModal(null)}
              >
                <IcoQuarterly /> Total Per Quarter
              </button>
            </div>

            <button className="btn btn-secondary btn-sm" onClick={exportCSV}>
              <IcoExport /> Export Financial Report (CSV)
            </button>
          </div>

          <div className="form-grid" style={{ alignItems: 'flex-end', marginTop: '14px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>School Year</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={schoolYearFilter || currentSy?.id || ''}
                onChange={e => {
                  setSchoolYearFilter(e.target.value);
                  setSectionFilter('');
                  setStudentFilter('');
                }}
              >
                {(schoolYears || []).length === 0 ? (
                  <option value="">{currentSy?.year_label || 'Active School Year'}</option>
                ) : (
                  (schoolYears || []).map(sy => (
                    <option key={sy.id} value={sy.id}>
                      S.Y. {sy.year_label} {sy.is_active ? '(Active)' : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Grade Level</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={gradeFilter}
                onChange={e => {
                  setGradeFilter(e.target.value);
                  setSectionFilter('');
                  setStudentFilter('');
                }}
              >
                <option value="">All Grade Levels (1–12)</option>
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
                  setSectionFilter(e.target.value);
                  setStudentFilter('');
                }}
              >
                <option value="">All Sections</option>
                {sections
                  .filter(sec => !gradeFilter || Number(sec.grade_level) === Number(gradeFilter))
                  .map(sec => (
                    <option key={sec.id} value={sec.id}>
                      Grade {sec.grade_level} - {sec.section_name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Individual Student</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={studentFilter}
                onChange={e => setStudentFilter(e.target.value)}
              >
                <option value="">All Students</option>
                {studentAccounts
                  .filter(acc => {
                    if (!acc.inSelectedSy) return false;
                    if (gradeFilter && Number(acc.gradeLevel) !== Number(gradeFilter)) return false;
                    if (sectionFilter) {
                      const selSec = sections.find(sec => String(sec.id) === String(sectionFilter));
                      const matchId = String(acc.sectionId) === String(sectionFilter);
                      const matchName = selSec && acc.sectionName && acc.sectionName.toLowerCase() === selSec.section_name.toLowerCase();
                      if (!matchId && !matchName) return false;
                    }
                    return true;
                  })
                  .map(acc => (
                    <option key={acc.student.student_record_id} value={acc.student.student_record_id}>
                      {acc.student.last_name}, {acc.student.first_name} ({acc.balance > 0 ? `Bal: ${peso(acc.balance)}` : 'Paid'})
                    </option>
                  ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Receivables / Payment Status</label>
              <select className="filter-select" style={{ width: '100%' }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="Hold">On Financial Hold (Overdue)</option>
                <option value="Pending">Pending Receivables (Unpaid &amp; Partial)</option>
                <option value="Paid">Fully Paid</option>
                <option value="Partial">Partial Payment</option>
                <option value="Unpaid">Unpaid / Zero Payment</option>
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Added Fee Scope</label>
              <select className="filter-select" style={{ width: '100%' }} value={feeScopeFilter} onChange={e => setFeeScopeFilter(e.target.value)}>
                {FEE_FILTER_OPTIONS.map(opt => (
                  <option key={opt.value || 'all-scopes'} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Search Student Account</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className="search-input"
                  style={{ width: '100%', paddingRight: search ? '32px' : '10px' }}
                  placeholder="Student name, ID, or LRN..."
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
          </div>
          {(gradeFilter || sectionFilter || studentFilter || statusFilter || feeScopeFilter || search || schoolYearFilter) && (
            <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid #f0f0f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', fontSize: '12px', color: '#555' }}>
              <div>
                Showing <strong>{filteredAccounts.length}</strong> account(s) | Filtered Pending Receivables:{' '}
                <strong style={{ color: '#b45309' }}>
                  {peso(filteredAccounts.reduce((sum, a) => sum + a.balance, 0))}
                </strong>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px', padding: '3px 10px' }}
                onClick={() => {
                  setSchoolYearFilter('');
                  setGradeFilter('');
                  setSectionFilter('');
                  setStudentFilter('');
                  setStatusFilter('');
                  setFeeScopeFilter('');
                  setSearch('');
                }}
              >
                Reset Filters
              </button>
            </div>
          )}
        </div>

        {/* Student Accounts Table */}
        <div className="card">
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>DepEd LRN</th>
                  <th>Student Name</th>
                  <th>Grade &amp; Strand</th>
                  <th>Scholarship / Voucher</th>
                  <th>Net Assessment</th>
                  <th>Amount Paid</th>
                  <th>Remaining Balance</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={9} className="empty-message">Loading financial records...</td></tr>
                ) : filteredAccounts.length === 0 ? (
                  <tr><td colSpan={9} className="empty-message">No student billing records found.</td></tr>
                ) : (
                  filteredAccounts.map(acc => (
                    <tr key={acc.student.student_record_id}>
                      <td style={{ fontFamily: 'monospace', fontSize: '13px', fontWeight: '700', color: '#8B0000' }}>
                        {acc.student.lrn_id || acc.student.student_id || '—'}
                      </td>
                      <td style={{ fontWeight: '600' }}>
                        <div>{acc.student.first_name} {acc.student.last_name}</div>
                        {acc.isTransferee && (
                          <span style={{ display: 'inline-block', marginTop: '2px', background: '#fef3c7', color: '#92400e', fontSize: '10px', fontWeight: '700', padding: '1px 6px', borderRadius: '4px' }}>
                            Transferee{acc.monthsElapsed > 0 ? ` (${10 - acc.monthsElapsed}/10 mos)` : ''}
                          </span>
                        )}
                        {acc.feeCharges?.length > 0 && (
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '3px' }}>
                            {acc.feeCharges.slice(0, 2).map(ch => (
                              <span
                                key={ch.id}
                                title={`${ch.fee_name} (${formatFeeScopeLabel(ch)}) — ${peso(ch.total_amount)} [${ch.billing_mode === 'assess' ? 'Added to Balance' : 'Paid Receipt'}]`}
                                style={{
                                  display: 'inline-block',
                                  fontSize: '10px',
                                  fontWeight: '700',
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  background: ch.scope === 'all' ? '#e0f2fe' : '#f3e8ff',
                                  color: ch.scope === 'all' ? '#0369a1' : '#6d28d9',
                                }}
                              >
                                +{ch.fee_name} ({ch.scope === 'all' ? 'For All' : ch.scope === 'grade' ? `Gr ${ch.target_grade}` : ch.scope === 'section' ? 'Section' : 'Individual'})
                              </span>
                            ))}
                            {acc.feeCharges.length > 2 && (
                              <span style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>
                                +{acc.feeCharges.length - 2} more
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        {formatGradeSection(acc.gradeLevel, acc.sectionName)} {acc.strand ? `(${acc.strand.strand_code})` : ''}
                      </td>
                      <td>
                        {acc.scholarship || acc.secondaryScholarship || (acc.discountBreakdown && acc.discountBreakdown.length > 0) || (acc.siblingInfo?.eligible && !acc.siblingInfo?.alreadyHasSibling) ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
                            {acc.scholarship && (
                              <span style={styles.badgeScholarship}>
                                {acc.scholarship.code} ({acc.scholarship.discount_type === 'percentage' ? `${acc.scholarship.discount_value}%` : `₱${acc.scholarship.discount_value}`})
                              </span>
                            )}
                            {acc.secondaryScholarship && (
                              <span style={{ ...styles.badgeScholarship, background: '#e0f2fe', color: '#0369a1' }}>
                                + {acc.secondaryScholarship.code} ({acc.secondaryScholarship.discount_type === 'percentage' ? `${acc.secondaryScholarship.discount_value}%` : `₱${acc.secondaryScholarship.discount_value}`})
                              </span>
                            )}
                            {(acc.discountBreakdown || [])
                              .filter(b => {
                                const bCode = String(b.code || '').toLowerCase();
                                const pCode = String(acc.scholarship?.code || '').toLowerCase();
                                const sCode = String(acc.secondaryScholarship?.code || '').toLowerCase();
                                return b.is_carried_over || (bCode && bCode !== pCode && bCode !== sCode) || (!acc.scholarship && !acc.secondaryScholarship);
                              })
                              .map((b, bIdx) => (
                                <span
                                  key={`${b.code || 'grant'}-${bIdx}`}
                                  title={
                                    b.is_carried_over
                                      ? `Carried-Over from ${b.previous_school || 'previous school'}${b.certificate_number ? ` | Ref: ${b.certificate_number}` : ''}`
                                      : (b.name || 'Financial Assistance Grant')
                                  }
                                  style={{
                                    ...styles.badgeScholarship,
                                    background: b.is_carried_over ? '#fef3c7' : '#dcfce7',
                                    color: b.is_carried_over ? '#92400e' : '#166534',
                                    borderColor: b.is_carried_over ? '#fde68a' : '#86efac',
                                  }}
                                >
                                  {b.is_carried_over ? 'Carried-Over: ' : ''}{b.code || b.name} ({b.type === 'percentage' ? `${b.value}%` : `₱${Number(b.amount ?? b.value ?? 0).toLocaleString()}`})
                                </span>
                              ))}
                            {acc.siblingInfo?.eligible && !acc.siblingInfo?.alreadyHasSibling && (
                              <button
                                type="button"
                                onClick={() => !isReadOnlySy && openAssessModal(acc)}
                                title={`Detected sibling(s): ${acc.siblingInfo.matchedSiblings.map(s => `${s.first_name} ${s.last_name}`).join(', ')}`}
                                style={{
                                  border: '1px solid #86efac',
                                  background: '#f0fdf4',
                                  color: '#15803d',
                                  fontSize: '10.5px',
                                  fontWeight: '700',
                                  padding: '2px 7px',
                                  borderRadius: '4px',
                                  cursor: isReadOnlySy ? 'default' : 'pointer',
                                }}
                              >
                                Sibling Eligible (10%)
                              </button>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: '#888', fontSize: '12px' }}>Regular</span>
                        )}
                      </td>
                      <td style={{ fontWeight: '600' }}>
                        <div>{peso(acc.netAssessment)}</div>
                        {acc.discount > 0 && (
                          <div style={{ fontSize: '11px', color: '#137333' }}>- {peso(acc.discount)} off</div>
                        )}
                      </td>
                      <td style={{ color: '#137333', fontWeight: '600' }}>{peso(acc.amountPaid)}</td>
                      <td style={{ color: acc.balance > 0 ? '#b06000' : '#137333', fontWeight: '700' }}>
                        <div>{peso(acc.balance)}</div>
                        {acc.balance > 0 && (
                          <div style={{ fontSize: '11px', fontWeight: '500', color: '#555', marginTop: '2px' }}>
                            {peso(acc.monthlyPlan.perMonth)}/mo ({acc.remainingMonths} mos left)
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                          <span style={
                            acc.status === 'Paid' ? styles.badgePaid :
                            acc.status === 'Partial' ? styles.badgePartial : styles.badgeUnpaid
                          }>
                            {acc.status}
                          </span>
                          {acc.financialHold?.isOverdue && (
                            <span
                              title={`Overdue by ${peso(acc.financialHold.overdueAmount)} — grades and transcript printing locked`}
                              style={{
                                display: 'inline-block',
                                fontSize: '10px',
                                fontWeight: '700',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                background: '#fee2e2',
                                color: '#991b1b',
                                border: '1px solid #fecaca',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              On Financial Hold
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={isReadOnlySy}
                            onClick={() => openPaymentModal(acc)}
                            title={isReadOnlySy ? 'Archived S.Y. is read-only' : 'Pay Tuition & Issue Official Receipt'}
                            style={{ padding: '4px 8px', fontSize: '11px' }}
                          >
                            Pay Tuition
                          </button>
                          <button
                            className="btn btn-secondary btn-sm"
                            disabled={isReadOnlySy}
                            onClick={() => openAssessModal(acc)}
                            title={isReadOnlySy ? 'Archived S.Y. is read-only' : 'Edit Custom/Misc Fees, Stack Discounts & Prorate Transferee Tuition'}
                            style={{ padding: '4px 8px', fontSize: '11px' }}
                          >
                            Fees / Discounts
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={isReadOnlySy}
                            onClick={() => openOtherFeesModal(acc)}
                            title={isReadOnlySy ? 'Archived S.Y. is read-only' : 'Pay Books, Uniforms, Lab & Other School Fees'}
                            style={{ background: isReadOnlySy ? '#ccc' : '#b45309', color: '#fff', border: 'none', borderRadius: '4px', padding: '4px 8px', fontSize: '11px', cursor: isReadOnlySy ? 'not-allowed' : 'pointer' }}
                          >
                            Other Fees
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => openQuarterlyModal(acc)}
                            title="View Q1–Q4 Quarterly Breakdown & Installments"
                            style={{ background: '#1d4ed8', color: '#fff', border: 'none', borderRadius: '4px', padding: '4px 8px', fontSize: '11px', cursor: 'pointer' }}
                          >
                            Quarterly
                          </button>
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => openSOAModal(acc)}
                            title="Statement of Account (SOA)"
                            style={{ padding: '4px 8px', fontSize: '11px' }}
                          >
                            <IcoSOA />
                          </button>
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => openHistoryModal(acc)}
                            title="Payment History Ledger"
                            style={{ padding: '4px 8px', fontSize: '11px' }}
                          >
                            <IcoHistory />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Academic Fee Schedule Structure (Synced from Settings Fee Matrix) */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">DepEd &amp; ABSAS Fee Matrix Schedule (S.Y. {effectiveSy?.year_label || '2026-2027'})</h2>
          </div>
          {(() => {
            const matrix = normalizeFeeArray(feeMatrix);
            const formatDeptSummary = (title, minGrade, maxGrade) => {
              const rows = matrix.filter(r => r.grade_level >= minGrade && r.grade_level <= maxGrade);
              const tVals = rows.map(r => r.tuition);
              const mVals = rows.map(r => r.miscellaneous);
              const totVals = rows.map(r => r.tuition + r.miscellaneous);
              const rangeStr = arr => {
                const minV = Math.min(...arr);
                const maxV = Math.max(...arr);
                return minV === maxV ? peso(minV) : `${peso(minV)} – ${peso(maxV)}`;
              };
              return (
                <div key={title} style={styles.feeBox}>
                  <h4 style={{ color: '#8B0000', margin: '0 0 10px 0' }}>{title}</h4>
                  <div style={styles.feeRow}><span>Base Tuition Fee:</span> <strong>{rangeStr(tVals)}</strong></div>
                  <div style={styles.feeRow}><span>Miscellaneous Fees:</span> <strong>{rangeStr(mVals)}</strong></div>
                  <div style={{ ...styles.feeRow, borderTop: '2px solid #8B0000', marginTop: '8px', paddingTop: '8px', color: '#8B0000', fontWeight: 'bold' }}>
                    <span>Annual Total Assessment:</span> <span>{rangeStr(totVals)}</span>
                  </div>
                </div>
              );
            };
            return (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px' }}>
                {formatDeptSummary('Elementary (Grades 1–6)', 1, 6)}
                {formatDeptSummary('Junior High (Grades 7–10)', 7, 10)}
                {formatDeptSummary('Senior High (Grades 11–12)', 11, 12)}
              </div>
            );
          })()}
        </div>

      </div>

      {/* ── Button 1: Pay Tuition Modal ── */}
      {paymentModalOpen && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setPaymentModalOpen(false); }}>
          <div className="modal-content" style={{ maxWidth: '620px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoTuition /> Pay Tuition &amp; Issue Official Receipt</h3>
              <button className="modal-close" onClick={() => setPaymentModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSavePayment}>
              <div className="modal-body">
                {paymentError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px 14px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {paymentError}
                  </div>
                )}

                {/* Student Selection */}
                <div className="form-group">
                  <label>Select Student *</label>
                  <select
                    value={selectedStudent?.student_record_id || ''}
                    onChange={e => {
                      const stu = students.find(s => String(s.student_record_id) === e.target.value);
                      setSelectedStudent(stu || null);
                      const acc = studentAccounts.find(a => String(a.student.student_record_id) === e.target.value);
                      if (acc) {
                        setPayForm(f => ({ ...f, amount: acc.balance > 0 ? String(acc.balance) : '' }));
                      }
                    }}
                    required
                  >
                    <option value="">Choose a student...</option>
                    {syScopedAccounts.map(acc => {
                      const s = acc.student;
                      return (
                        <option key={s.student_record_id} value={s.student_record_id}>
                          {s.last_name}, {s.first_name} (LRN: {s.lrn_id || s.student_id || '—'}) — Gr {acc.gradeLevel} | Bal: {peso(acc.balance)}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Live Account Balance Summary & Quick Chips */}
                {selectedStudent && (() => {
                  const acc = studentAccounts.find(a => a.student.student_record_id === selectedStudent.student_record_id);
                  const breakdown = acc ? computeQuarterlyBreakdown(acc.netAssessment, acc.amountPaid) : [];
                  const nextDueQuarter = breakdown.find(q => q.balance > 0);

                  return (
                    <div style={{
                      background: '#f8f9fa',
                      border: '1px solid #e9ecef',
                      padding: '12px 14px',
                      borderRadius: '8px',
                      marginBottom: '16px',
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '6px', flexWrap: 'wrap', gap: '8px' }}>
                        <div>
                          <span style={{ color: '#666' }}>Net Assessment:</span> <strong>{peso(acc?.netAssessment ?? 0)}</strong> •
                          <span style={{ color: '#137333', marginLeft: '6px' }}>Paid:</span> <strong>{peso(acc?.amountPaid ?? 0)}</strong>
                        </div>
                        <div>
                          <span style={{ color: '#b91c1c', fontWeight: 'bold' }}>Balance Due:</span> <strong>{peso(acc?.balance ?? 0)}</strong>
                        </div>
                      </div>
                      {acc && acc.balance > 0 && (
                        <div style={{ fontSize: '12px', color: '#1e40af', background: '#eff6ff', padding: '6px 10px', borderRadius: '6px', marginBottom: '8px' }}>
                          <strong>Monthly Installment Plan:</strong> {peso(acc.monthlyPlan.perMonth)} / month ({acc.remainingMonths} remaining school months)
                        </div>
                      )}

                      {acc && acc.balance > 0 && (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontSize: '11px', color: '#666', fontWeight: 'bold' }}>Quick Presets:</span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ fontSize: '11px', padding: '3px 8px', borderColor: '#0f766e', color: '#0f766e' }}
                            onClick={() => setPayForm(f => ({ ...f, amount: String(acc.monthlyPlan.perMonth), payment_for: 'Monthly Tuition Installment' }))}
                          >
                            Monthly Due ({peso(acc.monthlyPlan.perMonth)})
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ fontSize: '11px', padding: '3px 8px' }}
                            onClick={() => setPayForm(f => ({ ...f, amount: String(acc.balance), payment_for: 'Full Settlement' }))}
                          >
                            Full Balance ({peso(acc.balance)})
                          </button>
                          {nextDueQuarter && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ fontSize: '11px', padding: '3px 8px', borderColor: '#1d4ed8', color: '#1d4ed8' }}
                              onClick={() => {
                                const quarterLabels = {
                                  'Q1': 'Q1 Installment (Prelims)',
                                  'Q2': 'Q2 Installment (Midterms)',
                                  'Q3': 'Q3 Installment (Semi-Finals)',
                                  'Q4': 'Q4 Installment (Finals)',
                                };
                                const paymentForValue = quarterLabels[nextDueQuarter.id] || 'Tuition Fee';
                                setPayForm(f => ({ ...f, amount: String(nextDueQuarter.balance), payment_for: paymentForValue }));
                              }}
                            >
                              {nextDueQuarter.id} Due ({peso(nextDueQuarter.balance)})
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="form-grid">
                  <div className="form-group">
                    <label>Official Receipt (OR) # *</label>
                    <input
                      value={payForm.or_number}
                      maxLength={50}
                      onChange={e => setPayForm(f => ({ ...f, or_number: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Payment Amount (₱) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={payForm.amount}
                      onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))}
                      placeholder="0.00"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Payment Date *</label>
                    <input
                      type="date"
                      value={payForm.payment_date}
                      onChange={e => setPayForm(f => ({ ...f, payment_date: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Payment Method</label>
                    <select value={payForm.payment_method} onChange={e => setPayForm(f => ({ ...f, payment_method: e.target.value }))}>
                      <option value="Cash">Cash</option>
                      <option value="GCash">GCash</option>
                      <option value="PayMaya">PayMaya</option>
                      <option value="Bank Transfer">Bank Transfer (BDO/BPI)</option>
                      <option value="Check">Check</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Payment Allocation</label>
                    <select value={payForm.payment_for} onChange={e => setPayForm(f => ({ ...f, payment_for: e.target.value }))}>
                      <option value="Tuition Fee">Tuition Fee</option>
                      <option value="Downpayment / Enrollment Fee">Downpayment / Enrollment Fee</option>
                      <option value="Monthly Tuition Installment">Monthly Tuition Installment</option>
                      <option value="Q1 Installment (Prelims)">Q1 Installment (Prelims)</option>
                      <option value="Q2 Installment (Midterms)">Q2 Installment (Midterms)</option>
                      <option value="Q3 Installment (Semi-Finals)">Q3 Installment (Semi-Finals)</option>
                      <option value="Q4 Installment (Finals)">Q4 Installment (Finals)</option>
                      <option value="Full Settlement">Full Settlement</option>
                      <option value="Assessed Miscellaneous Fee">Assessed Miscellaneous Fee</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Transaction / Ref Number</label>
                    <input
                      value={payForm.reference_number}
                      maxLength={100}
                      onChange={e => setPayForm(f => ({ ...f, reference_number: e.target.value }))}
                      placeholder="Optional (e.g. GCash Ref #)"
                    />
                  </div>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label>Cashier Remarks</label>
                    <input
                      value={payForm.remarks}
                      onChange={e => setPayForm(f => ({ ...f, remarks: e.target.value }))}
                      placeholder="Optional payment notes"
                    />
                  </div>
                </div>
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '10px 12px', fontSize: '11px', color: '#7f1d1d', lineHeight: '1.45', marginTop: '6px' }}>
                  {NO_REFUND_DISCLAIMER}
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', color: '#555', margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(payForm.openReceiptNow)}
                    onChange={e => setPayForm(f => ({ ...f, openReceiptNow: e.target.checked }))}
                  />
                  <span>Print receipt right after confirming</span>
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setPaymentModalOpen(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={savingPayment}>
                    {savingPayment ? 'Processing Payment...' : 'Confirm Payment'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Button 2: Other School Fees Modal (Individual / Grade / Section / School-Wide) ── */}
      {otherFeesModalOpen && (() => {
        const otherFeeTargets = resolveTargetFeeAccounts({
          accounts: studentAccounts,
          scope: otherFeesForm.scope,
          studentId: otherFeesStudent?.student_record_id || '',
          gradeLevel: otherFeesForm.target_grade,
          sectionId: otherFeesForm.target_section_id,
          sections,
        });
        const unitTotal = Number(otherFeesForm.total_amount || 0);
        const filteredLogCharges = syFeeCharges.filter(c => {
          if (otherFeesLogFilter === 'for_all') return c.scope === 'all';
          if (otherFeesLogFilter === 'not_for_all') return c.scope !== 'all';
          if (otherFeesLogFilter) return c.scope === otherFeesLogFilter;
          return true;
        });

        return (
          <div className="modal active" onClick={e => { if (e.target === e.currentTarget && !savingOtherFees && !reversingFee) setOtherFeesModalOpen(false); }}>
            <div className="modal-content" style={{ maxWidth: '660px' }}>
              <div className="modal-header">
                <h3 className="modal-title"><IcoOtherFees /> Other School Fees &amp; Bulk Billing</h3>
                <button className="modal-close" onClick={() => !savingOtherFees && !reversingFee && setOtherFeesModalOpen(false)}><IcoClose /></button>
              </div>

              <div style={{ display: 'flex', gap: '8px', padding: '10px 24px 0', borderBottom: '1px solid #e5e7eb', background: '#f9fafb' }}>
                <button
                  type="button"
                  onClick={() => { setOtherFeesTab('add'); setOtherFeesError(''); }}
                  style={{
                    padding: '8px 14px',
                    border: 'none',
                    borderBottom: otherFeesTab === 'add' ? '3px solid #8B0000' : '3px solid transparent',
                    background: 'transparent',
                    fontWeight: otherFeesTab === 'add' ? '700' : '500',
                    color: otherFeesTab === 'add' ? '#8B0000' : '#4b5563',
                    cursor: 'pointer',
                    fontSize: '13px',
                  }}
                >
                  Add / Record School Fee
                </button>
                <button
                  type="button"
                  onClick={() => { setOtherFeesTab('log'); setOtherFeesError(''); setReverseFeeTarget(null); }}
                  style={{
                    padding: '8px 14px',
                    border: 'none',
                    borderBottom: otherFeesTab === 'log' ? '3px solid #8B0000' : '3px solid transparent',
                    background: 'transparent',
                    fontWeight: otherFeesTab === 'log' ? '700' : '500',
                    color: otherFeesTab === 'log' ? '#8B0000' : '#4b5563',
                    cursor: 'pointer',
                    fontSize: '13px',
                  }}
                >
                  Added Fees Log ({syFeeCharges.length})
                </button>
              </div>

              {otherFeesTab === 'add' ? (
                <form onSubmit={handleSaveOtherFees}>
                  <div className="modal-body">
                    {otherFeesError && (
                      <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px 14px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                        {otherFeesError}
                      </div>
                    )}

                    {/* Posting Type: Add to Student Balance vs Record Immediate Payment */}
                    <div className="form-group">
                      <label>How Should This Fee Be Applied? *</label>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setOtherFeesForm(f => ({ ...f, billing_mode: 'assess', openReceiptNow: false }))}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '8px',
                            border: otherFeesForm.billing_mode === 'assess' ? '2px solid #8B0000' : '1px solid #d1d5db',
                            background: otherFeesForm.billing_mode === 'assess' ? '#fff5f5' : '#fff',
                            textAlign: 'left',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ fontWeight: '700', fontSize: '12.5px', color: '#8B0000' }}>Add to Balance (Bill Students)</div>
                          <div style={{ fontSize: '11px', color: '#555', marginTop: '2px' }}>Adds fee to student assessment &amp; balance until paid.</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setOtherFeesForm(f => ({ ...f, billing_mode: 'paid' }))}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '8px',
                            border: otherFeesForm.billing_mode === 'paid' ? '2px solid #b45309' : '1px solid #d1d5db',
                            background: otherFeesForm.billing_mode === 'paid' ? '#fffbeb' : '#fff',
                            textAlign: 'left',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ fontWeight: '700', fontSize: '12.5px', color: '#92400e' }}>Record Paid Receipt Now</div>
                          <div style={{ fontSize: '11px', color: '#555', marginTop: '2px' }}>Walk-in payment receipt for non-tuition items.</div>
                        </button>
                      </div>
                    </div>

                    {/* Target Audience Scope Filter (For All / By Grade / By Section / Individual Student) */}
                    <div className="form-group">
                      <label>Apply Fee To (Scope Filter) *</label>
                      <select
                        value={otherFeesForm.scope}
                        onChange={e => {
                          const nextScope = e.target.value;
                          setOtherFeesForm(f => ({
                            ...f,
                            scope: nextScope,
                            target_grade: nextScope === 'grade' && !f.target_grade ? (gradeFilter || '1') : f.target_grade,
                          }));
                        }}
                      >
                        {FEE_SCOPE_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    </div>

                    {otherFeesForm.scope === 'student' && (
                      <div className="form-group">
                        <label>Select Enrolled Student *</label>
                        <select
                          value={otherFeesStudent?.student_record_id || ''}
                          onChange={e => {
                            const stu = students.find(s => String(s.student_record_id) === e.target.value);
                            setOtherFeesStudent(stu || null);
                          }}
                          required
                        >
                          <option value="">Choose a student...</option>
                          {syScopedAccounts.map(acc => {
                            const s = acc.student;
                            return (
                              <option key={s.student_record_id} value={s.student_record_id}>
                                {s.last_name}, {s.first_name} (LRN: {s.lrn_id || s.student_id || '—'}) — Gr {acc.gradeLevel}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}

                    {otherFeesForm.scope === 'grade' && (
                      <div className="form-group">
                        <label>Target Grade Level *</label>
                        <select
                          value={otherFeesForm.target_grade}
                          onChange={e => setOtherFeesForm(f => ({ ...f, target_grade: e.target.value }))}
                          required
                        >
                          <option value="">Choose Grade Level...</option>
                          {GRADE_OPTIONS.map(g => (
                            <option key={g.value} value={g.value}>{g.label}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {otherFeesForm.scope === 'section' && (
                      <div className="form-group">
                        <label>Target Section *</label>
                        <select
                          value={otherFeesForm.target_section_id}
                          onChange={e => setOtherFeesForm(f => ({ ...f, target_section_id: e.target.value }))}
                          required
                        >
                          <option value="">Choose Section...</option>
                          {sections.map(sec => (
                            <option key={sec.id} value={sec.id}>
                              Grade {sec.grade_level} - {sec.section_name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Live Target Audience Preview */}
                    <div style={{
                      background: otherFeeTargets.length > 0 ? '#eff6ff' : '#fef2f2',
                      border: `1px solid ${otherFeeTargets.length > 0 ? '#bfdbfe' : '#fecaca'}`,
                      color: otherFeeTargets.length > 0 ? '#1e40af' : '#991b1b',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      marginBottom: '14px',
                    }}>
                      <strong>Target Preview:</strong>{' '}
                      {otherFeeTargets.length > 0 ? (
                        <>
                          Applies to <strong>{otherFeeTargets.length}</strong> enrolled student(s)
                          {otherFeeTargets.length > 1 && unitTotal > 0
                            ? ` • Total Combined Assessment: ${peso(unitTotal * otherFeeTargets.length)}`
                            : ''}
                          {' '}({otherFeeTargets.slice(0, 3).map(t => `${t.student.first_name} ${t.student.last_name}`).join(', ')}
                          {otherFeeTargets.length > 3 ? `, +${otherFeeTargets.length - 3} more` : ''})
                        </>
                      ) : (
                        'No enrolled students match the selected scope.'
                      )}
                    </div>

                    {/* Other Fees Category Selector */}
                    <div className="form-group">
                      <label>Fee Category / Item *</label>
                      <select
                        value={otherFeesForm.fee_catalog_id}
                        onChange={e => handleSelectOtherFeeItem(e.target.value)}
                        required
                      >
                        {OTHER_FEES_CATALOG.map(item => (
                          <option key={item.id} value={item.id}>
                            {item.name} {Number(item.defaultAmount) > 0 ? `(₱${Number(item.defaultAmount).toLocaleString()})` : '(Editable Amount)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group">
                      <label>Fee Description (Editable) *</label>
                      <input
                        value={otherFeesForm.fee_name}
                        onChange={e => setOtherFeesForm(f => ({ ...f, fee_name: e.target.value }))}
                        placeholder="e.g. Science Fair Kit, Graduation Fee, Books"
                        required
                      />
                    </div>

                    <div className="form-grid">
                      <div className="form-group">
                        <label>Unit Price (₱) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={otherFeesForm.unit_price}
                          placeholder="Enter amount (₱)"
                          onChange={e => {
                            const raw = e.target.value;
                            const unit = Number(raw || 0);
                            setOtherFeesForm(f => ({
                              ...f,
                              unit_price: raw,
                              total_amount: raw === '' ? '' : unit * Number(f.quantity || 1),
                            }));
                          }}
                          required
                        />
                      </div>
                      <div className="form-group">
                        <label>Quantity</label>
                        <input
                          type="number"
                          min="1"
                          value={otherFeesForm.quantity}
                          onChange={e => {
                            const qty = Number(e.target.value);
                            setOtherFeesForm(f => ({
                              ...f,
                              quantity: e.target.value,
                              total_amount: Number(f.unit_price || 0) * qty,
                            }));
                          }}
                          required
                        />
                      </div>
                    </div>

                    {/* Total Computed Fee Card */}
                    <div style={{
                      background: '#fef3c7',
                      border: '1px solid #fde68a',
                      padding: '12px 16px',
                      borderRadius: '8px',
                      marginBottom: '16px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}>
                      <div>
                        <div style={{ fontSize: '12px', color: '#92400e', fontWeight: 'bold' }}>FEE AMOUNT PER STUDENT:</div>
                        <div style={{ fontSize: '13px', color: '#b45309' }}>{otherFeesForm.fee_name} &times; {otherFeesForm.quantity}</div>
                      </div>
                      <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#92400e' }}>
                        {peso(otherFeesForm.total_amount)}
                      </div>
                    </div>

                    {otherFeesForm.billing_mode === 'paid' && (
                      <div className="form-grid">
                        <div className="form-group">
                          <label>Official Receipt (OR) # {otherFeeTargets.length > 1 ? 'Base Prefix *' : '*'}</label>
                          <input
                            value={otherFeesForm.or_number}
                            maxLength={50}
                            onChange={e => setOtherFeesForm(f => ({ ...f, or_number: e.target.value }))}
                            required
                          />
                        </div>
                        <div className="form-group">
                          <label>Payment Date *</label>
                          <input
                            type="date"
                            value={otherFeesForm.payment_date}
                            onChange={e => setOtherFeesForm(f => ({ ...f, payment_date: e.target.value }))}
                            required
                          />
                        </div>
                        <div className="form-group">
                          <label>Payment Method</label>
                          <select
                            value={otherFeesForm.payment_method}
                            onChange={e => setOtherFeesForm(f => ({ ...f, payment_method: e.target.value }))}
                          >
                            <option value="Cash">Cash</option>
                            <option value="GCash">GCash</option>
                            <option value="PayMaya">PayMaya</option>
                            <option value="Bank Transfer">Bank Transfer (BDO/BPI)</option>
                            <option value="Check">Check</option>
                          </select>
                        </div>
                        <div className="form-group">
                          <label>Transaction / Ref Number</label>
                          <input
                            value={otherFeesForm.reference_number}
                            maxLength={100}
                            onChange={e => setOtherFeesForm(f => ({ ...f, reference_number: e.target.value }))}
                            placeholder="Optional (e.g. GCash Ref #)"
                          />
                        </div>
                      </div>
                    )}

                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <label>Billing / Cashier Notes</label>
                      <input
                        value={otherFeesForm.remarks}
                        onChange={e => setOtherFeesForm(f => ({ ...f, remarks: e.target.value }))}
                        placeholder="Optional note (e.g. Grade 8 Field Trip, Books Set)"
                      />
                    </div>

                    {otherFeesForm.billing_mode === 'paid' && (
                      <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '10px 12px', fontSize: '11px', color: '#7f1d1d', lineHeight: '1.45', marginTop: '6px' }}>
                        {NO_REFUND_DISCLAIMER}
                      </div>
                    )}
                  </div>
                  <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    {otherFeesForm.billing_mode === 'paid' && otherFeeTargets.length === 1 ? (
                      <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', color: '#555', margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(otherFeesForm.openReceiptNow)}
                          onChange={e => setOtherFeesForm(f => ({ ...f, openReceiptNow: e.target.checked }))}
                        />
                        <span>Print receipt right after confirming</span>
                      </label>
                    ) : (
                      <span style={{ fontSize: '12px', color: '#6b7280' }}>
                        {otherFeesForm.billing_mode === 'assess'
                          ? 'Updates student assessment balance directly.'
                          : `Logs ${otherFeeTargets.length} paid receipt(s).`}
                      </span>
                    )}
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button type="button" className="btn btn-secondary" onClick={() => setOtherFeesModalOpen(false)} disabled={savingOtherFees}>Cancel</button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={savingOtherFees || otherFeeTargets.length === 0}
                        style={{ background: otherFeesForm.billing_mode === 'assess' ? '#8B0000' : '#b45309', borderColor: otherFeesForm.billing_mode === 'assess' ? '#8B0000' : '#b45309' }}
                      >
                        {savingOtherFees
                          ? 'Processing...'
                          : otherFeesForm.billing_mode === 'assess'
                            ? `Add Fee to ${otherFeeTargets.length} Student(s)`
                            : `Confirm Payment (${otherFeeTargets.length})`}
                      </button>
                    </div>
                  </div>
                </form>
              ) : (
                <div className="modal-body">
                  {otherFeesError && (
                    <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px 14px', borderRadius: '6px', marginBottom: '12px', fontSize: '13px' }}>
                      {otherFeesError}
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: '13px', fontWeight: '600', margin: 0 }}>Filter Applied Fees by Scope:</label>
                    <select
                      className="filter-select"
                      value={otherFeesLogFilter}
                      onChange={e => setOtherFeesLogFilter(e.target.value)}
                      style={{ minWidth: '240px' }}
                    >
                      <option value="">All Fee Scopes</option>
                      <option value="for_all">For All Students Only</option>
                      <option value="not_for_all">Not For All (Grade / Section / Student)</option>
                      <option value="grade">By Grade Level</option>
                      <option value="section">By Section</option>
                      <option value="student">Individual Student</option>
                    </select>
                  </div>

                  {reverseFeeTarget && (
                    <div style={{ padding: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', marginBottom: '12px' }}>
                      <div style={{ fontWeight: '700', color: '#991b1b', fontSize: '13px', marginBottom: '4px' }}>
                        Confirm Removing &ldquo;{reverseFeeTarget.fee_name}&rdquo;?
                      </div>
                      <div style={{ fontSize: '12px', color: '#7f1d1d', marginBottom: '8px' }}>
                        {reverseFeeTarget.billing_mode === 'assess'
                          ? `This will subtract ${peso(reverseFeeTarget.total_amount)} from ${reverseFeeTarget.student_record_ids?.length || 0} student balance(s) and recalculate status.`
                          : 'This removes the fee log tag only (void individual receipts from Payment History Ledger if needed).'}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReverseFeeTarget(null)} disabled={reversingFee}>Cancel</button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => handleConfirmReverseFee(reverseFeeTarget)} disabled={reversingFee}>
                          {reversingFee ? 'Removing...' : 'Confirm Remove Fee'}
                        </button>
                      </div>
                    </div>
                  )}

                  {filteredLogCharges.length === 0 ? (
                    <div style={{ padding: '24px', textAlign: 'center', color: '#6b7280', fontSize: '13px' }}>
                      No additional fee entries recorded for S.Y. {effectiveSy?.year_label || 'Selected'} matching this filter.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '340px', overflowY: 'auto' }}>
                      {filteredLogCharges.map(ch => (
                        <div
                          key={ch.id}
                          style={{
                            padding: '10px 12px',
                            border: '1px solid #e5e7eb',
                            borderRadius: '8px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '10px',
                            flexWrap: 'wrap',
                            background: '#fff',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: '700', fontSize: '13px', color: '#1f2937' }}>
                              {ch.fee_name}{' '}
                              <span style={{
                                marginLeft: '6px',
                                fontSize: '10.5px',
                                padding: '2px 7px',
                                borderRadius: '4px',
                                background: ch.scope === 'all' ? '#e0f2fe' : '#f3e8ff',
                                color: ch.scope === 'all' ? '#0369a1' : '#6d28d9',
                              }}>
                                {formatFeeScopeLabel(ch)}
                              </span>
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#4b5563', marginTop: '2px' }}>
                              {peso(ch.total_amount)} per student &bull; {ch.student_record_ids?.length || 0} student(s) &bull;{' '}
                              {ch.billing_mode === 'assess' ? 'Added to Balance' : 'Paid Receipt'}
                            </div>
                          </div>
                          {!isReadOnlySy && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => setReverseFeeTarget(ch)}
                              disabled={reversingFee}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Button 3: Total Per Quarter / Quarterly Breakdown Modal ── */}
      {quarterlyModalOpen && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setQuarterlyModalOpen(false); }}>
          <div className="modal-content" style={{ maxWidth: '850px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoQuarterly /> Total Per Quarter Breakdown — {quarterlyAccount ? `${quarterlyAccount.student.first_name} ${quarterlyAccount.student.last_name}` : `School-Wide (S.Y. ${effectiveSy?.year_label || '2026-2027'})`}
              </h3>
              <button className="modal-close" onClick={() => setQuarterlyModalOpen(false)}><IcoClose /></button>
            </div>
            <div className="modal-body" style={{ padding: '20px' }}>
              {quarterlyAccount ? (
                /* Individual Student Quarterly Breakdown */
                <div>
                  <div style={{
                    background: '#f8f9fa',
                    border: '1px solid #e9ecef',
                    borderRadius: '8px',
                    padding: '14px 18px',
                    marginBottom: '20px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '12px',
                  }}>
                    <div>
                      <div style={{ fontSize: '16px', fontWeight: 'bold', color: '#8B0000' }}>
                        {quarterlyAccount.student.first_name} {quarterlyAccount.student.middle_name ? quarterlyAccount.student.middle_name + ' ' : ''}{quarterlyAccount.student.last_name}
                      </div>
                      <div style={{ fontSize: '13px', color: '#555', marginTop: '3px' }}>
                        <strong>DepEd LRN:</strong> <span style={{ fontFamily: 'monospace' }}>{quarterlyAccount.student.lrn_id || quarterlyAccount.student.student_id || '—'}</span> • {formatGradeSection(quarterlyAccount.gradeLevel, quarterlyAccount.sectionName)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '12px', color: '#666' }}>Net Annual Assessment</div>
                      <div style={{ fontSize: '18px', fontWeight: 'bold', color: '#8B0000' }}>{peso(quarterlyAccount.netAssessment)}</div>
                      <div style={{ fontSize: '12px', color: '#137333', fontWeight: '600' }}>Paid: {peso(quarterlyAccount.amountPaid)} • Bal: {peso(quarterlyAccount.balance)}</div>
                    </div>
                  </div>

                  {/* Auto-Calculated Monthly Breakdown Banner */}
                  {quarterlyAccount.balance > 0 && (
                    <div style={{
                      background: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      borderRadius: '8px',
                      padding: '12px 16px',
                      marginBottom: '18px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '10px',
                    }}>
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: '700', color: '#1e3a8a' }}>
                          Monthly Breakdown ({quarterlyAccount.remainingMonths} Remaining School Months)
                        </div>
                        <div style={{ fontSize: '12px', color: '#1e40af', marginTop: '2px' }}>
                          Remaining Balance ({peso(quarterlyAccount.balance)}) / {quarterlyAccount.remainingMonths} months ={' '}
                          <strong>{peso(quarterlyAccount.monthlyPlan?.perMonth ?? 0)} / month</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ background: '#1d4ed8', borderColor: '#1d4ed8', fontSize: '12px' }}
                        onClick={() => {
                          setQuarterlyModalOpen(false);
                          openPaymentModal(quarterlyAccount, quarterlyAccount.monthlyPlan?.perMonth ?? 0, 'Monthly Tuition Installment');
                        }}
                      >
                        Pay Monthly ({peso(quarterlyAccount.monthlyPlan?.perMonth ?? 0)})
                      </button>
                    </div>
                  )}

                  {/* 4 Quarter Cards Grid */}
                  <h4 style={{ margin: '0 0 12px 0', color: '#8B0000' }}>Academic Quarters Schedule (Q1 - Q4)</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '20px' }}>
                    {computeQuarterlyBreakdown(quarterlyAccount.netAssessment, quarterlyAccount.amountPaid).map(q => {
                      const isPaid = q.status === 'Paid';
                      const isPartial = q.status === 'Partial';
                      return (
                        <div key={q.id} style={{
                          border: `2px solid ${isPaid ? '#22c55e' : isPartial ? '#f59e0b' : '#e5e7eb'}`,
                          borderRadius: '8px',
                          padding: '14px',
                          background: isPaid ? '#f0fdf4' : isPartial ? '#fffbeb' : '#fff',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        }}>
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <strong style={{ color: '#8B0000', fontSize: '14px' }}>{q.id}</strong>
                              <span style={
                                isPaid ? styles.badgePaid : isPartial ? styles.badgePartial : styles.badgeUnpaid
                              }>
                                {q.status}
                              </span>
                            </div>
                            <div style={{ fontSize: '11px', color: '#666', marginBottom: '6px' }}>Target: {q.targetDate}</div>
                            <div style={{ fontSize: '12px', color: '#444' }}>Quarter Assessment:</div>
                            <div style={{ fontSize: '16px', fontWeight: 'bold', color: '#111' }}>{peso(q.due)}</div>
                            <div style={{ fontSize: '11px', color: '#137333', marginTop: '4px' }}>Paid: {peso(q.credited)}</div>
                            {q.balance > 0 && (
                              <div style={{ fontSize: '12px', color: '#b91c1c', fontWeight: '600', marginTop: '2px' }}>
                                Due: {peso(q.balance)}
                              </div>
                            )}
                          </div>
                          {!isPaid && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ marginTop: '12px', width: '100%', fontSize: '11px', padding: '5px' }}
                              onClick={() => {
                                setQuarterlyModalOpen(false);
                                openPaymentModal(quarterlyAccount, q.balance, `${q.id} Tuition Installment`);
                              }}
                            >
                              Pay {q.id}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Quarterly Table View */}
                  <table className="data-table" style={{ fontSize: '13px' }}>
                    <thead>
                      <tr>
                        <th>Quarter Term</th>
                        <th>Target Due Date</th>
                        <th style={{ textAlign: 'right' }}>Assessed Amount</th>
                        <th style={{ textAlign: 'right' }}>Credited Payment</th>
                        <th style={{ textAlign: 'right' }}>Balance Due</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {computeQuarterlyBreakdown(quarterlyAccount.netAssessment, quarterlyAccount.amountPaid).map(q => (
                        <tr key={q.id}>
                          <td style={{ fontWeight: '600', color: '#8B0000' }}>{q.name}</td>
                          <td>{q.targetDate}</td>
                          <td style={{ textAlign: 'right', fontWeight: 'bold' }}>{peso(q.due)}</td>
                          <td style={{ textAlign: 'right', color: '#137333', fontWeight: '600' }}>{peso(q.credited)}</td>
                          <td style={{ textAlign: 'right', color: q.balance > 0 ? '#b91c1c' : '#137333', fontWeight: '700' }}>
                            {peso(q.balance)}
                          </td>
                          <td>
                            <span style={q.status === 'Paid' ? styles.badgePaid : q.status === 'Partial' ? styles.badgePartial : styles.badgeUnpaid}>
                              {q.status}
                            </span>
                          </td>
                          <td>
                            {q.balance > 0 ? (
                              <button
                                className="btn btn-primary btn-sm"
                                style={{ padding: '3px 8px', fontSize: '11px' }}
                                onClick={() => {
                                  setQuarterlyModalOpen(false);
                                  openPaymentModal(quarterlyAccount, q.balance, `${q.id} Tuition Installment`);
                                }}
                              >
                                Pay Installment
                              </button>
                            ) : (
                              <span style={{ color: '#22c55e', fontWeight: 'bold', fontSize: '12px' }}>Cleared</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                /* School-Wide Quarterly Overview */
                <div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '20px' }}>
                    {['Q1', 'Q2', 'Q3', 'Q4'].map((qCode, idx) => {
                      const qLabel = idx === 0 ? '1st Quarter (Enrollment)' : idx === 1 ? '2nd Quarter (Midterms)' : idx === 2 ? '3rd Quarter (Semi-Finals)' : '4th Quarter (Finals)';
                      const totalDue = syScopedAccounts.reduce((sum, a) => {
                        const b = computeQuarterlyBreakdown(a.netAssessment, a.amountPaid);
                        return sum + (b[idx]?.due || 0);
                      }, 0);
                      const totalPaid = syScopedAccounts.reduce((sum, a) => {
                        const b = computeQuarterlyBreakdown(a.netAssessment, a.amountPaid);
                        return sum + (b[idx]?.credited || 0);
                      }, 0);
                      const totalBal = Math.max(0, totalDue - totalPaid);

                      return (
                        <div key={qCode} style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '14px', background: '#f8f9fa' }}>
                          <div style={{ fontWeight: 'bold', color: '#8B0000', fontSize: '15px' }}>{qCode}</div>
                          <div style={{ fontSize: '11px', color: '#666', marginBottom: '8px' }}>{qLabel}</div>
                          <div style={{ fontSize: '12px', color: '#555' }}>Assessed: <strong>{peso(totalDue)}</strong></div>
                          <div style={{ fontSize: '12px', color: '#137333', fontWeight: 'bold', marginTop: '2px' }}>Collected: {peso(totalPaid)}</div>
                          <div style={{ fontSize: '12px', color: '#b91c1c', fontWeight: 'bold', marginTop: '2px' }}>Outstanding: {peso(totalBal)}</div>
                        </div>
                      );
                    })}
                  </div>

                  <h4 style={{ margin: '0 0 10px 0', color: '#8B0000' }}>Student Quarterly Status Ledger</h4>
                  <div style={{ maxHeight: '350px', overflowY: 'auto', border: '1px solid #e0e0e0', borderRadius: '6px' }}>
                    <table className="data-table" style={{ fontSize: '12px' }}>
                      <thead style={{ position: 'sticky', top: 0, zIndex: 1, background: '#fff' }}>
                        <tr>
                          <th>DepEd LRN</th>
                          <th>Student Name</th>
                          <th>Grade</th>
                          <th>Q1</th>
                          <th>Q2</th>
                          <th>Q3</th>
                          <th>Q4</th>
                          <th>Balance</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAccounts.map(acc => {
                          const breakdown = computeQuarterlyBreakdown(acc.netAssessment, acc.amountPaid);
                          return (
                            <tr key={acc.student.student_record_id}>
                              <td style={{ fontFamily: 'monospace', fontWeight: 'bold', color: '#8B0000' }}>
                                {acc.student.lrn_id || acc.student.student_id || '—'}
                              </td>
                              <td style={{ fontWeight: '600' }}>{acc.student.first_name} {acc.student.last_name}</td>
                              <td>Gr {acc.gradeLevel}</td>
                              {breakdown.map(q => (
                                <td key={q.id}>
                                  <span style={q.status === 'Paid' ? styles.badgePaid : q.status === 'Partial' ? styles.badgePartial : styles.badgeUnpaid}>
                                    {q.status}
                                  </span>
                                </td>
                              ))}
                              <td style={{ fontWeight: 'bold', color: acc.balance > 0 ? '#b91c1c' : '#137333' }}>
                                {peso(acc.balance)}
                              </td>
                              <td>
                                <button
                                  className="btn btn-secondary btn-sm"
                                  style={{ padding: '2px 6px', fontSize: '11px' }}
                                  onClick={() => setQuarterlyAccount(acc)}
                                >
                                  Breakdown
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setQuarterlyModalOpen(false)}>Close</button>
              {quarterlyAccount && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setQuarterlyModalOpen(false);
                    openSOAModal(quarterlyAccount);
                  }}
                >
                  <IcoPrint /> Print Statement of Account
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Official Receipt (OR) Printable Slip Modal ── */}
      {viewReceipt && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setViewReceipt(null); }}>
          <div className="modal-content" style={{ maxWidth: '600px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoReceipt /> Official Receipt — {viewReceipt.payment?.or_number}</h3>
              <button className="modal-close" onClick={() => setViewReceipt(null)}><IcoClose /></button>
            </div>
            <div className="modal-body" style={{ padding: '24px', background: '#fff', border: '2px solid #8B0000', borderRadius: '8px' }}>
              <div style={{ textAlign: 'center', borderBottom: '2px solid #8B0000', paddingBottom: '12px', marginBottom: '14px' }}>
                <h3 style={{ color: '#8B0000', margin: '0 0 2px 0', fontSize: '18px' }}>
                  {(schoolSettings?.school_name || 'A.B. Simpson Alliance School Inc.').toUpperCase()}
                </h3>
                <div style={{ fontSize: '12px', color: '#555' }}>
                  {schoolSettings?.address || 'Zamboanga City, Philippines'} • Official Cashier Receipt
                </div>
                <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#8B0000', marginTop: '6px' }}>
                  OFFICIAL RECEIPT NO: {viewReceipt.payment?.or_number}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '13px', lineHeight: '1.6' }}>
                <div><strong>Date:</strong> {viewReceipt.payment?.payment_date}</div>
                <div><strong>Payment Method:</strong> {viewReceipt.payment?.payment_method}</div>
                <div><strong>DepEd LRN:</strong> <span style={{ fontFamily: 'monospace' }}>{viewReceipt.student?.lrn_id || '—'}</span></div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <strong>Received From:</strong> {viewReceipt.student?.first_name} {viewReceipt.student?.last_name} (Grade {viewReceipt.finance?.gradeLevel || viewReceipt.student?.grade_level})
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <strong>Payment For:</strong> {viewReceipt.payment?.payment_for}
                </div>
                {viewReceipt.payment?.reference_number && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <strong>Ref #:</strong> {viewReceipt.payment?.reference_number}
                  </div>
                )}
              </div>

              <div style={{ background: '#f8f9fa', padding: '12px 16px', borderRadius: '6px', margin: '14px 0', border: '1px solid #eee' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', fontWeight: 'bold', color: '#8B0000' }}>
                  <span>AMOUNT PAID:</span>
                  <span>{peso(viewReceipt.payment?.amount)}</span>
                </div>
              </div>

              <div style={{ marginTop: '16px', padding: '8px 10px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '10px', color: '#7f1d1d', lineHeight: '1.4' }}>
                {NO_REFUND_DISCLAIMER}
              </div>

              <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px dashed #ccc', display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#555' }}>
                <div>Issued by: Cashier / Finance Officer</div>
                <div>Status: <strong style={{ color: '#137333' }}>CONFIRMED &amp; POSTED</strong></div>
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              {!isReadOnlySy && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => handleVoidPayment(viewReceipt.payment, viewReceipt.student, true)}
                  title="Void and undo this transaction"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  <IcoVoid /> Void Transaction
                </button>
              )}
              <div style={{ display: 'flex', gap: '8px' }}>
                <button className="btn btn-secondary" onClick={() => setViewReceipt(null)}>Close</button>
                <button className="btn btn-primary" onClick={() => window.print()}>
                  <IcoPrint /> Print Official Receipt
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Statement of Account (SOA) Modal ── */}
      {viewSOA && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setViewSOA(null); }}>
          <div className="modal-content" style={{ maxWidth: '680px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoSOA /> Statement of Account (SOA)</h3>
              <button className="modal-close" onClick={() => setViewSOA(null)}><IcoClose /></button>
            </div>
            <div className="modal-body" style={{ padding: '24px', background: '#fff', border: '2px solid #8B0000', borderRadius: '8px' }}>
              <div style={{ textAlign: 'center', borderBottom: '2px solid #8B0000', paddingBottom: '12px', marginBottom: '16px' }}>
                <h3 style={{ color: '#8B0000', margin: '0 0 2px 0', fontSize: '18px' }}>
                  {(schoolSettings?.school_name || 'A.B. Simpson Alliance School Inc.').toUpperCase()}
                </h3>
                {schoolSettings?.address && (
                  <div style={{ fontSize: '11.5px', color: '#666', marginBottom: '2px' }}>{schoolSettings.address}</div>
                )}
                <div style={{ fontSize: '12px', color: '#555' }}>OFFICIAL STATEMENT OF ACCOUNT</div>
                <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#8B0000', marginTop: '4px' }}>
                  ACADEMIC YEAR {effectiveSy?.year_label || '2026-2027'}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '13px', marginBottom: '16px' }}>
                <div><strong>Student Name:</strong> {viewSOA.student?.first_name} {viewSOA.student?.last_name}</div>
                <div><strong>DepEd LRN:</strong> <span style={{ fontFamily: 'monospace' }}>{viewSOA.student?.lrn_id || '—'}</span></div>
                <div><strong>Grade &amp; Track:</strong> Grade {viewSOA.finance?.gradeLevel || viewSOA.student?.grade_level} {viewSOA.finance?.strand ? `(${viewSOA.finance.strand.strand_name})` : ''}</div>
                <div><strong>Date Generated:</strong> {new Date().toLocaleDateString()}</div>
              </div>

              {/* Assessment Breakdown */}
              <table className="data-table" style={{ marginBottom: '16px' }}>
                <thead>
                  <tr>
                    <th>Fee Description</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      Tuition Assessment
                      {viewSOA.finance?.isTransferee && viewSOA.finance?.monthsElapsed > 0
                        ? ` (Transferee Prorated: ${10 - viewSOA.finance.monthsElapsed}/10 mos)`
                        : ''}
                    </td>
                    <td style={{ textAlign: 'right' }}>{peso(viewSOA.finance?.tuition)}</td>
                  </tr>
                  <tr><td>Miscellaneous &amp; Laboratory Fees</td><td style={{ textAlign: 'right' }}>{peso(viewSOA.finance?.misc)}</td></tr>
                  {(viewSOA.finance?.feeCharges || []).filter(c => c.billing_mode === 'assess').map(ch => (
                    <tr key={ch.id} style={{ color: '#0369a1', fontSize: '12px' }}>
                      <td style={{ paddingLeft: '18px' }}>
                        Included Added Fee: {ch.fee_name} ({formatFeeScopeLabel(ch)})
                      </td>
                      <td style={{ textAlign: 'right' }}>{peso(ch.total_amount)} (incl.)</td>
                    </tr>
                  ))}
                  {viewSOA.finance?.discount > 0 && (
                    viewSOA.finance?.discountBreakdown?.length > 0 ? (
                      viewSOA.finance.discountBreakdown.map((d, idx) => (
                        <tr key={`${d.code || d.name}-${idx}`} style={{ color: '#137333', fontWeight: 'bold' }}>
                          <td>Discount / Grant: {d.name} {d.code ? `(${d.code})` : ''}</td>
                          <td style={{ textAlign: 'right' }}>- {peso(d.amount)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr style={{ color: '#137333', fontWeight: 'bold' }}>
                        <td>Scholarship / Voucher Grant ({viewSOA.finance?.scholarship?.name || 'Applied'})</td>
                        <td style={{ textAlign: 'right' }}>- {peso(viewSOA.finance?.discount)}</td>
                      </tr>
                    )
                  )}
                  <tr style={{ fontWeight: 'bold', background: '#f8f9fa' }}>
                    <td>NET TOTAL ASSESSMENT</td>
                    <td style={{ textAlign: 'right', color: '#8B0000' }}>{peso(viewSOA.finance?.netAssessment)}</td>
                  </tr>
                </tbody>
              </table>

              {/* Payment History inside SOA */}
              <h5 style={{ margin: '0 0 8px 0', color: '#8B0000' }}>Payment Transactions Log</h5>
              {viewSOA.payments.length === 0 ? (
                <p style={{ fontSize: '12px', color: '#888', fontStyle: 'italic' }}>No payments recorded yet.</p>
              ) : (
                <table className="data-table" style={{ fontSize: '12px', marginBottom: '16px' }}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>OR #</th>
                      <th>Method</th>
                      <th>Payment For</th>
                      <th style={{ textAlign: 'right' }}>Amount Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewSOA.payments.map(p => (
                      <tr key={p.payment_id}>
                        <td>{p.payment_date}</td>
                        <td>{p.or_number || '—'}</td>
                        <td>{p.payment_method}</td>
                        <td>{p.payment_for}</td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold', color: '#137333' }}>{peso(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div style={{ background: '#f8f9fa', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e0e0e0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <div style={{ fontSize: '12px', color: '#555' }}>Total Tuition &amp; Misc Paid: <strong>{peso(viewSOA.finance?.amountPaid)}</strong></div>
                  {(() => {
                    const otherFeesPaid = (viewSOA.payments || []).reduce((sum, p) => {
                      const isOther = /\(\d+x @ ₱/i.test(p.payment_for || '') || (p.remarks || '').toLowerCase().includes('[other_fee]');
                      return isOther ? sum + (Number(p.amount) || 0) : sum;
                    }, 0);
                    return otherFeesPaid > 0 ? (
                      <div style={{ fontSize: '12px', color: '#b45309', marginTop: '2px' }}>
                        Other School Fees Paid (Non-Tuition): <strong>{peso(otherFeesPaid)}</strong>
                      </div>
                    ) : null;
                  })()}
                  {viewSOA.finance?.balance > 0 && (
                    <div style={{ fontSize: '12px', color: '#1e40af', marginTop: '4px' }}>
                      Monthly Installment ({viewSOA.finance?.remainingMonths} mos left): <strong>{peso(viewSOA.finance?.monthlyPlan?.perMonth ?? 0)} / mo</strong>
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '12px', color: '#555' }}>Outstanding Balance:</div>
                  <div style={{ fontSize: '18px', fontWeight: 'bold', color: viewSOA.finance?.balance > 0 ? '#8B0000' : '#137333' }}>
                    {peso(viewSOA.finance?.balance)}
                  </div>
                </div>
              </div>
              <div style={{ marginTop: '14px', padding: '8px 10px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '10px', color: '#7f1d1d', lineHeight: '1.4' }}>
                {NO_REFUND_DISCLAIMER}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setViewSOA(null)}>Close</button>
              <button className="btn btn-primary" onClick={() => window.print()}>
                <IcoPrint /> Print Statement of Account
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Payment History Ledger Modal ── */}
      {viewHistory && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setViewHistory(null); }}>
          <div className="modal-content" style={{ maxWidth: '680px' }}>
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoHistory /> Payment Ledger — {viewHistory.student?.first_name} {viewHistory.student?.last_name}
              </h3>
              <button className="modal-close" onClick={() => setViewHistory(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              {historyLoading ? (
                <p style={{ textAlign: 'center', color: '#888' }}>Loading payments...</p>
              ) : viewHistory.payments.length === 0 ? (
                <p className="empty-message">No payment history recorded for this student.</p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>OR #</th>
                      <th>Payment Date</th>
                      <th>Amount</th>
                      <th>Method</th>
                      <th>Payment For</th>
                      <th>Reference #</th>
                      <th style={{ textAlign: 'center' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewHistory.payments.map(p => (
                      <tr key={p.payment_id || p.id || p.or_number}>
                        <td style={{ fontWeight: 'bold', color: '#8B0000' }}>{p.or_number || '—'}</td>
                        <td>{p.payment_date}</td>
                        <td style={{ color: '#137333', fontWeight: 'bold' }}>{peso(p.amount)}</td>
                        <td>{p.payment_method}</td>
                        <td>{p.payment_for}</td>
                        <td>{p.reference_number || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ padding: '3px 8px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              onClick={() => {
                                setViewReceipt({
                                  payment: p,
                                  student: viewHistory.student,
                                  finance: viewHistory.finance,
                                });
                              }}
                              title="View and print official receipt"
                            >
                              <IcoReceipt /> Receipt
                            </button>
                            {!isReadOnlySy && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                style={{ padding: '3px 8px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                onClick={() => handleVoidPayment(p, viewHistory.student, false)}
                                disabled={voidingPaymentId === (p.payment_id || p.id)}
                                title="Void and reverse this transaction"
                              >
                                <IcoVoid /> {voidingPaymentId === (p.payment_id || p.id) ? 'Voiding...' : 'Void'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setViewHistory(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Void / Reverse Transaction Confirmation Modal ── */}
      {voidTarget && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget && !voidingPaymentId) setVoidTarget(null); }}>
          <div className="modal-content" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <h3 className="modal-title" style={{ color: '#b91c1c', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <IcoVoid /> Void &amp; Reverse Transaction
              </h3>
              <button
                className="modal-close"
                onClick={() => { if (!voidingPaymentId) setVoidTarget(null); }}
                disabled={Boolean(voidingPaymentId)}
              >
                <IcoClose />
              </button>
            </div>
            <div className="modal-body" style={{ padding: '20px', fontSize: '14px', lineHeight: '1.6' }}>
              <p style={{ margin: '0 0 14px 0', color: '#222' }}>
                Are you sure you want to <strong style={{ color: '#b91c1c' }}>VOID and reverse</strong> payment{' '}
                <strong>{voidTarget.payment?.or_number || 'this transaction'}</strong>?
              </p>

              <div style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                padding: '12px 16px',
                marginBottom: '16px',
                fontSize: '13px',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', alignItems: 'center' }}>
                  <span style={{ color: '#666' }}>Amount to Reverse:</span>
                  <strong style={{ color: '#b91c1c', fontSize: '17px' }}>{peso(voidTarget.payment?.amount)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ color: '#666' }}>Payment For:</span>
                  <span style={{ fontWeight: '600' }}>{voidTarget.payment?.payment_for || 'Tuition Fee'}</span>
                </div>
                {voidTarget.student && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ color: '#666' }}>Student:</span>
                    <span style={{ fontWeight: '600' }}>
                      {voidTarget.student.first_name} {voidTarget.student.last_name} (Gr {voidTarget.student.grade_level})
                    </span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#666' }}>Payment Date:</span>
                  <span>{voidTarget.payment?.payment_date}</span>
                </div>
              </div>

              <div style={{
                background: '#fffbeb',
                border: '1px solid #fef3c7',
                color: '#92400e',
                borderRadius: '6px',
                padding: '10px 14px',
                fontSize: '12px',
                lineHeight: '1.5',
              }}>
                <strong>Notice:</strong> This action permanently deletes the transaction from the cashier logs and automatically restores the student's unpaid balance.
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setVoidTarget(null)}
                disabled={Boolean(voidingPaymentId)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={confirmExecuteVoid}
                disabled={Boolean(voidingPaymentId)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <IcoVoid /> {voidingPaymentId ? 'Voiding Transaction...' : 'Confirm Void & Reverse'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Assess / Edit Custom Fees, Stacked Discounts & Transferee Proration Modal ── */}
      {assessModalOpen && assessAccount && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setAssessModalOpen(false); }}>
          <div className="modal-content" style={{ maxWidth: '640px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoFinance /> Edit Assessment, Stacked Discounts &amp; Proration</h3>
              <button className="modal-close" onClick={() => setAssessModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveAssess}>
              <div className="modal-body">
                {assessError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px 14px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {assessError}
                  </div>
                )}

                <div style={{ background: '#f8f9fa', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e9ecef', marginBottom: '16px', fontSize: '13px' }}>
                  <strong>{assessAccount.student.first_name} {assessAccount.student.last_name}</strong> ({formatGradeSection(assessAccount.gradeLevel, assessAccount.sectionName)})
                  <div style={{ fontSize: '12px', color: '#555', marginTop: '3px' }}>
                    Standard Base Fees — Tuition: <strong>{peso(assessAccount.baseTuition)}</strong> • Misc: <strong>{peso(assessAccount.baseMisc)}</strong>
                  </div>
                </div>

                {/* Transferee 10-Month Proration Section */}
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '12px 14px', marginBottom: '16px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '600', fontSize: '13px', color: '#92400e', cursor: 'pointer', marginBottom: assessForm.is_transferee_prorated ? '10px' : 0 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(assessForm.is_transferee_prorated)}
                      onChange={e => {
                        const checked = e.target.checked;
                        setAssessForm(f => {
                          const elapsed = checked ? Math.min(9, Math.max(0, Number(f.months_elapsed) || 0)) : 0;
                          const { proratedTuition } = calculateProratedTuition(assessAccount.baseTuition, elapsed);
                          return {
                            ...f,
                            is_transferee_prorated: checked,
                            months_elapsed: elapsed,
                            tuition_fee: String(checked ? proratedTuition : assessAccount.baseTuition),
                          };
                        });
                      }}
                    />
                    Apply 10-Month Transferee Tuition Proration
                  </label>
                  {assessForm.is_transferee_prorated && (
                    <div className="form-grid" style={{ alignItems: 'flex-end' }}>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label>Months Elapsed Before Transfer (0–9)</label>
                        <input
                          type="number"
                          min="0"
                          max="9"
                          value={assessForm.months_elapsed}
                          onChange={e => {
                            const elapsed = Math.min(9, Math.max(0, Number(e.target.value) || 0));
                            const { proratedTuition } = calculateProratedTuition(assessAccount.baseTuition, elapsed);
                            setAssessForm(f => ({
                              ...f,
                              months_elapsed: elapsed,
                              tuition_fee: String(proratedTuition),
                            }));
                          }}
                        />
                      </div>
                      <div style={{ fontSize: '12px', color: '#78350f', paddingBottom: '6px' }}>
                        Attending <strong>{10 - Math.min(9, Math.max(0, Number(assessForm.months_elapsed) || 0))} / 10</strong> months • Prorated Tuition:{' '}
                        <strong>{peso(calculateProratedTuition(assessAccount.baseTuition, assessForm.months_elapsed).proratedTuition)}</strong>
                      </div>
                    </div>
                  )}
                </div>

                {/* Custom / Editable Tuition & Misc Fees */}
                <div className="form-grid">
                  <div className="form-group">
                    <label>Tuition Fee (₱) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={assessForm.tuition_fee}
                      onChange={e => setAssessForm(f => ({ ...f, tuition_fee: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Miscellaneous &amp; Custom Fees (₱) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={assessForm.miscellaneous_fee}
                      onChange={e => setAssessForm(f => ({ ...f, miscellaneous_fee: e.target.value }))}
                      required
                    />
                  </div>
                </div>

                {/* Stacked Scholarship / Discounts (e.g. ESC Grant + Sibling Discount) */}
                <div className="form-grid">
                  <div className="form-group">
                    <label>Primary Scholarship / Grant (e.g. ESC)</label>
                    <select
                      value={assessForm.scholarship_id}
                      onChange={e => setAssessForm(f => ({ ...f, scholarship_id: e.target.value }))}
                    >
                      <option value="">None (Regular)</option>
                      {scholarships
                        .filter(s => (!s.is_archived && s.is_active !== false) || String(s.id) === String(assessForm.scholarship_id))
                        .map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.discount_type === 'percentage' ? `${s.discount_value}%` : `₱${s.discount_value}`})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Stackable Secondary Discount (e.g. Sibling Discount)</label>
                    <select
                      value={assessForm.secondary_scholarship_id}
                      onChange={e => setAssessForm(f => ({ ...f, secondary_scholarship_id: e.target.value }))}
                    >
                      <option value="">None</option>
                      {scholarships
                        .filter(s =>
                          String(s.id) !== String(assessForm.scholarship_id) &&
                          ((!s.is_archived && s.is_active !== false) || String(s.id) === String(assessForm.secondary_scholarship_id))
                        )
                        .map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.discount_type === 'percentage' ? `${s.discount_value}%` : `₱${s.discount_value}`})
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                {(() => {
                  const modalSibInfo = resolveAutoSiblingEligibility({
                    targetStudent: assessAccount.student,
                    allStudents: siblingPool,
                    scholarships,
                    primaryGrantId: assessForm.scholarship_id,
                    secondaryGrantId: assessForm.secondary_scholarship_id,
                  });
                  if (modalSibInfo.matchedSiblings.length === 0) return null;
                  return (
                    <div style={{ marginTop: '10px', marginBottom: '4px', padding: '10px 12px', borderRadius: '6px', background: '#f0fdf4', border: '1px solid #bbf7d0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <div style={{ fontSize: '12px', color: '#166534' }}>
                        <strong>Matched Sibling(s):</strong>{' '}
                        {modalSibInfo.matchedSiblings.map(s => `${s.first_name} ${s.last_name} (Gr. ${s.grade_level || '-'})`).join(', ')}
                        <div style={{ marginTop: '2px' }}>
                          {modalSibInfo.alreadyHasSibling
                            ? '10% Sibling Discount is selected for this student.'
                            : modalSibInfo.hasFullWaiver
                              ? 'Skipped by policy: 100% tuition waiver is already selected.'
                              : modalSibInfo.eligible
                                ? 'Eligible for 10% Sibling Discount under school rules.'
                                : 'No active Sibling Discount program configured in Scholarships.'}
                        </div>
                      </div>
                      {modalSibInfo.eligible && !modalSibInfo.alreadyHasSibling && modalSibInfo.siblingGrant && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ borderColor: '#15803d', color: '#15803d', background: '#fff' }}
                          onClick={() => {
                            const gId = String(modalSibInfo.siblingGrant.id);
                            setAssessForm(f => ({
                              ...f,
                              secondary_scholarship_id: !f.secondary_scholarship_id || f.scholarship_id ? gId : f.secondary_scholarship_id,
                              scholarship_id: f.secondary_scholarship_id && !f.scholarship_id ? gId : f.scholarship_id,
                            }));
                          }}
                        >
                          Apply 10% Sibling Discount
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* Live Assessment & Stacked Discount Preview */}
                {(() => {
                  const tVal = Math.max(0, Number(assessForm.tuition_fee) || 0);
                  const mVal = Math.max(0, Number(assessForm.miscellaneous_fee) || 0);
                  const gross = tVal + mVal;
                  const pSch = scholarships.find(s => String(s.id) === String(assessForm.scholarship_id)) || null;
                  const sSch = scholarships.find(s => String(s.id) === String(assessForm.secondary_scholarship_id)) || null;
                  const previewStacked = calculateStackedDiscount({
                    tuition: tVal,
                    grossTotal: gross,
                    primaryScholarship: pSch,
                    secondaryScholarship: sSch,
                  });
                  const previewNet = Math.max(0, gross - previewStacked.discount);
                  return (
                    <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '12px 14px', fontSize: '13px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                        <span>Gross Total Assessment:</span>
                        <strong>{peso(gross)}</strong>
                      </div>
                      {previewStacked.breakdown.map((b, idx) => (
                        <div key={`${b.code || b.name}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d', fontSize: '12px' }}>
                          <span>- {b.name} ({b.type === 'percentage' ? `${b.value}%` : `₱${b.value}`}):</span>
                          <span>- {peso(b.amount)}</span>
                        </div>
                      ))}
                      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #86efac', marginTop: '6px', paddingTop: '6px', fontWeight: '700', color: '#166534' }}>
                        <span>Net Annual Assessment:</span>
                        <span>{peso(previewNet)}</span>
                      </div>
                    </div>
                  );
                })()}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setAssessModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingAssess}>
                  {savingAssess ? 'Saving...' : 'Save Assessment & Discounts'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

/* ── Inline Styles ── */
const styles = {
  badgePaid: {
    display: 'inline-block',
    background: '#e6f4ea',
    color: '#137333',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '700',
  },
  badgePartial: {
    display: 'inline-block',
    background: '#fef7e0',
    color: '#b06000',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '700',
  },
  badgeUnpaid: {
    display: 'inline-block',
    background: '#fce8e6',
    color: '#c5221f',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '700',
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
  feeBox: {
    border: '1px solid #e0e0e0',
    borderRadius: '8px',
    padding: '16px',
    background: '#f8f9fa',
  },
  feeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '13px',
    color: '#444',
    padding: '4px 0',
  },
};
