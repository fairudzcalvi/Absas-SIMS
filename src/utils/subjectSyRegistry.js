/**
 * Per-School-Year Subject Registry backed by `school_policies` (`category = 'Academic'`).
 * Stores which `subjects.subject_id` records belong to each school year so switching to
 * a new school year starts with an empty (clean slate) subject catalog unless copied
 * or added for that year, while preserving historical subjects per school year.
 */

import { logDbError } from '../lib/supabaseClient.js';

export const SUBJECT_SY_POLICY_NAME = 'School Year Subject Assignments';

export function parseSubjectRegistry(rawDescription) {
  try {
    const parsed = typeof rawDescription === 'string'
      ? JSON.parse(rawDescription)
      : rawDescription;
    if (!parsed || typeof parsed !== 'object' || !parsed.bySy || typeof parsed.bySy !== 'object') {
      return {};
    }
    const clean = {};
    for (const [syId, ids] of Object.entries(parsed.bySy)) {
      if (!syId || !Array.isArray(ids)) continue;
      clean[String(syId)] = Array.from(new Set(ids.map(v => String(v))));
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Derive initial per-S.Y. mapping when no registry policy row exists yet:
 * - School years that already have grades or schedules (or the oldest school year when none do)
 *   retain existing catalog subjects.
 * - Newer clean-slate school years start with an empty subject list (`[]`).
 */
export async function resolveBaselineSubjectBySy(supabase, allSubjects = []) {
  const allIds = Array.from(new Set((allSubjects ?? []).map(s => String(s.subject_id)).filter(Boolean)));
  if (!supabase || allIds.length === 0) return {};

  const [{ data: syRows, error: syErr }, { data: schedRows, error: schedErr }, { data: gradeRows, error: gradeErr }] = await Promise.all([
    supabase.from('school_years').select('id, year_label, is_active, created_at').order('year_label', { ascending: true }),
    supabase.from('schedules').select('school_year_id, school_year'),
    supabase.from('grades').select('school_year_id, school_year'),
  ]);
  if (syErr) logDbError('subjectSyRegistry.resolveBaseline(school_years)', syErr);
  if (schedErr) logDbError('subjectSyRegistry.resolveBaseline(schedules)', schedErr);
  if (gradeErr) logDbError('subjectSyRegistry.resolveBaseline(grades)', gradeErr);

  const years = syRows ?? [];
  if (years.length === 0) return {};

  const usedSyIds = new Set();
  const markSyUsed = (row) => {
    if (row?.school_year_id) usedSyIds.add(String(row.school_year_id));
    if (row?.school_year) {
      const matched = years.find(y => y.year_label === row.school_year);
      if (matched?.id) usedSyIds.add(String(matched.id));
    }
  };
  (schedRows ?? []).forEach(markSyUsed);
  (gradeRows ?? []).forEach(markSyUsed);

  const baseline = {};
  if (usedSyIds.size > 0) {
    for (const y of years) {
      baseline[String(y.id)] = usedSyIds.has(String(y.id)) ? [...allIds] : [];
    }
  } else {
    // No schedules or grades anywhere yet: give existing catalog only to the earliest S.Y.
    years.forEach((y, idx) => {
      baseline[String(y.id)] = idx === 0 ? [...allIds] : [];
    });
  }
  return baseline;
}

/**
 * Teacher-safe subject registry loader (Decision D4 / T2.3):
 * - Queries ONLY the explicit `school_policies` registry row (`School Year Subject Assignments`).
 * - NEVER triggers `resolveBaselineSubjectBySy`, so unrelated school-wide `schedules`
 *   and `grades` are NEVER read even for school-year metadata.
 * - Returns an explicit unavailable state (`available: false`, `bySy: null`) whenever the
 *   policy row is missing, malformed, or unreadable so callers never guess subject availability.
 * - Preserves shared Admin `fetchSubjectRegistry` behavior untouched.
 */
export async function fetchTeacherSubjectRegistry(supabase) {
  if (!supabase) {
    return {
      ok: false,
      available: false,
      bySy: null,
      error: new Error('Database connection is unavailable.'),
    };
  }
  try {
    const { data, error } = await supabase
      .from('school_policies')
      .select('id, policy_name, description, is_active, created_at')
      .eq('policy_name', SUBJECT_SY_POLICY_NAME)
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      logDbError('subjectSyRegistry.fetchTeacherSubjectRegistry', error);
      return { ok: false, available: false, bySy: null, error };
    }

    const existingRow = (data ?? [])[0] || null;
    if (!existingRow || !existingRow.description) {
      return { ok: true, available: false, bySy: null, error: null };
    }

    let rawParsed = null;
    try {
      rawParsed = typeof existingRow.description === 'string'
        ? JSON.parse(existingRow.description)
        : existingRow.description;
    } catch {
      return { ok: false, available: false, bySy: null, error: new Error('Subject registry format is invalid.') };
    }

    if (!rawParsed || typeof rawParsed !== 'object' || !rawParsed.bySy || typeof rawParsed.bySy !== 'object') {
      return { ok: false, available: false, bySy: null, error: new Error('Subject registry format is invalid.') };
    }

    return {
      ok: true,
      available: true,
      bySy: parseSubjectRegistry(rawParsed),
      error: null,
    };
  } catch (err) {
    logDbError('subjectSyRegistry.fetchTeacherSubjectRegistry(catch)', err);
    return { ok: false, available: false, bySy: null, error: err };
  }
}

/**
 * Strict fail-closed variant of `filterSubjectsForSy` for teacher views:
 * - Never guesses global subject availability when `bySy` is missing, unavailable,
 *   empty, or lacks an explicit entry for `currentSy.id`.
 */
export function filterSubjectsForSyStrict(allSubjects = [], bySy = null, currentSy = null) {
  const syId = currentSy?.id !== null && currentSy?.id !== undefined ? String(currentSy.id).trim() : '';
  if (!syId || !bySy || typeof bySy !== 'object' || !Object.hasOwn(bySy, syId)) {
    return [];
  }
  const allowedIds = new Set((bySy[syId] || []).map(String));
  return (allSubjects ?? []).filter(s => allowedIds.has(String(s.subject_id)));
}

export async function fetchSubjectRegistry(supabase, allSubjects = []) {
  if (!supabase) return {};
  try {
    const { data, error } = await supabase
      .from('school_policies')
      .select('id, policy_name, description, is_active, created_at')
      .eq('policy_name', SUBJECT_SY_POLICY_NAME)
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      logDbError('subjectSyRegistry.fetchSubjectRegistry', error);
      return {};
    }
    const existingRow = (data ?? [])[0] || null;
    if (existingRow) {
      return parseSubjectRegistry(existingRow.description);
    }
    return await resolveBaselineSubjectBySy(supabase, allSubjects);
  } catch (err) {
    logDbError('subjectSyRegistry.fetchSubjectRegistry(catch)', err);
    return {};
  }
}

export async function saveSubjectRegistry(supabase, bySy = {}) {
  const payloadDesc = JSON.stringify({ bySy });

  const { data: existingRows, error: fetchErr } = await supabase
    .from('school_policies')
    .select('id, is_active, created_at')
    .eq('policy_name', SUBJECT_SY_POLICY_NAME)
    .order('is_active', { ascending: false })
    .order('created_at', { ascending: true });

  if (fetchErr) throw fetchErr;

  if (existingRows && existingRows.length > 0) {
    const targetId = existingRows[0].id;
    const { error: updErr } = await supabase
      .from('school_policies')
      .update({
        category: 'Academic',
        description: payloadDesc,
        is_active: true,
      })
      .eq('id', targetId);
    if (updErr) throw updErr;
  } else {
    const { error: insErr } = await supabase
      .from('school_policies')
      .insert([{
        policy_name: SUBJECT_SY_POLICY_NAME,
        category: 'Academic',
        description: payloadDesc,
        is_active: true,
      }]);
    if (insErr) throw insErr;
  }

  return bySy;
}

/**
 * Filter a global `subjects` array to the subjects assigned to `currentSy`.
 * Returns `[]` if `currentSy` has no subjects assigned (clean slate per S.Y.).
 */
export function filterSubjectsForSy(allSubjects = [], bySy = {}, currentSy = null) {
  if (!currentSy?.id) return allSubjects ?? [];
  const syKey = String(currentSy.id);
  if (!bySy || !Object.hasOwn(bySy, syKey)) {
    return Object.keys(bySy || {}).length === 0 ? (allSubjects ?? []) : [];
  }
  const allowedIds = new Set((bySy[syKey] || []).map(String));
  return (allSubjects ?? []).filter(s => allowedIds.has(String(s.subject_id)));
}

/**
 * True if `subjectId` is still assigned to any school year other than `excludeSyId`.
 */
export function isSubjectUsedInOtherSy(subjectId, bySy = {}, excludeSyId = '') {
  const target = String(subjectId);
  const excl = String(excludeSyId || '');
  return Object.entries(bySy || {}).some(([syId, ids]) =>
    syId !== excl && Array.isArray(ids) && ids.some(id => String(id) === target)
  );
}

/**
 * Format a subject + optional grade level for distinct faculty teaching assignment tags
 * (e.g. "Mathematics (Gr 7)") so selecting one grade does not block other grades.
 */
export function formatFacultySubjectLabel(subjectName, gradeLevel = null) {
  const cleanName = String(subjectName ?? '').trim();
  if (!cleanName) return '';
  if (/\(\s*Gr\s+\d+\s*\)$/i.test(cleanName)) return cleanName;
  const gradeDigits =
    gradeLevel != null && String(gradeLevel).trim() !== ''
      ? String(gradeLevel).replace(/\D/g, '') || String(gradeLevel).trim()
      : '';
  return gradeDigits ? `${cleanName} (Gr ${gradeDigits})` : cleanName;
}

/**
 * True only when the exact subject + grade combination is already in `selectedList`.
 * Keeps other grades of the same subject selectable.
 */
export function isFacultySubjectEntrySelected(selectedList = [], sub = null) {
  const label = formatFacultySubjectLabel(sub?.subject_name, sub?.grade_level);
  if (!label) return false;
  const targetLower = label.toLowerCase();
  return (selectedList ?? []).some(entry => String(entry ?? '').trim().toLowerCase() === targetLower);
}

/** Sort subject catalog rows by subject name ascending, then grade level ascending. */
export function sortSubjectsByNameAndGrade(subjects = []) {
  return [...(subjects ?? [])].sort((a, b) => {
    const nameCmp = String(a?.subject_name ?? '').localeCompare(String(b?.subject_name ?? ''));
    if (nameCmp !== 0) return nameCmp;
    return Number(a?.grade_level || 999) - Number(b?.grade_level || 999);
  });
}
