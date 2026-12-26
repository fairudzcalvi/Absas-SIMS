import { logDbError } from '../lib/supabaseClient.js';
import {
  DEFAULT_PAGE_SIZE,
  ID_CHUNK_SIZE,
  chunkArray,
  fetchAllPaginated,
  quotePostgrestFilterValue,
  getTeacherIdentityKey,
  resolveSchoolYearIdentity,
  validateTeacherAuthorizationContext,
  validateAuthorizedStudentSelection,
  isStudentInAssignmentScope,
  canTeacherEditGrade,
  canTeacherEditStudent,
} from './teacherRoster.js';

/**
 * Identity-preserving grade write strategy (Batch T2.1.1):
 * - Local SQL declares UNIQUE(student_record_id, subject, quarter, school_year) on text `school_year`
 *   rather than UUID `school_year_id`. Using PostgREST `.upsert(..., { onConflict })` on that text key
 *   can overwrite a historical row whose `school_year_id` contradicts its text `school_year` label.
 * - Therefore grade writes NEVER use text-label `.upsert()`. Existing verified records use targeted
 *   assessment-only `.update()`, new records use `.insert()`-only with complete academic identity, and
 *   contradictory records fail closed without automatic normalization or overwrite.
 */
export const GRADE_MUTATION_STRATEGY = 'identity-preserving-update-insert-only';

export const VALID_ATTENDANCE_STATUSES = ['Present', 'Absent', 'Late', 'Excused'];
export const VALID_QUARTERS = ['1Q', '2Q', '3Q', '4Q'];
export const GRADE_SCORE_FIELDS = [
  'written_works',
  'performance_tasks',
  'quarterly_assessment',
  'participation',
];
export const GRADE_ASSESSMENT_NUMERIC_FIELDS = [
  ...GRADE_SCORE_FIELDS,
  'quarter_grade',
];
export const GRADE_ASSESSMENT_FIELDS = [
  ...GRADE_ASSESSMENT_NUMERIC_FIELDS,
  'remarks',
];

export const GRADE_IDENTITY_SELECT_COLUMNS =
  'grade_id, student_record_id, subject, quarter, school_year_id, school_year';

export const GRADE_ASSESSMENT_SELECT_COLUMNS =
  'grade_id, student_record_id, subject, quarter, school_year_id, school_year, written_works, performance_tasks, quarterly_assessment, participation, quarter_grade, remarks';

export const MUTATION_OUTCOMES = Object.freeze({
  SUCCESS: 'success',
  BLOCKED: 'blocked',
  FAILED: 'failed',
  PARTIAL: 'partial',
  UNKNOWN: 'unknown',
  STALE_CONTEXT: 'stale_context',
});

const VALID_ATTENDANCE_STATUS_MAP = new Map(
  VALID_ATTENDANCE_STATUSES.map(status => [status.toLowerCase(), status])
);
const VALID_QUARTER_SET = new Set(VALID_QUARTERS);

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoCalendarDate(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function normalizeRecordIdentifier(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    return Number.isSafeInteger(n) && n > 0 ? n : str;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str)) {
    return str;
  }
  return null;
}

function hasNumericValue(val) {
  if (val === '' || val === null || val === undefined || typeof val === 'boolean') return false;
  const num = Number(val);
  return Number.isFinite(num);
}

export function hasAnyGradeData(entry) {
  if (!entry || typeof entry !== 'object') return false;
  return (
    hasNumericValue(entry.written_works) ||
    hasNumericValue(entry.performance_tasks) ||
    hasNumericValue(entry.quarterly_assessment) ||
    hasNumericValue(entry.participation) ||
    hasNumericValue(entry.quarter_grade) ||
    Boolean(String(entry.remarks ?? '').trim())
  );
}

