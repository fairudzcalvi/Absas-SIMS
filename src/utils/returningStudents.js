/**
 * Dynamic Returning / Continuing Student Classification Helpers
 *
 * Identifies the immediately preceding School Year dynamically from `school_years`
 * and separates direct Continuing candidates (last S.Y.) from Returnees (older gap
 * years or previously Dropped / Transferred Out records) without hardcoding year labels.
 */
import { getSchoolYearStartYear } from './formatters.js';

const TERMINATED_STATUSES = ['graduated', 'dropped', 'transferred', 'transferred out'];

export function findPreviousSchoolYear(schoolYears = [], targetSy = null) {
  if (!Array.isArray(schoolYears) || schoolYears.length === 0 || !targetSy) return null;
  const targetStart = getSchoolYearStartYear(targetSy);
  const candidates = schoolYears
    .filter(sy => String(sy.id) !== String(targetSy.id))
    .map(sy => ({ sy, start: getSchoolYearStartYear(sy) }))
    .filter(({ sy, start }) => start < targetStart || (start === targetStart && String(sy.year_label || '') < String(targetSy.year_label || '')))
    .sort((a, b) => b.start - a.start || String(b.sy.year_label || '').localeCompare(String(a.sy.year_label || '')));

  return candidates[0]?.sy || null;
}

export function buildStudentReturnMetaMap({
  students = [],
  allEnrollments = [],
  schoolYears = [],
  currentSy = null,
}) {
  const syById = new Map((schoolYears ?? []).map(y => [String(y.id), y]));
  const prevSy = findPreviousSchoolYear(schoolYears, currentSy);
  const currentSyId = currentSy?.id ? String(currentSy.id) : '';
  const prevSyId = prevSy?.id ? String(prevSy.id) : '';

  const priorEnrsByStu = new Map();
  for (const enr of allEnrollments ?? []) {
    if (!enr?.student_record_id) continue;
    const enrSyId = enr.school_year_id ? String(enr.school_year_id) : '';
    if (currentSyId && enrSyId === currentSyId) continue;
    const list = priorEnrsByStu.get(enr.student_record_id) || [];
    list.push(enr);
    priorEnrsByStu.set(enr.student_record_id, list);
  }

  const metaMap = new Map();

  for (const s of students ?? []) {
    const priorList = (priorEnrsByStu.get(s.student_record_id) || []).slice().sort((a, b) => {
      const aSy = syById.get(String(a.school_year_id || ''));
      const bSy = syById.get(String(b.school_year_id || ''));
      const aStart = aSy ? getSchoolYearStartYear(aSy) : 0;
      const bStart = bSy ? getSchoolYearStartYear(bSy) : 0;
      if (bStart !== aStart) return bStart - aStart;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });

    const latestPriorEnr = priorList[0] || null;
    const latestPriorSy = latestPriorEnr?.school_year_id
      ? syById.get(String(latestPriorEnr.school_year_id)) || null
      : null;

    const stuStatusLower = String(s.status || '').toLowerCase();
    const latestEnrStatusLower = String(latestPriorEnr?.enrollment_status || '').toLowerCase();
    const isTerminated =
      TERMINATED_STATUSES.includes(stuStatusLower) ||
      ['dropped', 'transferred out'].includes(latestEnrStatusLower);

    // Direct Continuing requires active/archived completion in the immediately previous S.Y. (if one exists)
    const isFromPrevSy = Boolean(
      prevSyId &&
      latestPriorEnr &&
      String(latestPriorEnr.school_year_id) === prevSyId &&
      !['dropped', 'transferred out', 'graduated'].includes(latestEnrStatusLower) &&
      !TERMINATED_STATUSES.includes(stuStatusLower)
    );

    const lastSyLabel =
      latestPriorSy?.year_label ||
      (s.last_school_year ? String(s.last_school_year).trim() : '') ||
      '';

    metaMap.set(s.student_record_id, {
      prevSy,
      latestPriorEnr,
      latestPriorSy,
      lastSyLabel,
      isFromPrevSy,
      isReturneeOnly: !isFromPrevSy && (priorList.length > 0 || isTerminated || Boolean(lastSyLabel)),
      wasDroppedOrTransferred:
        ['dropped', 'transferred', 'transferred out'].includes(stuStatusLower) ||
        ['dropped', 'transferred out'].includes(latestEnrStatusLower),
    });
  }

  return { prevSy, metaMap };
}

export function filterReturningLookup({
  students = [],
  enrolledInSySet = new Set(),
  metaMap = new Map(),
  prevSy = null,
  includeOlderReturnees = false,
  lookupQuery = '',
}) {
  const q = (lookupQuery || '').trim().toLowerCase();

  const matchesSearch = (s) => {
    const fullName = `${s.first_name || ''} ${s.last_name || ''}`.toLowerCase();
    const stuId = (s.student_id || '').toLowerCase();
    const lrn = (s.lrn_id || '').toLowerCase();
    return fullName.includes(q) || stuId.includes(q) || lrn.includes(q);
  };

  if (!q) {
    const basePool = students.filter(s => {
      if (enrolledInSySet.has(s.student_record_id)) return false;
      const st = String(s.status || '').toLowerCase();
      if (st === 'graduated') return false;
      if (includeOlderReturnees) return true;
      if (['dropped', 'transferred', 'transferred out'].includes(st)) return false;
      if (!prevSy) return true;
      const meta = metaMap.get(s.student_record_id);
      return Boolean(meta?.isFromPrevSy);
    });

    const olderHiddenCount = !includeOlderReturnees && prevSy
      ? students.filter(s => {
          if (enrolledInSySet.has(s.student_record_id)) return false;
          const st = String(s.status || '').toLowerCase();
          if (st === 'graduated') return false;
          const meta = metaMap.get(s.student_record_id);
          return !meta?.isFromPrevSy;
        }).length
      : 0;

    return {
      results: basePool.slice(0, 50),
      totalEligibleCount: basePool.length,
      hiddenOlderCount: olderHiddenCount,
    };
  }

  const allMatches = students.filter(matchesSearch);
  if (includeOlderReturnees || !prevSy) {
    return {
      results: allMatches.slice(0, 25),
      totalEligibleCount: allMatches.length,
      hiddenOlderCount: 0,
    };
  }

  const visibleMatches = [];
  let hiddenOlderMatchCount = 0;
  for (const s of allMatches) {
    const st = String(s.status || '').toLowerCase();
    const meta = metaMap.get(s.student_record_id);
    if (enrolledInSySet.has(s.student_record_id) || st === 'graduated' || meta?.isFromPrevSy) {
      visibleMatches.push(s);
    } else {
      hiddenOlderMatchCount++;
    }
  }

  return {
    results: visibleMatches.slice(0, 25),
    totalEligibleCount: visibleMatches.length,
    hiddenOlderCount: hiddenOlderMatchCount,
  };
}
