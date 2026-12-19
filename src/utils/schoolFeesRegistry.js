/**
 * School Additional Fees Registry Utilities
 *
 * Stores itemized Other School Fees assessed or recorded across school-wide,
 * grade-level, section-level, or individual-student targets inside `school_policies`
 * (Financial category) scoped by School Year, without altering live DB schema.
 */

import { logDbError } from '../lib/supabaseClient.js';

export const SCHOOL_FEES_REGISTRY_POLICY_NAME = 'Student Additional Fees Registry';

export const FEE_SCOPE_OPTIONS = [
  { value: 'student', label: 'Individual Student' },
  { value: 'grade', label: 'By Grade Level (All Sections in Grade)' },
  { value: 'section', label: 'By Section' },
  { value: 'all', label: 'All Enrolled Students (School-Wide)' },
];

export const FEE_FILTER_OPTIONS = [
  { value: '', label: 'All Fee Scopes' },
  { value: 'for_all', label: 'For All Students (School-Wide)' },
  { value: 'not_for_all', label: 'Not For All (Grade / Section / Student)' },
  { value: 'group', label: 'By Grade or Section Only' },
  { value: 'student', label: 'Individual Student Only' },
  { value: 'any', label: 'Has Any Added Extra Fee' },
  { value: 'none', label: 'Base Fees Only (No Extra Fees)' },
];

export function formatFeeScopeLabel(charge) {
  if (!charge) return '';
  if (charge.scope === 'all') return 'For All Students';
  if (charge.scope === 'grade') return `Grade ${charge.target_grade} Only`;
  if (charge.scope === 'section') return charge.target_section_label || 'Specific Section';
  return 'Individual Student';
}

export function createSchoolFeeChargeRecord(fields) {
  return {
    id: `fee-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    ...fields,
    created_at: new Date().toISOString(),
  };
}

export function resolveTargetFeeAccounts({
  accounts = [],
  scope = 'student',
  studentId = '',
  gradeLevel = '',
  sectionId = '',
  sections = [],
}) {
  const pool = (accounts ?? []).filter(a => a.inSelectedSy);
  if (scope === 'all') return pool;

  if (scope === 'grade') {
    if (!gradeLevel) return [];
    return pool.filter(a => Number(a.gradeLevel) === Number(gradeLevel));
  }

  if (scope === 'section') {
    if (!sectionId) return [];
    const selSec = (sections ?? []).find(sec => String(sec.id) === String(sectionId));
    return pool.filter(a => {
      if (String(a.sectionId) === String(sectionId)) return true;
      if (
        selSec &&
        Number(a.gradeLevel) === Number(selSec.grade_level) &&
        a.sectionName &&
        selSec.section_name &&
        a.sectionName.toLowerCase().trim() === selSec.section_name.toLowerCase().trim()
      ) {
        return true;
      }
      return false;
    });
  }

  if (!studentId) return [];
  const match = pool.find(a => String(a.student?.student_record_id) === String(studentId));
  return match ? [match] : [];
}

export function getStudentFeeChargesForSy(feeCharges = [], studentRecordId, schoolYear = null) {
  if (!studentRecordId) return [];
  const targetSyId = schoolYear?.id ? String(schoolYear.id) : '';
  const targetSyLabel = schoolYear?.year_label ? String(schoolYear.year_label) : '';
  return (feeCharges ?? [])
    .filter(c => {
      if (targetSyId && c.school_year_id) {
        if (String(c.school_year_id) !== targetSyId) return false;
      } else if (targetSyLabel && c.school_year_label) {
        if (c.school_year_label !== targetSyLabel) return false;
      }
      return Array.isArray(c.student_record_ids)
        && c.student_record_ids.some(id => String(id) === String(studentRecordId));
    })
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

export function matchesFeeScopeFilter(studentCharges = [], feeScopeFilter = '') {
  if (!feeScopeFilter) return true;
  if (feeScopeFilter === 'for_all') return studentCharges.some(c => c.scope === 'all');
  if (feeScopeFilter === 'not_for_all') return studentCharges.some(c => c.scope !== 'all');
  if (feeScopeFilter === 'group') return studentCharges.some(c => c.scope === 'grade' || c.scope === 'section');
  if (feeScopeFilter === 'student') return studentCharges.some(c => c.scope === 'student');
  if (feeScopeFilter === 'any') return studentCharges.length > 0;
  if (feeScopeFilter === 'none') return studentCharges.length === 0;
  return true;
}

export async function fetchSchoolFeesRegistry(supabase) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('school_policies')
      .select('id, description')
      .eq('category', 'Financial')
      .eq('policy_name', SCHOOL_FEES_REGISTRY_POLICY_NAME)
      .limit(1)
      .maybeSingle();

    if (error) {
      logDbError('fetchSchoolFeesRegistry', error);
      return [];
    }
    if (!data?.description) return [];
    const parsed = JSON.parse(data.description);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    logDbError('fetchSchoolFeesRegistry(parse)', err);
    return [];
  }
}

/**
 * Student-scoped loader for additional fees: calls server-side `get_my_additional_fees` RPC
 * so students only ever receive their own charges (never other students' financial records).
 * Falls back to `fetchSchoolFeesRegistry` only if the RPC is not yet deployed (`PGRST202`).
 */
export async function fetchStudentOwnAdditionalFees(supabase) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('get_my_additional_fees');
    if (!error) {
      return Array.isArray(data) ? data : [];
    }
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) {
      return await fetchSchoolFeesRegistry(supabase);
    }
    logDbError('fetchStudentOwnAdditionalFees(rpc)', error);
    return [];
  } catch (err) {
    logDbError('fetchStudentOwnAdditionalFees', err);
    return [];
  }
}

export async function saveSchoolFeesRegistry(supabase, entries) {
  const clean = Array.isArray(entries) ? entries : [];
  const payload = {
    policy_name: SCHOOL_FEES_REGISTRY_POLICY_NAME,
    category: 'Financial',
    description: JSON.stringify(clean),
    is_active: true,
  };

  const { data: existing, error: lookupErr } = await supabase
    .from('school_policies')
    .select('id')
    .eq('category', 'Financial')
    .eq('policy_name', SCHOOL_FEES_REGISTRY_POLICY_NAME)
    .limit(1)
    .maybeSingle();
  if (lookupErr) throw lookupErr;

  if (existing?.id) {
    const { error } = await supabase
      .from('school_policies')
      .update(payload)
      .eq('id', existing.id);
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('school_policies')
      .insert([payload]);
    if (error) throw error;
  }
  return clean;
}