export function isSchemaCompatibilityError(err) {
  if (!err) return false;
  const code = String(err.code || '').trim().toUpperCase();
  if (code === '42P10' || code === '42703' || code === 'PGRST204' || code === '42P01') {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('no unique or exclusion constraint') ||
    msg.includes('on conflict') ||
    msg.includes('schema cache') ||
    /column\s+["'`]?[a-z0-9_.]+["'`]?\s+does not exist/i.test(msg) ||
    /could not find the ['"]?[a-z0-9_]+['"]? column/i.test(msg)
  );
}

export function isUniqueConstraintError(err) {
  if (!err) return false;
  const code = String(err.code || '').trim().toUpperCase();
  if (code === '23505') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('duplicate key') || msg.includes('unique constraint');
}

export function isPermissionError(err) {
  if (!err) return false;
  const code = String(err.code || '').trim().toUpperCase();
  if (code === '42501') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('row-level security') || msg.includes('permission denied');
}

export function isNetworkUncertainError(err) {
  if (!err) return false;
  if (err.isNetworkError === true || err.name === 'AbortError') return true;
  const code = String(err.code || '').trim().toUpperCase();
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'NETWORK_ERROR') {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('connection lost')
  );
}

/**
 * Translates database/transport failures into safe, actionable user-facing messages
 * without exposing SQL internals, table details, credentials, or student PII.
 */
export function formatSafeMutationError(err, fallback = 'Some records could not be saved.') {
  if (isSchemaCompatibilityError(err)) {
    return 'The database does not support safe school-year saving.';
  }
  if (isUniqueConstraintError(err)) {
    return 'A conflicting record already exists for this selection. Reload records before trying again.';
  }
  if (isPermissionError(err)) {
    return 'You are not authorized to edit these records.';
  }
  if (isNetworkUncertainError(err)) {
    return 'A network interruption occurred while saving. Reload records to verify what was saved before trying again.';
  }
  return fallback;
}

/**
 * Strict writable school-year guard for ALL grade and attendance mutations.
 * Requires a resolved school_year_id AND year_label, and requires the year to be active (non-historical).
 * Never substitutes defaults, calendar years, or previous selections.
 */
export function validateWritableSchoolYear(
  currentSy,
  {
    isHistoricalYear = false,
    academicInfoLoading = false,
    academicInfoError = '',
    hasActiveSchoolYear = true,
  } = {}
) {
  if (academicInfoError) {
    return {
      ok: false,
      code: 'ACADEMIC_CONTEXT_ERROR',
      message: 'School year configuration could not be verified. Refresh before saving.',
      sy: null,
    };
  }
  if (academicInfoLoading) {
    return {
      ok: false,
      code: 'ACADEMIC_CONTEXT_REFRESHING',
      message: 'School year configuration is refreshing. Wait a moment before saving.',
      sy: null,
    };
  }
  const sy = resolveSchoolYearIdentity(currentSy);
  if (!sy.id) {
    return {
      ok: false,
      code: 'MISSING_SCHOOL_YEAR_ID',
      message: 'A valid school year must be selected before saving.',
      sy: null,
    };
  }
  if (!sy.yearLabel) {
    return {
      ok: false,
      code: 'MISSING_SCHOOL_YEAR_LABEL',
      message: 'The selected school year information is incomplete. Reload before saving.',
      sy: null,
    };
  }
  if (hasActiveSchoolYear === false) {
    return {
      ok: false,
      code: 'NO_ACTIVE_SCHOOL_YEAR',
      message: 'No active school year is configured. This view is read-only.',
      sy,
    };
  }
  if (Boolean(isHistoricalYear) || currentSy?.is_active !== true) {
    return {
      ok: false,
      code: 'HISTORICAL_SCHOOL_YEAR',
      message: 'This school year is read-only.',
      sy,
    };
  }
  return { ok: true, code: null, message: '', sy };
}

/**
 * Validates that a grading quarter is explicitly selected, valid, belongs to the target school year,
 * and is verified open (never defaults missing quarter records to open).
 */
export function validateWritableQuarter({
  quarter,
  sy,
  quarterRecord = null,
  quarterState = null,
  gradingLocked = false,
} = {}) {
  const normalizedQuarter = typeof quarter === 'string' ? quarter.trim().toUpperCase() : '';
  if (!normalizedQuarter || !VALID_QUARTER_SET.has(normalizedQuarter)) {
    return {
      ok: false,
      code: 'INVALID_QUARTER',
      message: 'Please select a valid grading quarter before saving.',
      quarter: '',
      quarterNumber: null,
    };
  }

  const quarterNumber = Number(normalizedQuarter.replace('Q', ''));
  if (gradingLocked === true) {
    return {
      ok: false,
      code: 'QUARTER_LOCKED',
      message: 'Grading is currently closed for this quarter.',
      quarter: normalizedQuarter,
      quarterNumber,
    };
  }

  const effectiveRecord = quarterRecord ?? quarterState?.quarterRecord ?? null;
  if (quarterState && quarterState.status !== 'open') {
    return {
      ok: false,
      code: 'QUARTER_LOCKED',
      message: 'Grading is currently closed or could not be verified for this quarter.',
      quarter: normalizedQuarter,
      quarterNumber,
    };
  }

  if (!effectiveRecord || typeof effectiveRecord !== 'object') {
    return {
      ok: false,
      code: 'MISSING_QUARTER_RECORD',
      message: 'Grading quarter configuration could not be verified. Reload before saving.',
      quarter: normalizedQuarter,
      quarterNumber,
    };
  }

  const recSyId =
    effectiveRecord.school_year_id !== null && effectiveRecord.school_year_id !== undefined
      ? String(effectiveRecord.school_year_id).trim()
      : '';
  if (!sy?.id || recSyId !== sy.id) {
    return {
      ok: false,
      code: 'QUARTER_SCHOOL_YEAR_MISMATCH',
      message: 'The selected grading quarter does not match the active school year. Reload before saving.',
      quarter: normalizedQuarter,
      quarterNumber,
    };
  }

  if (Number(effectiveRecord.quarter_number) !== quarterNumber) {
    return {
      ok: false,
      code: 'QUARTER_NUMBER_MISMATCH',
      message: 'The selected grading quarter could not be verified. Reload before saving.',
      quarter: normalizedQuarter,
      quarterNumber,
    };
  }

  if (effectiveRecord.is_grading_open !== true) {
    return {
      ok: false,
      code: 'QUARTER_CLOSED',
      message: 'Grading is currently closed for this quarter.',
      quarter: normalizedQuarter,
      quarterNumber,
    };
  }

  return {
    ok: true,
    code: null,
    message: '',
    quarter: normalizedQuarter,
    quarterNumber,
  };
}

/**
 * Validates an attendance date as a real ISO calendar date (YYYY-MM-DD) and enforces
 * authoritative school-year start/end date boundaries when configured (rejecting ambiguous bounds).
 */
export function validateAttendanceDateForSchoolYear(date, sy) {
  const normalizedDate = typeof date === 'string' ? date.trim() : '';
  if (!isValidIsoCalendarDate(normalizedDate)) {
    return {
      ok: false,
      code: 'INVALID_DATE',
      message: 'Please select a valid attendance date.',
      date: '',
    };
  }

  const rawStart = sy?.startDate ? String(sy.startDate).trim().slice(0, 10) : '';
  const rawEnd = sy?.endDate ? String(sy.endDate).trim().slice(0, 10) : '';
  const hasStart = Boolean(rawStart);
  const hasEnd = Boolean(rawEnd);

  if (hasStart !== hasEnd) {
    return {
      ok: false,
      code: 'AMBIGUOUS_SCHOOL_YEAR_DATES',
      message: 'School year date boundaries are incomplete. Contact an administrator before saving attendance.',
      date: '',
    };
  }

  if (hasStart && hasEnd) {
    if (!isValidIsoCalendarDate(rawStart) || !isValidIsoCalendarDate(rawEnd) || rawStart > rawEnd) {
      return {
        ok: false,
        code: 'AMBIGUOUS_SCHOOL_YEAR_DATES',
        message: 'School year date boundaries are invalid. Contact an administrator before saving attendance.',
        date: '',
      };
    }
    if (normalizedDate < rawStart || normalizedDate > rawEnd) {
      return {
        ok: false,
        code: 'DATE_OUT_OF_SCHOOL_YEAR_RANGE',
        message: 'The selected date is outside the selected school year dates.',
        date: '',
      };
    }
  }

  return { ok: true, code: null, message: '', date: normalizedDate };
}

/**
 * Synchronous submission lock & context tracker that prevents rapid double-clicks
 * and detects mid-flight teacher, school-year, class, subject, quarter, or date changes.
 */
export function createMutationSubmissionGuard() {
  let inFlight = false;
  let currentToken = 0;
  let invalidatedToken = 0;
  let activeContextKey = '';

  return {
    begin(contextKey = '') {
      if (inFlight) {
        return {
          acquired: false,
          token: null,
          reason: 'A save is already in progress.',
        };
      }
      inFlight = true;
      currentToken += 1;
      activeContextKey = String(contextKey ?? '');
      return {
        acquired: true,
        token: currentToken,
        reason: null,
      };
    },
    isCurrent(token, latestContextKey = activeContextKey) {
      if (!token || token !== currentToken) return false;
      if (invalidatedToken >= token) return false;
      return String(latestContextKey ?? '') === activeContextKey;
    },
    invalidate() {
      invalidatedToken = currentToken;
    },
    finish(token) {
      if (token && token === currentToken) {
        inFlight = false;
      }
    },
    isInFlight() {
      return inFlight;
    },
  };
}

export function buildGradeMutationContextKey({
  profile,
  currentSy,
  isHistoricalYear = false,
  gradeFilter = '',
  sectionFilter = '',
  subject = '',
  quarter = '',
  pageContextStatus = '',
  pageContextWritable = null,
  academicInfoLoading = false,
  academicInfoError = '',
  hasActiveSchoolYear = true,
} = {}) {
  const teacherId = getTeacherIdentityKey(profile);
  const sy = resolveSchoolYearIdentity(currentSy);
  const baseParts = [
    teacherId,
    sy.id,
    sy.yearLabel,
    isHistoricalYear ? '1' : '0',
    String(gradeFilter || '').trim(),
    String(sectionFilter || '').trim(),
    String(subject || '').trim().toLowerCase(),
    String(quarter || '').trim().toUpperCase(),
  ];
  if (
    pageContextStatus ||
    pageContextWritable !== null ||
    academicInfoLoading ||
    academicInfoError ||
    hasActiveSchoolYear === false
  ) {
    baseParts.push(
      String(pageContextStatus || ''),
      pageContextWritable === null ? '' : pageContextWritable ? '1' : '0',
      academicInfoLoading ? '1' : '0',
      academicInfoError ? '1' : '0',
      hasActiveSchoolYear === false ? '0' : '1'
    );
  }
  return baseParts.join('|');
}

export function buildAttendanceMutationContextKey({
  profile,
  currentSy,
  isHistoricalYear = false,
  gradeFilter = '',
  sectionFilter = '',
  date = '',
  pageContextStatus = '',
  pageContextWritable = null,
  academicInfoLoading = false,
  academicInfoError = '',
  hasActiveSchoolYear = true,
} = {}) {
  const teacherId = getTeacherIdentityKey(profile);
  const sy = resolveSchoolYearIdentity(currentSy);
  const baseParts = [
    teacherId,
    sy.id,
    sy.yearLabel,
    isHistoricalYear ? '1' : '0',
    String(gradeFilter || '').trim(),
    String(sectionFilter || '').trim(),
    String(date || '').trim(),
  ];
  if (
    pageContextStatus ||
    pageContextWritable !== null ||
    academicInfoLoading ||
    academicInfoError ||
    hasActiveSchoolYear === false
  ) {
    baseParts.push(
      String(pageContextStatus || ''),
      pageContextWritable === null ? '' : pageContextWritable ? '1' : '0',
      academicInfoLoading ? '1' : '0',
      academicInfoError ? '1' : '0',
      hasActiveSchoolYear === false ? '0' : '1'
    );
  }
  return baseParts.join('|');
}

/**
 * Format a clear user-facing mutation error message that distinguishes:
 * 1) Confirmed partial completion (earlier writes succeeded, later step failed or uncertain),
 * 2) Uncertain network/timeout outcome with zero confirmed writes,
 * 3) Standard non-partial failure.
 * Never suggests an automatic retry occurred; always instructs reload when partial or uncertain.
 */
export function formatMutationFailureMessage({
  entityLabel = 'record',
  deletedCount = 0,
  updatedCount = 0,
  insertedCount = 0,
  failedPhase = 'remaining changes',
  error = null,
  uncertain = false,
  fallback = 'Some records could not be saved.',
} = {}) {
  const parts = [];
  if (deletedCount > 0) parts.push(`${deletedCount} ${entityLabel} deletion${deletedCount === 1 ? '' : 's'}`);
  if (updatedCount > 0) parts.push(`${updatedCount} ${entityLabel} update${updatedCount === 1 ? '' : 's'}`);
  if (insertedCount > 0) parts.push(`${insertedCount} ${entityLabel} insert${insertedCount === 1 ? '' : 's'}`);

  if (parts.length > 0) {
    const confirmedSummary = parts.join(', ');
    if (uncertain) {
      return `Partial save: ${confirmedSummary} completed, but ${failedPhase} encountered an uncertain network or timeout outcome. No automatic retry was performed. Reload records to verify before retrying.`;
    }
    return `Partial save: ${confirmedSummary} completed, but ${failedPhase} failed. No automatic retry was performed. Reload records to verify before retrying.`;
  }

  if (uncertain) {
    return 'Save outcome is uncertain due to a network or timeout error. No earlier writes were confirmed and no automatic retry was performed. Reload records to verify before retrying.';
  }

  return formatSafeMutationError(error, fallback);
}

function makeGradeResult({
  ok = false,
  outcome = MUTATION_OUTCOMES.BLOCKED,
  code = null,
  message = '',
  deletedIds = [],
  savedRows = [],
  updatedCount = 0,
  insertedCount = 0,
  staleContext = false,
  needsReload = false,
} = {}) {
  return {
    ok,
    outcome,
    code,
    message,
    deletedIds,
    savedRows,
    updatedCount,
    insertedCount,
    staleContext,
    needsReload,
  };
}

function makeAttendanceResult({
  ok = false,
  outcome = MUTATION_OUTCOMES.BLOCKED,
  code = null,
  message = '',
  savedRecords = [],
  updatedCount = 0,
  insertedCount = 0,
  staleContext = false,
  needsReload = false,
} = {}) {
  return {
    ok,
    outcome,
    code,
    message,
    savedRecords,
    updatedCount,
    insertedCount,
    staleContext,
    needsReload,
  };
}

function checkRowMatchesExpectedSubjectQuarter(row, expectedSubject, expectedQuarter) {
  if (row.subject === undefined || row.subject === null) return false;
  if (String(row.subject).trim().toLowerCase() !== expectedSubject.toLowerCase()) {
    return false;
  }
  if (row.quarter === undefined || row.quarter === null) return false;
  if (String(row.quarter).trim().toUpperCase() !== expectedQuarter.toUpperCase()) {
    return false;
  }
  return true;
}

/**
 * Strictly classifies a grade row's school-year identity against the active school year `(sy.id, sy.yearLabel)`.
 * Rejects any contradiction between `school_year_id` and `school_year` text, as well as unattributed records.
 */
export function classifyGradeRowSchoolYear(row, sy) {
  if (!row || typeof row !== 'object' || !sy?.id || !sy?.yearLabel) {
    return 'unattributed';
  }
  const rowSyId =
    row.school_year_id !== null && row.school_year_id !== undefined
      ? String(row.school_year_id).trim()
      : '';
  const rowSyLabel =
    row.school_year !== null && row.school_year !== undefined
      ? String(row.school_year).trim()
      : '';

  if (rowSyId && rowSyLabel) {
    if (rowSyId === sy.id && rowSyLabel === sy.yearLabel) return 'active_match';
    if (rowSyId !== sy.id && rowSyLabel === sy.yearLabel) return 'contradictory_historical_id';
    if (rowSyId === sy.id && rowSyLabel !== sy.yearLabel) return 'contradictory_label';
    return 'other_school_year';
  }

  if (rowSyId && !rowSyLabel) {
    return rowSyId === sy.id ? 'contradictory_label' : 'other_school_year';
  }

  if (!rowSyId && rowSyLabel) {
    return rowSyLabel === sy.yearLabel ? 'unattributed_same_label' : 'other_school_year';
  }

  return 'unattributed';
}

/**
 * Extracts an assessment-only mutation patch from a submitted entry:
 * - Omitted (`undefined`) fields are NEVER included in an UPDATE patch (preserving existing DB values).
 * - Explicitly supplied `''` or `null` clears that field to `null`.
 * - Immutable academic identity fields are NEVER included in an UPDATE patch.
 */
function extractAssessmentPatch(entry) {
  const patch = {};
  for (const field of GRADE_ASSESSMENT_NUMERIC_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(entry, field) || entry[field] === undefined) {
      continue;
    }
    const raw = entry[field];
    patch[field] = hasNumericValue(raw) ? Number(raw) : null;
  }
  if (Object.prototype.hasOwnProperty.call(entry, 'remarks') && entry.remarks !== undefined) {
    const rawRemarks = entry.remarks;
    if (rawRemarks === null) {
      patch.remarks = null;
    } else {
      const str = String(rawRemarks);
      patch.remarks = str.trim() === '' ? null : str;
    }
  }
  return patch;
}

function buildNewGradeAssessmentFields(entry) {
  const patch = extractAssessmentPatch(entry);
  return {
    written_works: Object.prototype.hasOwnProperty.call(patch, 'written_works') ? patch.written_works : null,
    performance_tasks: Object.prototype.hasOwnProperty.call(patch, 'performance_tasks') ? patch.performance_tasks : null,
    quarterly_assessment: Object.prototype.hasOwnProperty.call(patch, 'quarterly_assessment') ? patch.quarterly_assessment : null,
    participation: Object.prototype.hasOwnProperty.call(patch, 'participation') ? patch.participation : null,
    quarter_grade: Object.prototype.hasOwnProperty.call(patch, 'quarter_grade') ? patch.quarter_grade : null,
    remarks: Object.prototype.hasOwnProperty.call(patch, 'remarks') ? patch.remarks : null,
  };
}

function mergeExistingWithAssessmentPatch(existingRow, patch) {
  const merged = {};
  for (const field of GRADE_ASSESSMENT_FIELDS) {
    merged[field] = Object.prototype.hasOwnProperty.call(patch, field)
      ? patch[field]
      : (existingRow?.[field] ?? null);
  }
  return merged;
}

