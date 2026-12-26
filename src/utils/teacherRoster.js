import { cleanSectionName } from './formatters.js';
import { logDbError } from '../lib/supabaseClient.js';

export const DEFAULT_PAGE_SIZE = 1000;
export const ID_CHUNK_SIZE = 100;

export const NO_ASSIGNED_CLASSES_MESSAGE =
  'No assigned classes found for the selected school year.';

const SCOPE_BRAND = 'ABSAS_TEACHER_SCOPE_V1';
const ROSTER_BRAND = 'ABSAS_BOUND_ROSTER_V1';

const EXCLUDED_STUDENT_STATUSES = [
  'archived',
  'inactive',
  'dropped',
  'transferred',
  'transferred out',
  'graduated',
];

const ELIGIBLE_ACTIVE_ENROLLMENT_STATUSES = new Set([
  'enrolled',
  'approved',
  'active',
]);

const ELIGIBLE_HISTORICAL_ENROLLMENT_STATUSES = new Set([
  'enrolled',
  'approved',
  'active',
  'graduated',
  'completed',
]);

const INELIGIBLE_ENROLLMENT_STATUSES = new Set([
  'pending',
  'dropped',
  'transferred',
  'transferred out',
  'withdrawn',
  'inactive',
  'archived',
  'cancelled',
  'canceled',
]);

const BASIC_STUDENT_COLUMNS =
  'student_record_id, student_id, lrn_id, first_name, middle_name, last_name, grade_level, section_name, status, is_archived';

const FULL_CLASSLIST_STUDENT_COLUMNS =
  'student_record_id, student_id, lrn_id, first_name, middle_name, last_name, grade_level, section_name, gender, age, birthdate, email, contact_number, guardian_name, guardian_contact, status, is_archived, photo_url';

/**
 * Confirmed Q9-B (TF-RC2): Bare boolean `coverage_authorized === true` NEVER grants
 * school-wide access to all sections, subjects, students, grades, attendance, or schedules.
 * Because the current student-mis production schema has no authoritative scoped substitute
 * assignment table/relationship, elevated school-wide teacher access is disabled (fail closed).
 */
export function hasElevatedTeacherAccess(profile) {
  void profile;
  return false;
}

/** Backward-compatible alias for explicit elevated teacher access (disabled under Q9-B). */
export function isLeadershipProfile(profile) {
  return hasElevatedTeacherAccess(profile);
}

const ELIGIBLE_FACULTY_EMPLOYMENT_STATUSES = new Set(['active', 'part-time']);

/** Normalize faculty employment_status per Q7-B (trim, lowercase, collapse whitespace). */
export function normalizeFacultyEmploymentStatus(status) {
  if (status === null || status === undefined) return '';
  return String(status).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Confirmed Q7-B academic employment eligibility:
 * - Eligible ONLY when `is_archived` is not true AND normalized `employment_status`
 *   is `'active'` or `'part-time'`.
 * - Ineligible (fail closed): `'on leave'`, `'inactive'`, `'archived'`, `'resigned'`,
 *   `'terminated'`, `'retired'`, `'transferred'`, NULL, blank, or unknown values.
 */
export function isFacultyEmploymentEligible(profile) {
  if (!profile || typeof profile !== 'object') return false;
  if (profile.is_archived === true) return false;
  const norm = normalizeFacultyEmploymentStatus(profile.employment_status);
  return ELIGIBLE_FACULTY_EMPLOYMENT_STATUSES.has(norm);
}

function normalizeRecordId(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  const str = String(value).trim();
  if (!str) return '';
  return /^\d+$/.test(str) ? str : '';
}

function normalizeEmailValue(value) {
  const str = String(value || '').trim().toLowerCase();
  if (!str || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) return '';
  return str;
}

function normalizeFacultyCodeValue(value) {
  const str = String(value || '').trim().toLowerCase();
  if (!str) return '';
  return str;
}

function normalizeEnrollmentStatus(status) {
  if (status === null || status === undefined) return '';
  return String(status)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Explicit allowlist for documented enrollment lifecycle statuses.
 * - Normalizes case and repeated whitespace.
 * - Fails closed for missing, blank, pending, terminated, or unrecognized statuses.
 * - Permits `Graduated` / `Completed` ONLY when viewing a historical school year.
 */
export function isEnrollmentStatusEligible(status, { isHistoricalYear = false } = {}) {
  const norm = normalizeEnrollmentStatus(status);
  if (!norm) return false;
  if (INELIGIBLE_ENROLLMENT_STATUSES.has(norm)) return false;
  return isHistoricalYear
    ? ELIGIBLE_HISTORICAL_ENROLLMENT_STATUSES.has(norm)
    : ELIGIBLE_ACTIVE_ENROLLMENT_STATUSES.has(norm);
}

/**
 * Canonical authoritative teacher identity key derived exclusively from trusted
 * faculty identifier namespaces (`faculty_record_id`, `faculty_id`, `email`).
 * Never uses display names or empty fields.
 */
export function getTeacherIdentityKey(profile) {
  if (!profile || typeof profile !== 'object') return '';
  const recId = normalizeRecordId(profile.faculty_record_id);
  const facCode = normalizeFacultyCodeValue(profile.faculty_id);
  const email = normalizeEmailValue(profile.email);
  if (!recId && !facCode && !email) return '';
  return `rec:${recId}|code:${facCode}|email:${email}`;
}

/** True when the profile contains at least one authoritative faculty identifier. */
export function hasValidTeacherIdentity(profile) {
  return Boolean(getTeacherIdentityKey(profile));
}

/** Normalize selected school-year metadata and determine whether it is resolved. */
export function resolveSchoolYearIdentity(currentSy) {
  if (!currentSy || typeof currentSy !== 'object') {
    return { valid: false, id: '', yearLabel: '', startDate: '', endDate: '', isActive: false };
  }
  const id =
    currentSy.id !== null && currentSy.id !== undefined
      ? String(currentSy.id).trim()
      : '';
  const yearLabel =
    currentSy.year_label !== null && currentSy.year_label !== undefined
      ? String(currentSy.year_label).trim()
      : '';
  const startDate = currentSy.start_date ? String(currentSy.start_date).trim() : '';
  const endDate = currentSy.end_date ? String(currentSy.end_date).trim() : '';
  return {
    valid: Boolean(id || yearLabel),
    id,
    yearLabel,
    startDate,
    endDate,
    isActive: Boolean(currentSy.is_active),
  };
}

/**
 * Strict school-year matcher:
 * - When a record has a non-null `school_year_id`, it MUST match `currentSy.id`.
 *   A matching text `school_year` label can NEVER override a conflicting non-null ID.
 * - When `school_year_id` is absent, falls back to exact trimmed `school_year` label.
 * - Records missing both ID and label are rejected (never auto-included in every year),
 *   except when `allowDateRangeFallback` is enabled and `row.date` lies within
 *   `[currentSy.start_date, currentSy.end_date]`.
 */
export function recordMatchesSchoolYear(row, currentSy, { allowDateRangeFallback = false } = {}) {
  if (!row || typeof row !== 'object') return false;
  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.valid) return false;

  const rowSyId =
    row.school_year_id !== null && row.school_year_id !== undefined
      ? String(row.school_year_id).trim()
      : '';
  const rowSyLabel =
    row.school_year !== null && row.school_year !== undefined
      ? String(row.school_year).trim()
      : '';

  if (rowSyId) {
    if (sy.id) return rowSyId === sy.id;
    if (rowSyLabel && sy.yearLabel) return rowSyLabel === sy.yearLabel;
    return false;
  }

  if (rowSyLabel) {
    return Boolean(sy.yearLabel) && rowSyLabel === sy.yearLabel;
  }

  if (allowDateRangeFallback && row.date && sy.startDate && sy.endDate) {
    const rowDate = String(row.date).slice(0, 10);
    return rowDate >= sy.startDate.slice(0, 10) && rowDate <= sy.endDate.slice(0, 10);
  }

  return false;
}

/** Escape and double-quote a literal value for safe use inside PostgREST `.or()` filter syntax. */
export function quotePostgrestFilterValue(value) {
  const escaped = String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/** Attach a server-side PostgREST filter matching canonical school_year_id (or null-ID + exact label). */
export function applySchoolYearFilter(query, currentSy) {
  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.valid || !query) return query;
  if (sy.id && sy.yearLabel && typeof query.or === 'function') {
    const safeId = quotePostgrestFilterValue(sy.id);
    const safeLabel = quotePostgrestFilterValue(sy.yearLabel);
    return query.or(
      `school_year_id.eq.${safeId},and(school_year_id.is.null,school_year.eq.${safeLabel})`
    );
  }
  if (sy.id && typeof query.eq === 'function') {
    return query.eq('school_year_id', sy.id);
  }
  if (sy.yearLabel && typeof query.eq === 'function') {
    return query.eq('school_year', sy.yearLabel);
  }
  return query;
}

/** Split an array into deterministic chunks for safe `.in(...)` queries. */
export function chunkArray(items = [], size = ID_CHUNK_SIZE) {
  const list = Array.from(items || []);
  if (list.length === 0) return [];
  const chunkLen = Math.max(1, Number(size) || ID_CHUNK_SIZE);
  const chunks = [];
  for (let i = 0; i < list.length; i += chunkLen) {
    chunks.push(list.slice(i, i + chunkLen));
  }
  return chunks;
}

/**
 * Fetch all pages from a deterministically ordered PostgREST query using `.range()`.
 * Fails closed on any page error so partial/truncated datasets are never treated as complete.
 */
export async function fetchAllPaginated(
  buildQuery,
  { pageSize = DEFAULT_PAGE_SIZE, maxPages = 50 } = {}
) {
  const allRows = [];
  const limit = Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE);
  for (let page = 0; page < maxPages; page++) {
    let q = buildQuery();
    const supportsRange = typeof q?.range === 'function';
    if (supportsRange) {
      const from = page * limit;
      q = q.range(from, from + limit - 1);
    }
    const res = await q;
    if (res?.error) {
      return { data: null, error: res.error, truncated: false };
    }
    const batch = Array.isArray(res?.data) ? res.data : [];
    allRows.push(...batch);
    if (!supportsRange || batch.length < limit) {
      return { data: allRows, error: null, truncated: false };
    }
  }
  return { data: allRows, error: null, truncated: true };
}

/** Monotonic request tracker used by Teacher pages to discard stale async responses. */
export function createLatestRequestTracker() {
  let token = 0;
  return {
    next() {
      token += 1;
      return token;
    },
    isCurrent(candidate) {
      return candidate === token;
    },
    invalidate() {
      token += 1;
    },
  };
}

/** Build a canonical lowercase grade::section key for deduplication and fallback matching. */
export function makeSectionKey(gradeLevel, sectionName) {
  const gl = Number(gradeLevel || 0);
  const clean = sectionName ? cleanSectionName(sectionName, gl).toLowerCase().trim() : '';
  if (!gl || !clean) return '';
  return `${gl}::${clean}`;
}

/** True if schedule row belongs to the selected/active school year. */
export function scheduleMatchesSy(scheduleRow, currentSy) {
  return recordMatchesSchoolYear(scheduleRow, currentSy);
}

/**
 * Authoritative schedule-to-teacher matcher (strict namespace & contradiction checks).
 * - Compares `schedules.faculty_record_id` and `schedules.faculty_id` strictly against
 *   `profile.faculty_record_id` (both are BIGINT FKs to `faculty(faculty_record_id)` in schema).
 *   Never compares DB record IDs against `profile.faculty_id` code strings.
 * - Uses `schedules.teacher` email or explicit `FAC-...` faculty code ONLY when consistent
 *   with `profile` and no conflicting stable identifier exists.
 * - Rejects any contradictory authoritative identifier evidence immediately.
 * - NEVER authorizes by display name (`teacher_name` or plain name in `teacher`) or empty fields.
 */
export function scheduleMatchesTeacherProfile(scheduleRow, profile) {
  if (!scheduleRow || !profile || typeof scheduleRow !== 'object' || typeof profile !== 'object') {
    return false;
  }

  const profRecId = normalizeRecordId(profile.faculty_record_id);
  const profFacCode = normalizeFacultyCodeValue(profile.faculty_id);
  const profEmail = normalizeEmailValue(profile.email);
  if (!profRecId && !profFacCode && !profEmail) return false;

  const rowHasRecIdRaw =
    scheduleRow.faculty_record_id !== null &&
    scheduleRow.faculty_record_id !== undefined &&
    String(scheduleRow.faculty_record_id).trim() !== '';
  const rowRecId = normalizeRecordId(scheduleRow.faculty_record_id);
  if (rowHasRecIdRaw && !rowRecId) return false;

  const rowHasFacIdRaw =
    scheduleRow.faculty_id !== null &&
    scheduleRow.faculty_id !== undefined &&
    String(scheduleRow.faculty_id).trim() !== '';
  const rowFacId = normalizeRecordId(scheduleRow.faculty_id);
  if (rowHasFacIdRaw && !rowFacId) return false;

  // Contradictory DB record IDs on the same schedule row -> fail closed
  if (rowRecId && rowFacId && rowRecId !== rowFacId) return false;

  const rowTeacherRaw = String(scheduleRow.teacher || '').trim().toLowerCase();
  const rowTeacherEmail = normalizeEmailValue(rowTeacherRaw);
  const rowTeacherFacCode =
    !rowTeacherEmail && /^fac-[a-z0-9-]+$/i.test(rowTeacherRaw) ? rowTeacherRaw : '';

  // Reject any contradictory authoritative identifier against the current teacher profile
  if (rowRecId && (!profRecId || rowRecId !== profRecId)) return false;
  if (rowFacId && (!profRecId || rowFacId !== profRecId)) return false;
  if (rowTeacherEmail && (!profEmail || rowTeacherEmail !== profEmail)) return false;
  if (rowTeacherFacCode && (!profFacCode || rowTeacherFacCode !== profFacCode)) return false;

  // Require at least one positive authoritative identifier match (strict precedence)
  if (rowRecId) return rowRecId === profRecId;
  if (rowFacId) return rowFacId === profRecId;
  if (rowTeacherEmail) return rowTeacherEmail === profEmail;
  if (rowTeacherFacCode) return rowTeacherFacCode === profFacCode;

  // Display-name-only or empty-identifier schedule rows never grant authorization
  return false;
}

/** True if a faculty member has an advisory section or teaching schedule in a school year. */
export function isFacultyAssignedInSy(fac, sySchedules = [], sySections = []) {
  if (!fac) return false;
  const matchesSection = (sySections ?? []).some(sec => sectionMatchesAdviserProfile(sec, fac));
  if (matchesSection) return true;
  return (sySchedules ?? []).some(s => scheduleMatchesTeacherProfile(s, fac));
}

