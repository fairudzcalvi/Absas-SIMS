/**
 * Student-Specific Financial Assistance Registry Utilities
 *
 * Persists detailed student grant assignments (ESC Grantees, SHS Voucher Beneficiaries,
 * Academic Scholars, Sibling Discounts, and Approved Grants) scoped per School Year
 * inside `school_policies` (Financial category) and synchronizes computed discounts
 * directly with `student_finances`, `enrollments`, and `students`.
 */
import {
  calculateStackedDiscount,
  calculateProratedTuition,
  calculateProratedGrantValue,
  isSiblingDiscount,
} from './financeRules';
import { getBaseFees } from './feeMatrix';
import { logDbError } from '../lib/supabaseClient.js';

export const ASSISTANCE_REGISTRY_POLICY_NAME = 'Student Financial Assistance Registry';

export const ASSISTANCE_CATEGORIES = [
  'ESC Grantee',
  'SHS Voucher Beneficiary',
  'Academic Scholar',
  'Sibling Discount',
  'Carried-Over Grant (Transferee)',
  'Financial Aid / Approved Grant',
];

export const VALIDITY_PERIOD_OPTIONS = [
  'Full School Year',
  '1st Semester Only',
  '2nd Semester Only',
  'Quarterly (Subject to Review)',
  'Custom Dates',
];

export const ASSISTANCE_STATUS_OPTIONS = [
  'Approved',
  'Pending',
  'Expired',
  'Revoked',
];

export function inferGrantCategory(scholarship) {
  const txt = `${scholarship?.code ?? ''} ${scholarship?.name ?? ''}`.toLowerCase();
  if (txt.includes('esc')) return 'ESC Grantee';
  if (txt.includes('voucher') || txt.includes('shs') || txt.includes('qvr')) return 'SHS Voucher Beneficiary';
  if (txt.includes('sibling')) return 'Sibling Discount';
  if (txt.includes('acad') || txt.includes('honor') || txt.includes('top') || txt.includes('merit')) return 'Academic Scholar';
  return 'Financial Aid / Approved Grant';
}

export async function fetchAssistanceRegistry(supabase) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('school_policies')
      .select('id, description')
      .eq('category', 'Financial')
      .eq('policy_name', ASSISTANCE_REGISTRY_POLICY_NAME)
      .limit(1)
      .maybeSingle();

    if (error) {
      logDbError('assistanceRegistry.fetchAssistanceRegistry', error);
      return [];
    }
    if (!data?.description) return [];
    const parsed = JSON.parse(data.description);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Error loading financial assistance registry:', err);
    return [];
  }
}