/**
 * Identity-preserving grade save engine (Batch T2.1.1 + Batch T2.2 minimum-data privacy).
 * - Prevalidates teacher identity, writable active school year, open quarter, optional gradesLoadState,
 *   assignment scope, bound roster membership, subject edit authorization, and score ranges before any DB call.
 * - Step 1 (Identity-Only Conflict Detection): queries `public.grades` for ONLY the 6 academic identity fields
 *   (`grade_id, student_record_id, subject, quarter, school_year_id, school_year`) scoped to authorized
 *   students, subject, quarter, and potentially conflicting school-year identifiers. Historical assessment
 *   scores, participation, and remarks are NEVER retrieved during conflict detection.
 * - Fails closed on any conflicting school-year ID vs. text label, unattributed record, duplicate active
 *   record, wrong-student/wrong-subject/wrong-quarter `grade_id`, or existing unseen active-year record
 *   BEFORE any assessment retrieval or write occurs.
 * - Step 2 (Authorized Active-S.Y. Assessment Retrieval): ONLY after all academic identities pass validation
 *   and ONLY for verified active-school-year `grade_id`s needed for targeted update or intentional clear,
 *   retrieves existing assessment fields under strict canonical `(grade_id, student_record_id, subject,
 *   quarter, school_year_id, school_year)` filters (zero assessment queries for insert-only batches, zero
 *   fallback to broader queries on error or missing column).
 * - Existing verified grades use targeted assessment-only `.update()` (never rewriting immutable academic
 *   identity fields, never nulling omitted fields, verifying exact single returned row).
 * - Brand-new grades use `.insert()`-only with complete canonical academic identity (never text-label
 *   `.upsert()`, never auto-overwriting on `23505` duplicate-key conflict).
 * - Intentional full clears use strictly scoped `.delete()` bound to grade_id + student + subject + quarter
 *   + school_year_id + school_year, verifying exact returned deleted row.
 * - Note: multi-request lookup + delete/update/insert is NOT a database transaction; partial completion
 *   is explicitly surfaced with `needsReload: true` and never blindly retried.
 */