/**
 * Resolve teacher page readiness context before issuing any protected queries.
 * Explicitly distinguishes loading from unavailable client, missing teacher identity,
 * invalid/unresolved school year, and school-year load failure — never stalling on spinners.
 */
export function resolveTeacherPageContext({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  academicInfoLoading = false,
  academicInfoError = '',
  hasActiveSchoolYear = true,
} = {}) {
  if (!supabase) {
    return {
      ok: false,
      status: 'unavailable_client',
      message: 'Database connection is unavailable. Contact an administrator.',
      teacherIdentityKey: '',
      sy: resolveSchoolYearIdentity(null),
      contextKey: '',
    };
  }

  const teacherIdentityKey = getTeacherIdentityKey(profile);
  if (!teacherIdentityKey) {
    return {
      ok: false,
      writable: false,
      status: 'missing_identity',
      message: 'Unable to verify your teacher account identity. Sign in again or contact an administrator.',
      teacherIdentityKey: '',
      sy: resolveSchoolYearIdentity(currentSy),
      contextKey: '',
    };
  }

  if (!isFacultyEmploymentEligible(profile)) {
    return {
      ok: false,
      writable: false,
      status: 'ineligible_faculty',
      message: 'Your faculty account is not currently eligible for academic access. Contact an administrator.',
      teacherIdentityKey,
      sy: resolveSchoolYearIdentity(currentSy),
      contextKey: '',
    };
  }

  const sy = resolveSchoolYearIdentity(currentSy);
  // Genuinely loading: no year yet, OR a retry is in flight after an earlier failure
  // (the unverified retained year must not become usable while the retry is pending).
  if (academicInfoLoading && (!currentSy || academicInfoError)) {
    return {
      ok: false,
      writable: false,
      status: 'loading',
      message: '',
      teacherIdentityKey,
      sy,
      contextKey: '',
    };
  }

  // An unresolved academic loading error means the school-year / quarter state is UNVERIFIED.
  // Never produce a (writable or readable) ready context from a retained stale year.
  if (academicInfoError) {
    return {
      ok: false,
      writable: false,
      status: 'school_year_error',
      message: 'Unable to load school year configuration. Refresh the page or contact an administrator.',
      teacherIdentityKey,
      sy,
      contextKey: '',
    };
  }

  if (!sy.id) {
    return {
      ok: false,
      writable: false,
      status: 'invalid_school_year',
      message: 'No valid school year is configured or selected. Contact an administrator.',
      teacherIdentityKey,
      sy,
      contextKey: '',
    };
  }

  const contextKey = `${teacherIdentityKey}|${sy.id}|${isHistoricalYear ? '1' : '0'}`;
  // T2.3.2: While academic state is actively refreshing with a retained year (no error),
  // keep retained information readable (ok: true) but strictly read-only (writable: false).
  if (academicInfoLoading) {
    return {
      ok: true,
      writable: false,
      status: 'refreshing_readonly',
      message: '',
      teacherIdentityKey,
      sy,
      contextKey,
    };
  }
  const yearIsActive = currentSy?.is_active === true;
  if (hasActiveSchoolYear === false) {
    // School-year rows exist but none is active: the selected year is only a read-only fallback.
    return { ok: true, writable: false, status: 'no_active_year', message: '', teacherIdentityKey, sy, contextKey };
  }
  if (isHistoricalYear || !yearIsActive) {
    return { ok: true, writable: false, status: 'historical_readonly', message: '', teacherIdentityKey, sy, contextKey };
  }
  return { ok: true, writable: true, status: 'ready', message: '', teacherIdentityKey, sy, contextKey };
}

/**
 * Compare `sections.adviser_id` (BIGINT FK to `faculty.faculty_record_id`) strictly
 * within the database record-ID namespace. Never cross-matches against `profile.faculty_id`
 * codes, emails, or display names.
 */
export function sectionMatchesAdviserProfile(sec, profile) {
  if (!sec || !profile) return false;
  const advRecId = normalizeRecordId(sec.adviser_id);
  const profRecId = normalizeRecordId(profile.faculty_record_id);
  if (!advRecId || !profRecId) return false;
  return advRecId === profRecId;
}

/** Return sections in `sySections` where `sections.adviser_id` strictly matches `profile.faculty_record_id`. */
export function getAdvisedSectionsForProfile(sySections = [], profile = null) {
  if (!profile) return [];
  return (sySections ?? []).filter(sec => sectionMatchesAdviserProfile(sec, profile));
}

function isMissingColumnError(err) {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '');
  return code === '42703' || /column .* does not exist|could not find .* column|schema cache/i.test(msg);
}

/**
 * True ONLY when a database error indicates a missing column AND explicitly identifies
 * at least one of the expected `columnNames` (preventing unrelated column errors from
 * triggering broader school-year or authorization compatibility fallbacks).
 */