export async function saveAssistanceRegistry(supabase, entries) {
  const clean = Array.isArray(entries) ? entries : [];
  const payload = {
    policy_name: ASSISTANCE_REGISTRY_POLICY_NAME,
    category: 'Financial',
    description: JSON.stringify(clean),
    is_active: true,
  };

  const { data: existing, error: lookupErr } = await supabase
    .from('school_policies')
    .select('id')
    .eq('category', 'Financial')
    .eq('policy_name', ASSISTANCE_REGISTRY_POLICY_NAME)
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

/**
 * Build synthetic grant objects from a student's Approved registry assignments in the target S.Y.
 * and sync `student_finances`, `enrollments`, and (if active S.Y.) `students`.
 */
export async function syncStudentAssistanceToFinance({
  supabase,
  student,
  enrollment = null,
  financeRow = null,
  schoolYear,
  isActiveSchoolYear = true,
  syAssignments = [],
  scholarships = [],
  feeMatrix = null,
}) {
  if (!supabase || !student?.student_record_id || !schoolYear?.id) return;

  const approved = (syAssignments ?? []).filter(
    a => String(a.student_record_id) === String(student.student_record_id) && a.status === 'Approved'
  );

  // Order non-sibling / primary-slot grants first so fixed vouchers apply before percentage sibling discounts
  const ordered = [...approved].sort((a, b) => {
    const aSib = isSiblingDiscount({ code: a.assistance_code, name: a.assistance_name }) || a.grant_category === 'Sibling Discount';
    const bSib = isSiblingDiscount({ code: b.assistance_code, name: b.assistance_name }) || b.grant_category === 'Sibling Discount';
    if (aSib !== bSib) return aSib ? 1 : -1;
    if (a.discount_type !== b.discount_type) return a.discount_type === 'fixed_amount' ? -1 : 1;
    return 0;
  });

  const gradeLevel = enrollment?.grade_level || student.grade_level || 1;
  const base = getBaseFees(gradeLevel, feeMatrix);
  const isTransferee = Boolean(financeRow?.is_transferee_prorated || (enrollment?.enrollment_type || student.student_type) === 'Transferee');
  const elapsed = isTransferee ? Number(financeRow?.months_elapsed ?? enrollment?.months_elapsed ?? student.months_elapsed ?? 0) : 0;
  const proration = calculateProratedTuition(base.tuition, elapsed);

  const grantObjects = ordered.map(a => {
    const discountType = a.discount_type === 'fixed_amount' ? 'fixed_amount' : 'percentage';
    const proratedGrant = calculateProratedGrantValue({
      discountType,
      discountValue: a.discount_value,
      monthsElapsed: elapsed,
      prorateWithTransferee: isTransferee && Boolean(a.prorate_with_transferee ?? a.is_carried_over),
    });
    return {
      id: a.scholarship_id || a.id,
      linkedScholarshipId: a.scholarship_id || null,
      code: a.assistance_code || 'GRANT',
      name: a.assistance_name || a.grant_category || 'Approved Grant',
      discount_type: discountType,
      discount_value: proratedGrant.effectiveValue,
      is_carried_over: Boolean(a.is_carried_over || a.grant_category === 'Carried-Over Grant (Transferee)'),
      previous_school: a.previous_school || enrollment?.previous_school || student.previous_school || '',
      certificate_number: a.certificate_number || '',
      was_prorated: proratedGrant.wasProrated,
      original_value: proratedGrant.originalValue,
    };
  });

  const linkedIds = grantObjects
    .filter(g => g.linkedScholarshipId && scholarships.some(s => String(s.id) === String(g.linkedScholarshipId)))
    .map(g => g.linkedScholarshipId);

  const primarySchId = linkedIds[0] || null;
  const secondarySchId = linkedIds[1] || null;

  const tuition = financeRow?.tuition_fee != null && financeRow?.tuition_fee !== ''
    ? Number(financeRow.tuition_fee)
    : (isTransferee && elapsed > 0 ? proration.proratedTuition : base.tuition);
  const misc = financeRow?.miscellaneous_fee != null && financeRow?.miscellaneous_fee !== ''
    ? Number(financeRow.miscellaneous_fee)
    : base.misc;
  const grossTotal = Math.round((tuition + misc) * 100) / 100;

  // Apply stacked discounts sequentially across all approved student grants for this S.Y.
  const firstTwo = calculateStackedDiscount({
    tuition,
    grossTotal,
    primaryScholarship: grantObjects[0] || null,
    secondaryScholarship: grantObjects[1] || null,
  });

  let totalDiscount = firstTwo.discount;
  const breakdown = firstTwo.breakdown.map((item, idx) => {
    const meta = grantObjects[idx];
    return meta?.is_carried_over
      ? {
          ...item,
          is_carried_over: true,
          previous_school: meta.previous_school,
          certificate_number: meta.certificate_number,
          was_prorated: meta.was_prorated,
          original_value: meta.original_value,
        }
      : item;
  });
  if (grantObjects.length > 2) {
    let remTuition = Math.max(0, tuition - totalDiscount);
    for (const extra of grantObjects.slice(2)) {
      const val = Number(extra.discount_value || 0);
      const amt = extra.discount_type === 'percentage'
        ? Math.round(((remTuition * val) / 100) * 100) / 100
        : Math.min(remTuition, val);
      remTuition = Math.max(0, remTuition - amt);
      totalDiscount = Math.min(grossTotal, Math.round((totalDiscount + amt) * 100) / 100);
      breakdown.push({
        id: extra.linkedScholarshipId || extra.id,
        code: extra.code,
        name: extra.name,
        type: extra.discount_type,
        value: val,
        amount: amt,
        ...(extra.is_carried_over ? {
          is_carried_over: true,
          previous_school: extra.previous_school,
          certificate_number: extra.certificate_number,
          was_prorated: extra.was_prorated,
          original_value: extra.original_value,
        } : {}),
      });
    }
  }

  const netAssessment = Math.max(0, Math.round((grossTotal - totalDiscount) * 100) / 100);
  const amountPaid = Number(financeRow?.amount_paid || 0);
  const finStatus = (netAssessment <= 0 || amountPaid >= netAssessment) ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';

  const coreFin = {
    tuition_fee: tuition,
    miscellaneous_fee: misc,
    scholarship_id: primarySchId,
    discount_amount: totalDiscount,
    status: finStatus,
  };
  const extFin = {
    ...coreFin,
    secondary_scholarship_id: secondarySchId,
    discount_breakdown: breakdown,
  };

  if (financeRow) {
    const idCol = financeRow.finance_id ? 'finance_id' : 'id';
    const idVal = financeRow.finance_id || financeRow.id;
    let res = idVal
      ? await supabase.from('student_finances').update(extFin).eq(idCol, idVal)
      : await supabase.from('student_finances').update(extFin).eq('student_record_id', student.student_record_id).eq('school_year_id', schoolYear.id);
    if (res.error && /column|schema cache|42703/i.test(res.error.message || '')) {
      res = await (idVal
        ? supabase.from('student_finances').update(coreFin).eq(idCol, idVal)
        : supabase.from('student_finances').update(coreFin).eq('student_record_id', student.student_record_id));
    }
    if (res.error) {
      logDbError('assistanceRegistry.syncStudentFinances(update)', res.error);
      throw res.error;
    }
  } else {
    const insFull = {
      ...extFin,
      student_record_id: student.student_record_id,
      amount_paid: 0,
      school_year: schoolYear.year_label,
      school_year_id: schoolYear.id,
      prorated_months: proration.remainingMonths,
      months_elapsed: elapsed,
      is_transferee_prorated: Boolean(isTransferee && elapsed > 0),
    };
    const insCore = {
      ...coreFin,
      student_record_id: student.student_record_id,
      amount_paid: 0,
      school_year: schoolYear.year_label,
    };
    let insRes = await supabase.from('student_finances').insert([insFull]);
    if (insRes.error && /column|schema cache|42703/i.test(insRes.error.message || '')) {
      insRes = await supabase.from('student_finances').insert([insCore]);
    }
    if (insRes.error) {
      logDbError('assistanceRegistry.syncStudentFinances(insert)', insRes.error);
      throw insRes.error;
    }
  }

  // Keep enrollment and active student record synchronized
  let enrRes = await supabase
    .from('enrollments')
    .update({ scholarship_id: primarySchId, secondary_scholarship_id: secondarySchId })
    .eq('student_record_id', student.student_record_id)
    .eq('school_year_id', schoolYear.id);
  if (enrRes.error && /column|schema cache|42703/i.test(enrRes.error.message || '')) {
    enrRes = await supabase
      .from('enrollments')
      .update({ scholarship_id: primarySchId })
      .eq('student_record_id', student.student_record_id)
      .eq('school_year_id', schoolYear.id);
  }
  if (enrRes.error) {
    logDbError('assistanceRegistry.syncEnrollments', enrRes.error);
  }

  if (isActiveSchoolYear) {
    let stuRes = await supabase
      .from('students')
      .update({ scholarship_id: primarySchId, secondary_scholarship_id: secondarySchId })
      .eq('student_record_id', student.student_record_id);
    if (stuRes.error && /column|schema cache|42703/i.test(stuRes.error.message || '')) {
      stuRes = await supabase
        .from('students')
        .update({ scholarship_id: primarySchId })
        .eq('student_record_id', student.student_record_id);
    }
    if (stuRes.error) {
      logDbError('assistanceRegistry.syncStudents', stuRes.error);
    }
  }
}