export async function saveTeacherGrades({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  academicInfoLoading = false,
  academicInfoError = '',
  hasActiveSchoolYear = true,
  pageContext = null,
  assignmentScope,
  rosterContext,
  subject,
  quarter,
  quarterRecord = null,
  quarterState = null,
  gradingLocked = false,
  gradesLoadState = null,
  entries = [],
  submissionGuard = null,
  getContextKey = null,
  isContextValid = null,
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  let lockToken = null;
  const readContextKey = () => (typeof getContextKey === 'function' ? String(getContextKey() ?? '') : '');
  const initialContextKey = readContextKey();

  if (submissionGuard) {
    const acquired = submissionGuard.begin(initialContextKey);
    if (!acquired.acquired) {
      return makeGradeResult({
        ok: false,
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'DUPLICATE_SUBMISSION',
        message: acquired.reason || 'A save is already in progress.',
      });
    }
    lockToken = acquired.token;
  }

  const isContextStillCurrent = () => {
    if (typeof isContextValid === 'function' && !isContextValid()) {
      return false;
    }
    if (submissionGuard && !submissionGuard.isCurrent(lockToken, readContextKey())) {
      return false;
    }
    if (typeof getContextKey === 'function' && readContextKey() !== initialContextKey) {
      return false;
    }
    return true;
  };

  try {
    if (!supabase) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NO_DATABASE_CLIENT',
        message: 'Database connection is unavailable.',
      });
    }

    if (gradesLoadState && gradesLoadState.status !== 'loaded') {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'GRADES_LOAD_UNVERIFIED',
        message: 'Grade data could not be verified. Reload records before saving.',
        needsReload: true,
      });
    }

    const syCheck = validateWritableSchoolYear(currentSy, {
      isHistoricalYear,
      academicInfoLoading,
      academicInfoError,
      hasActiveSchoolYear,
    });
    if (!syCheck.ok) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: syCheck.code,
        message: syCheck.message,
      });
    }
    if (pageContext && (!pageContext.ok || !pageContext.writable)) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: pageContext.status === 'refreshing_readonly' ? 'ACADEMIC_CONTEXT_REFRESHING' : 'ACADEMIC_CONTEXT_UNVERIFIED',
        message: pageContext.message || 'Academic authorization context is not currently writable.',
      });
    }
    const { sy } = syCheck;

    const quarterCheck = validateWritableQuarter({
      quarter,
      sy,
      quarterRecord,
      quarterState,
      gradingLocked,
    });
    if (!quarterCheck.ok) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: quarterCheck.code,
        message: quarterCheck.message,
      });
    }
    const normalizedQuarter = quarterCheck.quarter;

    const trimmedSubject = typeof subject === 'string' ? subject.trim() : '';
    if (!trimmedSubject) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'MISSING_SUBJECT',
        message: 'Please select a subject before saving grades.',
      });
    }

    const auth = validateTeacherAuthorizationContext({
      profile,
      currentSy,
      isHistoricalYear,
      assignmentScope,
    });
    if (!auth.ok) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'INVALID_AUTHORIZATION_SCOPE',
        message: 'Your class authorization could not be verified. Reload records before saving.',
      });
    }
    if (!auth.isElevated && !auth.hasAnyAssignment) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NO_ASSIGNED_CLASSES',
        message: 'You are not authorized to edit this subject.',
      });
    }

    if (!Array.isArray(entries) || entries.length === 0) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'EMPTY_BATCH',
        message: 'Enter at least one student grade before saving.',
      });
    }

    // Validate rosterContext binding and every requested student ID before inspecting rows
    const rawStudentIds = [];
    const seenStudentKeys = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') {
        return makeGradeResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'MALFORMED_ENTRY',
          message: 'One or more grade entries are invalid. Reload records before saving.',
        });
      }
      const stuId = entry.student_record_id;
      if (stuId === null || stuId === undefined || String(stuId).trim() === '') {
        return makeGradeResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'UNAUTHORIZED_STUDENT',
          message: 'One or more selected students are not authorized in this class.',
        });
      }
      const stuKey = String(stuId).trim();
      if (seenStudentKeys.has(stuKey)) {
        return makeGradeResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'DUPLICATE_STUDENT_ENTRY',
          message: 'Duplicate student grade entries detected. Reload records before saving.',
        });
      }
      seenStudentKeys.add(stuKey);
      rawStudentIds.push(stuId);
    }

    const selection = validateAuthorizedStudentSelection({
      profile,
      currentSy,
      isHistoricalYear,
      assignmentScope,
      rosterContext,
      studentIds: rawStudentIds,
    });
    if (!selection.ok) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'INVALID_ROSTER_CONTEXT',
        message: 'Your class roster could not be verified. Reload records before saving.',
      });
    }

    // All-or-nothing client-side prevalidation before ANY database lookup or mutation
    const resolvedByKey = new Map(
      selection.students.map(stu => [String(stu.student_record_id), stu])
    );
    const candidateEntries = [];

    for (const entry of entries) {
      const stuKey = String(entry.student_record_id).trim();
      const resolvedStudent = resolvedByKey.get(stuKey);
      if (!resolvedStudent || !isStudentInAssignmentScope(assignmentScope, resolvedStudent)) {
        return makeGradeResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'UNAUTHORIZED_STUDENT',
          message: 'One or more selected students are not in your authorized roster for this school year.',
        });
      }

      if (!canTeacherEditGrade({ assignmentScope, student: resolvedStudent, subject: trimmedSubject })) {
        return makeGradeResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'UNAUTHORIZED_SUBJECT',
          message: 'You are not authorized to edit this subject.',
        });
      }

      // Score validation (0..100 inclusive) across all supplied numeric fields
      for (const field of GRADE_ASSESSMENT_NUMERIC_FIELDS) {
        const rawVal = entry[field];
        if (rawVal === '' || rawVal === null || rawVal === undefined) continue;
        const num = Number(rawVal);
        if (!Number.isFinite(num) || num < 0 || num > 100) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'INVALID_SCORE',
            message: 'Scores must be valid numbers between 0 and 100.',
          });
        }
      }

      const hasGradeIdRaw =
        entry.grade_id !== null && entry.grade_id !== undefined && String(entry.grade_id).trim() !== '';
      let validGradeId = null;
      if (hasGradeIdRaw) {
        validGradeId = normalizeRecordIdentifier(entry.grade_id);
        if (validGradeId === null) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'INVALID_GRADE_ID',
            message: 'A grade record identifier is invalid. Reload records before saving.',
          });
        }

        // Prevalidate supplied loaded-row metadata if present (catches stale/wrong-S.Y./wrong-subject/quarter before querying)
        const existingSyId =
          entry.existingRowSchoolYearId !== undefined
            ? entry.existingRowSchoolYearId
            : entry.school_year_id;
        const existingSyLabel =
          entry.existingRowSchoolYear !== undefined
            ? entry.existingRowSchoolYear
            : entry.school_year;
        const existingSubject =
          entry.existingRowSubject !== undefined ? entry.existingRowSubject : entry.subject;
        const existingQuarter =
          entry.existingRowQuarter !== undefined ? entry.existingRowQuarter : entry.quarter;

        const hasExistingSyMeta =
          (existingSyId !== undefined && existingSyId !== null && String(existingSyId).trim() !== '') ||
          (existingSyLabel !== undefined && existingSyLabel !== null && String(existingSyLabel).trim() !== '');
        if (hasExistingSyMeta) {
          const metaSyClass = classifyGradeRowSchoolYear(
            { school_year_id: existingSyId ?? null, school_year: existingSyLabel ?? null },
            sy
          );
          if (metaSyClass === 'contradictory_historical_id' || metaSyClass === 'contradictory_label') {
            return makeGradeResult({
              outcome: MUTATION_OUTCOMES.BLOCKED,
              code: 'CONFLICTING_SCHOOL_YEAR_RECORD',
              message: 'A grade record has conflicting school-year identifiers and cannot be modified safely.',
            });
          }
          if (metaSyClass === 'unattributed' || metaSyClass === 'unattributed_same_label') {
            return makeGradeResult({
              outcome: MUTATION_OUTCOMES.BLOCKED,
              code: 'UNATTRIBUTED_GRADE_RECORD',
              message: 'A grade record is missing required school-year identity and cannot be modified safely.',
            });
          }
          if (metaSyClass === 'other_school_year') {
            return makeGradeResult({
              outcome: MUTATION_OUTCOMES.BLOCKED,
              code: hasAnyGradeData(entry) ? 'WRONG_SCHOOL_YEAR_GRADE' : 'WRONG_SCHOOL_YEAR_DELETE',
              message: 'Cannot modify or delete a grade record belonging to another school year.',
            });
          }
        }

        if (
          existingSubject !== undefined &&
          existingSubject !== null &&
          String(existingSubject).trim() !== '' &&
          String(existingSubject).trim().toLowerCase() !== trimmedSubject.toLowerCase()
        ) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: hasAnyGradeData(entry) ? 'WRONG_SUBJECT_GRADE' : 'WRONG_SUBJECT_DELETE',
            message: 'Cannot modify or delete a grade record belonging to a different subject.',
          });
        }

        if (
          existingQuarter !== undefined &&
          existingQuarter !== null &&
          String(existingQuarter).trim() !== '' &&
          String(existingQuarter).trim().toUpperCase() !== normalizedQuarter
        ) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: hasAnyGradeData(entry) ? 'WRONG_QUARTER_GRADE' : 'WRONG_QUARTER_DELETE',
            message: 'Cannot modify or delete a grade record belonging to a different quarter.',
          });
        }
      }

      const assessmentPatch = extractAssessmentPatch(entry);
      const hasSuppliedFields = Object.keys(assessmentPatch).length > 0;
      const hasData = hasAnyGradeData(entry);

      // Brand-new blank entry with no grade_id and no assessment data -> skip (student already validated above)
      if (!validGradeId && !hasData) {
        continue;
      }

      // Existing grade_id passed with ALL assessment fields omitted (undefined) -> no-op, never erase or delete
      if (validGradeId && !hasSuppliedFields) {
        continue;
      }

      candidateEntries.push({
        stuKey: String(resolvedStudent.student_record_id),
        studentRecordId: resolvedStudent.student_record_id,
        gradeId: validGradeId,
        assessmentPatch,
        entry,
      });
    }

    if (candidateEntries.length === 0) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NOTHING_TO_SAVE',
        message: 'Enter at least one student grade before saving.',
      });
    }

    if (!isContextStillCurrent()) {
      return makeGradeResult({
        ok: false,
        outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
        code: 'STALE_CONTEXT',
        message: 'The selected class has changed. Reload its records.',
        staleContext: true,
        needsReload: true,
      });
    }

    // Step 1a: Identity-only conflict & ownership lookup (ZERO assessment/score/remark columns).
    // Server-side `.or(...)` matches active rows, contradictory school_year_id/school_year collisions,
    // and unattributed null-S.Y. rows while excluding clean historical rows from other school years.
    const existingByStuKey = new Map();
    const observedRowByGradeId = new Map();
    const targetStuIds = candidateEntries.map(c => c.studentRecordId);
    const effectivePageSize = Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE);
    const safeSyId = quotePostgrestFilterValue(sy.id);
    const safeSyLabel = quotePostgrestFilterValue(sy.yearLabel);
    const syConflictOrExpr =
      `school_year_id.eq.${safeSyId},school_year.eq.${safeSyLabel},and(school_year_id.is.null,school_year.is.null)`;

    for (const idChunk of chunkArray(targetStuIds, ID_CHUNK_SIZE)) {
      if (!isContextStillCurrent()) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: 'The selected class has changed. Reload its records.',
          staleContext: true,
          needsReload: true,
        });
      }

      let lookupRes;
      try {
        lookupRes = await fetchAllPaginated(
          () =>
            supabase
              .from('grades')
              .select(GRADE_IDENTITY_SELECT_COLUMNS)
              .eq('subject', trimmedSubject)
              .eq('quarter', normalizedQuarter)
              .in('student_record_id', idChunk)
              .or(syConflictOrExpr)
              .order('grade_id', { ascending: true }),
          { pageSize: effectivePageSize }
        );
      } catch (err) {
        logDbError('teacherMutationGuards.saveTeacherGrades(identity-lookup-throw)', err);
        const uncertain = isNetworkUncertainError(err);
        return makeGradeResult({
          ok: false,
          outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
          code: uncertain ? 'NETWORK_UNCERTAIN' : 'LOOKUP_FAILED',
          message: formatSafeMutationError(err, 'Grade records could not be verified before saving.'),
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (!isContextStillCurrent()) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: 'The selected class has changed. Reload its records.',
          staleContext: true,
          needsReload: true,
        });
      }

      if (lookupRes?.error) {
        logDbError('teacherMutationGuards.saveTeacherGrades(identity-lookup)', lookupRes.error);
        const schemaErr = isSchemaCompatibilityError(lookupRes.error);
        const uncertain = isNetworkUncertainError(lookupRes.error);
        return makeGradeResult({
          ok: false,
          outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
          code: schemaErr
            ? 'SCHEMA_INCOMPATIBLE'
            : uncertain
              ? 'NETWORK_UNCERTAIN'
              : 'LOOKUP_FAILED',
          message: formatSafeMutationError(lookupRes.error, 'Grade records could not be verified before saving.'),
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (lookupRes?.truncated) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.FAILED,
          code: 'LOOKUP_TRUNCATED',
          message: 'Too many existing grade records were returned to verify safely. Save a smaller batch or reload records.',
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      for (const row of lookupRes?.data ?? []) {
        if (!row) continue;
        const sKey = String(row.student_record_id);
        if (!existingByStuKey.has(sKey)) existingByStuKey.set(sKey, []);
        existingByStuKey.get(sKey).push(row);
        if (row.grade_id !== null && row.grade_id !== undefined) {
          observedRowByGradeId.set(String(row.grade_id), row);
        }
      }
    }

    // Step 1b: Partitioned identity-only verification for any explicitly supplied grade_ids NOT returned above.
    // Strictly partitioned by (authorized student, section, permitted subject set for that section, active/conflicting S.Y.):
    // - Uses the actual `advisorySectionIds` Set contract (NEVER removing subject restrictions for non-advised sections).
    // - Eliminates cross-section Cartesian subject expansion (Diamond Math never queries Ruby Math).
    // - Constrains lookups to active/conflicting/unattributed school-year rows (`syConflictOrExpr`) so clean
    //   historical-year rows are never fetched and wrong-year / unauthorized grade IDs fail closed as unverifiable.
    const missingSuppliedGradeIds = candidateEntries
      .filter(c => c.gradeId !== null && !observedRowByGradeId.has(String(c.gradeId)))
      .map(c => c.gradeId);

    if (missingSuppliedGradeIds.length > 0) {
      const lookupPartitions = [];

      if (auth.isElevated) {
        lookupPartitions.push({ studentIds: null, subjects: null });
      } else {
        const advisorySet =
          assignmentScope?.advisorySectionIds instanceof Set
            ? assignmentScope.advisorySectionIds
            : new Set();

        const taughtBySectionId = new Map();
        for (const t of assignmentScope?.taughtAssignments ?? []) {
          const secId = t?.sectionId != null ? String(t.sectionId).trim() : '';
          const subj = typeof t?.subject === 'string' ? t.subject.trim() : '';
          if (!secId || !subj) continue;
          if (!taughtBySectionId.has(secId)) taughtBySectionId.set(secId, new Map());
          const subjNorm = subj.toLowerCase();
          if (!taughtBySectionId.get(secId).has(subjNorm)) {
            taughtBySectionId.get(secId).set(subjNorm, subj);
          }
        }

        const partitionMap = new Map(); // groupKey -> { studentIds: [], subjects: string[] | null }
        const addToPartition = (groupKey, stuId, subjects) => {
          if (!partitionMap.has(groupKey)) {
            partitionMap.set(groupKey, { studentIds: [], subjects });
          }
          partitionMap.get(groupKey).studentIds.push(stuId);
        };

        const rosterStudentsList =
          rosterContext?.studentById instanceof Map
            ? Array.from(rosterContext.studentById.values())
            : [];

        for (const stu of rosterStudentsList) {
          if (!stu || stu.student_record_id === null || stu.student_record_id === undefined) continue;
          if (!isStudentInAssignmentScope(assignmentScope, stu)) continue;
          const stuSecId = stu.section_id !== null && stu.section_id !== undefined
            ? String(stu.section_id).trim()
            : '';
          if (!stuSecId) continue;

          if (advisorySet.has(stuSecId)) {
            // Advised section ONLY: adviser may verify identity across subjects for this advised section's students
            addToPartition(`ADVISED::${stuSecId}`, stu.student_record_id, null);
            continue;
          }

          const secSubjMap = taughtBySectionId.get(stuSecId);
          if (!secSubjMap || secSubjMap.size === 0) continue;
          const secSubjects = Array.from(secSubjMap.values()).sort((a, b) => a.localeCompare(b));
          const subjKey = secSubjects.map(s => s.toLowerCase()).join('\u001f');
          addToPartition(`TAUGHT::${stuSecId}::${subjKey}`, stu.student_record_id, secSubjects);
        }

        for (const part of partitionMap.values()) {
          const uniqueStuIds = Array.from(new Set(part.studentIds));
          if (uniqueStuIds.length === 0) continue;
          for (const stuChunk of chunkArray(uniqueStuIds, ID_CHUNK_SIZE)) {
            lookupPartitions.push({
              studentIds: stuChunk,
              subjects: part.subjects,
            });
          }
        }
      }

      for (const gidChunk of chunkArray(missingSuppliedGradeIds, ID_CHUNK_SIZE)) {
        for (const partition of lookupPartitions) {
          if (!isContextStillCurrent()) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
              code: 'STALE_CONTEXT',
              message: 'The selected class has changed. Reload its records.',
              staleContext: true,
              needsReload: true,
            });
          }

          let idLookupRes;
          try {
            idLookupRes = await fetchAllPaginated(
              () => {
                let q = supabase
                  .from('grades')
                  .select(GRADE_IDENTITY_SELECT_COLUMNS)
                  .in('grade_id', gidChunk)
                  .or(syConflictOrExpr);
                if (!auth.isElevated && Array.isArray(partition.studentIds)) {
                  q = q.in('student_record_id', partition.studentIds);
                  if (Array.isArray(partition.subjects) && partition.subjects.length > 0) {
                    q = partition.subjects.length === 1
                      ? q.eq('subject', partition.subjects[0])
                      : q.in('subject', partition.subjects);
                  }
                }
                return q.order('grade_id', { ascending: true });
              },
              { pageSize: effectivePageSize }
            );
          } catch (err) {
            logDbError('teacherMutationGuards.saveTeacherGrades(grade-id-lookup-throw)', err);
            const uncertain = isNetworkUncertainError(err);
            return makeGradeResult({
              ok: false,
              outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
              code: uncertain ? 'NETWORK_UNCERTAIN' : 'LOOKUP_FAILED',
              message: formatSafeMutationError(err, 'Grade records could not be verified before saving.'),
              staleContext: !isContextStillCurrent(),
              needsReload: true,
            });
          }

          if (!isContextStillCurrent()) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
              code: 'STALE_CONTEXT',
              message: 'The selected class has changed. Reload its records.',
              staleContext: true,
              needsReload: true,
            });
          }

          if (idLookupRes?.error) {
            logDbError('teacherMutationGuards.saveTeacherGrades(grade-id-lookup)', idLookupRes.error);
            const schemaErr = isSchemaCompatibilityError(idLookupRes.error);
            const uncertain = isNetworkUncertainError(idLookupRes.error);
            return makeGradeResult({
              ok: false,
              outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
              code: schemaErr
                ? 'SCHEMA_INCOMPATIBLE'
                : uncertain
                  ? 'NETWORK_UNCERTAIN'
                  : 'LOOKUP_FAILED',
              message: formatSafeMutationError(idLookupRes.error, 'Grade records could not be verified before saving.'),
              staleContext: !isContextStillCurrent(),
              needsReload: true,
            });
          }

          if (idLookupRes?.truncated) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.FAILED,
              code: 'LOOKUP_TRUNCATED',
              message: 'Too many existing grade records were returned to verify safely. Save a smaller batch or reload records.',
              staleContext: !isContextStillCurrent(),
              needsReload: true,
            });
          }

          for (const row of idLookupRes?.data ?? []) {
            if (row && row.grade_id !== null && row.grade_id !== undefined) {
              observedRowByGradeId.set(String(row.grade_id), row);
            }
          }
        }
      }
    }

    // Step 1c: All-or-nothing academic identity verification BEFORE any assessment retrieval or write
    const verifiedExistingCandidates = [];
    const insertPayloads = [];

    for (const candidate of candidateEntries) {
      const stuRows = existingByStuKey.get(candidate.stuKey) || [];
      const activeMatches = [];

      // Inspect every observed DB row for (student_record_id, subject, quarter) for contradictory/unattributed S.Y. identity
      for (const dbRow of stuRows) {
        const syClass = classifyGradeRowSchoolYear(dbRow, sy);
        if (syClass === 'contradictory_historical_id' || syClass === 'contradictory_label') {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'CONFLICTING_SCHOOL_YEAR_RECORD',
            message: 'A grade record with conflicting school-year identifiers already exists for this student. Contact an administrator before saving.',
            needsReload: true,
          });
        }
        if (syClass === 'unattributed' || syClass === 'unattributed_same_label') {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'UNATTRIBUTED_GRADE_RECORD',
            message: 'An existing grade record is missing required school-year identity and cannot be modified safely.',
            needsReload: true,
          });
        }
        if (syClass === 'active_match') {
          activeMatches.push(dbRow);
        }
      }

      if (activeMatches.length > 1) {
        return makeGradeResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'DUPLICATE_GRADE_RECORDS',
          message: 'Duplicate grade records were found for this student in the active school year. Contact an administrator before saving.',
          needsReload: true,
        });
      }

      if (candidate.gradeId !== null) {
        // Entry explicitly targets an existing grade_id -> verify exact DB identity (student, subject, quarter, S.Y.)
        const dbRowById = observedRowByGradeId.get(String(candidate.gradeId));
        if (!dbRowById) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'GRADE_NOT_FOUND',
            message: 'A selected grade record no longer exists in the database. Reload records before saving.',
            needsReload: true,
          });
        }

        if (String(dbRowById.student_record_id) !== candidate.stuKey) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'GRADE_ID_STUDENT_MISMATCH',
            message: 'A grade record identifier does not belong to the selected student. Reload records before saving.',
            needsReload: true,
          });
        }

        if (!checkRowMatchesExpectedSubjectQuarter(dbRowById, trimmedSubject, normalizedQuarter)) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'GRADE_ID_SUBJECT_OR_QUARTER_MISMATCH',
            message: 'A grade record identifier belongs to a different subject or quarter. Reload records before saving.',
            needsReload: true,
          });
        }

        const idSyClass = classifyGradeRowSchoolYear(dbRowById, sy);
        if (idSyClass === 'contradictory_historical_id' || idSyClass === 'contradictory_label') {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'CONFLICTING_SCHOOL_YEAR_RECORD',
            message: 'Cannot modify or delete a grade record with conflicting school-year identifiers.',
            needsReload: true,
          });
        }
        if (idSyClass === 'unattributed' || idSyClass === 'unattributed_same_label') {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'UNATTRIBUTED_GRADE_RECORD',
            message: 'Cannot modify or delete a grade record missing canonical school-year identity.',
            needsReload: true,
          });
        }
        if (idSyClass !== 'active_match') {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: hasAnyGradeData(candidate.entry) ? 'WRONG_SCHOOL_YEAR_GRADE' : 'WRONG_SCHOOL_YEAR_DELETE',
            message: 'Cannot modify or delete a grade record belonging to another school year.',
          });
        }

        if (activeMatches.length === 1 && String(activeMatches[0].grade_id) !== String(candidate.gradeId)) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'CONFLICTING_GRADE_ID',
            message: 'A different active grade record already exists for this student. Reload records before saving.',
            needsReload: true,
          });
        }

        verifiedExistingCandidates.push(candidate);
      } else {
        // Brand-new grade INSERT-only: never silently overwrite an unseen existing active-year grade
        if (activeMatches.length === 1) {
          return makeGradeResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'EXISTING_GRADE_CONFLICT',
            message: 'A grade record already exists for this student in the active school year. Reload records before updating.',
            needsReload: true,
          });
        }

        insertPayloads.push({
          student_record_id: candidate.studentRecordId,
          subject: trimmedSubject,
          quarter: normalizedQuarter,
          school_year_id: sy.id,
          school_year: sy.yearLabel,
          ...buildNewGradeAssessmentFields(candidate.entry),
        });
      }
    }

    // Step 2: Authorized current-school-year assessment retrieval ONLY for verified existing active-year records.
    // Brand-new insert-only batches execute ZERO assessment SELECTs.
    // Failure or missing-column errors NEVER fall back to broader assessment queries.
    const deleteTargets = [];
    const updateTargets = [];

    if (verifiedExistingCandidates.length > 0) {
      const verifiedAssessmentByGradeId = new Map();
      const expectedStuByGradeId = new Map(
        verifiedExistingCandidates.map(c => [String(c.gradeId), c.stuKey])
      );

      for (const candChunk of chunkArray(verifiedExistingCandidates, ID_CHUNK_SIZE)) {
        if (!isContextStillCurrent()) {
          return makeGradeResult({
            ok: false,
            outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
            code: 'STALE_CONTEXT',
            message: 'The selected class has changed. Reload its records.',
            staleContext: true,
            needsReload: true,
          });
        }

        const chunkGradeIds = candChunk.map(c => c.gradeId);
        const chunkStuIds = Array.from(new Set(candChunk.map(c => c.studentRecordId)));

        let assessRes;
        try {
          assessRes = await fetchAllPaginated(
            () =>
              supabase
                .from('grades')
                .select(GRADE_ASSESSMENT_SELECT_COLUMNS)
                .in('grade_id', chunkGradeIds)
                .in('student_record_id', chunkStuIds)
                .eq('subject', trimmedSubject)
                .eq('quarter', normalizedQuarter)
                .eq('school_year_id', sy.id)
                .eq('school_year', sy.yearLabel)
                .order('grade_id', { ascending: true }),
            { pageSize: effectivePageSize }
          );
        } catch (err) {
          logDbError('teacherMutationGuards.saveTeacherGrades(assessment-lookup-throw)', err);
          const uncertain = isNetworkUncertainError(err);
          return makeGradeResult({
            ok: false,
            outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
            code: uncertain ? 'NETWORK_UNCERTAIN' : 'ASSESSMENT_LOOKUP_FAILED',
            message: formatSafeMutationError(err, 'Existing grade details could not be verified before saving.'),
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }

        if (!isContextStillCurrent()) {
          return makeGradeResult({
            ok: false,
            outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
            code: 'STALE_CONTEXT',
            message: 'The selected class has changed. Reload its records.',
            staleContext: true,
            needsReload: true,
          });
        }

        if (assessRes?.error) {
          logDbError('teacherMutationGuards.saveTeacherGrades(assessment-lookup)', assessRes.error);
          const schemaErr = isSchemaCompatibilityError(assessRes.error);
          const uncertain = isNetworkUncertainError(assessRes.error);
          return makeGradeResult({
            ok: false,
            outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
            code: schemaErr
              ? 'SCHEMA_INCOMPATIBLE'
              : uncertain
                ? 'NETWORK_UNCERTAIN'
                : 'ASSESSMENT_LOOKUP_FAILED',
            message: formatSafeMutationError(assessRes.error, 'Existing grade details could not be verified before saving.'),
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }

        if (assessRes?.truncated) {
          return makeGradeResult({
            ok: false,
            outcome: MUTATION_OUTCOMES.FAILED,
            code: 'LOOKUP_TRUNCATED',
            message: 'Too many existing grade details were returned to verify safely. Save a smaller batch or reload records.',
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }

        for (const row of assessRes?.data ?? []) {
          if (!row || row.grade_id === null || row.grade_id === undefined) continue;
          const gidKey = String(row.grade_id);
          const expectedStuKey = expectedStuByGradeId.get(gidKey);
          if (
            !expectedStuKey ||
            String(row.student_record_id) !== expectedStuKey ||
            !checkRowMatchesExpectedSubjectQuarter(row, trimmedSubject, normalizedQuarter) ||
            classifyGradeRowSchoolYear(row, sy) !== 'active_match' ||
            verifiedAssessmentByGradeId.has(gidKey)
          ) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.BLOCKED,
              code: 'CONFLICTING_SCHOOL_YEAR_RECORD',
              message: 'Returned grade assessment details did not match the verified active school-year identity. Reload records before saving.',
              needsReload: true,
            });
          }
          verifiedAssessmentByGradeId.set(gidKey, row);
        }
      }

      for (const candidate of verifiedExistingCandidates) {
        const assessmentRow = verifiedAssessmentByGradeId.get(String(candidate.gradeId));
        if (!assessmentRow) {
          return makeGradeResult({
            ok: false,
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'GRADE_NOT_FOUND',
            message: 'A selected active grade record could not be re-verified before saving. Reload records and try again.',
            needsReload: true,
          });
        }

        // Preserve omitted fields against verified active-S.Y. DB assessment row before deciding UPDATE vs intentional DELETE
        const mergedAfterPatch = mergeExistingWithAssessmentPatch(assessmentRow, candidate.assessmentPatch);
        if (hasAnyGradeData(mergedAfterPatch)) {
          updateTargets.push({
            gradeId: candidate.gradeId,
            studentRecordId: candidate.studentRecordId,
            assessmentPatch: candidate.assessmentPatch,
          });
        } else {
          deleteTargets.push({
            gradeId: candidate.gradeId,
            studentRecordId: candidate.studentRecordId,
          });
        }
      }
    }

    if (deleteTargets.length === 0 && updateTargets.length === 0 && insertPayloads.length === 0) {
      return makeGradeResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NOTHING_TO_SAVE',
        message: 'Enter at least one student grade before saving.',
      });
    }

    const confirmedDeletedIds = [];
    const verifiedSavedRows = [];
    let updatedCount = 0;
    let insertedCount = 0;

    const hasAnyConfirmedMutation = () =>
      confirmedDeletedIds.length > 0 || verifiedSavedRows.length > 0;

    // Step 1: Strictly scoped, individually verified grade deletions
    for (const target of deleteTargets) {
      if (!isContextStillCurrent()) {
        const hasPartial = hasAnyConfirmedMutation();
        return makeGradeResult({
          ok: false,
          outcome: hasPartial ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: hasPartial
            ? 'The selected class changed during saving. Some grade deletions completed while remaining changes were cancelled. Reload records to verify.'
            : 'The selected class has changed. Reload its records.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: true,
          needsReload: true,
        });
      }

      let delRes;
      try {
        delRes = await supabase
          .from('grades')
          .delete()
          .eq('grade_id', target.gradeId)
          .eq('student_record_id', target.studentRecordId)
          .eq('subject', trimmedSubject)
          .eq('quarter', normalizedQuarter)
          .eq('school_year_id', sy.id)
          .eq('school_year', sy.yearLabel)
          .select('grade_id, student_record_id, subject, quarter, school_year_id, school_year');
      } catch (err) {
        logDbError('teacherMutationGuards.saveTeacherGrades(delete-throw)', err);
        const hasPartial = hasAnyConfirmedMutation();
        const uncertain = isNetworkUncertainError(err);
        return makeGradeResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: uncertain ? 'NETWORK_UNCERTAIN' : 'DELETE_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'grade',
            deletedCount: confirmedDeletedIds.length,
            updatedCount,
            insertedCount,
            failedPhase: 'a subsequent grade deletion',
            error: err,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (delRes?.error) {
        logDbError('teacherMutationGuards.saveTeacherGrades(delete)', delRes.error);
        const hasPartial = hasAnyConfirmedMutation();
        const uncertain = isNetworkUncertainError(delRes.error);
        return makeGradeResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: isSchemaCompatibilityError(delRes.error)
            ? 'SCHEMA_INCOMPATIBLE'
            : uncertain
              ? 'NETWORK_UNCERTAIN'
              : 'DELETE_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'grade',
            deletedCount: confirmedDeletedIds.length,
            updatedCount,
            insertedCount,
            failedPhase: 'a subsequent grade deletion',
            error: delRes.error,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const deletedRows = delRes?.data;
      if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
        return makeGradeResult({
          ok: false,
          outcome: hasAnyConfirmedMutation() ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.FAILED,
          code: 'DELETE_ZERO_ROWS',
          message: 'A grade record could not be deleted because it no longer matches the selected class or school year. Reload records and try again.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (deletedRows.length !== 1) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.PARTIAL,
          code: 'UNEXPECTED_AFFECTED_COUNT',
          message: 'An unexpected number of grade records were affected during deletion. Reload records to verify.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const ret = deletedRows[0];
      const matchesIdentity =
        ret &&
        String(ret.grade_id) === String(target.gradeId) &&
        String(ret.student_record_id) === String(target.studentRecordId) &&
        checkRowMatchesExpectedSubjectQuarter(ret, trimmedSubject, normalizedQuarter) &&
        classifyGradeRowSchoolYear(ret, sy) === 'active_match';

      if (!matchesIdentity) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.PARTIAL,
          code: 'UNEXPECTED_RETURNED_ROW',
          message: 'Deleted grade confirmation did not match the expected student or school year. Reload records to verify.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      confirmedDeletedIds.push(target.gradeId);
    }

    // Step 2: Precisely targeted assessment-only UPDATEs (immutable identity fields NEVER rewritten)
    for (const target of updateTargets) {
      if (!isContextStillCurrent()) {
        const hasPartial = hasAnyConfirmedMutation();
        return makeGradeResult({
          ok: false,
          outcome: hasPartial ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: hasPartial
            ? 'The selected class changed during saving. Earlier grade changes completed while remaining updates were cancelled. Reload records to verify.'
            : 'The selected class has changed. Reload its records.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: true,
          needsReload: true,
        });
      }

      let updRes;
      try {
        updRes = await supabase
          .from('grades')
          .update(target.assessmentPatch)
          .eq('grade_id', target.gradeId)
          .eq('student_record_id', target.studentRecordId)
          .eq('subject', trimmedSubject)
          .eq('quarter', normalizedQuarter)
          .eq('school_year_id', sy.id)
          .eq('school_year', sy.yearLabel)
          .select(
            'grade_id, student_record_id, subject, quarter, school_year_id, school_year, written_works, performance_tasks, quarterly_assessment, participation, quarter_grade, remarks'
          );
      } catch (err) {
        logDbError('teacherMutationGuards.saveTeacherGrades(update-throw)', err);
        const hasPartial = hasAnyConfirmedMutation();
        const uncertain = isNetworkUncertainError(err);
        return makeGradeResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: uncertain ? 'NETWORK_UNCERTAIN' : 'UPDATE_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'grade',
            deletedCount: confirmedDeletedIds.length,
            updatedCount,
            insertedCount,
            failedPhase: 'a subsequent grade update',
            error: err,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (updRes?.error) {
        logDbError('teacherMutationGuards.saveTeacherGrades(update)', updRes.error);
        const hasPartial = hasAnyConfirmedMutation();
        const schemaErr = isSchemaCompatibilityError(updRes.error);
        const uncertain = isNetworkUncertainError(updRes.error);
        return makeGradeResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: schemaErr
            ? 'SCHEMA_INCOMPATIBLE'
            : uncertain
              ? 'NETWORK_UNCERTAIN'
              : 'UPDATE_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'grade',
            deletedCount: confirmedDeletedIds.length,
            updatedCount,
            insertedCount,
            failedPhase: 'a subsequent grade update',
            error: updRes.error,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const updRows = updRes?.data;
      if (!Array.isArray(updRows) || updRows.length === 0) {
        return makeGradeResult({
          ok: false,
          outcome: hasAnyConfirmedMutation() ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.FAILED,
          code: 'UPDATE_ZERO_ROWS',
          message: 'A grade record could not be updated because it changed or no longer matches the selected school year. Reload records and try again.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (updRows.length !== 1) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.PARTIAL,
          code: 'UNEXPECTED_AFFECTED_COUNT',
          message: 'An unexpected number of grade records were updated. Reload records to verify.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const ret = updRows[0];
      const matchesUpdated =
        ret &&
        String(ret.grade_id) === String(target.gradeId) &&
        String(ret.student_record_id) === String(target.studentRecordId) &&
        checkRowMatchesExpectedSubjectQuarter(ret, trimmedSubject, normalizedQuarter) &&
        classifyGradeRowSchoolYear(ret, sy) === 'active_match';

      if (!matchesUpdated) {
        return makeGradeResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.PARTIAL,
          code: 'UNEXPECTED_RETURNED_ROW',
          message: 'Updated grade confirmation did not match the expected student or school year. Reload records to verify.',
          deletedIds: confirmedDeletedIds,
          savedRows: verifiedSavedRows,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      verifiedSavedRows.push(ret);
      updatedCount += 1;
    }

    // Step 5: Chunked INSERT-only writes for brand-new grade records (NEVER text-label upsert, NEVER auto-overwrite on 23505)
    if (insertPayloads.length > 0) {
      const insertChunkSize = Math.min(ID_CHUNK_SIZE, effectivePageSize);
      for (const insertChunk of chunkArray(insertPayloads, insertChunkSize)) {
        if (!isContextStillCurrent()) {
          const hasPartial = hasAnyConfirmedMutation();
          return makeGradeResult({
            ok: false,
            outcome: hasPartial ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.STALE_CONTEXT,
            code: 'STALE_CONTEXT',
            message: hasPartial
              ? 'The selected class changed during saving. Earlier grade changes completed while new grade entries were not saved. Reload records to verify.'
              : 'The selected class has changed. Reload its records.',
            deletedIds: confirmedDeletedIds,
            savedRows: verifiedSavedRows,
            updatedCount,
            insertedCount,
            staleContext: true,
            needsReload: true,
          });
        }

        let insRes;
        try {
          insRes = await supabase
            .from('grades')
            .insert(insertChunk)
            .select(GRADE_ASSESSMENT_SELECT_COLUMNS);
        } catch (err) {
          logDbError('teacherMutationGuards.saveTeacherGrades(insert-throw)', err);
          const hasPartial = hasAnyConfirmedMutation();
          const uncertain = isNetworkUncertainError(err);
          return makeGradeResult({
            ok: false,
            outcome: hasPartial
              ? MUTATION_OUTCOMES.PARTIAL
              : uncertain
                ? MUTATION_OUTCOMES.UNKNOWN
                : MUTATION_OUTCOMES.FAILED,
            code: uncertain ? 'NETWORK_UNCERTAIN' : 'INSERT_FAILED',
            message: formatMutationFailureMessage({
              entityLabel: 'grade',
              deletedCount: confirmedDeletedIds.length,
              updatedCount,
              insertedCount,
              failedPhase: 'new grade entries',
              error: err,
              uncertain,
              fallback: 'Some records could not be saved.',
            }),
            deletedIds: confirmedDeletedIds,
            savedRows: verifiedSavedRows,
            updatedCount,
            insertedCount,
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }

        if (insRes?.error) {
          logDbError('teacherMutationGuards.saveTeacherGrades(insert)', insRes.error);
          const hasPartial = hasAnyConfirmedMutation();
          const schemaErr = isSchemaCompatibilityError(insRes.error);
          const uniqueErr = isUniqueConstraintError(insRes.error);
          const uncertain = isNetworkUncertainError(insRes.error);
          return makeGradeResult({
            ok: false,
            outcome: hasPartial
              ? MUTATION_OUTCOMES.PARTIAL
              : uncertain
                ? MUTATION_OUTCOMES.UNKNOWN
                : MUTATION_OUTCOMES.FAILED,
            code: schemaErr
              ? 'SCHEMA_INCOMPATIBLE'
              : uniqueErr
                ? 'CONCURRENT_CONFLICT'
                : uncertain
                  ? 'NETWORK_UNCERTAIN'
                  : 'INSERT_FAILED',
            message: formatMutationFailureMessage({
              entityLabel: 'grade',
              deletedCount: confirmedDeletedIds.length,
              updatedCount,
              insertedCount,
              failedPhase: 'new grade entries',
              error: insRes.error,
              uncertain,
              fallback: 'Some records could not be saved.',
            }),
            deletedIds: confirmedDeletedIds,
            savedRows: verifiedSavedRows,
            updatedCount,
            insertedCount,
            staleContext: !isContextStillCurrent(),
            needsReload: hasPartial || uniqueErr || uncertain,
          });
        }

        const returnedRows = insRes?.data;
        if (!Array.isArray(returnedRows) || returnedRows.length !== insertChunk.length) {
          const someReturned = Array.isArray(returnedRows) && returnedRows.length > 0;
          return makeGradeResult({
            ok: false,
            outcome: hasAnyConfirmedMutation() || someReturned
              ? MUTATION_OUTCOMES.PARTIAL
              : MUTATION_OUTCOMES.FAILED,
            code: 'UNEXPECTED_SAVE_RESULT',
            message: 'Saved grade confirmation did not match the submitted students. Reload records to verify.',
            deletedIds: confirmedDeletedIds,
            savedRows: verifiedSavedRows,
            updatedCount,
            insertedCount,
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }

        const expectedStuKeys = new Set(insertChunk.map(r => String(r.student_record_id)));
        const seenReturnedStuKeys = new Set();

        for (const ret of returnedRows) {
          if (!ret || ret.grade_id === null || ret.grade_id === undefined) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.PARTIAL,
              code: 'UNEXPECTED_RETURNED_ROW',
              message: 'Saved grade confirmation was missing a record identifier. Reload records to verify.',
              deletedIds: confirmedDeletedIds,
              savedRows: verifiedSavedRows,
              updatedCount,
              insertedCount,
              staleContext: !isContextStillCurrent(),
              needsReload: true,
            });
          }
          const stuKey = String(ret.student_record_id);
          if (!expectedStuKeys.has(stuKey) || seenReturnedStuKeys.has(stuKey)) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.PARTIAL,
              code: 'UNEXPECTED_RETURNED_ROW',
              message: 'Saved grade confirmation did not match the expected students. Reload records to verify.',
              deletedIds: confirmedDeletedIds,
              savedRows: verifiedSavedRows,
              updatedCount,
              insertedCount,
              staleContext: !isContextStillCurrent(),
              needsReload: true,
            });
          }
          if (
            !checkRowMatchesExpectedSubjectQuarter(ret, trimmedSubject, normalizedQuarter) ||
            classifyGradeRowSchoolYear(ret, sy) !== 'active_match'
          ) {
            return makeGradeResult({
              ok: false,
              outcome: MUTATION_OUTCOMES.PARTIAL,
              code: 'UNEXPECTED_RETURNED_ROW',
              message: 'Saved grade confirmation did not match the active school year or subject. Reload records to verify.',
              deletedIds: confirmedDeletedIds,
              savedRows: verifiedSavedRows,
              updatedCount,
              insertedCount,
              staleContext: !isContextStillCurrent(),
              needsReload: true,
            });
          }
          seenReturnedStuKeys.add(stuKey);
        }

        verifiedSavedRows.push(...returnedRows);
        insertedCount += returnedRows.length;
      }
    }

    // Final check: suppress UI success notification if context switched while final write was in flight
    if (!isContextStillCurrent()) {
      return makeGradeResult({
        ok: false,
        outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
        code: 'STALE_CONTEXT',
        message: 'The selected class has changed. Reload its records.',
        deletedIds: confirmedDeletedIds,
        savedRows: verifiedSavedRows,
        updatedCount,
        insertedCount,
        staleContext: true,
        needsReload: true,
      });
    }

    return makeGradeResult({
      ok: true,
      outcome: MUTATION_OUTCOMES.SUCCESS,
      deletedIds: confirmedDeletedIds,
      savedRows: verifiedSavedRows,
      updatedCount,
      insertedCount,
      staleContext: false,
      needsReload: false,
    });
  } finally {
    if (submissionGuard && lockToken) {
      submissionGuard.finish(lockToken);
    }
  }
}

/**
 * Strictly validated, school-year-preserving attendance save engine.
 * - Requires verified completed attendance load (never fabricates Present after failed/incomplete fetch).
 * - Rejects invalid calendar dates and dates outside authoritative school-year start/end bounds.
 * - Avoids `upsert(..., { onConflict: 'student_record_id,date' })` which can overwrite other school years
 *   under local DDL `UNIQUE (student_record_id, date)`.
 * - Performs a pre-write ownership lookup (detecting duplicates and cross-school-year conflicts before writing),
 *   then executes precisely targeted same-S.Y. updates and insert-only writes for new records.
 *   (Note: lookup-then-write is NOT atomic; DB-level composite uniqueness or transactional RPC is still required
 *   for full race protection and is documented in the engineering report.)
 * - Never strips school_year_id or school_year, never retries schema errors, and verifies returned rows.
 */
export async function saveTeacherAttendance({
  supabase,
  profile,
  currentSy,
  isHistoricalYear = false,
  academicInfoLoading = false,
  academicInfoError = '',
  hasActiveSchoolYear = true,
  pageContext = null,
  assignmentScope,
  rosterContext,
  date,
  attendanceLoadState = null,
  records = [],
  submissionGuard = null,
  getContextKey = null,
  isContextValid = null,
} = {}) {
  let lockToken = null;
  const readContextKey = () => (typeof getContextKey === 'function' ? String(getContextKey() ?? '') : '');
  const initialContextKey = readContextKey();

  if (submissionGuard) {
    const acquired = submissionGuard.begin(initialContextKey);
    if (!acquired.acquired) {
      return makeAttendanceResult({
        ok: false,
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'DUPLICATE_SUBMISSION',
        message: acquired.reason || 'A save is already in progress.',
      });
    }
    lockToken = acquired.token;
  }

  const isContextStillCurrent = () => {
    if (typeof isContextValid === 'function' && !isContextValid()) {
      return false;
    }
    if (submissionGuard && !submissionGuard.isCurrent(lockToken, readContextKey())) {
      return false;
    }
    if (typeof getContextKey === 'function' && readContextKey() !== initialContextKey) {
      return false;
    }
    return true;
  };

  try {
    if (!supabase) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NO_DATABASE_CLIENT',
        message: 'Database connection is unavailable.',
      });
    }

    if (!attendanceLoadState || attendanceLoadState.status !== 'loaded') {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'ATTENDANCE_LOAD_UNVERIFIED',
        message: 'Attendance data could not be verified.',
      });
    }

    const syCheck = validateWritableSchoolYear(currentSy, {
      isHistoricalYear,
      academicInfoLoading,
      academicInfoError,
      hasActiveSchoolYear,
    });
    if (!syCheck.ok) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: syCheck.code,
        message: syCheck.message,
      });
    }
    if (pageContext && (!pageContext.ok || !pageContext.writable)) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: pageContext.status === 'refreshing_readonly' ? 'ACADEMIC_CONTEXT_REFRESHING' : 'ACADEMIC_CONTEXT_UNVERIFIED',
        message: pageContext.message || 'Academic authorization context is not currently writable.',
      });
    }
    const { sy } = syCheck;

    const dateCheck = validateAttendanceDateForSchoolYear(date, sy);
    if (!dateCheck.ok) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: dateCheck.code,
        message: dateCheck.message,
      });
    }
    const normalizedDate = dateCheck.date;

    const auth = validateTeacherAuthorizationContext({
      profile,
      currentSy,
      isHistoricalYear,
      assignmentScope,
    });
    if (!auth.ok) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'INVALID_AUTHORIZATION_SCOPE',
        message: 'Your class authorization could not be verified. Reload records before saving.',
      });
    }
    if (!auth.isElevated && !auth.hasAnyAssignment) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NO_ASSIGNED_CLASSES',
        message: 'You are not authorized to record attendance for this class.',
      });
    }

    if (!Array.isArray(records) || records.length === 0) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'NOTHING_TO_SAVE',
        message: 'Mark attendance for at least one student before saving.',
      });
    }

    // All-or-nothing prevalidation of student IDs, roster membership, edit rights, and explicit statuses
    const rawStudentIds = [];
    const seenStuKeys = new Set();
    const normalizedInputs = [];

    for (const rec of records) {
      if (!rec || typeof rec !== 'object') {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'MALFORMED_RECORD',
          message: 'One or more attendance entries are invalid. Reload records before saving.',
        });
      }
      const stuId = rec.student_record_id;
      if (stuId === null || stuId === undefined || String(stuId).trim() === '') {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'UNAUTHORIZED_STUDENT',
          message: 'One or more selected students are not authorized in this class.',
        });
      }
      const stuKey = String(stuId).trim();
      if (seenStuKeys.has(stuKey)) {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'DUPLICATE_STUDENT_RECORD',
          message: 'Duplicate student attendance entries detected. Reload records before saving.',
        });
      }
      seenStuKeys.add(stuKey);

      if (rec.source === 'unmarked') {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'UNMARKED_ATTENDANCE',
          message: 'Unmarked attendance entries cannot be saved automatically.',
        });
      }

      const rawStatus = typeof rec.status === 'string' ? rec.status.trim() : '';
      const canonicalStatus = VALID_ATTENDANCE_STATUS_MAP.get(rawStatus.toLowerCase());
      if (!canonicalStatus) {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'INVALID_ATTENDANCE_STATUS',
          message: 'Each saved student must have an explicit valid attendance status.',
        });
      }

      rawStudentIds.push(stuId);
      normalizedInputs.push({
        stuKey,
        studentRecordId: stuId,
        status: canonicalStatus,
      });
    }

    const selection = validateAuthorizedStudentSelection({
      profile,
      currentSy,
      isHistoricalYear,
      assignmentScope,
      rosterContext,
      studentIds: rawStudentIds,
    });
    if (!selection.ok) {
      return makeAttendanceResult({
        outcome: MUTATION_OUTCOMES.BLOCKED,
        code: 'INVALID_ROSTER_CONTEXT',
        message: 'Your class roster could not be verified. Reload records before saving.',
      });
    }

    const resolvedByKey = new Map(
      selection.students.map(stu => [String(stu.student_record_id), stu])
    );

    const validatedTargets = [];
    for (const item of normalizedInputs) {
      const resolvedStudent = resolvedByKey.get(item.stuKey);
      if (
        !resolvedStudent ||
        !isStudentInAssignmentScope(assignmentScope, resolvedStudent) ||
        !canTeacherEditStudent({ assignmentScope, student: resolvedStudent })
      ) {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'UNAUTHORIZED_STUDENT',
          message: 'One or more selected students are not in your authorized roster for this school year.',
        });
      }
      validatedTargets.push({
        stuKey: String(resolvedStudent.student_record_id),
        studentRecordId: resolvedStudent.student_record_id,
        status: item.status,
      });
    }

    if (!isContextStillCurrent()) {
      return makeAttendanceResult({
        ok: false,
        outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
        code: 'STALE_CONTEXT',
        message: 'The selected class has changed. Reload its records.',
        staleContext: true,
        needsReload: true,
      });
    }

    // Step 1: Pre-write ownership & conflict lookup across ALL school years on (student_record_id, date)
    // Strictly requires school_year_id & school_year columns — NEVER strips or falls back on schema error.
    const existingByStuKey = new Map();
    const targetIds = validatedTargets.map(t => t.studentRecordId);

    for (const idChunk of chunkArray(targetIds, ID_CHUNK_SIZE)) {
      if (!isContextStillCurrent()) {
        return makeAttendanceResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: 'The selected class has changed. Reload its records.',
          staleContext: true,
          needsReload: true,
        });
      }

      let lookupRes;
      try {
        lookupRes = await supabase
          .from('attendance')
          .select('attendance_id, student_record_id, date, status, school_year_id, school_year')
          .eq('date', normalizedDate)
          .in('student_record_id', idChunk);
      } catch (err) {
        logDbError('teacherMutationGuards.saveTeacherAttendance(lookup-throw)', err);
        const uncertain = isNetworkUncertainError(err);
        return makeAttendanceResult({
          ok: false,
          outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
          code: uncertain ? 'NETWORK_UNCERTAIN' : 'LOOKUP_FAILED',
          message: formatSafeMutationError(err, 'Attendance data could not be verified.'),
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (lookupRes?.error) {
        logDbError('teacherMutationGuards.saveTeacherAttendance(lookup)', lookupRes.error);
        const schemaErr = isSchemaCompatibilityError(lookupRes.error);
        const uncertain = isNetworkUncertainError(lookupRes.error);
        return makeAttendanceResult({
          ok: false,
          outcome: uncertain ? MUTATION_OUTCOMES.UNKNOWN : MUTATION_OUTCOMES.FAILED,
          code: schemaErr
            ? 'SCHEMA_INCOMPATIBLE'
            : uncertain
              ? 'NETWORK_UNCERTAIN'
              : 'LOOKUP_FAILED',
          message: formatSafeMutationError(lookupRes.error, 'Attendance data could not be verified.'),
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      for (const row of lookupRes?.data ?? []) {
        if (!row) continue;
        if (row.date && String(row.date).slice(0, 10) !== normalizedDate) continue;
        const key = String(row.student_record_id);
        if (!existingByStuKey.has(key)) existingByStuKey.set(key, []);
        existingByStuKey.get(key).push(row);
      }
    }

    // Classify every target BEFORE issuing ANY write (all-or-nothing conflict & duplicate check)
    const updateTargets = [];
    const insertPayloads = [];

    for (const target of validatedTargets) {
      const existingRows = existingByStuKey.get(target.stuKey) || [];
      if (existingRows.length > 1) {
        return makeAttendanceResult({
          outcome: MUTATION_OUTCOMES.BLOCKED,
          code: 'DUPLICATE_ATTENDANCE_ROWS',
          message: 'Duplicate attendance records were found for this date. Contact an administrator before saving.',
          needsReload: true,
        });
      }

      if (existingRows.length === 1) {
        const existing = existingRows[0];
        const attId = normalizeRecordIdentifier(existing.attendance_id);
        if (attId === null) {
          return makeAttendanceResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'INVALID_EXISTING_ATTENDANCE_ID',
            message: 'An existing attendance record could not be verified safely. Reload records before saving.',
            needsReload: true,
          });
        }

        const rowSyId =
          existing.school_year_id !== null && existing.school_year_id !== undefined
            ? String(existing.school_year_id).trim()
            : '';
        const rowSyLabel =
          existing.school_year !== null && existing.school_year !== undefined
            ? String(existing.school_year).trim()
            : '';

        if (rowSyId) {
          if (rowSyId !== sy.id) {
            return makeAttendanceResult({
              outcome: MUTATION_OUTCOMES.BLOCKED,
              code: 'CROSS_SCHOOL_YEAR_CONFLICT',
              message: 'An attendance record from another school year already exists on this date and cannot be overwritten.',
            });
          }
          updateTargets.push({
            attendanceId: attId,
            studentRecordId: target.studentRecordId,
            status: target.status,
            matchMode: 'id',
          });
        } else if (rowSyLabel) {
          if (rowSyLabel !== sy.yearLabel) {
            return makeAttendanceResult({
              outcome: MUTATION_OUTCOMES.BLOCKED,
              code: 'CROSS_SCHOOL_YEAR_CONFLICT',
              message: 'An attendance record from another school year already exists on this date and cannot be overwritten.',
            });
          }
          // T2.4 Strict School-Year Compatibility: block incomplete attendance identity records
          // (missing school_year_id) from automatic teacher-side remediation.
          return makeAttendanceResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'INCOMPLETE_ATTENDANCE_IDENTITY',
            message: 'An existing attendance record is missing school_year_id and cannot be updated automatically. Contact an administrator to remediate the record.',
          });
        } else {
          // Existing row lacks both school_year_id and school_year: ownership cannot be verified -> fail closed
          return makeAttendanceResult({
            outcome: MUTATION_OUTCOMES.BLOCKED,
            code: 'UNATTRIBUTED_EXISTING_RECORD',
            message: 'An existing attendance record is missing school-year information and cannot be overwritten safely.',
          });
        }
      } else {
        insertPayloads.push({
          student_record_id: target.studentRecordId,
          date: normalizedDate,
          status: target.status,
          school_year_id: sy.id,
          school_year: sy.yearLabel,
        });
      }
    }

    const savedRecords = [];
    let updatedCount = 0;
    let insertedCount = 0;

    // Step 2: Precisely targeted same-school-year updates (one record at a time with full identity verification)
    for (const target of updateTargets) {
      if (!isContextStillCurrent()) {
        const hasPartial = savedRecords.length > 0;
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: hasPartial
            ? 'The selected class changed during saving. Some attendance updates completed while remaining records were not saved. Reload records to verify.'
            : 'The selected class has changed. Reload its records.',
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: true,
          needsReload: true,
        });
      }

      let updRes;
      try {
        let updQuery = supabase
          .from('attendance')
          .update({
            status: target.status,
            school_year_id: sy.id,
            school_year: sy.yearLabel,
          })
          .eq('attendance_id', target.attendanceId)
          .eq('student_record_id', target.studentRecordId)
          .eq('date', normalizedDate);

        if (target.matchMode === 'id') {
          updQuery = updQuery.eq('school_year_id', sy.id);
        } else {
          updQuery = updQuery.is('school_year_id', null).eq('school_year', sy.yearLabel);
        }

        updRes = await updQuery.select(
          'attendance_id, student_record_id, date, status, school_year_id, school_year'
        );
      } catch (err) {
        logDbError('teacherMutationGuards.saveTeacherAttendance(update-throw)', err);
        const hasPartial = savedRecords.length > 0;
        const uncertain = isNetworkUncertainError(err);
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: uncertain ? 'NETWORK_UNCERTAIN' : 'UPDATE_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'attendance',
            updatedCount,
            insertedCount,
            failedPhase: 'a subsequent attendance update',
            error: err,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (updRes?.error) {
        logDbError('teacherMutationGuards.saveTeacherAttendance(update)', updRes.error);
        const hasPartial = savedRecords.length > 0;
        const schemaErr = isSchemaCompatibilityError(updRes.error);
        const uncertain = isNetworkUncertainError(updRes.error);
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: schemaErr
            ? 'SCHEMA_INCOMPATIBLE'
            : uncertain
              ? 'NETWORK_UNCERTAIN'
              : 'UPDATE_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'attendance',
            updatedCount,
            insertedCount,
            failedPhase: 'a subsequent attendance update',
            error: updRes.error,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const updRows = updRes?.data;
      if (!Array.isArray(updRows) || updRows.length === 0) {
        const hasPartial = savedRecords.length > 0;
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.FAILED,
          code: 'UPDATE_ZERO_ROWS',
          message: 'Some records could not be saved because an attendance record changed or could not be updated. Reload records and try again.',
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (updRows.length !== 1) {
        return makeAttendanceResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.PARTIAL,
          code: 'UNEXPECTED_AFFECTED_COUNT',
          message: 'An unexpected number of attendance records were updated. Reload records to verify.',
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const ret = updRows[0];
      const retDate = ret?.date ? String(ret.date).slice(0, 10) : '';
      const retSyId = ret?.school_year_id != null ? String(ret.school_year_id).trim() : '';
      const retSyLabel = ret?.school_year != null ? String(ret.school_year).trim() : '';

      const matchesUpdated =
        ret &&
        String(ret.attendance_id) === String(target.attendanceId) &&
        String(ret.student_record_id) === String(target.studentRecordId) &&
        retDate === normalizedDate &&
        ret.status === target.status &&
        retSyId === sy.id &&
        retSyLabel === sy.yearLabel;

      if (!matchesUpdated) {
        return makeAttendanceResult({
          ok: false,
          outcome: MUTATION_OUTCOMES.PARTIAL,
          code: 'UNEXPECTED_RETURNED_ROW',
          message: 'Updated attendance confirmation did not match the expected student or school year. Reload records to verify.',
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      savedRecords.push(ret);
      updatedCount += 1;
    }

    // Step 3: Insert-only write for brand-new attendance records (NEVER upsert on student_record_id,date)
    if (insertPayloads.length > 0) {
      if (!isContextStillCurrent()) {
        const hasPartial = savedRecords.length > 0;
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial ? MUTATION_OUTCOMES.PARTIAL : MUTATION_OUTCOMES.STALE_CONTEXT,
          code: 'STALE_CONTEXT',
          message: hasPartial
            ? 'The selected class changed during saving. Existing attendance updates completed, but new entries were not saved. Reload records to verify.'
            : 'The selected class has changed. Reload its records.',
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: true,
          needsReload: true,
        });
      }

      let insRes;
      try {
        insRes = await supabase
          .from('attendance')
          .insert(insertPayloads)
          .select('attendance_id, student_record_id, date, status, school_year_id, school_year');
      } catch (err) {
        logDbError('teacherMutationGuards.saveTeacherAttendance(insert-throw)', err);
        const hasPartial = savedRecords.length > 0;
        const uncertain = isNetworkUncertainError(err);
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: uncertain ? 'NETWORK_UNCERTAIN' : 'INSERT_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'attendance',
            updatedCount,
            insertedCount,
            failedPhase: 'new attendance entries',
            error: err,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      if (insRes?.error) {
        logDbError('teacherMutationGuards.saveTeacherAttendance(insert)', insRes.error);
        const hasPartial = savedRecords.length > 0;
        const schemaErr = isSchemaCompatibilityError(insRes.error);
        const uniqueErr = isUniqueConstraintError(insRes.error);
        const uncertain = isNetworkUncertainError(insRes.error);
        return makeAttendanceResult({
          ok: false,
          outcome: hasPartial
            ? MUTATION_OUTCOMES.PARTIAL
            : uncertain
              ? MUTATION_OUTCOMES.UNKNOWN
              : MUTATION_OUTCOMES.FAILED,
          code: schemaErr
            ? 'SCHEMA_INCOMPATIBLE'
            : uniqueErr
              ? 'CONCURRENT_CONFLICT'
              : uncertain
                ? 'NETWORK_UNCERTAIN'
                : 'INSERT_FAILED',
          message: formatMutationFailureMessage({
            entityLabel: 'attendance',
            updatedCount,
            insertedCount,
            failedPhase: 'new attendance entries',
            error: insRes.error,
            uncertain,
            fallback: 'Some records could not be saved.',
          }),
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const insRows = insRes?.data;
      if (!Array.isArray(insRows) || insRows.length !== insertPayloads.length) {
        const someReturned = Array.isArray(insRows) && insRows.length > 0;
        return makeAttendanceResult({
          ok: false,
          outcome: savedRecords.length > 0 || someReturned
            ? MUTATION_OUTCOMES.PARTIAL
            : MUTATION_OUTCOMES.FAILED,
          code: 'UNEXPECTED_SAVE_RESULT',
          message: 'Saved attendance confirmation did not match the submitted students. Reload records to verify.',
          savedRecords,
          updatedCount,
          insertedCount,
          staleContext: !isContextStillCurrent(),
          needsReload: true,
        });
      }

      const expectedInsertByStuKey = new Map(
        insertPayloads.map(r => [String(r.student_record_id), r])
      );
      const seenInsertedStuKeys = new Set();

      for (const ret of insRows) {
        if (!ret || ret.attendance_id === null || ret.attendance_id === undefined) {
          return makeAttendanceResult({
            ok: false,
            outcome: MUTATION_OUTCOMES.PARTIAL,
            code: 'UNEXPECTED_RETURNED_ROW',
            message: 'Saved attendance confirmation was missing a record identifier. Reload records to verify.',
            savedRecords,
            updatedCount,
            insertedCount,
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }
        const stuKey = String(ret.student_record_id);
        const expected = expectedInsertByStuKey.get(stuKey);
        const retDate = ret.date ? String(ret.date).slice(0, 10) : '';
        const retSyId = ret.school_year_id != null ? String(ret.school_year_id).trim() : '';
        const retSyLabel = ret.school_year != null ? String(ret.school_year).trim() : '';

        if (
          !expected ||
          seenInsertedStuKeys.has(stuKey) ||
          retDate !== normalizedDate ||
          ret.status !== expected.status ||
          retSyId !== sy.id ||
          retSyLabel !== sy.yearLabel
        ) {
          return makeAttendanceResult({
            ok: false,
            outcome: MUTATION_OUTCOMES.PARTIAL,
            code: 'UNEXPECTED_RETURNED_ROW',
            message: 'Saved attendance confirmation did not match the expected students or school year. Reload records to verify.',
            savedRecords,
            updatedCount,
            insertedCount,
            staleContext: !isContextStillCurrent(),
            needsReload: true,
          });
        }
        seenInsertedStuKeys.add(stuKey);
      }

      savedRecords.push(...insRows);
      insertedCount += insRows.length;
    }

    if (!isContextStillCurrent()) {
      return makeAttendanceResult({
        ok: false,
        outcome: MUTATION_OUTCOMES.STALE_CONTEXT,
        code: 'STALE_CONTEXT',
        message: 'The selected class has changed. Reload its records.',
        savedRecords,
        updatedCount,
        insertedCount,
        staleContext: true,
        needsReload: true,
      });
    }

    return makeAttendanceResult({
      ok: true,
      outcome: MUTATION_OUTCOMES.SUCCESS,
      savedRecords,
      updatedCount,
      insertedCount,
      staleContext: false,
      needsReload: false,
    });
  } finally {
    if (submissionGuard && lockToken) {
      submissionGuard.finish(lockToken);
    }
  }
}