export function isSpecificMissingColumnError(err, columnNames = []) {
  if (!isMissingColumnError(err)) return false;
  const msg = String(err?.message || '');
  if (!msg) return false;
  const list = Array.isArray(columnNames) ? columnNames : [columnNames];
  return list.some(col => {
    const clean = String(col || '').trim();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`, 'i').test(msg);
  });
}

/**
 * Build server-side PostgREST `.or()` filter expressions scoping `schedules` strictly
 * to the authenticated teacher's authoritative identifiers (`faculty_record_id`,
 * `faculty_id` numeric FK, and legacy `teacher` email / `FAC-...` code ONLY when
 * numeric FK columns are NULL). Never matches display names and never fails open.
 */
export function buildTeacherScheduleFilterClauses(
  profile,
  { includeFacultyRecordId = true, includeFacultyId = true, includeTeacher = true } = {}
) {
  if (!profile || typeof profile !== 'object') return [];
  const clauses = [];
  const profRecId = normalizeRecordId(profile.faculty_record_id);

  // Contradiction-safe numeric identifier filters (T2.3.1): a populated identifier that does
  // not match the teacher can never be rescued by the other column matching.
  //   both populated & matching  -> and(rec=X, fac=X)
  //   rec matches, fac NULL      -> and(rec=X, fac IS NULL)
  //   fac matches, rec NULL      -> and(fac=X, rec IS NULL)
  // Rows where BOTH are populated but contradictory are therefore excluded server-side.
  if (profRecId && (includeFacultyRecordId || includeFacultyId)) {
    const v = quotePostgrestFilterValue(profRecId);
    if (includeFacultyRecordId && includeFacultyId) {
      clauses.push(`and(faculty_record_id.eq.${v},faculty_id.eq.${v})`);
      clauses.push(`and(faculty_record_id.eq.${v},faculty_id.is.null)`);
      clauses.push(`and(faculty_id.eq.${v},faculty_record_id.is.null)`);
    } else if (includeFacultyRecordId) {
      clauses.push(`faculty_record_id.eq.${v}`);
    } else {
      clauses.push(`faculty_id.eq.${v}`);
    }
  }

  if (includeTeacher) {
    const nullGuards = [];
    if (includeFacultyRecordId) nullGuards.push('faculty_record_id.is.null');
    if (includeFacultyId) nullGuards.push('faculty_id.is.null');

    const legacyValues = new Set();
    const rawEmail = typeof profile.email === 'string' ? profile.email.trim() : '';
    const normEmail = normalizeEmailValue(rawEmail);
    if (normEmail) {
      legacyValues.add(normEmail);
      if (rawEmail) legacyValues.add(rawEmail);
    }

    const rawFacCode = typeof profile.faculty_id === 'string' ? profile.faculty_id.trim() : '';
    if (rawFacCode && /^fac-[a-z0-9-]+$/i.test(rawFacCode)) {
      legacyValues.add(rawFacCode);
      legacyValues.add(rawFacCode.toLowerCase());
      legacyValues.add(rawFacCode.toUpperCase());
    }

    for (const val of legacyValues) {
      const eqExpr = `teacher.eq.${quotePostgrestFilterValue(val)}`;
      clauses.push(nullGuards.length > 0 ? `and(${nullGuards.join(',')},${eqExpr})` : eqExpr);
    }
  }

  return clauses;
}

/**
 * Fetch schedules assigned to the logged-in teacher for the selected school year.
 * Strictly fails closed when identity or school year is missing; applies BOTH
 * school-year AND teacher-identity filters server-side (including targeted legacy
 * column fallbacks) so school-wide schedule lists are never downloaded to the UI.
 */
export async function fetchTeacherSchedules(
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  { pageSize = DEFAULT_PAGE_SIZE, throwOnError = false } = {}
) {
  void isHistoricalYear;
  if (!supabase || !hasValidTeacherIdentity(profile) || !isFacultyEmploymentEligible(profile)) return [];
  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.valid) return [];

  let useSyId = Boolean(sy.id);
  // T2.3.2: Separate DB column availability from profile identifier availability.
  // Assume both numeric FK columns exist until a specific missing-column error proves otherwise,
  // so legacy email/FAC-code queries ALWAYS require populated numeric FK columns to be NULL.
  let hasFacRecIdCol = true;
  let hasFacIdCol = true;
  let hasTeacherCol = true;

  let res = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const teacherClauses = buildTeacherScheduleFilterClauses(profile, {
      includeFacultyRecordId: hasFacRecIdCol,
      includeFacultyId: hasFacIdCol,
      includeTeacher: hasTeacherCol,
    });
    if (teacherClauses.length === 0) {
      const err = new Error('Unable to apply a valid teacher identity filter for schedules.');
      logDbError('teacherRoster.fetchTeacherSchedules(no-filter)', err);
      if (throwOnError) throw err;
      return [];
    }

    const syForAttempt = useSyId ? currentSy : { year_label: sy.yearLabel };
    if (!resolveSchoolYearIdentity(syForAttempt).valid) {
      const err = new Error('Unable to apply a valid school-year filter for schedules.');
      logDbError('teacherRoster.fetchTeacherSchedules(no-sy-filter)', err);
      if (throwOnError) throw err;
      return [];
    }

    const teacherOrExpr = teacherClauses.join(',');
    try {
      res = await fetchAllPaginated(
        () => {
          let q = supabase
            .from('schedules')
            .select('*')
            .order('day_of_week', { ascending: true })
            .order('time_start', { ascending: true })
            .order('schedule_id', { ascending: true });
          q = applySchoolYearFilter(q, syForAttempt);
          // Mandatory teacher filter: if it cannot be applied, FAIL CLOSED before any request is sent.
          if (typeof q?.or !== 'function') {
            throw new Error('Mandatory teacher identity filter is unsupported by the query builder; refusing broad schedule read.');
          }
          return q.or(teacherOrExpr);
        },
        { pageSize }
      );
    } catch (err) {
      logDbError('teacherRoster.fetchTeacherSchedules(filter-unavailable)', err);
      if (throwOnError) throw err;
      return [];
    }

    if (!res.error) break;

    // Targeted legacy schema fallbacks — ALWAYS preserve server-side teacher & school-year filters
    if (useSyId && sy.yearLabel && isSpecificMissingColumnError(res.error, ['school_year_id'])) {
      useSyId = false;
      continue;
    }
    if (hasFacRecIdCol && isSpecificMissingColumnError(res.error, ['faculty_record_id'])) {
      hasFacRecIdCol = false;
      continue;
    }
    if (hasFacIdCol && isSpecificMissingColumnError(res.error, ['faculty_id'])) {
      hasFacIdCol = false;
      continue;
    }
    if (hasTeacherCol && isSpecificMissingColumnError(res.error, ['teacher'])) {
      hasTeacherCol = false;
      continue;
    }
    break;
  }

  if (!res || res.error) {
    if (res?.error) logDbError('teacherRoster.fetchTeacherSchedules', res.error);
    if (throwOnError && res?.error) throw res.error;
    return [];
  }

  return (res.data ?? []).filter(
    s =>
      scheduleMatchesTeacherProfile(s, profile) &&
      recordMatchesSchoolYear(s, currentSy, { allowDateRangeFallback: false })
  );
}

/**
 * Filter and enrich a teacher's own schedule rows strictly against the resolved
 * school-year sections in `assignmentScope`.
 * - Rejects blank-section schedules, conflicting/unmatched `section_id`, grade
 *   mismatches, and ambiguous section-name matches (never expands grade-wide).
 * - Resolves ID-only schedules (`section_id` set, `section_name` blank) to their
 *   canonical section name and grade level from `assignmentScope.sectionById`.
 */
export function resolveAuthorizedSchedules({ teacherSchedules = [], assignmentScope = null } = {}) {
  if (!assignmentScope?.ok || assignmentScope.__scopeBrand !== SCOPE_BRAND) return [];
  const sySections = assignmentScope.sySections ?? [];
  const sectionById = assignmentScope.sectionById instanceof Map ? assignmentScope.sectionById : new Map();

  const sectionsByGradeAndName = new Map();
  for (const sec of sySections) {
    const key = makeSectionKey(sec.grade_level, sec.section_name);
    if (!key) continue;
    if (!sectionsByGradeAndName.has(key)) sectionsByGradeAndName.set(key, []);
    sectionsByGradeAndName.get(key).push(sec);
  }

  const resolved = [];
  for (const sch of teacherSchedules ?? []) {
    if (!sch || typeof sch !== 'object') continue;
    const schGrade = Number(sch.grade_level || 0);
    const schSecId =
      sch.section_id !== null && sch.section_id !== undefined
        ? String(sch.section_id).trim()
        : '';
    const schSecName = String(sch.section_name || '').trim();
    const schSubject = String(sch.subject || '').trim();
    if (!schSubject) continue;

    let matchedSec;
    if (schSecId) {
      const byId = sectionById.get(schSecId);
      if (!byId) continue;
      const secGrade = Number(byId.grade_level || 0);
      if (!secGrade || (schGrade && secGrade !== schGrade)) continue;
      matchedSec = byId;
    } else if (schSecName && schGrade) {
      const key = makeSectionKey(schGrade, schSecName);
      const candidates = sectionsByGradeAndName.get(key) || [];
      if (candidates.length !== 1) continue;
      matchedSec = candidates[0];
    } else {
      // Blank section -> never authorize or display as a valid teaching schedule
      continue;
    }

    const resolvedGrade = Number(matchedSec.grade_level || schGrade || 0);
    const resolvedSectionName = cleanSectionName(matchedSec.section_name, resolvedGrade);
    const resolvedSectionId =
      matchedSec.id !== null && matchedSec.id !== undefined ? String(matchedSec.id).trim() : '';
    if (!resolvedGrade || !resolvedSectionId || !resolvedSectionName) continue;

    resolved.push({
      ...sch,
      grade_level: resolvedGrade,
      section_id: resolvedSectionId,
      section_name: resolvedSectionName,
      resolvedSectionId,
      resolvedSectionName,
      resolvedGradeLevel: resolvedGrade,
    });
  }

  return resolved;
}

/**
 * Fetch sections for the selected school year (optionally filtered by grade level).
 * Includes inactive/archived sections when `isHistoricalYear` is true so historical
 * assignments remain intact. Fails closed when school year is unresolved.
 */
export async function fetchSySections(
  supabase,
  currentSy,
  gradeFilter = '',
  { isHistoricalYear = false, pageSize = DEFAULT_PAGE_SIZE, throwOnError = false } = {}
) {
  if (!supabase) return [];
  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id) return [];

  const buildQuery = () => {
    let secQuery = supabase
      .from('sections')
      .select('id, section_name, grade_level, adviser_id, status, school_year_id')
      .eq('school_year_id', sy.id)
      .order('grade_level', { ascending: true })
      .order('section_name', { ascending: true })
      .order('id', { ascending: true });

    if (!isHistoricalYear) {
      secQuery = secQuery.eq('status', 'Active');
    }
    if (gradeFilter) {
      secQuery = secQuery.eq('grade_level', Number(gradeFilter));
    }
    return secQuery;
  };

  let res = await fetchAllPaginated(buildQuery, { pageSize });

  // Targeted compatibility fallback ONLY if a legacy DB schema explicitly lacks `status` on `sections`
  if (res.error && isSpecificMissingColumnError(res.error, ['status'])) {
    res = await fetchAllPaginated(() => {
      let q = supabase
        .from('sections')
        .select('id, section_name, grade_level, adviser_id, school_year_id')
        .eq('school_year_id', sy.id)
        .order('grade_level', { ascending: true })
        .order('section_name', { ascending: true });
      if (gradeFilter) {
        q = q.eq('grade_level', Number(gradeFilter));
      }
      return q;
    }, { pageSize });
  }

  if (res.error) {
    logDbError('teacherRoster.fetchSySections', res.error);
    if (throwOnError) throw res.error;
    return [];
  }

  const seen = new Set();
  return (res.data ?? []).filter(sec => {
    if (sec.school_year_id && String(sec.school_year_id).trim() !== sy.id) {
      return false;
    }
    const clean = cleanSectionName(sec.section_name, sec.grade_level).toLowerCase().trim();
    const key = sec.id ? `id::${String(sec.id)}` : `${sec.grade_level}::${clean}`;
    if (!clean || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildEmptyScope({
  ok = true,
  error = null,
  profile = null,
  currentSy = null,
  isHistoricalYear = false,
  isElevated = false,
} = {}) {
  return {
    __scopeBrand: SCOPE_BRAND,
    ok,
    error,
    teacherIdentityKey: getTeacherIdentityKey(profile),
    schoolYear: resolveSchoolYearIdentity(currentSy),
    isHistoricalYear: Boolean(isHistoricalYear),
    isElevated: Boolean(isElevated),
    hasAnyAssignment: Boolean(isElevated),
    sySections: [],
    teacherSchedules: [],
    taughtAssignments: [],
    incompleteSchedules: [],
    advisorySections: [],
    advisorySectionIds: new Set(),
    advisorySectionKeys: new Set(),
    authorizedSections: [],
    authorizedSectionIds: [],
    authorizedSectionIdSet: new Set(),
    authorizedSectionKeySet: new Set(),
    authorizedGradeLevels: [],
    sectionById: new Map(),
  };
}

/**
 * Pure assignment scope builder from already-fetched S.Y. sections and teacher schedules.
 * - Preserves exact (school_year, section_id, subject) tuples with zero Cartesian product.
 * - Strictly rejects blank-section schedules (never expands grade-wide).
 * - Conflicting `section_id` never falls back to matching `section_name`.
 * - Legacy section-name-only schedules resolve ONLY when (S.Y., grade, section_name) matches
 *   exactly one compatible section in `sySections`.
 */
export function buildTeacherAssignmentScope({
  profile,
  currentSy,
  isHistoricalYear = false,
  sySections = [],
  teacherSchedules = [],
} = {}) {
  if (!hasValidTeacherIdentity(profile)) {
    return buildEmptyScope({
      ok: false,
      error: 'Unable to verify teacher account identity.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }

  if (!isFacultyEmploymentEligible(profile)) {
    return buildEmptyScope({
      ok: false,
      error: 'Faculty account is not eligible for academic access.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }

  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id) {
    return buildEmptyScope({
      ok: false,
      error: 'Selected school year identity is unresolved.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }

  // Q9-B (TF-RC2): Bare coverage_authorized boolean never grants school-wide access.
  const isElevated = false;
  const validSections = (sySections ?? []).filter(sec => {
    if (!sec) return false;
    if (sec.school_year_id && String(sec.school_year_id).trim() !== sy.id) return false;
    return true;
  });
  const validSchedules = (teacherSchedules ?? []).filter(
    sch => scheduleMatchesTeacherProfile(sch, profile) && recordMatchesSchoolYear(sch, currentSy)
  );

  const sectionById = new Map();
  const sectionsByGradeAndName = new Map();
  for (const sec of validSections) {
    if (sec.id !== null && sec.id !== undefined && String(sec.id).trim() !== '') {
      sectionById.set(String(sec.id).trim(), sec);
    }
    const key = makeSectionKey(sec.grade_level, sec.section_name);
    if (key) {
      if (!sectionsByGradeAndName.has(key)) sectionsByGradeAndName.set(key, []);
      sectionsByGradeAndName.get(key).push(sec);
    }
  }

  // 1. Resolve Advisory Sections strictly by `sections.adviser_id === faculty_record_id`
  const advisorySections = [];
  const advisorySectionIds = new Set();
  const advisorySectionKeys = new Set();

  const directAdvisory = validSections.filter(sec => sectionMatchesAdviserProfile(sec, profile));
  for (const sec of directAdvisory) {
    advisorySections.push(sec);
    if (sec.id != null) advisorySectionIds.add(String(sec.id).trim());
    const key = makeSectionKey(sec.grade_level, sec.section_name);
    if (key) advisorySectionKeys.add(key);
  }

  // 2. Resolve Taught (Section, Subject) Tuples — strictly section-bound, NO grade-wide wildcard
  const taughtAssignments = [];
  const incompleteSchedules = [];
  const authorizedSectionMap = new Map();

  const registerAuthorizedSection = sec => {
    if (!sec || sec.id === null || sec.id === undefined || String(sec.id).trim() === '') return;
    const gl = Number(sec.grade_level || 0);
    const displayName = cleanSectionName(sec.section_name, gl);
    const key = makeSectionKey(gl, displayName);
    const mapKey = `id::${String(sec.id).trim()}`;
    if (authorizedSectionMap.has(mapKey)) return;
    authorizedSectionMap.set(mapKey, {
      ...sec,
      grade_level: gl,
      section_name: displayName || sec.section_name,
      section_key: key,
    });
  };

  const addTaughtTuple = ({ scheduleId, sectionId, gradeLevel, sectionName, subject }) => {
    const gl = Number(gradeLevel || 0);
    const cleanSec = sectionName ? cleanSectionName(sectionName, gl) : '';
    const sectionKey = makeSectionKey(gl, cleanSec);
    const cleanSubj = String(subject || '').trim();
    const subjectNorm = cleanSubj.toLowerCase();
    const secIdStr =
      sectionId !== null && sectionId !== undefined && String(sectionId).trim() !== ''
        ? String(sectionId).trim()
        : '';
    if (!secIdStr || !cleanSubj) return;

    taughtAssignments.push({
      scheduleId: scheduleId ?? null,
      sectionId: secIdStr,
      sectionKey,
      gradeLevel: gl,
      sectionName: cleanSec,
      subject: cleanSubj,
      subjectNorm,
    });
  };

  for (const sch of validSchedules) {
    const schGrade = Number(sch.grade_level || 0);
    const schSecId =
      sch.section_id !== null && sch.section_id !== undefined
        ? String(sch.section_id).trim()
        : '';
    const schSecName = String(sch.section_name || '').trim();
    const schSubject = String(sch.subject || '').trim();

    if (schSecId) {
      // Preferred path: bind strictly by stable section_id within the selected S.Y.
      // A conflicting or cross-year section_id NEVER falls back to section_name or grade-wide.
      const matched = sectionById.get(schSecId);
      if (!matched) {
        incompleteSchedules.push({
          scheduleId: sch.schedule_id ?? null,
          gradeLevel: schGrade || null,
          subject: schSubject,
          reason: 'unmatched_section_id',
        });
        continue;
      }
      const gl = Number(matched.grade_level || schGrade || 0);
      if (!gl || (schGrade && gl !== schGrade)) {
        incompleteSchedules.push({
          scheduleId: sch.schedule_id ?? null,
          gradeLevel: schGrade || null,
          subject: schSubject,
          reason: 'grade_section_mismatch',
        });
        continue;
      }
      registerAuthorizedSection(matched);
      addTaughtTuple({
        scheduleId: sch.schedule_id,
        sectionId: matched.id,
        gradeLevel: gl,
        sectionName: matched.section_name,
        subject: schSubject,
      });
    } else if (schSecName) {
      // Legacy section-name-only schedule: resolve ONLY when (S.Y., grade, name) yields exactly 1 section
      if (!schGrade) {
        incompleteSchedules.push({
          scheduleId: sch.schedule_id ?? null,
          gradeLevel: null,
          subject: schSubject,
          reason: 'missing_grade_level',
        });
        continue;
      }
      const key = makeSectionKey(schGrade, schSecName);
      const candidates = sectionsByGradeAndName.get(key) || [];
      if (candidates.length === 1) {
        const matched = candidates[0];
        registerAuthorizedSection(matched);
        addTaughtTuple({
          scheduleId: sch.schedule_id,
          sectionId: matched.id,
          gradeLevel: matched.grade_level,
          sectionName: matched.section_name,
          subject: schSubject,
        });
      } else {
        // 0 compatible sections OR multiple ambiguous sections -> fail closed
        incompleteSchedules.push({
          scheduleId: sch.schedule_id ?? null,
          gradeLevel: schGrade,
          subject: schSubject,
          reason: candidates.length > 1 ? 'ambiguous_section_name' : 'unknown_section_name',
        });
      }
    } else {
      // Blank section_id AND blank section_name: NEVER expand grade-wide (fail closed)
      incompleteSchedules.push({
        scheduleId: sch.schedule_id ?? null,
        gradeLevel: schGrade || null,
        subject: schSubject,
        reason: 'missing_section',
      });
    }
  }

  for (const sec of advisorySections) {
    registerAuthorizedSection(sec);
  }

  // Q9-B (TF-RC2): Never register all school sections from bare coverage_authorized boolean.

  const authorizedSections = Array.from(authorizedSectionMap.values()).sort((a, b) => {
    const gDiff = (Number(a.grade_level) || 0) - (Number(b.grade_level) || 0);
    if (gDiff !== 0) return gDiff;
    return cleanSectionName(a.section_name, a.grade_level).localeCompare(
      cleanSectionName(b.section_name, b.grade_level)
    );
  });

  const authorizedSectionIds = [];
  const authorizedSectionIdSet = new Set();
  const authorizedSectionKeySet = new Set();
  const gradeLevelSet = new Set();

  for (const sec of authorizedSections) {
    const gl = Number(sec.grade_level || 0);
    if (gl >= 1 && gl <= 12) gradeLevelSet.add(gl);
    if (sec.section_key) authorizedSectionKeySet.add(sec.section_key);
    if (sec.id != null && String(sec.id).trim() !== '') {
      const idStr = String(sec.id).trim();
      if (!authorizedSectionIdSet.has(idStr)) {
        authorizedSectionIdSet.add(idStr);
        authorizedSectionIds.push(idStr);
      }
    }
  }

  const authorizedGradeLevels = Array.from(gradeLevelSet).sort((a, b) => a - b);
  const hasAnyAssignment = isElevated || authorizedSectionIds.length > 0;

  return {
    __scopeBrand: SCOPE_BRAND,
    ok: true,
    error: null,
    teacherIdentityKey: getTeacherIdentityKey(profile),
    schoolYear: sy,
    isHistoricalYear: Boolean(isHistoricalYear),
    isElevated,
    hasAnyAssignment,
    sySections: validSections,
    teacherSchedules: validSchedules,
    taughtAssignments,
    incompleteSchedules,
    advisorySections,
    advisorySectionIds,
    advisorySectionKeys,
    authorizedSections,
    authorizedSectionIds,
    authorizedSectionIdSet,
    authorizedSectionKeySet,
    authorizedGradeLevels,
    sectionById,
  };
}

/**
 * Resolve the teacher's authoritative assignment scope for the selected school year.
 * Fails closed on missing identity, missing school year ID, or database query error.
 */
export async function resolveTeacherAssignmentScope({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  if (!supabase || !hasValidTeacherIdentity(profile)) {
    return buildEmptyScope({
      ok: false,
      error: 'Unable to verify teacher account identity.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }

  if (!isFacultyEmploymentEligible(profile)) {
    return buildEmptyScope({
      ok: false,
      error: 'Faculty account is not eligible for academic access.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }

  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id) {
    return buildEmptyScope({
      ok: false,
      error: 'Selected school year identity is unresolved.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }

  try {
    const [sySections, teacherSchedules] = await Promise.all([
      fetchSySections(supabase, currentSy, '', {
        isHistoricalYear,
        pageSize,
        throwOnError: true,
      }),
      fetchTeacherSchedules(supabase, profile, currentSy, isHistoricalYear, {
        pageSize,
        throwOnError: true,
      }),
    ]);

    return buildTeacherAssignmentScope({
      profile,
      currentSy,
      isHistoricalYear,
      sySections,
      teacherSchedules,
    });
  } catch (err) {
    logDbError('teacherRoster.resolveTeacherAssignmentScope', err);
    return buildEmptyScope({
      ok: false,
      error: err?.message || 'Failed to load teacher class assignments for the selected school year.',
      profile,
      currentSy,
      isHistoricalYear,
    });
  }
}

/**
 * Shared mandatory authorization context validator enforced by every teacher-facing loader.
 * Rejects missing, malformed, stale, cross-teacher, cross-year, or elevation-spoofed scopes.
 */
export function validateTeacherAuthorizationContext({
  profile,
  currentSy,
  isHistoricalYear = false,
  assignmentScope,
} = {}) {
  const teacherIdentityKey = getTeacherIdentityKey(profile);
  if (!teacherIdentityKey) {
    return { ok: false, error: 'Current teacher identity is missing or invalid.' };
  }

  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id) {
    return { ok: false, error: 'Selected school year ID is missing or unresolved.' };
  }

  if (!assignmentScope || typeof assignmentScope !== 'object') {
    return { ok: false, error: 'Teacher assignment scope is required.' };
  }

  if (assignmentScope.ok !== true) {
    return {
      ok: false,
      error: assignmentScope.error || 'Teacher assignment scope failed validation.',
    };
  }

  if (
    assignmentScope.__scopeBrand !== SCOPE_BRAND ||
    !Array.isArray(assignmentScope.authorizedSections) ||
    !Array.isArray(assignmentScope.authorizedSectionIds) ||
    !(assignmentScope.authorizedSectionIdSet instanceof Set) ||
    !(assignmentScope.authorizedSectionKeySet instanceof Set) ||
    !Array.isArray(assignmentScope.advisorySections) ||
    !(assignmentScope.advisorySectionIds instanceof Set) ||
    !(assignmentScope.advisorySectionKeys instanceof Set) ||
    !Array.isArray(assignmentScope.taughtAssignments) ||
    !(assignmentScope.sectionById instanceof Map)
  ) {
    return { ok: false, error: 'Teacher assignment scope is malformed.' };
  }

  if (!assignmentScope.teacherIdentityKey || assignmentScope.teacherIdentityKey !== teacherIdentityKey) {
    return { ok: false, error: 'Assignment scope does not match the current teacher.' };
  }

  if (!assignmentScope.schoolYear?.id || assignmentScope.schoolYear.id !== sy.id) {
    return { ok: false, error: 'Assignment scope does not match the selected school year.' };
  }

  if (Boolean(assignmentScope.isHistoricalYear) !== Boolean(isHistoricalYear)) {
    return { ok: false, error: 'Assignment scope does not match the current historical-year state.' };
  }

  if (!isFacultyEmploymentEligible(profile)) {
    return { ok: false, error: 'Faculty account is not eligible for academic access.' };
  }

  // Q9-B (TF-RC2): Never allow blanket elevated access via boolean coverage_authorized
  const profileIsElevated = hasElevatedTeacherAccess(profile);
  if (Boolean(assignmentScope.isElevated) || profileIsElevated) {
    return { ok: false, error: 'Blanket elevated teacher coverage is not permitted.' };
  }

  const hasAnyAssignment = profileIsElevated || assignmentScope.authorizedSectionIds.length > 0;
  return {
    ok: true,
    error: null,
    teacherIdentityKey,
    sy,
    isElevated: profileIsElevated,
    hasAnyAssignment,
  };
}

/**
 * Bind a resolved roster of authorized students to its teacher identity and school-year context
 * so downstream loaders (grades, recorded subjects, attendance) can verify student membership.
 */
export function buildAuthorizedRosterContext({
  profile,
  currentSy,
  isHistoricalYear = false,
  assignmentScope,
  students = [],
} = {}) {
  const auth = validateTeacherAuthorizationContext({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope,
  });
  if (!auth.ok) return null;

  const studentById = new Map();
  for (const s of students ?? []) {
    if (!s || s.student_record_id == null) continue;
    if (!isStudentInAssignmentScope(assignmentScope, s)) continue;
    studentById.set(String(s.student_record_id), s);
  }

  return {
    __rosterBrand: ROSTER_BRAND,
    teacherIdentityKey: auth.teacherIdentityKey,
    schoolYearId: auth.sy.id,
    isHistoricalYear: Boolean(isHistoricalYear),
    studentById,
  };
}

/**
 * Validate teacher scope + bound roster context + requested student IDs before any
 * grades, recorded-subjects, or attendance query executes.
 */
export function validateAuthorizedStudentSelection({
  profile,
  currentSy,
  isHistoricalYear = false,
  assignmentScope,
  rosterContext,
  studentIds = [],
} = {}) {
  const auth = validateTeacherAuthorizationContext({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope,
  });
  if (!auth.ok) {
    return { ok: false, error: auth.error, auth: null, students: [] };
  }

  if (
    !rosterContext ||
    typeof rosterContext !== 'object' ||
    rosterContext.__rosterBrand !== ROSTER_BRAND ||
    !(rosterContext.studentById instanceof Map)
  ) {
    return { ok: false, error: 'A bound authorized roster context is required.', auth, students: [] };
  }

  if (rosterContext.teacherIdentityKey !== auth.teacherIdentityKey) {
    return { ok: false, error: 'Roster context does not match the current teacher.', auth, students: [] };
  }
  if (rosterContext.schoolYearId !== auth.sy.id) {
    return { ok: false, error: 'Roster context does not match the selected school year.', auth, students: [] };
  }
  if (Boolean(rosterContext.isHistoricalYear) !== Boolean(isHistoricalYear)) {
    return { ok: false, error: 'Roster context does not match historical-year state.', auth, students: [] };
  }

  if (!auth.isElevated && !auth.hasAnyAssignment) {
    return { ok: true, error: null, auth, students: [] };
  }

  const seen = new Set();
  const validStudents = [];
  for (const rawId of studentIds ?? []) {
    if (rawId === null || rawId === undefined) continue;
    const key = String(rawId);
    if (seen.has(key)) continue;
    const resolved = rosterContext.studentById.get(key);
    if (!resolved) continue;
    if (!isStudentInAssignmentScope(assignmentScope, resolved)) continue;
    seen.add(key);
    validStudents.push(resolved);
  }

  return { ok: true, error: null, auth, students: validStudents };
}

function isStudentInAdvisorySection(assignmentScope, student) {
  if (!assignmentScope?.ok || !student) return false;
  const stuSecId =
    student.section_id !== null && student.section_id !== undefined
      ? String(student.section_id).trim()
      : '';
  if (stuSecId) {
    return assignmentScope.advisorySectionIds.has(stuSecId);
  }
  return false;
}

/** True when a resolved student record belongs to the teacher's authorized assignment scope. */
export function isStudentInAssignmentScope(assignmentScope, student) {
  if (!assignmentScope?.ok || assignmentScope.__scopeBrand !== SCOPE_BRAND || !student) return false;
  if (assignmentScope.isElevated) return true;
  if (!assignmentScope.hasAnyAssignment) return false;

  const stuSecId =
    student.section_id !== null && student.section_id !== undefined
      ? String(student.section_id).trim()
      : '';
  if (stuSecId) {
    return assignmentScope.authorizedSectionIdSet.has(stuSecId);
  }

  return false;
}

/** Check whether a teacher profile is the designated Class Adviser for a given (gradeLevel, sectionName, sectionId). */
export function isAdviserForClass(
  profile,
  sectionsList,
  gradeLevel,
  sectionName,
  sectionId = null
) {
  if (!profile || !gradeLevel) return false;
  const glNum = Number(gradeLevel);
  const secIdStr =
    sectionId !== null && sectionId !== undefined ? String(sectionId).trim() : '';
  const secNorm = sectionName ? cleanSectionName(sectionName, glNum).toLowerCase().trim() : '';

  let matchedSec = null;
  if (secIdStr) {
    matchedSec = (sectionsList ?? []).find(sec => String(sec.id ?? '').trim() === secIdStr) || null;
  }
  if (!matchedSec && secNorm) {
    const candidates = (sectionsList ?? []).filter(
      sec =>
        Number(sec.grade_level) === glNum &&
        cleanSectionName(sec.section_name, glNum).toLowerCase().trim() === secNorm
    );
    if (candidates.length === 1) {
      matchedSec = candidates[0];
    }
  }

  if (matchedSec) {
    if (matchedSec.adviser_id != null && String(matchedSec.adviser_id).trim() !== '') {
      return sectionMatchesAdviserProfile(matchedSec, profile);
    }
  }

  return false;
}

/** Check whether a schedule row covers a specific grade, section (preferring section_id), and optional subject. */
export function scheduleMatchesClassSubject(
  scheduleRow,
  gradeLevel,
  sectionName,
  subject = null,
  sectionId = null
) {
  if (!scheduleRow || !gradeLevel) return false;
  const gl = Number(gradeLevel);
  if (Number(scheduleRow.grade_level) !== gl) return false;
  if (subject) {
    const reqSubjNorm = String(subject).toLowerCase().trim();
    if (String(scheduleRow.subject || '').toLowerCase().trim() !== reqSubjNorm) return false;
  }

  const schSecId =
    scheduleRow.section_id !== null && scheduleRow.section_id !== undefined
      ? String(scheduleRow.section_id).trim()
      : '';
  const targetSecId =
    sectionId !== null && sectionId !== undefined ? String(sectionId).trim() : '';

  if (schSecId && targetSecId) {
    return schSecId === targetSecId;
  }
  // A blank section (neither section_id nor section_name) is NEVER an authorization wildcard
  const schSecNameTrim = String(scheduleRow.section_name || '').trim();
  if (!schSecId && !schSecNameTrim) return false;
  if (!schSecNameTrim) return false;

  const secClean = sectionName ? cleanSectionName(sectionName, gl).toLowerCase().trim() : '';
  if (!secClean) return false;
  return cleanSectionName(schSecNameTrim, gl).toLowerCase().trim() === secClean;
}

/**
 * Determine a teacher's grade access level for a student and subject:
 *   - 'edit'          : Teacher teaches this subject in this exact section (matching schedule under Q9-B).
 *   - 'view_advisory' : Teacher is the Class Adviser of this exact section, does NOT teach this subject (VIEW ONLY — approved to read all subjects in their advised section/school year, NEVER edit/insert/delete).
 *   - 'hidden'        : Any subject/section the teacher neither teaches nor advises (default deny — no read, no write).
 */
export function getTeacherGradeAccess({
  profile,
  teacherSchedules,
  sectionsList,
  student,
  subject = null,
  assignmentScope = null,
}) {
  if (!student) return 'hidden';

  if (assignmentScope) {
    if (!assignmentScope.ok || assignmentScope.__scopeBrand !== SCOPE_BRAND) return 'hidden';
    if (profile) {
      const profKey = getTeacherIdentityKey(profile);
      if (
        !profKey ||
        assignmentScope.teacherIdentityKey !== profKey ||
        Boolean(assignmentScope.isElevated) !== hasElevatedTeacherAccess(profile)
      ) {
        return 'hidden';
      }
    }
    if (assignmentScope.isElevated) return 'edit';
    if (!assignmentScope.hasAnyAssignment) return 'hidden';

    const gl = Number(student.grade_level || 0);
    if (!gl) return 'hidden';
    const stuSecId =
      student.section_id !== null && student.section_id !== undefined
        ? String(student.section_id).trim()
        : '';
    if (!stuSecId) return 'hidden';
    const reqSubjNorm = subject ? String(subject).toLowerCase().trim() : '';

    const hasTaught = assignmentScope.taughtAssignments.some(t => {
      if (reqSubjNorm && t.subjectNorm !== reqSubjNorm) return false;
      return Boolean(t.sectionId) && String(t.sectionId) === stuSecId;
    });
    if (hasTaught) return 'edit';

    if (assignmentScope.advisorySectionIds.has(stuSecId)) {
      return 'view_advisory';
    }

    return 'hidden';
  }

  if (!profile) return 'hidden';
  if (hasElevatedTeacherAccess(profile)) return 'edit';

  const gl = Number(student.grade_level || 0);
  if (!gl) return 'hidden';

  const stuSecId = student.section_id ?? null;
  const secClean = student.section_name
    ? cleanSectionName(student.section_name, gl).toLowerCase().trim()
    : '';
  const hasMatchingSchedule = (teacherSchedules ?? []).some(sch =>
    scheduleMatchesClassSubject(sch, gl, secClean, subject || null, stuSecId)
  );
  if (hasMatchingSchedule) return 'edit';

  if (isAdviserForClass(profile, sectionsList, gl, secClean, stuSecId)) {
    return 'view_advisory';
  }

  return 'hidden';
}

/** True if teacher may VIEW grades for this student/subject (taught OR advisory OR explicit override). */
export function canTeacherViewGrade(opts) {
  return getTeacherGradeAccess(opts) !== 'hidden';
}

/** True if teacher may EDIT grades for this student/subject (taught OR explicit override ONLY — never advisory-only). */
export function canTeacherEditGrade(opts) {
  if (!opts?.subject) return false;
  return getTeacherGradeAccess(opts) === 'edit';
}

/**
 * Compute per-subject grade completeness for a section's students (used by Class Advisers
 * to verify all subjects have complete grades before submitting).
 */
export function computeSectionSubjectCompleteness({
  students = [],
  summaryMap = {},
  subjects = [],
  profile = null,
  teacherSchedules = [],
  sectionsList = [],
  assignmentScope = null,
}) {
  const totalStudents = students.length;
  if (totalStudents === 0) return [];

  const subjSet = new Set((subjects ?? []).filter(Boolean));
  for (const s of students) {
    for (const item of summaryMap[s.student_record_id] ?? []) {
      if (item?.subject) subjSet.add(item.subject);
    }
  }

  const sampleStudent = students[0];
  return Array.from(subjSet).map(subj => {
    const subjLower = subj.toLowerCase().trim();
    let gradedCount = 0;
    for (const s of students) {
      const rec = (summaryMap[s.student_record_id] ?? []).find(
        item => String(item.subject || '').toLowerCase().trim() === subjLower
      );
      if (
        rec &&
        rec.quarter_grade !== null &&
        rec.quarter_grade !== undefined &&
        rec.quarter_grade !== ''
      ) {
        gradedCount++;
      }
    }
    const access = sampleStudent
      ? getTeacherGradeAccess({
          profile,
          teacherSchedules,
          sectionsList,
          student: sampleStudent,
          subject: subj,
          assignmentScope,
        })
      : 'hidden';
    const status =
      gradedCount === totalStudents ? 'complete' : gradedCount > 0 ? 'partial' : 'missing';
    return {
      subject: subj,
      gradedCount,
      totalStudents,
      isComplete: status === 'complete',
      status,
      access,
      canEdit: access === 'edit',
    };
  });
}

/**
 * Check whether a teacher is authorized to record grades or attendance for a specific student/class.
 * Note (Decision D3): Student personal details on Class List are strictly view-only for all teachers;
 * this helper governs Attendance (`requireSubject = null`) and Grading (`requireSubject = subject`).
 */
export function canTeacherEditStudent({
  profile,
  teacherSchedules,
  sectionsList,
  student,
  requireSubject = null,
  assignmentScope = null,
}) {
  if (requireSubject) {
    return canTeacherEditGrade({
      profile,
      teacherSchedules,
      sectionsList,
      student,
      subject: requireSubject,
      assignmentScope,
    });
  }

  if (assignmentScope) {
    return isStudentInAssignmentScope(assignmentScope, student);
  }

  if (hasElevatedTeacherAccess(profile)) return true;
  if (!student) return false;

  const gl = Number(student.grade_level || 0);
  if (!gl) return false;

  const stuSecId = student.section_id ?? null;
  const secClean = student.section_name
    ? cleanSectionName(student.section_name, gl).toLowerCase().trim()
    : '';

  if (isAdviserForClass(profile, sectionsList, gl, secClean, stuSecId)) {
    return true;
  }

  return (teacherSchedules ?? []).some(sch =>
    scheduleMatchesClassSubject(sch, gl, secClean, null, stuSecId)
  );
}

/**
 * Parses a section filter token formatted either as "7::Diamond" or plain "Diamond".
 */
export function parseSectionFilterToken(token) {
  if (!token) return { grade: '', section: '' };
  const str = String(token);
  if (str.includes('::')) {
    const [g, ...rest] = str.split('::');
    return { grade: g, section: rest.join('::') };
  }
  return { grade: '', section: str };
}

/**
 * Derive authorized subjects for the active TeacherGradesPage filter without ever
 * leaking unrelated subjects, cross-grade advisory subjects, or Cartesian products across sections.
 */
export function getAuthorizedSubjectsForScope({
  assignmentScope,
  gradeFilter = '',
  sectionFilter = '',
  advisoryCatalogSubjects = [],
  recordedAuthorizedSubjects = [],
  recordedSubjectsBySectionKey = null,
  recordedSubjectsByGrade = null,
  elevatedCatalogSubjects = [],
} = {}) {
  if (!assignmentScope?.ok) return [];
  if (!assignmentScope.isElevated && !assignmentScope.hasAnyAssignment) return [];

  const { grade: tokenGrade, section: tokenSection } = parseSectionFilterToken(sectionFilter);
  const effectiveGrade = gradeFilter
    ? Number(gradeFilter)
    : tokenGrade
      ? Number(tokenGrade)
      : null;
  const targetSecKey =
    effectiveGrade && tokenSection ? makeSectionKey(effectiveGrade, tokenSection) : '';
  const targetSecNorm = tokenSection
    ? cleanSectionName(tokenSection, effectiveGrade).toLowerCase().trim()
    : '';

  const selectScopedRecordedSubjects = (matchedSectionKeys = []) => {
    if (recordedSubjectsBySectionKey && typeof recordedSubjectsBySectionKey === 'object') {
      if (targetSecKey) {
        return recordedSubjectsBySectionKey[targetSecKey] ?? [];
      }
      if (matchedSectionKeys.length > 0) {
        const merged = [];
        for (const k of matchedSectionKeys) {
          merged.push(...(recordedSubjectsBySectionKey[k] ?? []));
        }
        return merged;
      }
    }
    if (effectiveGrade && recordedSubjectsByGrade && typeof recordedSubjectsByGrade === 'object') {
      return recordedSubjectsByGrade[String(effectiveGrade)] ?? [];
    }
    if (
      !effectiveGrade &&
      !targetSecKey &&
      !targetSecNorm &&
      Array.isArray(recordedAuthorizedSubjects)
    ) {
      return recordedAuthorizedSubjects;
    }
    if (
      !recordedSubjectsBySectionKey &&
      !recordedSubjectsByGrade &&
      Array.isArray(recordedAuthorizedSubjects)
    ) {
      return recordedAuthorizedSubjects;
    }
    return [];
  };

  if (assignmentScope.isElevated) {
    const elevatedSecKeys = assignmentScope.authorizedSections
      .filter(sec => {
        if (effectiveGrade && Number(sec.grade_level) !== effectiveGrade) return false;
        const key = sec.section_key || makeSectionKey(sec.grade_level, sec.section_name);
        if (targetSecKey) return key === targetSecKey;
        if (targetSecNorm) {
          return cleanSectionName(sec.section_name, sec.grade_level).toLowerCase().trim() === targetSecNorm;
        }
        return true;
      })
      .map(sec => sec.section_key || makeSectionKey(sec.grade_level, sec.section_name))
      .filter(Boolean);

    return Array.from(
      new Set([
        ...(elevatedCatalogSubjects ?? []),
        ...selectScopedRecordedSubjects(elevatedSecKeys),
      ].filter(Boolean))
    );
  }

  const subjectMap = new Map(); // lowercase -> display name
  const addSubj = name => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (!subjectMap.has(lower)) subjectMap.set(lower, trimmed);
  };

  for (const t of assignmentScope.taughtAssignments) {
    if (effectiveGrade && Number(t.gradeLevel) !== effectiveGrade) continue;
    if (targetSecKey) {
      if (t.sectionKey !== targetSecKey) continue;
    } else if (targetSecNorm) {
      const tNorm = cleanSectionName(t.sectionName, t.gradeLevel).toLowerCase().trim();
      if (tNorm !== targetSecNorm) continue;
    }
    addSubj(t.subject);
  }

  // Only include advisory-section subjects matching the exact active grade/section filter
  const matchedAdvisorySecKeys = assignmentScope.advisorySections
    .filter(sec => {
      const gl = Number(sec.grade_level || 0);
      if (effectiveGrade && gl !== effectiveGrade) return false;
      const key = makeSectionKey(gl, sec.section_name);
      if (targetSecKey) return key === targetSecKey;
      if (targetSecNorm) {
        return cleanSectionName(sec.section_name, gl).toLowerCase().trim() === targetSecNorm;
      }
      return true;
    })
    .map(sec => makeSectionKey(sec.grade_level, sec.section_name))
    .filter(Boolean);

  if (matchedAdvisorySecKeys.length > 0) {
    for (const s of advisoryCatalogSubjects ?? []) addSubj(s);
    for (const s of selectScopedRecordedSubjects(matchedAdvisorySecKeys)) addSubj(s);
  }

  return Array.from(subjectMap.values());
}

/**
 * Filter authorized sections for a selected grade (and optional subject on Grades page).
 * Preserves exact section-subject pairing (never shows Diamond for Science when Science is only taught in Ruby).
 */
export function getAuthorizedSectionsForFilter({
  assignmentScope,
  gradeFilter = '',
  subject = '',
} = {}) {
  if (!assignmentScope?.ok) return [];
  if (!assignmentScope.isElevated && !assignmentScope.hasAnyAssignment) return [];

  const gl = gradeFilter ? Number(gradeFilter) : null;
  const reqSubjNorm = subject ? String(subject).toLowerCase().trim() : '';

  return assignmentScope.authorizedSections.filter(sec => {
    if (gl && Number(sec.grade_level) !== gl) return false;
    if (assignmentScope.isElevated || !reqSubjNorm) return true;

    const secId = sec.id != null ? String(sec.id).trim() : '';
    if (!secId) return false;
    if (assignmentScope.advisorySectionIds.has(secId)) return true;

    return assignmentScope.taughtAssignments.some(
      t => t.subjectNorm === reqSubjNorm && String(t.sectionId) === secId
    );
  });
}

/** Clear stale or unauthorized grade, section, or subject selections (including route-state presets). */
export function sanitizeTeacherSelection({
  assignmentScope,
  gradeFilter = '',
  sectionFilter = '',
  sectionId = '',
  subject = '',
  allowedSubjects = null,
} = {}) {
  if (!assignmentScope?.ok || (!assignmentScope.isElevated && !assignmentScope.hasAnyAssignment)) {
    return { gradeFilter: '', sectionFilter: '', subject: '' };
  }

  let nextGrade = gradeFilter ? String(gradeFilter) : '';
  if (
    nextGrade &&
    !assignmentScope.authorizedGradeLevels.includes(Number(nextGrade))
  ) {
    nextGrade = '';
  }

  const rawSecId = sectionId !== null && sectionId !== undefined ? String(sectionId).trim() : '';
  let nextSection = sectionFilter ? String(sectionFilter) : '';
  let matchedSecObj = null;
  let hadInvalidSectionId = false;

  if (rawSecId) {
    // Prefer stable sectionId: NEVER fall back to sectionFilter name when sectionId is unauthorized or conflicting
    const byId = assignmentScope.authorizedSections.find(
      sec => sec.id !== null && sec.id !== undefined && String(sec.id).trim() === rawSecId
    );
    if (!byId) {
      hadInvalidSectionId = true;
      nextSection = '';
    } else if (nextGrade && Number(byId.grade_level) !== Number(nextGrade)) {
      hadInvalidSectionId = true;
      nextSection = '';
    } else {
      const canonName = cleanSectionName(byId.section_name, byId.grade_level);
      if (nextSection) {
        const { grade: tokenGrade, section: tokenSec } = parseSectionFilterToken(nextSection);
        const effGrade = Number(byId.grade_level);
        const targetNorm = tokenSec ? cleanSectionName(tokenSec, effGrade).toLowerCase().trim() : '';
        if (
          (tokenGrade && Number(tokenGrade) !== effGrade) ||
          (targetNorm && targetNorm !== canonName.toLowerCase().trim())
        ) {
          hadInvalidSectionId = true;
          nextSection = '';
        }
      }
      if (!hadInvalidSectionId) {
        matchedSecObj = byId;
        nextGrade = String(byId.grade_level);
        nextSection = `${byId.grade_level}::${canonName}`;
      }
    }
  } else if (nextSection) {
    const { grade: tokenGrade, section: tokenSec } = parseSectionFilterToken(nextSection);
    const effGrade = nextGrade ? Number(nextGrade) : tokenGrade ? Number(tokenGrade) : null;
    const targetNorm = tokenSec ? cleanSectionName(tokenSec, effGrade).toLowerCase().trim() : '';
    const matches = assignmentScope.authorizedSections.filter(sec => {
      if (effGrade && Number(sec.grade_level) !== effGrade) return false;
      return cleanSectionName(sec.section_name, sec.grade_level).toLowerCase().trim() === targetNorm;
    });
    if (matches.length === 1) {
      matchedSecObj = matches[0];
    } else {
      nextSection = '';
    }
  }

  const hadInvalidGradeOrSection =
    hadInvalidSectionId ||
    (Boolean(gradeFilter) && !nextGrade) ||
    (Boolean(sectionFilter) && !nextSection);

  let nextSubject = subject ? String(subject) : '';
  if (nextSubject && !assignmentScope.isElevated) {
    const subLower = nextSubject.toLowerCase().trim();
    if (Array.isArray(allowedSubjects)) {
      const stillAllowed = allowedSubjects.some(
        s => String(s || '').toLowerCase().trim() === subLower
      );
      if (!stillAllowed || hadInvalidGradeOrSection) {
        nextSubject = '';
      }
    } else if (matchedSecObj) {
      // Enforce exact section-subject pairing even before advisory catalog finishes loading
      const secId = String(matchedSecObj.id ?? '').trim();
      const isAdv = assignmentScope.advisorySectionIds.has(secId);
      const isTaught = assignmentScope.taughtAssignments.some(
        t => String(t.sectionId) === secId && t.subjectNorm === subLower
      );
      if (!isAdv && !isTaught) {
        nextSubject = '';
      }
    } else if (hadInvalidGradeOrSection) {
      nextSubject = '';
    } else {
      // No section selected: permit subject ONLY if teacher advises or teaches it in the active grade/scope
      const gradeNum = nextGrade ? Number(nextGrade) : null;
      const hasAdvisory = assignmentScope.advisorySections.some(
        sec => !gradeNum || Number(sec.grade_level) === gradeNum
      );
      const hasTaught = assignmentScope.taughtAssignments.some(
        t => (!gradeNum || Number(t.gradeLevel) === gradeNum) && t.subjectNorm === subLower
      );
      if (!hasAdvisory && !hasTaught) {
        nextSubject = '';
      }
    }
  }

  return {
    gradeFilter: nextGrade,
    sectionFilter: nextSection,
    subject: nextSubject,
  };
}

/**
 * Validate route-state navigation presets (`presetSchoolYearId`, `presetGrade`,
 * `presetSectionId`, `presetSection`, `presetSubject`) strictly against the resolved
 * school year and `assignmentScope`.
 * - Rejects presets targeting another school year or carrying an empty/missing `presetSchoolYearId` key.
 * - Validates `presetSectionId` strictly against `assignmentScope.authorizedSections`;
 *   an unauthorized, stale, or conflicting `presetSectionId` rejects the entire preset
 *   (never falls back to matching `presetSection` name).
 * - Name-only fallback requires `presetGrade` and exactly one matching section in the same grade & year.
 */
export function resolveAuthorizedRoutePreset({
  locationState = null,
  currentSy = null,
  assignmentScope = null,
  allowedSubjects = null,
} = {}) {
  const empty = { gradeFilter: '', sectionFilter: '', subject: '' };
  if (!locationState || typeof locationState !== 'object') return empty;
  if (!assignmentScope?.ok || assignmentScope.__scopeBrand !== SCOPE_BRAND) return empty;
  if (!assignmentScope.isElevated && !assignmentScope.hasAnyAssignment) return empty;

  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id || assignmentScope.schoolYear?.id !== sy.id) return empty;

  // Validate presetSchoolYearId whenever the field is present on location.state
  if (Object.prototype.hasOwnProperty.call(locationState, 'presetSchoolYearId')) {
    const presetSyId =
      locationState.presetSchoolYearId !== null && locationState.presetSchoolYearId !== undefined
        ? String(locationState.presetSchoolYearId).trim()
        : '';
    if (!presetSyId || presetSyId !== sy.id) {
      return empty;
    }
  }

  const rawPresetGrade =
    locationState.presetGrade !== null && locationState.presetGrade !== undefined
      ? String(locationState.presetGrade).trim()
      : '';
  const rawPresetSecId =
    locationState.presetSectionId !== null && locationState.presetSectionId !== undefined
      ? String(locationState.presetSectionId).trim()
      : '';
  const rawPresetSecName =
    locationState.presetSection !== null && locationState.presetSection !== undefined
      ? String(locationState.presetSection).trim()
      : '';
  const rawPresetSubject =
    locationState.presetSubject !== null && locationState.presetSubject !== undefined
      ? String(locationState.presetSubject).trim()
      : '';

  if (!rawPresetGrade && !rawPresetSecId && !rawPresetSecName && !rawPresetSubject) {
    return empty;
  }

  let resolvedGrade = rawPresetGrade;
  let resolvedSectionToken = '';

  if (rawPresetSecId) {
    const matched = assignmentScope.authorizedSections.find(
      sec => sec.id !== null && sec.id !== undefined && String(sec.id).trim() === rawPresetSecId
    );
    if (!matched) {
      return empty;
    }
    const secGrade = Number(matched.grade_level || 0);
    if (!secGrade || (rawPresetGrade && Number(rawPresetGrade) !== secGrade)) {
      return empty;
    }
    const canonName = cleanSectionName(matched.section_name, secGrade);
    if (
      rawPresetSecName &&
      cleanSectionName(rawPresetSecName, secGrade).toLowerCase().trim() !== canonName.toLowerCase().trim()
    ) {
      return empty;
    }
    resolvedGrade = String(secGrade);
    resolvedSectionToken = `${secGrade}::${canonName}`;
  } else if (rawPresetSecName) {
    // Name-only preset fallback requires explicit grade and exactly 1 matching section in same grade & S.Y.
    const gradeNum = Number(rawPresetGrade || 0);
    if (!gradeNum) return empty;
    const cleanTarget = cleanSectionName(rawPresetSecName, gradeNum).toLowerCase().trim();
    if (!cleanTarget) return empty;
    const candidates = assignmentScope.authorizedSections.filter(
      sec =>
        Number(sec.grade_level) === gradeNum &&
        cleanSectionName(sec.section_name, gradeNum).toLowerCase().trim() === cleanTarget
    );
    if (candidates.length !== 1) return empty;
    const matched = candidates[0];
    resolvedGrade = String(matched.grade_level);
    resolvedSectionToken = `${matched.grade_level}::${cleanSectionName(matched.section_name, matched.grade_level)}`;
  }

  return sanitizeTeacherSelection({
    assignmentScope,
    gradeFilter: resolvedGrade,
    sectionFilter: resolvedSectionToken,
    sectionId: rawPresetSecId,
    subject: rawPresetSubject,
    allowedSubjects,
  });
}

/** Verify a selected student object still belongs to the currently loaded authorized roster. */
export function isStudentAccessibleInRoster(rosterStudents = [], selectedStudent = null) {
  if (!selectedStudent || selectedStudent.student_record_id == null) return false;
  const targetId = String(selectedStudent.student_record_id);
  return (rosterStudents ?? []).some(s => String(s?.student_record_id) === targetId);
}

/** Apply client-side search & UI filter controls strictly inside an already-authorized roster. */
export function filterAuthorizedRoster(
  rosterStudents = [],
  { gradeFilter = '', sectionFilter = '', genderFilter = '', search = '' } = {}
) {
  const { grade: tokenGrade, section: tokenSection } = parseSectionFilterToken(sectionFilter);
  const effectiveGrade = gradeFilter
    ? Number(gradeFilter)
    : tokenGrade
      ? Number(tokenGrade)
      : null;
  const targetSecNorm = tokenSection
    ? cleanSectionName(tokenSection, effectiveGrade).toLowerCase().trim()
    : '';
  const searchLower = String(search || '').trim().toLowerCase();

  return (rosterStudents ?? []).filter(s => {
    if (effectiveGrade && Number(s.grade_level) !== effectiveGrade) return false;
    if (genderFilter && s.gender !== genderFilter) return false;
    if (targetSecNorm) {
      const stuSecNorm = s.section_name
        ? cleanSectionName(s.section_name, s.grade_level).toLowerCase().trim()
        : '';
      if (stuSecNorm !== targetSecNorm) return false;
    }
    if (searchLower) {
      const hay = [
        s.first_name,
        s.middle_name,
        s.last_name,
        `${s.first_name || ''} ${s.last_name || ''}`,
        s.student_id,
        s.lrn_id,
        s.section_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });
}

function parseIsoTimestampMs(value) {
  if (value === null || value === undefined || value === '') return null;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : null;
}

const ISO_CALENDAR_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/;

function parseIsoCalendarDay(value) {
  if (value === null || value === undefined || value === '') return null;
  const str = String(value).trim();
  const match = ISO_CALENDAR_DAY_RE.exec(str);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Resolve the single authoritative enrollment record for one student within one school year.
 *
 * Lifecycle rules grounded in ABSAS-SIMS schema & enrollment code:
 * - Filters strictly to `schoolYearId` when provided (enrollments from another S.Y. never influence placement).
 * - NEVER uses `updated_at` alone as proof of current student placement: unrelated admin/trigger edits
 *   (e.g. section grade cascades, scholarship or remarks edits) bump `updated_at` on older rows.
 * - NEVER uses arbitrary UUID `id` or numeric ID ordering to break ties or infer chronology.
 * - Uses immutable creation timestamp (`created_at`) as primary placement chronology; falls back to
 *   `date_enrolled` ONLY when all competing rows lack `created_at` and all carry valid `date_enrolled`.
 * - Fails closed (`ambiguous: true`, `authoritative: null`, `eligible: false`) with a non-PII diagnostic
 *   `reason` whenever competing placements/statuses have tied timestamps, missing/mixed chronology,
 *   contradictory `created_at` vs. `date_enrolled` ordering, or mixed school years.
 * - Validates `enrollment_status` against an explicit normalized allowlist (unknown/missing fails closed).
 */
export function resolveAuthoritativeEnrollment(
  rows = [],
  { isHistoricalYear = false, schoolYearId = null } = {}
) {
  let list = (rows ?? []).filter(r => r && typeof r === 'object');
  const targetSyId =
    schoolYearId !== null && schoolYearId !== undefined ? String(schoolYearId).trim() : '';

  if (targetSyId) {
    list = list.filter(r => String(r.school_year_id ?? '').trim() === targetSyId);
  } else {
    const distinctSyIds = new Set(
      list.map(r => String(r.school_year_id ?? '').trim()).filter(Boolean)
    );
    if (distinctSyIds.size > 1) {
      return {
        authoritative: null,
        eligible: false,
        ambiguous: true,
        reason: 'mixed_school_years',
      };
    }
  }

  if (list.length === 0) {
    return {
      authoritative: null,
      eligible: false,
      ambiguous: false,
      reason: 'no_enrollment',
    };
  }

  const signature = r =>
    `${String(r.section_id ?? '').trim()}|${Number(r.grade_level || 0)}|${normalizeEnrollmentStatus(r.enrollment_status)}`;

  if (list.length === 1) {
    const only = list[0];
    const eligible = isEnrollmentStatusEligible(only.enrollment_status, { isHistoricalYear });
    return {
      authoritative: only,
      eligible,
      ambiguous: false,
      reason: eligible ? 'single_enrollment' : 'ineligible_or_unknown_status',
    };
  }

  const annotated = list.map(row => ({
    row,
    sig: signature(row),
    createdMs: parseIsoTimestampMs(row.created_at),
    enrolledDay: parseIsoCalendarDay(row.date_enrolled),
  }));

  // Harmless exact duplicates agreeing on (section_id, grade_level, normalized enrollment_status)
  const distinctAllSigs = new Set(annotated.map(item => item.sig));
  if (distinctAllSigs.size === 1) {
    const pickEquivalent = items =>
      items.reduce((best, cur) => {
        const bestCreated = best.createdMs ?? -Infinity;
        const curCreated = cur.createdMs ?? -Infinity;
        if (curCreated !== bestCreated) return curCreated > bestCreated ? cur : best;
        const bestDay = best.enrolledDay ?? '';
        const curDay = cur.enrolledDay ?? '';
        if (curDay !== bestDay) return curDay > bestDay ? cur : best;
        return best;
      });
    const chosen = pickEquivalent(annotated).row;
    const eligible = isEnrollmentStatusEligible(chosen.enrollment_status, { isHistoricalYear });
    return {
      authoritative: chosen,
      eligible,
      ambiguous: false,
      reason: eligible ? 'equivalent_enrollments' : 'ineligible_or_unknown_status',
    };
  }

  // Competing placements/statuses exist: establish reliable chronology WITHOUT updated_at or IDs
  const allHaveCreated = annotated.every(item => item.createdMs !== null);
  const someHaveCreated = annotated.some(item => item.createdMs !== null);

  if (allHaveCreated) {
    let maxCreatedMs = -Infinity;
    for (const item of annotated) {
      if (item.createdMs > maxCreatedMs) maxCreatedMs = item.createdMs;
    }

    const topItems = annotated.filter(item => item.createdMs === maxCreatedMs);
    const topSigs = new Set(topItems.map(item => item.sig));
    if (topSigs.size > 1) {
      return {
        authoritative: null,
        eligible: false,
        ambiguous: true,
        reason: 'tied_created_at',
      };
    }

    const topSig = topItems[0].sig;

    // Evaluate ALL equally recent latest-created candidate records against ALL competing placements
    // so input ordering can never hide contradictory effective-date evidence.
    let maxCompetingEnrolledDay = '';
    for (const item of annotated) {
      if (item.sig === topSig) continue;
      if (item.enrolledDay && item.enrolledDay > maxCompetingEnrolledDay) {
        maxCompetingEnrolledDay = item.enrolledDay;
      }
    }

    if (maxCompetingEnrolledDay) {
      for (const topItem of topItems) {
        if (topItem.enrolledDay && maxCompetingEnrolledDay > topItem.enrolledDay) {
          return {
            authoritative: null,
            eligible: false,
            ambiguous: true,
            reason: 'contradictory_chronology',
          };
        }
      }
    }

    // All remaining topItems share identical (section_id, grade_level, normalized enrollment_status)
    // and have no effective-date contradiction against competing placements; pick deterministically by date_enrolled.
    const chosenItem = topItems.reduce((best, cur) => {
      const bestDay = best.enrolledDay ?? '';
      const curDay = cur.enrolledDay ?? '';
      return curDay > bestDay ? cur : best;
    });

    const eligible = isEnrollmentStatusEligible(chosenItem.row.enrollment_status, {
      isHistoricalYear,
    });
    return {
      authoritative: chosenItem.row,
      eligible,
      ambiguous: false,
      reason: eligible ? 'latest_created_at' : 'ineligible_or_unknown_status',
    };
  }

  if (someHaveCreated) {
    // Mixed created_at availability across competing placements -> cannot compare reliably
    return {
      authoritative: null,
      eligible: false,
      ambiguous: true,
      reason: 'incomplete_chronology',
    };
  }

  // Fallback ONLY when every competing row lacks created_at and every row has a valid date_enrolled
  const allHaveEnrolledDay = annotated.every(item => item.enrolledDay !== null);
  if (allHaveEnrolledDay) {
    let maxDay = '';
    for (const item of annotated) {
      if (item.enrolledDay > maxDay) maxDay = item.enrolledDay;
    }

    const topItems = annotated.filter(item => item.enrolledDay === maxDay);
    if (topItems.length > 1) {
      const topSigs = new Set(topItems.map(item => item.sig));
      if (topSigs.size > 1) {
        return {
          authoritative: null,
          eligible: false,
          ambiguous: true,
          reason: 'tied_date_enrolled',
        };
      }
    }

    const chosen = topItems[0].row;
    const eligible = isEnrollmentStatusEligible(chosen.enrollment_status, { isHistoricalYear });
    return {
      authoritative: chosen,
      eligible,
      ambiguous: false,
      reason: eligible ? 'latest_date_enrolled' : 'ineligible_or_unknown_status',
    };
  }

  return {
    authoritative: null,
    eligible: false,
    ambiguous: true,
    reason: 'missing_chronology',
  };
}

const ENROLLMENT_SELECT_FULL =
  'id, student_record_id, grade_level, section_id, enrollment_status, school_year_id, created_at, date_enrolled';
const ENROLLMENT_SELECT_MINIMAL =
  'id, student_record_id, grade_level, section_id, enrollment_status, school_year_id, created_at';

async function fetchEnrollmentRowsPaginated(supabase, applyFilters, { pageSize = DEFAULT_PAGE_SIZE } = {}) {
  let res = await fetchAllPaginated(
    () =>
      applyFilters(
        supabase
          .from('enrollments')
          .select(ENROLLMENT_SELECT_FULL)
      )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }),
    { pageSize }
  );

  // Targeted compatibility fallback ONLY when optional date_enrolled column is absent
  if (res.error && isSpecificMissingColumnError(res.error, ['date_enrolled'])) {
    res = await fetchAllPaginated(
      () =>
        applyFilters(
          supabase
            .from('enrollments')
            .select(ENROLLMENT_SELECT_MINIMAL)
        )
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }),
      { pageSize }
    );
  }

  return res;
}

/**
 * Loads school-year-scoped students strictly within a validated teacher assignment scope.
 * - Requires a valid `profile`, resolved `currentSy.id`, and matching `assignmentScope`
 *   (or resolves scope from `profile` when `assignmentScope` is omitted, failing closed if missing).
 * - Uses two-step authoritative enrollment resolution so students who transferred to another
 *   section or dropped/transferred out in the same S.Y. are NEVER exposed via older section rows.
 * - Excludes students with ambiguous conflicting same-timestamp enrollments.
 * - When `returnResult: true`, returns `{ ok, students, rosterContext, error, truncated, ambiguousStudentCount }`.
 */
export async function fetchScopedStudents({
  supabase,
  profile = null,
  currentSy,
  isHistoricalYear = false,
  gradeFilter = '',
  sectionFilter = '',
  genderFilter = '',
  search = '',
  assignmentScope = null,
  includeFullProfile = false,
  pageSize = DEFAULT_PAGE_SIZE,
  returnResult = false,
} = {}) {
  const wrap = (
    ok,
    students,
    error = null,
    {
      truncated = false,
      rosterContext = null,
      ambiguousStudentCount = 0,
      ambiguousReasonCounts = {},
    } = {}
  ) =>
    returnResult
      ? {
          ok,
          students,
          rosterContext,
          error,
          truncated,
          ambiguousStudentCount,
          ambiguousReasonCounts,
        }
      : students;

  if (!supabase) {
    return wrap(false, [], 'Database client is unavailable.');
  }

  if (!hasValidTeacherIdentity(profile)) {
    return wrap(false, [], 'Current teacher identity is required to load student rosters.');
  }

  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id) {
    return wrap(false, [], 'Selected school year ID is unresolved.');
  }

  // Require an explicit validated assignmentScope (never fail open on null/undefined scope)
  let scope = assignmentScope;
  if (scope === null || scope === undefined) {
    return wrap(false, [], 'Teacher assignment scope is required.');
  }

  const auth = validateTeacherAuthorizationContext({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope: scope,
  });
  if (!auth.ok) {
    return wrap(false, [], auth.error);
  }

  const emptyRosterCtx = buildAuthorizedRosterContext({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope: scope,
    students: [],
  });

  if (!auth.isElevated && !auth.hasAnyAssignment) {
    return wrap(true, [], null, { rosterContext: emptyRosterCtx });
  }

  const { grade: tokenGrade, section: tokenSection } = parseSectionFilterToken(sectionFilter);
  const effectiveGrade = gradeFilter
    ? Number(gradeFilter)
    : tokenGrade
      ? Number(tokenGrade)
      : null;

  // Build section lookup map from scope or fetch for S.Y.
  let secById =
    scope.sectionById instanceof Map && scope.sectionById.size > 0 ? scope.sectionById : null;
  if (!secById) {
    const secRes = await fetchAllPaginated(
      () =>
        supabase
          .from('sections')
          .select('id, section_name, grade_level, school_year_id')
          .eq('school_year_id', sy.id)
          .order('id', { ascending: true }),
      { pageSize }
    );
    if (secRes.error) {
      logDbError('teacherRoster.fetchScopedStudents(sections)', secRes.error);
      return wrap(false, [], secRes.error.message || 'Failed to load sections for selected school year.');
    }
    secById = new Map((secRes.data ?? []).map(s => [String(s.id).trim(), s]));
  }

  let authoritativeEnrRows = [];
  let truncated = false;

  if (!auth.isElevated) {
    // Ordinary teacher / adviser: strict section-ID two-step authoritative enrollment resolution
    let targetSectionIds = scope.authorizedSectionIds;
    if (effectiveGrade) {
      targetSectionIds = scope.authorizedSections
        .filter(s => Number(s.grade_level) === effectiveGrade && s.id != null)
        .map(s => String(s.id).trim());
    }
    if (targetSectionIds.length === 0) {
      return wrap(true, [], null, { rosterContext: emptyRosterCtx });
    }

    // Step 1: Retrieve candidate student IDs from enrollments matching authorized sections in sy.id
    const candidateIds = new Set();
    for (const secChunk of chunkArray(targetSectionIds, ID_CHUNK_SIZE)) {
      const candRes = await fetchEnrollmentRowsPaginated(
        supabase,
        q => {
          let filtered = q.eq('school_year_id', sy.id).in('section_id', secChunk);
          if (effectiveGrade) filtered = filtered.eq('grade_level', effectiveGrade);
          return filtered;
        },
        { pageSize }
      );
      if (candRes.error) {
        logDbError('teacherRoster.fetchScopedStudents(candidateEnrollments)', candRes.error);
        return wrap(false, [], candRes.error.message || 'Failed to load enrollments for assigned sections.');
      }
      if (candRes.truncated) truncated = true;
      for (const row of candRes.data ?? []) {
        if (row.student_record_id == null) continue;
        if (String(row.school_year_id ?? '').trim() !== sy.id) continue;
        candidateIds.add(row.student_record_id);
      }
    }

    if (candidateIds.size === 0) {
      return wrap(true, [], null, { truncated, rosterContext: emptyRosterCtx });
    }

    // Step 2: For ONLY those candidate IDs, retrieve ALL their enrollments in sy.id (unrestricted by section_id)
    // so newer transfers to another section or newer Dropped/Transferred Out rows are never hidden.
    for (const candChunk of chunkArray(Array.from(candidateIds), ID_CHUNK_SIZE)) {
      const valRes = await fetchEnrollmentRowsPaginated(
        supabase,
        q => q.eq('school_year_id', sy.id).in('student_record_id', candChunk),
        { pageSize }
      );
      if (valRes.error) {
        // Fail closed: NEVER fall back to Step 1 candidate list if authoritative validation fails
        logDbError('teacherRoster.fetchScopedStudents(authoritativeEnrollments)', valRes.error);
        return wrap(
          false,
          [],
          valRes.error.message || 'Failed to verify authoritative student enrollments for the selected school year.'
        );
      }
      if (valRes.truncated) truncated = true;
      authoritativeEnrRows.push(...(valRes.data ?? []));
    }
  } else {
    // Explicitly elevated teacher / Administrator: retrieve S.Y. enrollments (full S.Y. when no grade filter)
    const enrRes = await fetchEnrollmentRowsPaginated(
      supabase,
      q => q.eq('school_year_id', sy.id),
      { pageSize }
    );
    if (enrRes.error) {
      logDbError('teacherRoster.fetchScopedStudents(elevatedEnrollments)', enrRes.error);
      return wrap(false, [], enrRes.error.message || 'Failed to load school-year enrollments.');
    }
    if (enrRes.truncated) truncated = true;
    authoritativeEnrRows = enrRes.data ?? [];
  }

  // Step 3: Group by student_record_id and determine single authoritative enrollment per student
  const rowsByStu = new Map();
  for (const e of authoritativeEnrRows) {
    if (e.student_record_id == null) continue;
    if (String(e.school_year_id ?? '').trim() !== sy.id) continue;
    const key = String(e.student_record_id);
    if (!rowsByStu.has(key)) rowsByStu.set(key, []);
    rowsByStu.get(key).push(e);
  }

  const activeEnrs = [];
  let ambiguousStudentCount = 0;
  const ambiguousReasonCounts = {};

  for (const stuEnrs of rowsByStu.values()) {
    const resolved = resolveAuthoritativeEnrollment(stuEnrs, {
      isHistoricalYear,
      schoolYearId: sy.id,
    });
    if (resolved.ambiguous) {
      ambiguousStudentCount += 1;
      const reasonKey = resolved.reason || 'ambiguous_enrollment';
      ambiguousReasonCounts[reasonKey] = (ambiguousReasonCounts[reasonKey] || 0) + 1;
      continue;
    }
    if (!resolved.authoritative || !resolved.eligible) continue;

    // Step 4: Re-verify the authoritative enrollment still belongs to an authorized section in sy.id
    const authEnr = resolved.authoritative;
    const authSecId = authEnr.section_id != null ? String(authEnr.section_id).trim() : '';
    if (!auth.isElevated) {
      if (!authSecId || !scope.authorizedSectionIdSet.has(authSecId)) continue;
      if (effectiveGrade && Number(authEnr.grade_level) !== effectiveGrade) continue;
    } else if (effectiveGrade && Number(authEnr.grade_level) !== effectiveGrade) {
      continue;
    }

    activeEnrs.push(authEnr);
  }

  if (activeEnrs.length === 0) {
    return wrap(true, [], null, {
      truncated,
      rosterContext: emptyRosterCtx,
      ambiguousStudentCount,
      ambiguousReasonCounts,
    });
  }

  // Only now fetch student profiles strictly for validated authoritative student_record_ids.
  // Owner decision Q3-B (TF-RC2.3): historical teacher views prefer the narrowly scoped DB RPC
  // `tf_get_historical_scoped_students` (database-enforced minimal academic & identification columns),
  // falling back to `BASIC_STUDENT_COLUMNS` ONLY when the RPC is not yet installed (42883 / PGRST202).
  const enrByStu = new Map(activeEnrs.map(e => [String(e.student_record_id), e]));
  const enrIds = Array.from(new Set(activeEnrs.map(e => e.student_record_id)));
  const useHistoricalPrivacyPath = Boolean(isHistoricalYear) || currentSy?.is_active !== true;
  const selectCols = (includeFullProfile && !useHistoricalPrivacyPath)
    ? FULL_CLASSLIST_STUDENT_COLUMNS
    : BASIC_STUDENT_COLUMNS;

  const isMissingHistoricalRpcError = err => {
    if (!err) return false;
    const code = String(err.code || '').trim().toUpperCase();
    const msg = String(err.message || '');
    return (
      code === '42883' ||
      code === 'PGRST202' ||
      /could not find the function .*tf_get_historical_scoped_students|function .*tf_get_historical_scoped_students.* does not exist/i.test(msg)
    );
  };

  let historicalRpcUnavailable = !useHistoricalPrivacyPath || typeof supabase.rpc !== 'function';

  const rosterById = new Map();
  for (const idChunk of chunkArray(enrIds, ID_CHUNK_SIZE)) {
    let stuRes = null;

    if (useHistoricalPrivacyPath && !historicalRpcUnavailable) {
      const rpcRes = await supabase.rpc('tf_get_historical_scoped_students', {
        p_school_year_id: sy.id,
        p_student_record_ids: idChunk,
      });
      if (!rpcRes?.error) {
        stuRes = {
          data: Array.isArray(rpcRes?.data) ? rpcRes.data : [],
          error: null,
          truncated: false,
        };
      } else if (isMissingHistoricalRpcError(rpcRes.error)) {
        historicalRpcUnavailable = true;
      } else {
        logDbError('teacherRoster.fetchScopedStudents(historicalRpc)', rpcRes.error);
        return wrap(false, [], rpcRes.error.message || 'Failed to load historical student records.');
      }
    }

    if (!stuRes) {
      stuRes = await fetchAllPaginated(
        () =>
          supabase
            .from('students')
            .select(selectCols)
            .in('student_record_id', idChunk)
            .order('last_name', { ascending: true })
            .order('student_record_id', { ascending: true }),
        { pageSize }
      );
    }

    if (stuRes.error) {
      logDbError('teacherRoster.fetchScopedStudents(students)', stuRes.error);
      return wrap(false, [], stuRes.error.message || 'Failed to load authorized student records.');
    }
    if (stuRes.truncated) truncated = true;

    for (const s of stuRes.data ?? []) {
      const stuKey = String(s.student_record_id);
      if (rosterById.has(stuKey)) continue;
      const e = enrByStu.get(stuKey);
      if (!e) continue;

      const secObj = e.section_id != null ? secById.get(String(e.section_id).trim()) : null;
      const resolvedGrade =
        e.grade_level ?? secObj?.grade_level ?? (isHistoricalYear ? null : s.grade_level);
      const resolvedSecName = secObj?.section_name
        ? cleanSectionName(secObj.section_name, resolvedGrade)
        : !isHistoricalYear && e.section_id == null
          ? cleanSectionName(s.section_name || '', resolvedGrade)
          : '';
      const resolvedSecId = e.section_id != null ? String(e.section_id).trim() : null;

      const candidate = isHistoricalYear
        ? {
            student_record_id: s.student_record_id,
            student_id: s.student_id ?? null,
            lrn_id: s.lrn_id ?? null,
            first_name: s.first_name ?? '',
            middle_name: s.middle_name ?? null,
            last_name: s.last_name ?? '',
            status: s.status ?? null,
            is_archived: Boolean(s.is_archived),
            grade_level: resolvedGrade,
            section_id: resolvedSecId,
            section_name: resolvedSecName,
            section_key: makeSectionKey(resolvedGrade, resolvedSecName),
            enrollment_status: String(e.enrollment_status ?? '').trim(),
          }
        : {
            ...s,
            grade_level: resolvedGrade,
            section_id: resolvedSecId,
            section_name: resolvedSecName,
            section_key: makeSectionKey(resolvedGrade, resolvedSecName),
            enrollment_status: String(e.enrollment_status ?? '').trim(),
          };

      if (!isHistoricalYear) {
        const stuStatusNorm = normalizeEnrollmentStatus(candidate.status || 'Active');
        if (candidate.is_archived || EXCLUDED_STUDENT_STATUSES.includes(stuStatusNorm)) {
          continue;
        }
      }

      if (!isStudentInAssignmentScope(scope, candidate)) {
        continue;
      }

      rosterById.set(stuKey, candidate);
    }
  }

  const allResolved = Array.from(rosterById.values());
  const rosterContext = buildAuthorizedRosterContext({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope: scope,
    students: allResolved,
  });

  const filtered = filterAuthorizedRoster(allResolved, {
    gradeFilter,
    sectionFilter: tokenSection ? sectionFilter : '',
    genderFilter,
    search,
  }).sort((a, b) => {
    const gDiff = (Number(a.grade_level) || 0) - (Number(b.grade_level) || 0);
    if (gDiff !== 0) return gDiff;
    const secA = cleanSectionName(a.section_name || '', a.grade_level);
    const secB = cleanSectionName(b.section_name || '', b.grade_level);
    const sDiff = secA.localeCompare(secB);
    if (sDiff !== 0) return sDiff;
    const lDiff = String(a.last_name || '').localeCompare(String(b.last_name || ''));
    if (lDiff !== 0) return lDiff;
    return String(a.student_record_id || '').localeCompare(String(b.student_record_id || ''));
  });

  return wrap(true, filtered, null, {
    truncated,
    rosterContext,
    ambiguousStudentCount,
    ambiguousReasonCounts,
  });
}

function getTaughtSubjectsForSectionId(assignmentScope, sectionId) {
  const secIdStr = sectionId != null ? String(sectionId).trim() : '';
  if (!secIdStr || !assignmentScope?.ok) return [];
  const subjMap = new Map();
  for (const t of assignmentScope.taughtAssignments ?? []) {
    if (String(t.sectionId) !== secIdStr) continue;
    if (t.subject && !subjMap.has(t.subjectNorm)) {
      subjMap.set(t.subjectNorm, t.subject);
    }
  }
  return Array.from(subjMap.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Load grades strictly scoped to validated teacher identity, assignment scope, bound roster membership,
 * quarter, per-section permitted subjects, and selected school year.
 * - Partitions students into full-subject (elevated / advisory) vs per-section taught-only groups
 *   so unauthorized (section, subject) grade combinations are NEVER requested over the wire.
 * - Independently validates every returned grade row before returning.
 */
export async function fetchScopedGrades({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  assignmentScope,
  rosterContext,
  studentIds = [],
  quarter = '',
  subject = '',
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  if (!supabase) {
    return { ok: false, data: [], error: new Error('Database client is unavailable.') };
  }

  const selection = validateAuthorizedStudentSelection({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope,
    rosterContext,
    studentIds,
  });
  if (!selection.ok) {
    return { ok: false, data: [], error: new Error(selection.error) };
  }

  if (!quarter || selection.students.length === 0) {
    return { ok: true, data: [], error: null };
  }

  const { auth, students: authorizedStudents } = selection;
  const sy = auth.sy;
  const reqSubjectTrim = String(subject || '').trim();
  const reqSubjectNorm = reqSubjectTrim.toLowerCase();

  // Partition authorized students into narrowly scoped query groups by exact permitted subject set
  const queryGroups = new Map(); // groupKey -> { studentIds: [], subjects: string[] | null }
  const addToGroup = (groupKey, stuId, subjects) => {
    if (!queryGroups.has(groupKey)) {
      queryGroups.set(groupKey, { studentIds: [], subjects });
    }
    queryGroups.get(groupKey).studentIds.push(stuId);
  };

  for (const stu of authorizedStudents) {
    const isFullSubjectStudent =
      auth.isElevated || isStudentInAdvisorySection(assignmentScope, stu);

    if (isFullSubjectStudent) {
      const explicitList = reqSubjectTrim ? [reqSubjectTrim] : null;
      addToGroup(reqSubjectTrim ? `FULL::${reqSubjectNorm}` : 'FULL::ALL', stu.student_record_id, explicitList);
      continue;
    }

    const taughtSubjects = getTaughtSubjectsForSectionId(assignmentScope, stu.section_id);
    if (taughtSubjects.length === 0) continue;

    if (reqSubjectTrim) {
      const exactMatch = taughtSubjects.find(s => s.toLowerCase().trim() === reqSubjectNorm);
      if (!exactMatch) continue; // Student's section does NOT match requested subject -> exclude before querying
      addToGroup(`TAUGHT::${reqSubjectNorm}`, stu.student_record_id, [exactMatch]);
    } else {
      const normKey = taughtSubjects.map(s => s.toLowerCase().trim()).sort().join('\u001f');
      addToGroup(`TAUGHT::${normKey}`, stu.student_record_id, taughtSubjects);
    }
  }

  if (queryGroups.size === 0) {
    return { ok: true, data: [], error: null };
  }

  const studentById = new Map(authorizedStudents.map(s => [String(s.student_record_id), s]));
  const dedupedGrades = new Map();

  for (const group of queryGroups.values()) {
    const uniqueGroupIds = Array.from(new Set(group.studentIds));
    for (const idChunk of chunkArray(uniqueGroupIds, ID_CHUNK_SIZE)) {
      const applySubjectConstraint = q => {
        if (!group.subjects) return q;
        if (group.subjects.length === 1) return q.eq('subject', group.subjects[0]);
        return q.in('subject', group.subjects);
      };

      const buildPrimary = () => {
        let gQuery = supabase
          .from('grades')
          .select(
            'grade_id, student_record_id, subject, quarter, written_works, performance_tasks, quarterly_assessment, participation, quarter_grade, remarks, school_year, school_year_id'
          )
          .eq('quarter', quarter)
          .in('student_record_id', idChunk)
          .order('grade_id', { ascending: true });
        gQuery = applySubjectConstraint(gQuery);
        gQuery = applySchoolYearFilter(gQuery, currentSy);
        return gQuery;
      };

      let res = await fetchAllPaginated(buildPrimary, { pageSize });

      // Strict school-year compatibility (T2.4): NEVER fall back to label-only reads when school_year_id is missing.
      if (res.error && isSpecificMissingColumnError(res.error, ['school_year_id'])) {
        const compatErr = new Error(
          'School-year compatibility error: grades table is missing required school_year_id column. Editing and saving are disabled until the schema is updated.'
        );
        compatErr.code = 'SCHEMA_INCOMPATIBLE';
        logDbError('teacherRoster.fetchScopedGrades(schema-incompatible)', res.error);
        return { ok: false, data: [], error: compatErr, compatibilityError: true };
      }

      if (res.error) {
        logDbError('teacherRoster.fetchScopedGrades', res.error);
        return { ok: false, data: [], error: res.error };
      }

      // Independently verify every returned row against student, section, subject, quarter, and S.Y.
      for (const row of res.data ?? []) {
        const stu = studentById.get(String(row.student_record_id));
        if (!stu) continue;
        if (row.quarter != null && String(row.quarter) !== String(quarter)) continue;
        if (!recordMatchesSchoolYear(row, currentSy)) continue;
        if (!row.subject) continue;
        if (reqSubjectNorm && String(row.subject).trim().toLowerCase() !== reqSubjectNorm) continue;
        if (!canTeacherViewGrade({ assignmentScope, student: stu, subject: row.subject })) continue;

        const dedupKey =
          row.grade_id != null
            ? `gid:${String(row.grade_id)}`
            : `comp:${String(row.student_record_id)}|${String(row.subject).trim().toLowerCase()}|${String(quarter)}|${sy.id}`;
        if (!dedupedGrades.has(dedupKey)) {
          dedupedGrades.set(dedupKey, row);
        }
      }
    }
  }

  return { ok: true, data: Array.from(dedupedGrades.values()), error: null };
}

/**
 * Load distinct recorded subjects ONLY for validated advisory or elevated students in the selected S.Y.,
 * partitioned by section key and grade level so multi-grade advisers never cross-contaminate dropdowns.
 */
export async function fetchScopedRecordedSubjects({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  assignmentScope,
  rosterContext,
  studentIds = [],
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  if (!supabase) {
    return {
      ok: false,
      subjects: [],
      subjectsBySectionKey: {},
      subjectsByGrade: {},
      error: new Error('Database client is unavailable.'),
    };
  }

  const selection = validateAuthorizedStudentSelection({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope,
    rosterContext,
    studentIds,
  });
  if (!selection.ok) {
    return {
      ok: false,
      subjects: [],
      subjectsBySectionKey: {},
      subjectsByGrade: {},
      error: new Error(selection.error),
    };
  }

  const { auth, students: authorizedStudents } = selection;

  // Only advisory or elevated students may enumerate arbitrary recorded subjects
  const eligibleStudents = authorizedStudents.filter(
    stu => auth.isElevated || isStudentInAdvisorySection(assignmentScope, stu)
  );
  if (eligibleStudents.length === 0) {
    return {
      ok: true,
      subjects: [],
      subjectsBySectionKey: {},
      subjectsByGrade: {},
      error: null,
    };
  }

  const studentById = new Map(eligibleStudents.map(s => [String(s.student_record_id), s]));
  const eligibleIds = eligibleStudents.map(s => s.student_record_id);

  const allFound = new Set();
  const bySectionKey = new Map();
  const byGrade = new Map();

  for (const idChunk of chunkArray(eligibleIds, ID_CHUNK_SIZE)) {
    let res = await fetchAllPaginated(() => {
      let q = supabase
        .from('grades')
        .select('student_record_id, subject, school_year_id, school_year')
        .in('student_record_id', idChunk)
        .order('subject', { ascending: true });
      q = applySchoolYearFilter(q, currentSy);
      return q;
    }, { pageSize });

    // Strict school-year compatibility (T2.4): NEVER fall back to label-only reads when school_year_id is missing.
    if (res.error && isSpecificMissingColumnError(res.error, ['school_year_id'])) {
      const compatErr = new Error(
        'School-year compatibility error: grades table is missing required school_year_id column.'
      );
      compatErr.code = 'SCHEMA_INCOMPATIBLE';
      logDbError('teacherRoster.fetchScopedRecordedSubjects(schema-incompatible)', res.error);
      return {
        ok: false,
        subjects: [],
        subjectsBySectionKey: {},
        subjectsByGrade: {},
        error: compatErr,
        compatibilityError: true,
      };
    }

    if (res.error) {
      logDbError('teacherRoster.fetchScopedRecordedSubjects', res.error);
      return {
        ok: false,
        subjects: [],
        subjectsBySectionKey: {},
        subjectsByGrade: {},
        error: res.error,
      };
    }

    for (const row of res.data ?? []) {
      const stu = studentById.get(String(row.student_record_id));
      if (!stu || !row.subject || !recordMatchesSchoolYear(row, currentSy)) continue;
      const subj = String(row.subject).trim();
      if (!subj) continue;
      allFound.add(subj);

      const secKey = stu.section_key || makeSectionKey(stu.grade_level, stu.section_name);
      if (secKey) {
        if (!bySectionKey.has(secKey)) bySectionKey.set(secKey, new Set());
        bySectionKey.get(secKey).add(subj);
      }
      const glKey = stu.grade_level ? String(stu.grade_level) : '';
      if (glKey) {
        if (!byGrade.has(glKey)) byGrade.set(glKey, new Set());
        byGrade.get(glKey).add(subj);
      }
    }
  }

  const subjectsBySectionKey = {};
  for (const [k, set] of bySectionKey.entries()) {
    subjectsBySectionKey[k] = Array.from(set).sort((a, b) => a.localeCompare(b));
  }
  const subjectsByGrade = {};
  for (const [k, set] of byGrade.entries()) {
    subjectsByGrade[k] = Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  return {
    ok: true,
    subjects: Array.from(allFound).sort((a, b) => a.localeCompare(b)),
    subjectsBySectionKey,
    subjectsByGrade,
    error: null,
  };
}

/**
 * Load attendance strictly scoped to validated teacher identity, assignment scope, bound roster membership,
 * selected date, and selected school year (`school_year_id` / `school_year`, with targeted 42703 fallback).
 */
export async function fetchScopedAttendance({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  assignmentScope,
  rosterContext,
  studentIds = [],
  date = '',
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  if (!supabase) {
    return {
      ok: false,
      data: [],
      error: new Error('Database client is unavailable.'),
      compatibilityWarning: null,
    };
  }

  const selection = validateAuthorizedStudentSelection({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope,
    rosterContext,
    studentIds,
  });
  if (!selection.ok) {
    return {
      ok: false,
      data: [],
      error: new Error(selection.error),
      compatibilityWarning: null,
    };
  }

  if (!date || selection.students.length === 0) {
    return { ok: true, data: [], error: null, compatibilityWarning: null };
  }

  const { students: authorizedStudents } = selection;
  const authorizedIdSet = new Set(authorizedStudents.map(s => String(s.student_record_id)));
  const uniqueIds = authorizedStudents.map(s => s.student_record_id);

  const allRecords = [];
  let compatibilityWarning = null;

  for (const idChunk of chunkArray(uniqueIds, ID_CHUNK_SIZE)) {
    const buildPrimary = () => {
      let q = supabase
        .from('attendance')
        .select('student_record_id, status, school_year_id, school_year, date')
        .eq('date', date)
        .in('student_record_id', idChunk)
        .order('student_record_id', { ascending: true });
      q = applySchoolYearFilter(q, currentSy);
      return q;
    };

    const res = await fetchAllPaginated(buildPrimary, { pageSize });

    // Strict school-year compatibility (T2.4): NEVER fall back to label-only or date-only attendance reads.
    if (res.error && isSpecificMissingColumnError(res.error, ['school_year_id', 'school_year'])) {
      const compatErr = new Error(
        'School-year compatibility error: attendance table is missing required school_year_id or school_year columns. Editing and saving are disabled until the schema is updated.'
      );
      compatErr.code = 'SCHEMA_INCOMPATIBLE';
      logDbError('teacherRoster.fetchScopedAttendance(schema-incompatible)', res.error);
      return { ok: false, data: [], error: compatErr, compatibilityWarning: null, compatibilityError: true };
    }

    if (res.error) {
      logDbError('teacherRoster.fetchScopedAttendance', res.error);
      return { ok: false, data: [], error: res.error, compatibilityWarning };
    }

    for (const row of res.data ?? []) {
      if (!authorizedIdSet.has(String(row.student_record_id))) continue;
      if (row.date && String(row.date).slice(0, 10) !== String(date).slice(0, 10)) continue;
      if (recordMatchesSchoolYear(row, currentSy, { allowDateRangeFallback: false })) {
        allRecords.push(row);
      }
    }
  }

  return { ok: true, data: allRecords, error: null, compatibilityWarning };
}

/**
 * Resolve a student's academic snapshot (grade level, section, strand, grants) for a specific S.Y.,
 * reading from enrollments + sections so historical school years reflect past grade/section records.
 */
export async function fetchStudentSySnapshot(
  supabase,
  profile,
  currentSy,
  { isHistoricalYear = false } = {}
) {
  const fallback = {
    enrolled: !isHistoricalYear && !profile?.is_archived,
    gradeLevel: isHistoricalYear ? null : (profile?.grade_level ?? null),
    sectionId: isHistoricalYear ? '' : (profile?.current_section_id ?? ''),
    sectionName: isHistoricalYear ? '' : (profile?.section_name ?? ''),
    strandId: isHistoricalYear ? '' : (profile?.current_strand_id ?? ''),
    strandCode: null,
    scholarshipId: isHistoricalYear ? '' : (profile?.scholarship_id ?? ''),
    secondaryScholarshipId: isHistoricalYear ? '' : (profile?.secondary_scholarship_id ?? ''),
    enrollmentType: profile?.student_type || 'Continuing',
    enrollmentStatus: isHistoricalYear ? 'Not Enrolled' : (profile?.status || 'Active'),
  };

  if (!supabase || !profile?.student_record_id || !currentSy?.id) {
    if (fallback.strandId && supabase) {
      const { data: stRow } = await supabase
        .from('shs_strands')
        .select('strand_code')
        .eq('id', fallback.strandId)
        .maybeSingle();
      fallback.strandCode = stRow?.strand_code ?? null;
    }
    return fallback;
  }

  const { data: enrRows, error: enrErr } = await supabase
    .from('enrollments')
    .select(
      'id, grade_level, section_id, strand_id, scholarship_id, secondary_scholarship_id, enrollment_type, enrollment_status, created_at'
    )
    .eq('student_record_id', profile.student_record_id)
    .eq('school_year_id', currentSy.id)
    .order('created_at', { ascending: false });
  if (enrErr) logDbError('teacherRoster.fetchStudentSySnapshot(enrollments)', enrErr);

  const enr =
    (enrRows ?? []).find(e => !['Dropped', 'Transferred Out'].includes(e.enrollment_status)) ||
    (enrRows ?? [])[0] ||
    null;

  if (!enr) {
    if (fallback.strandId) {
      const { data: stRow } = await supabase
        .from('shs_strands')
        .select('strand_code')
        .eq('id', fallback.strandId)
        .maybeSingle();
      fallback.strandCode = stRow?.strand_code ?? null;
    }
    return fallback;
  }

  const effectiveSectionId =
    enr.section_id || (!isHistoricalYear ? profile.current_section_id : '') || '';
  const effectiveStrandId =
    enr.strand_id || (!isHistoricalYear ? profile.current_strand_id : '') || '';

  const [secRes, strandRes] = await Promise.all([
    effectiveSectionId
      ? supabase
          .from('sections')
          .select('id, section_name')
          .eq('id', effectiveSectionId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    effectiveStrandId
      ? supabase
          .from('shs_strands')
          .select('strand_code')
          .eq('id', effectiveStrandId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    enrolled: !['Dropped', 'Transferred Out'].includes(enr.enrollment_status),
    gradeLevel: enr.grade_level ?? fallback.gradeLevel,
    sectionId: effectiveSectionId,
    sectionName: secRes.data?.section_name || (!isHistoricalYear ? profile.section_name : '') || '',
    strandId: effectiveStrandId,
    strandCode: strandRes.data?.strand_code ?? null,
    scholarshipId: enr.scholarship_id || (!isHistoricalYear ? profile.scholarship_id : '') || '',
    secondaryScholarshipId:
      enr.secondary_scholarship_id ||
      (!isHistoricalYear ? profile.secondary_scholarship_id : '') ||
      '',
    enrollmentType: enr.enrollment_type || profile.student_type || 'Continuing',
    enrollmentStatus: enr.enrollment_status || 'Enrolled',
  };
}
