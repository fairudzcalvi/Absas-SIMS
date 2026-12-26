/**
 * ABSAS-SIMS — TF-RC2.3 Production-Reconciled Teacher Filtering Behavioral & Contract Suite
 * Covers:
 *   - TF-01 .. TF-25 (core teacher filtering with realistic UUID section/SY/enrollment IDs,
 *     shared AuthContext role resolution, canonical-LF SHA-256 baseline comparison vs student-mis)
 *   - TF-A1 .. TF-A5 (Q9-B blanket coverage_authorized removal)
 *   - TF-C1 .. TF-C7 (authoritative enrollment transfer/drop/multi-row/SY isolation with UUIDs)
 *   - TF-D1 .. TF-D6 (Q7-B faculty employment eligibility)
 *   - TF-U1 .. TF-U4 (Finding 1: UUID section IDs, NULL fail-closed, permutation invariance, transfers)
 *   - TF-H1 .. TF-H6 (Finding 1 & 2: SQL UUID signatures, internal helper REVOKE & privilege model)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  hasElevatedTeacherAccess,
  isFacultyEmploymentEligible,
  normalizeFacultyEmploymentStatus,
  resolveTeacherPageContext,
  fetchTeacherSchedules,
  fetchSySections,
  buildTeacherAssignmentScope,
  buildAuthorizedRosterContext,
  fetchScopedStudents,
  fetchScopedGrades,
  fetchScopedRecordedSubjects,
  fetchScopedAttendance,
  getTeacherGradeAccess,
  canTeacherViewGrade,
  canTeacherEditGrade,
  createLatestRequestTracker,
} from '../utils/teacherRoster.js';
import {
  saveTeacherGrades,
  saveTeacherAttendance,
} from '../utils/teacherMutationGuards.js';
import { resolveAcademicYearSelection } from '../utils/academicYearSelection.js';
import { resolvePortalRoleFromSession } from '../utils/authRoleResolution.js';
import { emailPattern } from '../utils/email.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '../..');
const WORKSPACE_ROOT = path.resolve(APP_ROOT, '..');
const BASELINE_HASHES_PATH = path.resolve(WORKSPACE_ROOT, 'student-mis-baseline-hashes.json');
const SQL_DRAFTS_DIR = (() => {
  const candidates = [
    path.resolve(WORKSPACE_ROOT, 'SQL-Drafts'),
    path.resolve(APP_ROOT, 'SQL-Drafts'),
  ];
  for (const dir of candidates) {
    const parent = path.dirname(dir);
    if (fs.existsSync(parent) && fs.readdirSync(parent).includes('SQL-Drafts')) {
      return dir;
    }
  }
  return candidates[0];
})();
const RUNTIME_TESTS_DIR = (() => {
  const candidates = [
    path.resolve(WORKSPACE_ROOT, 'isolated-runtime-tests'),
    path.resolve(WORKSPACE_ROOT, 'Isolated-Runtime-Tests'),
  ];
  return candidates.find(d => fs.existsSync(d)) || candidates[0];
})();

// ---------------------------------------------------------------------------
// Realistic Synthetic UUID Identifiers (100% synthetic — zero real student/teacher data)
// Matches student-mis schema: UUID for sections.id, enrollments.section_id,
// schedules.section_id, enrollments.id, school_years.id, quarters.id;
// BIGINT for faculty.faculty_record_id, sections.adviser_id, students.student_record_id.
// ---------------------------------------------------------------------------
const SY_2026_ID = '22222222-2222-4222-8222-222222222026';
const SY_2025_ID = '22222222-2222-4222-8222-222222222025';
const Q1_2026_ID = '33333333-3333-4333-8333-333333332026';

const SEC_DIAMOND = '11111111-1111-4111-8111-111111111110';
const SEC_RUBY    = '11111111-1111-4111-8111-111111111111';
const SEC_EMERALD = '11111111-1111-4111-8111-111111111112';
const SEC_PEARL   = '11111111-1111-4111-8111-111111111113';
const SEC_TOPAZ   = '11111111-1111-4111-8111-111111111120';

const SY_2026 = {
  id: SY_2026_ID,
  year_label: '2026-2027',
  is_active: true,
  start_date: '2026-06-01',
  end_date: '2027-04-30',
};
const SY_2025 = {
  id: SY_2025_ID,
  year_label: '2025-2026',
  is_active: false,
  start_date: '2025-06-01',
  end_date: '2026-04-30',
};
const Q1_2026 = {
  id: Q1_2026_ID,
  school_year_id: SY_2026_ID,
  quarter_number: 1,
  quarter_name: '1st Quarter',
  is_active: true,
  is_grading_open: true,
  is_locked: false,
  status: 'Open',
  grading_status: 'Open',
};

const TEACHER_A = {
  faculty_record_id: 101,
  faculty_id: 'FAC-101',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa101',
  email: 'teacher.a@school.edu',
  first_name: 'Alice',
  last_name: 'Cruz',
  employment_status: 'Active',
  is_archived: false,
  coverage_authorized: false,
};
const TEACHER_B = {
  faculty_record_id: 102,
  faculty_id: 'FAC-102',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa102',
  email: 'teacher.b@school.edu',
  first_name: 'Bruno',
  last_name: 'Reyes',
  employment_status: 'Active',
  is_archived: false,
  coverage_authorized: false,
};
const TEACHER_UNASSIGNED = {
  faculty_record_id: 103,
  faculty_id: 'FAC-103',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa103',
  email: 'teacher.c@school.edu',
  first_name: 'Clara',
  last_name: 'Santos',
  employment_status: 'Active',
  is_archived: false,
  coverage_authorized: false,
};
const TEACHER_COVERAGE_UNASSIGNED = {
  faculty_record_id: 104,
  faculty_id: 'FAC-104',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa104',
  email: 'teacher.cov.none@school.edu',
  first_name: 'Derek',
  last_name: 'Lim',
  employment_status: 'Active',
  is_archived: false,
  coverage_authorized: true,
};
const TEACHER_A_WITH_COVERAGE_FLAG = {
  ...TEACHER_A,
  coverage_authorized: true,
};
const TEACHER_MIXED_EMAIL = {
  faculty_record_id: null,
  faculty_id: '',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa109',
  email: 'Teacher.Legacy@School.EDU',
  first_name: 'Legacy',
  last_name: 'Instructor',
  employment_status: 'Active',
  is_archived: false,
  coverage_authorized: false,
};
const TEACHER_PART_TIME = {
  faculty_record_id: 105,
  faculty_id: 'FAC-105',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa105',
  email: 'teacher.pt@school.edu',
  first_name: 'Elena',
  last_name: 'Tan',
  employment_status: '  Part-Time  ',
  is_archived: false,
  coverage_authorized: false,
};
const TEACHER_ON_LEAVE = {
  faculty_record_id: 106,
  faculty_id: 'FAC-106',
  user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa106',
  email: 'teacher.leave@school.edu',
  first_name: 'Felix',
  last_name: 'Navarro',
  employment_status: 'On Leave',
  is_archived: false,
  coverage_authorized: true,
};

function createSyntheticDb() {
  return {
    school_years: [SY_2026, SY_2025],
    sections: [
      { id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  adviser_id: 101, school_year_id: SY_2026_ID, status: 'Active' },
      { id: SEC_RUBY,    section_name: 'Ruby',    grade_level: 7,  adviser_id: 102, school_year_id: SY_2026_ID, status: 'Active' },
      { id: SEC_EMERALD, section_name: 'Emerald', grade_level: 8,  adviser_id: 102, school_year_id: SY_2026_ID, status: 'Active' },
      { id: SEC_PEARL,   section_name: 'Pearl',   grade_level: 11, adviser_id: 109, school_year_id: SY_2026_ID, status: 'Active' },
      { id: SEC_TOPAZ,   section_name: 'Topaz',   grade_level: 6,  adviser_id: 101, school_year_id: SY_2025_ID, status: 'Active' },
    ],
    schedules: [
      { id: 501, schedule_id: 501, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  subject: 'Mathematics', faculty_record_id: 101, faculty_id: 101, teacher: 'teacher.a@school.edu' },
      { id: 502, schedule_id: 502, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  subject: 'Science',     faculty_record_id: 101, faculty_id: 101, teacher: 'teacher.a@school.edu' },
      { id: 503, schedule_id: 503, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  subject: 'Mathematics', faculty_record_id: 101, faculty_id: 101, teacher: 'teacher.a@school.edu' },
      { id: 504, schedule_id: 504, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  subject: 'English',     faculty_record_id: 102, faculty_id: 102, teacher: 'teacher.b@school.edu' },
      { id: 505, schedule_id: 505, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_RUBY,    section_name: 'Ruby',    grade_level: 7,  subject: 'Mathematics', faculty_record_id: 102, faculty_id: 102, teacher: 'teacher.b@school.edu' },
      { id: 506, schedule_id: 506, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_EMERALD, section_name: 'Emerald', grade_level: 8,  subject: 'Mathematics', faculty_record_id: 102, faculty_id: 102, teacher: 'teacher.b@school.edu' },
      { id: 507, schedule_id: 507, school_year_id: SY_2025_ID, school_year: '2025-2026', section_id: SEC_TOPAZ,   section_name: 'Topaz',   grade_level: 6,  subject: 'Mathematics', faculty_record_id: 101, faculty_id: 101, teacher: 'teacher.a@school.edu' },
      { id: 508, schedule_id: 508, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_PEARL,   section_name: 'Pearl',   grade_level: 11, subject: 'Physics',     faculty_record_id: null, faculty_id: null, teacher: 'teacher.legacy@school.edu' },
      { id: 509, schedule_id: 509, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_PEARL,   section_name: 'Pearl',   grade_level: 11, subject: 'Chemistry',   faculty_record_id: 999, faculty_id: 999, teacher: 'teacher.legacy@school.edu' },
      { id: 510, schedule_id: 510, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  subject: 'Art',         faculty_record_id: 105, faculty_id: 105, teacher: 'teacher.pt@school.edu' },
      { id: 511, schedule_id: 511, school_year_id: SY_2026_ID, school_year: '2026-2027', section_id: SEC_DIAMOND, section_name: 'Diamond', grade_level: 7,  subject: 'Music',       faculty_record_id: 106, faculty_id: 106, teacher: 'teacher.leave@school.edu' },
    ],
    enrollments: [
      { id: '44444444-4444-4444-8444-444444441001', student_record_id: 1, school_year_id: SY_2026_ID, section_id: SEC_DIAMOND, grade_level: 7,  enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:00:00Z' },
      { id: '44444444-4444-4444-8444-444444441002', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_DIAMOND, grade_level: 7,  enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:05:00Z' },
      { id: '44444444-4444-4444-8444-444444441003', student_record_id: 3, school_year_id: SY_2026_ID, section_id: SEC_RUBY,    grade_level: 7,  enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:10:00Z' },
      { id: '44444444-4444-4444-8444-444444441004', student_record_id: 4, school_year_id: SY_2026_ID, section_id: SEC_EMERALD, grade_level: 8,  enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:15:00Z' },
      { id: '44444444-4444-4444-8444-444444441005', student_record_id: 5, school_year_id: SY_2026_ID, section_id: SEC_EMERALD, grade_level: 8,  enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:20:00Z' },
      { id: '44444444-4444-4444-8444-444444441006', student_record_id: 6, school_year_id: SY_2026_ID, section_id: SEC_PEARL,   grade_level: 11, enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:25:00Z' },
      { id: '44444444-4444-4444-8444-444444441007', student_record_id: 7, school_year_id: SY_2025_ID, section_id: SEC_TOPAZ,   grade_level: 6,  enrollment_status: 'Enrolled', date_enrolled: '2025-06-05', created_at: '2025-06-05T08:00:00Z' },
    ],
    students: [
      { student_record_id: 1, student_id: 'STU-001', user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', email: 'ana@student.edu', first_name: 'Ana',   last_name: 'Alvarez',  grade_level: 7,  current_section_id: SEC_DIAMOND, section_id: SEC_DIAMOND, section_name: 'Diamond', status: 'Active', is_archived: false },
      { student_record_id: 2, student_id: 'STU-002', first_name: 'Ben',   last_name: 'Bautista', grade_level: 7,  current_section_id: SEC_DIAMOND, section_id: SEC_DIAMOND, section_name: 'Diamond', status: 'Active', is_archived: false },
      { student_record_id: 3, student_id: 'STU-003', first_name: 'Cara',  last_name: 'Castro',   grade_level: 7,  current_section_id: SEC_RUBY,    section_id: SEC_RUBY,    section_name: 'Ruby',    status: 'Active', is_archived: false },
      { student_record_id: 4, student_id: 'STU-004', first_name: 'Dan',   last_name: 'Diaz',     grade_level: 8,  current_section_id: SEC_EMERALD, section_id: SEC_EMERALD, section_name: 'Emerald', status: 'Active', is_archived: false },
      { student_record_id: 5, student_id: 'STU-005', first_name: 'Eva',   last_name: 'Escobar',  grade_level: 8,  current_section_id: SEC_EMERALD, section_id: SEC_EMERALD, section_name: 'Emerald', status: 'Active', is_archived: false },
      { student_record_id: 6, student_id: 'STU-006', first_name: 'Faye',  last_name: 'Flores',   grade_level: 11, current_section_id: SEC_PEARL,   section_id: SEC_PEARL,   section_name: 'Pearl',   status: 'Active', is_archived: false },
      { student_record_id: 7, student_id: 'STU-007', first_name: 'Gino',  last_name: 'Garcia',   grade_level: 6,  current_section_id: SEC_TOPAZ,   section_id: SEC_TOPAZ,   section_name: 'Topaz',   status: 'Active', is_archived: false },
    ],
    grades: [
      { grade_id: 2001, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', school_year_id: SY_2026_ID, school_year: '2026-2027', quarter_grade: 90, written_works: 90, performance_tasks: 90, quarterly_assessment: 90 },
      { grade_id: 2002, student_record_id: 1, subject: 'English',     quarter: '1Q', school_year_id: SY_2026_ID, school_year: '2026-2027', quarter_grade: 88, written_works: 88, performance_tasks: 88, quarterly_assessment: 88 },
      { grade_id: 2003, student_record_id: 4, subject: 'Mathematics', quarter: '1Q', school_year_id: SY_2026_ID, school_year: '2026-2027', quarter_grade: 84, written_works: 84, performance_tasks: 84, quarterly_assessment: 84 },
      { grade_id: 2004, student_record_id: 7, subject: 'Mathematics', quarter: '1Q', school_year_id: SY_2025_ID, school_year: '2025-2026', quarter_grade: 92, written_works: 92, performance_tasks: 92, quarterly_assessment: 92 },
    ],
    attendance: [
      { id: 3001, student_record_id: 1, school_year_id: SY_2026_ID, school_year: '2026-2027', date: '2026-07-10', attendance_date: '2026-07-10', status: 'Present', remarks: '' },
      { id: 3002, student_record_id: 4, school_year_id: SY_2026_ID, school_year: '2026-2027', date: '2026-07-10', attendance_date: '2026-07-10', status: 'Present', remarks: '' },
      { id: 3003, student_record_id: 7, school_year_id: SY_2025_ID, school_year: '2025-2026', date: '2025-07-10', attendance_date: '2025-07-10', status: 'Present', remarks: '' },
    ],
    admins: [
      { admin_id: 1, user_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc001', email: 'admin@school.edu', full_name: 'School Admin', role: 'Admin' },
    ],
    faculty: [
      TEACHER_A,
      TEACHER_B,
      TEACHER_UNASSIGNED,
      TEACHER_COVERAGE_UNASSIGNED,
      TEACHER_MIXED_EMAIL,
      TEACHER_PART_TIME,
      TEACHER_ON_LEAVE,
    ],
  };
}

// ---------------------------------------------------------------------------
// Realistic Mock Supabase Query Builder
// ---------------------------------------------------------------------------
function evalOrClause(row, expr) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  const evalSingle = (clause) => {
    if (clause.startsWith('and(') && clause.endsWith(')')) {
      const inner = clause.slice(4, -1);
      return inner.split(',').every(c => evalSingle(c.trim()));
    }
    const m = clause.match(/^([^.]+)\.([^.]+)\.(.*)$/);
    if (!m) return false;
    const [, col, op, rawVal] = m;
    const val = rawVal.replace(/^"|"$/g, '');
    const rowVal = row[col];
    if (op === 'eq') return String(rowVal ?? '') === String(val);
    if (op === 'ilike') return String(rowVal ?? '').toLowerCase() === val.replace(/%/g, '').toLowerCase();
    if (op === 'is') return val === 'null' ? (rowVal === null || rowVal === undefined) : String(rowVal) === val;
    return false;
  };
  return parts.some(evalSingle);
}

function createMockSupabase(db, { failTables = {} } = {}) {
  const queryLog = [];
  let nextId = 9000;

  return {
    queryLog,
    from(table) {
      const ops = [];
      let action = 'select';
      let payload = null;
      let rangeBounds = null;
      let limitVal = null;
      let singleMode = null;

      const builder = {
        select(cols) { ops.push({ type: 'select', cols }); return builder; },
        eq(col, val) { ops.push({ type: 'eq', col, val }); return builder; },
        neq(col, val) { ops.push({ type: 'neq', col, val }); return builder; },
        not(col, op, val) { ops.push({ type: 'not', col, op, val }); return builder; },
        gte(col, val) { ops.push({ type: 'gte', col, val }); return builder; },
        lte(col, val) { ops.push({ type: 'lte', col, val }); return builder; },
        ilike(col, val) { ops.push({ type: 'ilike', col, val }); return builder; },
        in(col, vals) { ops.push({ type: 'in', col, vals }); return builder; },
        or(expr) { ops.push({ type: 'or', expr }); return builder; },
        order() { return builder; },
        range(fromIdx, toIdx) { rangeBounds = [fromIdx, toIdx]; return builder; },
        limit(n) { limitVal = n; return builder; },
        maybeSingle() { singleMode = 'maybeSingle'; return builder; },
        insert(rows) { action = 'insert'; payload = Array.isArray(rows) ? rows : [rows]; return builder; },
        update(patch) { action = 'update'; payload = patch; return builder; },
        upsert(rows, opts) { action = 'upsert'; payload = Array.isArray(rows) ? rows : [rows]; ops.push({ type: 'upsert', opts }); return builder; },
        delete() { action = 'delete'; return builder; },
        then(resolve, reject) {
          try {
            queryLog.push({ table, action, ops: [...ops], payload });
            if (failTables[table]) return resolve({ data: null, error: failTables[table] });
            const tableRows = db[table] || [];
            const matchRow = (r) => ops.every((op) => {
              if (op.type === 'eq') return String(r[op.col] ?? '') === String(op.val);
              if (op.type === 'neq') return String(r[op.col] ?? '') !== String(op.val);
              if (op.type === 'not') {
                if (op.op === 'is' && op.val === null) return r[op.col] !== null && r[op.col] !== undefined;
                if (op.op === 'in') {
                  const vals = String(op.val).replace(/^\(|\)$/g, '').split(',').map(v => v.replace(/^"|"$/g, '').trim());
                  return !vals.includes(String(r[op.col] ?? ''));
                }
                return true;
              }
              if (op.type === 'gte') return String(r[op.col] ?? '') >= String(op.val);
              if (op.type === 'lte') return String(r[op.col] ?? '') <= String(op.val);
              if (op.type === 'ilike') return String(r[op.col] ?? '').toLowerCase() === String(op.val).replace(/%/g, '').toLowerCase();
              if (op.type === 'in') return op.vals.map(String).includes(String(r[op.col] ?? ''));
              if (op.type === 'or') return evalOrClause(r, op.expr);
              return true;
            });

            if (action === 'select') {
              let rows = tableRows.filter(matchRow).map(r => ({ ...r }));
              if (rangeBounds) rows = rows.slice(rangeBounds[0], rangeBounds[1] + 1);
              if (limitVal !== null) rows = rows.slice(0, limitVal);
              if (singleMode === 'maybeSingle') return resolve({ data: rows[0] ?? null, error: null });
              return resolve({ data: rows, error: null });
            }
            if (action === 'insert') {
              const inserted = payload.map(r => {
                const nid = nextId++;
                return { id: nid, grade_id: nid, attendance_id: nid, ...r };
              });
              tableRows.push(...inserted);
              return resolve({ data: inserted, error: null });
            }
            if (action === 'update') {
              const updated = [];
              for (const r of tableRows) {
                if (matchRow(r)) {
                  Object.assign(r, payload);
                  updated.push({ ...r });
                }
              }
              return resolve({ data: updated, error: null });
            }
            if (action === 'upsert') {
              const results = [];
              const conflictCols = (ops.find(o => o.type === 'upsert')?.opts?.onConflict || '')
                .split(',').map(s => s.trim()).filter(Boolean);
              for (const row of payload) {
                const existing = conflictCols.length > 0
                  ? tableRows.find(r => conflictCols.every(c => String(r[c] ?? '') === String(row[c] ?? '')))
                  : null;
                if (existing) {
                  Object.assign(existing, row);
                  results.push({ ...existing });
                } else {
                  const nid = nextId++;
                  const created = { id: nid, grade_id: nid, attendance_id: nid, ...row };
                  tableRows.push(created);
                  results.push({ ...created });
                }
              }
              return resolve({ data: results, error: null });
            }
            if (action === 'delete') {
              const kept = [];
              const removed = [];
              for (const r of tableRows) {
                if (matchRow(r)) removed.push(r);
                else kept.push(r);
              }
              db[table] = kept;
              return resolve({ data: removed, error: null });
            }
            return resolve({ data: [], error: null });
          } catch (err) {
            return reject ? reject(err) : resolve({ data: null, error: err });
          }
        },
      };
      return builder;
    },
  };
}

// ---------------------------------------------------------------------------
// In-Memory Reference Model of TF-RC2.1 SQL Helper Privilege Separation
// Used ONLY by TF-H4 and TF-H5 to verify the privilege/oracle boundary design.
// (NOT a substitute for live PostgreSQL execution — explicitly labelled below.)
// ---------------------------------------------------------------------------
const TIER1_INTERNAL_HELPERS = [
  'tf_normalize_faculty_employment_status',
  'tf_faculty_employment_eligible',
  'tf_current_faculty_record_id',
  'tf_schedule_belongs_to_faculty',
  'tf_enrollment_status_eligible',
  'tf_authoritative_enrollment_section',
  'tf_faculty_teaches_section_year',
  'tf_faculty_advises_section_year',
];

const TIER2_POLICY_PREDICATES = [
  'tf_faculty_can_read_schedule',
  'tf_faculty_can_read_enrollment',
  'tf_faculty_can_read_student',
  'tf_faculty_teaches_student_subject_year',
  'tf_faculty_can_access_attendance_year',
];

function createSqlPrivilegeModel(db) {
  function currentFacultyRecordId(authUid) {
    if (!authUid) return null;
    const matches = db.faculty.filter(
      f => f.user_id === authUid && isFacultyEmploymentEligible(f)
    );
    return matches.length === 1 ? matches[0].faculty_record_id : null;
  }
  function scheduleBelongs(sc, facId) {
    if (facId === null) return false;
    const matchesAny = sc.faculty_record_id === facId || sc.faculty_id === facId;
    const noConflictRec = sc.faculty_record_id == null || sc.faculty_record_id === facId;
    const noConflictFac = sc.faculty_id == null || sc.faculty_id === facId;
    return matchesAny && noConflictRec && noConflictFac;
  }
  function teachesSectionYear(facId, secId, syId) {
    if (!facId || !secId || !syId) return false;
    return db.schedules.some(
      sc => sc.school_year_id === syId && sc.section_id === secId && scheduleBelongs(sc, facId)
    );
  }
  function advisesSectionYear(facId, secId, syId) {
    if (!facId || !secId || !syId) return false;
    return db.sections.some(
      s => s.id === secId && s.school_year_id === syId && s.adviser_id === facId
    );
  }
  function authoritativeEnrollmentSectionInternal(stuId, syId) {
    const sy = db.school_years.find(y => y.id === syId);
    if (!sy) return null;
    const isHist = sy.is_active !== true;
    const rows = db.enrollments.filter(e => e.student_record_id === stuId && e.school_year_id === syId);
    if (rows.length === 0) return null;
    const eligibleStatus = (st) => {
      const n = String(st || '').trim().toLowerCase().replace(/\s+/g, ' ');
      return isHist
        ? ['enrolled', 'active', 'graduated', 'completed'].includes(n)
        : ['enrolled', 'active'].includes(n);
    };
    if (rows.every(r => !r.created_at)) {
      if (rows.length === 1 && rows[0].section_id && eligibleStatus(rows[0].enrollment_status)) {
        return rows[0].section_id;
      }
      return null;
    }
    if (rows.some(r => !r.created_at)) return null;
    const maxCreated = rows.map(r => r.created_at).sort().at(-1);
    const top = rows.filter(r => r.created_at === maxCreated);
    if (top.some(r => r.section_id == null)) return null;
    const distinctSec = new Set(top.map(r => r.section_id));
    const distinctSt = new Set(top.map(r => String(r.enrollment_status || '').trim().toLowerCase().replace(/\s+/g, ' ')));
    if (distinctSec.size !== 1 || distinctSt.size !== 1) return null;
    const topMinDate = top.map(r => r.date_enrolled).filter(Boolean).sort()[0] || null;
    const earlierMaxDate = rows.filter(r => r.created_at < maxCreated).map(r => r.date_enrolled).filter(Boolean).sort().at(-1) || null;
    if (topMinDate && earlierMaxDate && earlierMaxDate > topMinDate) return null;
    if (!eligibleStatus(top[0].enrollment_status)) return null;
    return top[0].section_id;
  }

  return {
    callRpcAsRole(role, authUid, fnName, args) {
      if (TIER1_INTERNAL_HELPERS.includes(fnName)) {
        return { ok: false, sqlstate: '42501', error: `permission denied for function ${fnName}` };
      }
      if (role !== 'authenticated') {
        return { ok: false, sqlstate: '42501', error: `permission denied for function ${fnName}` };
      }
      const vFac = currentFacultyRecordId(authUid);
      if (fnName === 'tf_faculty_can_read_enrollment') {
        const [stuId, secId, syId] = args;
        if (!vFac || !stuId || !secId || !syId) return { ok: true, value: false };
        if (!teachesSectionYear(vFac, secId, syId) && !advisesSectionYear(vFac, secId, syId)) {
          return { ok: true, value: false };
        }
        return { ok: true, value: authoritativeEnrollmentSectionInternal(stuId, syId) === secId };
      }
      if (fnName === 'tf_faculty_can_read_student') {
        const [stuId] = args;
        if (!vFac || !stuId) return { ok: true, value: false };
        const syIds = new Set([
          ...db.schedules.filter(sc => sc.school_year_id && scheduleBelongs(sc, vFac)).map(sc => sc.school_year_id),
          ...db.sections.filter(s => s.school_year_id && s.adviser_id === vFac).map(s => s.school_year_id),
        ]);
        for (const syId of syIds) {
          const sec = authoritativeEnrollmentSectionInternal(stuId, syId);
          if (sec && (teachesSectionYear(vFac, sec, syId) || advisesSectionYear(vFac, sec, syId))) {
            return { ok: true, value: true };
          }
        }
        return { ok: true, value: false };
      }
      if (fnName === 'tf_faculty_teaches_student_subject_year') {
        const [stuId, subj, syId] = args;
        const normSubj = String(subj || '').trim().toLowerCase();
        if (!vFac || !stuId || !syId || !normSubj) return { ok: true, value: false };
        const teachesAny = db.schedules.some(
          sc => sc.school_year_id === syId
            && String(sc.subject || '').trim().toLowerCase() === normSubj
            && scheduleBelongs(sc, vFac)
        );
        if (!teachesAny) return { ok: true, value: false };
        const sec = authoritativeEnrollmentSectionInternal(stuId, syId);
        if (!sec) return { ok: true, value: false };
        return {
          ok: true,
          value: db.schedules.some(
            sc => sc.school_year_id === syId
              && sc.section_id === sec
              && String(sc.subject || '').trim().toLowerCase() === normSubj
              && scheduleBelongs(sc, vFac)
          ),
        };
      }
      if (fnName === 'tf_faculty_can_access_attendance_year') {
        const [stuId, syId] = args;
        if (!vFac || !stuId || !syId) return { ok: true, value: false };
        const hasAnyInYear = db.schedules.some(sc => sc.school_year_id === syId && scheduleBelongs(sc, vFac))
          || db.sections.some(s => s.school_year_id === syId && s.adviser_id === vFac);
        if (!hasAnyInYear) return { ok: true, value: false };
        const sec = authoritativeEnrollmentSectionInternal(stuId, syId);
        if (!sec) return { ok: true, value: false };
        return { ok: true, value: teachesSectionYear(vFac, sec, syId) || advisesSectionYear(vFac, sec, syId) };
      }
      if (fnName === 'tf_faculty_advises_student_year') {
        const [stuId, syId] = args;
        if (!vFac || !stuId || !syId) return { ok: true, value: false };
        const advisesAnyInYear = db.sections.some(s => s.school_year_id === syId && s.adviser_id === vFac);
        if (!advisesAnyInYear) return { ok: true, value: false };
        const sec = authoritativeEnrollmentSectionInternal(stuId, syId);
        if (!sec) return { ok: true, value: false };
        return { ok: true, value: advisesSectionYear(vFac, sec, syId) };
      }
      throw new Error(`Unknown RPC: ${fnName}`);
    },
  };
}

async function resolveScopeAndRoster(supabase, profile, currentSy, { isHistoricalYear = false } = {}) {
  const [schedules, sections] = await Promise.all([
    fetchTeacherSchedules(supabase, profile, currentSy, isHistoricalYear, { throwOnError: true }),
    fetchSySections(supabase, currentSy, '', { isHistoricalYear, throwOnError: true }),
  ]);
  const scope = buildTeacherAssignmentScope({
    profile,
    teacherSchedules: schedules,
    sySections: sections,
    currentSy,
    isHistoricalYear,
  });
  const rosterResRaw = await fetchScopedStudents({
    supabase,
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope: scope,
    returnResult: true,
  });
  const rosterStudents = rosterResRaw.students || rosterResRaw.data || [];
  const rosterRes = { ...rosterResRaw, data: rosterStudents };
  const rosterContext = rosterResRaw.rosterContext || buildAuthorizedRosterContext({
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope: scope,
    students: rosterStudents,
  });
  return { schedules, sections, scope, rosterRes, rosterContext };
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function loadBaselineHashes() {
  assert.ok(fs.existsSync(BASELINE_HASHES_PATH), `Missing baseline hash inventory: ${BASELINE_HASHES_PATH}`);
  const parsed = JSON.parse(fs.readFileSync(BASELINE_HASHES_PATH, 'utf8'));
  assert.equal(parsed.baseline_commit, 'ead5d26decb70b5628932babf3ccd6f4c132f9af');
  return parsed.hashes;
}

function assertBaselineHashesMatch(relPaths) {
  const expectedHashes = loadBaselineHashes();
  const mismatches = [];
  for (const rel of relPaths) {
    const expected = expectedHashes[rel];
    assert.ok(expected && expected.length === 64, `Missing expected baseline SHA-256 for ${rel}`);
    const fullPath = path.join(APP_ROOT, rel);
    assert.ok(fs.existsSync(fullPath), `Missing candidate file: ${rel}`);
    const actual = sha256File(fullPath);
    if (actual !== expected) {
      mismatches.push(`${rel}: expected ${expected}, actual ${actual}`);
    }
  }
  assert.equal(mismatches.length, 0, `Baseline SHA-256 mismatches:\n${mismatches.join('\n')}`);
}

// ---------------------------------------------------------------------------
// Test Runner (53 total tests)
// ---------------------------------------------------------------------------
const results = [];
async function runTest(id, title, kind, fn) {
  try {
    await fn();
    results.push({ id, title, kind, status: 'PASS', detail: '' });
    console.log(`PASS  ${id}  [${kind}] ${title}`);
  } catch (err) {
    results.push({ id, title, kind, status: 'FAIL', detail: err.message });
    console.error(`FAIL  ${id}  [${kind}] ${title}: ${err.message}`);
  }
}

// === Core TF-01 .. TF-25 (with realistic UUID section/SY/enrollment IDs) ===
await runTest('TF-01', 'Teacher A sees only assigned students (UUID section scope)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  assert.equal(rosterRes.ok, true);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2]);
  const enrQ = sb.queryLog.find(q => q.table === 'enrollments');
  assert.ok(enrQ.ops.some(o => o.type === 'eq' && o.col === 'school_year_id' && o.val === SY_2026_ID));
  assert.ok(enrQ.ops.some(o => o.type === 'in' && o.col === 'section_id' && JSON.stringify(o.vals.map(String)) === JSON.stringify([SEC_DIAMOND])));
});

await runTest('TF-02', 'Teacher B sees only assigned students (UUID sections)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_B, SY_2026);
  assert.equal(rosterRes.ok, true);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  assert.equal(rosterRes.data.some(s => s.student_record_id === 6), false);
});

await runTest('TF-03', "Teacher A cannot see Teacher B's unrelated students", 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const ids = rosterRes.data.map(s => s.student_record_id);
  assert.ok(!ids.includes(3) && !ids.includes(4) && !ids.includes(5) && !ids.includes(6));
});

await runTest('TF-04', 'Teacher with no assignments receives no roster', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterRes } = await resolveScopeAndRoster(sb, TEACHER_UNASSIGNED, SY_2026);
  assert.equal(scope.hasAnyAssignment, false);
  assert.equal(rosterRes.ok, true);
  assert.deepEqual(rosterRes.data, []);
  assert.equal(sb.queryLog.some(q => q.table === 'students'), false);
});

await runTest('TF-05', 'Same grade level, different UUID section isolation', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  assert.equal(rosterRes.data.some(s => s.student_record_id === 3), false);
});

await runTest('TF-06', 'Same UUID section, different subject authorization', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { schedules, sections, scope, rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const student1 = rosterRes.data.find(s => s.student_record_id === 1);
  assert.equal(getTeacherGradeAccess({
    profile: TEACHER_A, teacherSchedules: schedules, sectionsList: sections,
    student: student1, subject: 'Mathematics', assignmentScope: scope,
  }), 'edit');
  assert.equal(getTeacherGradeAccess({
    profile: TEACHER_A, teacherSchedules: schedules, sectionsList: sections,
    student: student1, subject: 'English', assignmentScope: scope,
  }), 'view_advisory');
});

await runTest('TF-07', 'Adviser access follows verified requirements (view-only other subjects, hidden other sections)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { schedules, sections, scope, rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const student1 = rosterRes.data.find(s => s.student_record_id === 1);
  const rubyStudent = db.students.find(s => s.student_record_id === 3);
  assert.equal(getTeacherGradeAccess({
    profile: TEACHER_A, teacherSchedules: schedules, sectionsList: sections,
    student: student1, subject: 'English', assignmentScope: scope,
  }), 'view_advisory');
  assert.equal(getTeacherGradeAccess({
    profile: TEACHER_A, teacherSchedules: schedules, sectionsList: sections,
    student: rubyStudent, subject: 'Mathematics', assignmentScope: scope,
  }), 'hidden');
});

await runTest('TF-08', 'Selected school-year isolation (2025-2026 vs 2026-2027 UUIDs)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2025, { isHistoricalYear: true });
  assert.equal(rosterRes.ok, true);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id), [7]);
  const ctx2025 = resolveTeacherPageContext({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2025,
    isHistoricalYear: true, academicInfoLoading: false, academicInfoError: '', hasActiveSchoolYear: true,
  });
  assert.equal(ctx2025.ok, true);
  assert.equal(ctx2025.writable, false);
});

await runTest('TF-09', 'Missing assignment scope fails closed without broad query', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const resStu = await fetchScopedStudents({ supabase: sb, profile: TEACHER_A, currentSy: SY_2026, assignmentScope: null, returnResult: true });
  const resGrd = await fetchScopedGrades({ supabase: sb, profile: TEACHER_A, currentSy: SY_2026, studentIds: [1], assignmentScope: null });
  const resAtt = await fetchScopedAttendance({ supabase: sb, profile: TEACHER_A, currentSy: SY_2026, studentIds: [1], assignmentScope: null });
  assert.equal(resStu.ok, false);
  assert.deepEqual(resStu.students || [], []);
  assert.equal(resGrd.ok, false);
  assert.deepEqual(resGrd.data, []);
  assert.equal(resAtt.ok, false);
  assert.deepEqual(resAtt.data, []);
  assert.equal(sb.queryLog.length, 0);
});

await runTest('TF-10', 'Missing teacher identity fails closed', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const ctx = resolveTeacherPageContext({
    supabase: sb, profile: null, currentSy: SY_2026,
    isHistoricalYear: false, academicInfoLoading: false, academicInfoError: '', hasActiveSchoolYear: true,
  });
  assert.equal(ctx.ok, false);
  const scheds = await fetchTeacherSchedules(sb, null, SY_2026);
  assert.deepEqual(scheds, []);
  assert.equal(sb.queryLog.length, 0);
});

await runTest('TF-11', 'Mixed-case email resolution (legacy email-only schedule, rejects numeric conflicts)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const scheds = await fetchTeacherSchedules(sb, TEACHER_MIXED_EMAIL, SY_2026);
  assert.deepEqual(scheds.map(s => s.id), [508]);
  assert.equal(emailPattern('Teacher.Legacy@School.EDU'), 'teacher.legacy@school.edu');
});

await runTest('TF-12', 'Duplicate assignment handling (UUID sections)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  assert.equal(rosterRes.ok, true);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2]);
});

await runTest('TF-13', 'Attendance read isolation', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const res = await fetchScopedAttendance({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [1, 2, 4], date: '2026-07-10',
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.map(r => r.student_record_id), [1]);
});

await runTest('TF-14', 'Attendance write isolation (authorized succeeds; unauthorized & historical rejected)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);

  const okRes = await saveTeacherAttendance({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, date: '2026-07-15',
    attendanceLoadState: { ok: true, loaded: true, status: 'loaded' },
    records: [
      { student_record_id: 1, status: 'Present', remarks: '' },
      { student_record_id: 2, status: 'Late', remarks: 'Traffic' },
    ],
  });
  assert.equal(okRes.ok, true);

  const badRes = await saveTeacherAttendance({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, date: '2026-07-15',
    attendanceLoadState: { ok: true, loaded: true, status: 'loaded' },
    records: [{ student_record_id: 4, status: 'Present', remarks: '' }],
  });
  assert.equal(badRes.ok, false);

  const histRes = await saveTeacherAttendance({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2025,
    isHistoricalYear: true, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, date: '2025-07-15',
    attendanceLoadState: { ok: true, loaded: true, status: 'loaded' },
    records: [{ student_record_id: 1, status: 'Present', remarks: '' }],
  });
  assert.equal(histRes.ok, false);
});

await runTest('TF-15', 'Grade read isolation', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const res = await fetchScopedGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [1, 2, 4], quarter: '1Q', subject: 'Mathematics',
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.map(g => g.grade_id), [2001]);
});

await runTest('TF-16', 'Grade write isolation (taught succeeds; adviser-only rejected)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);

  const okRes = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'Mathematics', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [
      { student_record_id: 1, grade_id: 2001, written_works: 95, performance_tasks: 94, quarterly_assessment: 93, quarter_grade: 94 },
      { student_record_id: 2, written_works: 89, performance_tasks: 90, quarterly_assessment: 91, quarter_grade: 90 },
    ],
  });
  assert.equal(okRes.ok, true);

  const advDeny = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'English', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [
      { student_record_id: 1, grade_id: 2002, written_works: 85, performance_tasks: 85, quarterly_assessment: 85, quarter_grade: 85 },
    ],
  });
  assert.equal(advDeny.ok, false);
});

await runTest('TF-17', 'Own teaching schedule only', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const schedsA = await fetchTeacherSchedules(sb, TEACHER_A, SY_2026);
  assert.deepEqual(schedsA.map(s => s.id).sort((a, b) => a - b), [501, 502, 503]);
});

await runTest('TF-18', 'Account switching clears previous student data (stale request invalidated)', 'Behavioral (Unit/State)', async () => {
  const tracker = createLatestRequestTracker();
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const ctxA = resolveTeacherPageContext({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, academicInfoLoading: false, academicInfoError: '', hasActiveSchoolYear: true,
  });
  const ctxB = resolveTeacherPageContext({
    supabase: sb, profile: TEACHER_B, currentSy: SY_2026,
    isHistoricalYear: false, academicInfoLoading: false, academicInfoError: '', hasActiveSchoolYear: true,
  });
  assert.notEqual(ctxA.contextKey, ctxB.contextKey);
  const tokA = tracker.next();
  const tokB = tracker.next();
  assert.equal(tracker.isCurrent(tokA), false);
  assert.equal(tracker.isCurrent(tokB), true);
});

await runTest('TF-19', 'School-year switching clears stale data', 'Behavioral (Unit/State)', async () => {
  const tracker = createLatestRequestTracker();
  const sel = resolveAcademicYearSelection({
    yearsList: [SY_2026, SY_2025], prevSelected: SY_2025, prevActiveId: SY_2025_ID,
  });
  assert.equal(sel.selected.id, SY_2026_ID);
  const tokOld = tracker.next();
  const tokNew = tracker.next();
  assert.equal(tracker.isCurrent(tokOld), false);
  assert.equal(tracker.isCurrent(tokNew), true);
});

await runTest('TF-20', 'Query failure displays explicit error (never silent empty success)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sbFail = createMockSupabase(db, {
    failTables: { schedules: { code: '42501', message: 'permission denied for table schedules' } },
  });
  await assert.rejects(
    () => fetchTeacherSchedules(sbFail, TEACHER_A, SY_2026, false, { throwOnError: true }),
    (err) => /permission denied/i.test(err?.message || '')
  );
  const ctxErr = resolveTeacherPageContext({
    supabase: sbFail, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, academicInfoLoading: false,
    academicInfoError: 'Unable to load school years.', hasActiveSchoolYear: true,
  });
  assert.equal(ctxErr.ok, false);
  assert.match(ctxErr.message || '', /school year/i);
});

await runTest('TF-21', 'Existing Administrator login via shared AuthContext resolver (no 5-role dependency)', 'Behavioral (Shared Auth Helper)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const res = await resolvePortalRoleFromSession(sb, { user: { id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc001', email: 'admin@school.edu' } });
  assert.equal(res.role, 'admin');
  assert.equal(res.profile.admin_id, 1);
});

await runTest('TF-22', 'Existing Student login via shared AuthContext resolver', 'Behavioral (Shared Auth Helper)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const res = await resolvePortalRoleFromSession(sb, { user: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', email: 'ana@student.edu' } });
  assert.equal(res.role, 'student');
  assert.equal(res.profile.student_record_id, 1);
});

await runTest('TF-23', 'Existing Administrator pages byte-identical to canonical-LF student-mis ead5d26', 'Baseline SHA-256 Comparison', async () => {
  assertBaselineHashesMatch([
    'src/pages/StudentsPage.jsx',
    'src/pages/EnrollmentPage.jsx',
    'src/pages/FinancePage.jsx',
    'src/pages/DashboardPage.jsx',
    'src/pages/FacultyPage.jsx',
    'src/pages/SchedulesPage.jsx',
    'src/pages/SubjectsPage.jsx',
  ]);
});

await runTest('TF-24', 'Existing Student portal pages byte-identical to canonical-LF student-mis ead5d26', 'Baseline SHA-256 Comparison', async () => {
  assertBaselineHashesMatch([
    'src/pages/student/StudentGradesPage.jsx',
    'src/pages/student/StudentAttendancePage.jsx',
    'src/pages/student/StudentBalancePage.jsx',
    'src/pages/student/StudentSchedulesPage.jsx',
    'src/pages/student/StudentProfilePage.jsx',
    'src/pages/student/StudentTranscriptPage.jsx',
  ]);
});

await runTest('TF-25', 'Unrelated routes, manifests, and excluded modules byte-identical to canonical-LF student-mis ead5d26', 'Baseline SHA-256 Comparison', async () => {
  assertBaselineHashesMatch([
    'package.json',
    'package-lock.json',
    'src/App.jsx',
    'src/pages/LoginPage.jsx',
    'src/pages/SettingsPage.jsx',
    'src/pages/ScholarshipsPage.jsx',
    'src/pages/TranscriptsPage.jsx',
    'src/components/Sidebar.jsx',
    'src/components/TeacherSidebar.jsx',
    'src/components/StudentSidebar.jsx',
    'src/utils/feeMatrix.js',
    'src/utils/financeRules.js',
    'src/utils/assistanceRegistry.js',
    'src/utils/schoolFeesRegistry.js',
  ]);
  assert.equal(fs.existsSync(path.join(APP_ROOT, 'src/lib/roles.js')), false);
  assert.equal(fs.existsSync(path.join(APP_ROOT, 'src/lib/passwordPolicy.js')), false);
});

// === Correction A (Q9-B Blanket Coverage Removal): TF-A1 .. TF-A5 ===
await runTest('TF-A1', 'Coverage flag alone grants NO additional sections', 'Behavioral (Mock DB)', async () => {
  assert.equal(hasElevatedTeacherAccess(TEACHER_COVERAGE_UNASSIGNED), false);
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope } = await resolveScopeAndRoster(sb, TEACHER_COVERAGE_UNASSIGNED, SY_2026);
  assert.equal(scope.isElevated, false);
  assert.equal(scope.hasAnyAssignment, false);
  assert.deepEqual(scope.authorizedSectionIds, []);
});

await runTest('TF-A2', 'Coverage flag alone grants NO unrelated subjects', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { schedules, sections, scope, rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A_WITH_COVERAGE_FLAG, SY_2026);
  const student1 = rosterRes.data.find(s => s.student_record_id === 1);
  assert.equal(getTeacherGradeAccess({
    profile: TEACHER_A_WITH_COVERAGE_FLAG, teacherSchedules: schedules, sectionsList: sections,
    student: student1, subject: 'English', assignmentScope: scope,
  }), 'view_advisory');
});

await runTest('TF-A3', 'Coverage flag alone grants NO school-wide roster', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { rosterRes: unassignedRes } = await resolveScopeAndRoster(sb, TEACHER_COVERAGE_UNASSIGNED, SY_2026);
  assert.deepEqual(unassignedRes.data, []);

  const { rosterRes: assignedRes } = await resolveScopeAndRoster(sb, TEACHER_A_WITH_COVERAGE_FLAG, SY_2026);
  assert.deepEqual(assignedRes.data.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2]);
});

await runTest('TF-A4', 'Coverage flag does NOT override ordinary assignment write requirements', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A_WITH_COVERAGE_FLAG, SY_2026);
  const attDeny = await saveTeacherAttendance({
    supabase: sb, profile: TEACHER_A_WITH_COVERAGE_FLAG, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, date: '2026-07-15',
    attendanceLoadState: { ok: true, loaded: true, status: 'loaded' },
    records: [{ student_record_id: 4, status: 'Present', remarks: '' }],
  });
  assert.equal(attDeny.ok, false);
});

await runTest('TF-A5', 'Legitimate teaching assignments remain functional regardless of coverage flag', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A_WITH_COVERAGE_FLAG, SY_2026);
  const okGrade = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A_WITH_COVERAGE_FLAG, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'Mathematics', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [{ student_record_id: 2, written_works: 91, performance_tasks: 92, quarterly_assessment: 90, quarter_grade: 91 }],
  });
  assert.equal(okGrade.ok, true);
});

// === Correction C (Authoritative UUID Enrollment Filtering): TF-C1 .. TF-C7 ===
await runTest('TF-C1', 'Diamond -> Ruby UUID transfer removes student from former teacher and authorizes Ruby teacher', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441099', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-01', created_at: '2026-07-01T09:00:00Z',
  });
  const sbA = createMockSupabase(db);
  const { rosterRes: resA } = await resolveScopeAndRoster(sbA, TEACHER_A, SY_2026);
  assert.deepEqual(resA.data.map(s => s.student_record_id), [1]);

  const sbB = createMockSupabase(db);
  const { rosterRes: resB } = await resolveScopeAndRoster(sbB, TEACHER_B, SY_2026);
  const stu2 = resB.data.find(s => s.student_record_id === 2);
  assert.ok(stu2);
  assert.equal(String(stu2.section_id), SEC_RUBY);
});

await runTest('TF-C2', 'Dropped enrollment excluded from teacher roster', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441100', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_DIAMOND,
    grade_level: 7, enrollment_status: 'Dropped', date_enrolled: '2026-07-10', created_at: '2026-07-10T09:00:00Z',
  });
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id), [1]);
});

await runTest('TF-C3', 'Transferred Out enrollment excluded from teacher roster', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441101', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_DIAMOND,
    grade_level: 7, enrollment_status: 'Transferred Out', date_enrolled: '2026-07-12', created_at: '2026-07-12T09:00:00Z',
  });
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id), [1]);
});

await runTest('TF-C4', 'Multiple conflicting same-timestamp UUID enrollments in one SY fail closed', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441102', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:05:00Z',
  });
  const sb = createMockSupabase(db);
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id), [1]);
});

await runTest('TF-C5', 'Missing school-year identity fails closed with zero DB queries', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const scope = buildTeacherAssignmentScope({ profile: TEACHER_A, currentSy: { year_label: '2026-2027' }, sySections: [], teacherSchedules: [] });
  assert.equal(scope.ok, false);
  const res = await fetchScopedStudents({ supabase: sb, profile: TEACHER_A, currentSy: { year_label: '2026-2027' }, assignmentScope: scope, returnResult: true });
  assert.equal(res.ok, false);
  assert.equal(sb.queryLog.length, 0);
});

await runTest('TF-C6', 'Same student across different school years isolated (Graduated allowed in historical year only)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441103', student_record_id: 1, school_year_id: SY_2025_ID, section_id: SEC_TOPAZ,
    grade_level: 6, enrollment_status: 'Graduated', date_enrolled: '2025-06-05', created_at: '2025-06-05T08:00:00Z',
  });
  const sbHist = createMockSupabase(db);
  const { rosterRes: histRes } = await resolveScopeAndRoster(sbHist, TEACHER_A, SY_2025, { isHistoricalYear: true });
  assert.deepEqual(histRes.data.map(s => s.student_record_id).sort((a, b) => a - b), [1, 7]);
});

await runTest('TF-C7', 'Obsolete assignment cannot write grades/attendance for transferred student', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441104', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-02', created_at: '2026-07-02T09:00:00Z',
  });
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const deny = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'Mathematics', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [{ student_record_id: 2, written_works: 90, performance_tasks: 90, quarterly_assessment: 90, quarter_grade: 90 }],
  });
  assert.equal(deny.ok, false);
});

// === Correction D (Q7-B Faculty Employment Eligibility): TF-D1 .. TF-D6 ===
await runTest('TF-D1', 'Q7-B: Active faculty with valid assignments is eligible', 'Behavioral (Shared Auth + Roster)', async () => {
  assert.equal(isFacultyEmploymentEligible(TEACHER_A), true);
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const roleRes = await resolvePortalRoleFromSession(sb, { user: { id: TEACHER_A.user_id, email: TEACHER_A.email } });
  assert.equal(roleRes.role, 'teacher');
});

await runTest('TF-D2', 'Q7-B: Part-Time faculty (normalized) with valid assignments is eligible', 'Behavioral (Shared Auth + Mock DB)', async () => {
  assert.equal(normalizeFacultyEmploymentStatus('  Part-Time  '), 'part-time');
  assert.equal(isFacultyEmploymentEligible(TEACHER_PART_TIME), true);
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const roleRes = await resolvePortalRoleFromSession(sb, { user: { id: TEACHER_PART_TIME.user_id, email: TEACHER_PART_TIME.email } });
  assert.equal(roleRes.role, 'teacher');
  const { rosterRes } = await resolveScopeAndRoster(sb, TEACHER_PART_TIME, SY_2026);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2]);
});

await runTest('TF-D3', 'Q7-B: On Leave faculty is denied even with coverage_authorized=true', 'Behavioral (Shared Auth + Mock DB)', async () => {
  assert.equal(isFacultyEmploymentEligible(TEACHER_ON_LEAVE), false);
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const roleRes = await resolvePortalRoleFromSession(sb, { user: { id: TEACHER_ON_LEAVE.user_id, email: TEACHER_ON_LEAVE.email } });
  assert.equal(roleRes.role, 'inactive');
  const ctx = resolveTeacherPageContext({
    supabase: sb, profile: TEACHER_ON_LEAVE, currentSy: SY_2026,
    isHistoricalYear: false, academicInfoLoading: false, academicInfoError: '', hasActiveSchoolYear: true,
  });
  assert.equal(ctx.ok, false);
  assert.equal(ctx.status, 'ineligible_faculty');
  const sbSched = createMockSupabase(db);
  const scheds = await fetchTeacherSchedules(sbSched, TEACHER_ON_LEAVE, SY_2026);
  assert.deepEqual(scheds, []);
  assert.equal(sbSched.queryLog.length, 0);
});

await runTest('TF-D4', 'Q7-B: Inactive, Archived, Resigned, Terminated, Retired, and is_archived=true are denied', 'Behavioral (Unit)', async () => {
  for (const st of ['Inactive', 'Archived', 'Resigned', 'Terminated', 'Retired', 'Transferred']) {
    assert.equal(isFacultyEmploymentEligible({ ...TEACHER_A, employment_status: st }), false, `Expected ${st} denied`);
  }
  assert.equal(isFacultyEmploymentEligible({ ...TEACHER_A, is_archived: true }), false);
});

await runTest('TF-D5', 'Q7-B: Missing, blank, and unknown employment statuses fail closed', 'Behavioral (Unit)', async () => {
  for (const st of [null, undefined, '', '   ', 'Contractor', 'Substitute', 'Probationary']) {
    assert.equal(isFacultyEmploymentEligible({ ...TEACHER_A, employment_status: st }), false, `Expected ${String(st)} denied`);
  }
});

await runTest('TF-D6', 'Q7-B does not alter Admin or Student login rules', 'Behavioral (Shared Auth Helper)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const adm = await resolvePortalRoleFromSession(sb, { user: { id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc001', email: 'admin@school.edu' } });
  const stu = await resolvePortalRoleFromSession(sb, { user: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', email: 'ana@student.edu' } });
  assert.equal(adm.role, 'admin');
  assert.equal(stu.role, 'student');
});

// === Finding 1 (UUID Section Edge Cases): TF-U1 .. TF-U4 ===
await runTest('TF-U1', 'Finding 1: NULL section_id on latest UUID enrollment or same-timestamp tie fails closed', 'Behavioral (Mock DB)', async () => {
  // Case A: latest enrollment row has section_id = null
  const dbA = createSyntheticDb();
  dbA.enrollments.push({
    id: '44444444-4444-4444-8444-444444441201', student_record_id: 2, school_year_id: SY_2026_ID, section_id: null,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-08', created_at: '2026-07-08T08:00:00Z',
  });
  const sbA = createMockSupabase(dbA);
  const { rosterRes: resA } = await resolveScopeAndRoster(sbA, TEACHER_A, SY_2026);
  assert.deepEqual(resA.data.map(s => s.student_record_id), [1]);

  // Case B: same-timestamp tie where one row is valid UUID and competing row is NULL section_id
  const dbB = createSyntheticDb();
  dbB.enrollments.push({
    id: '44444444-4444-4444-8444-444444441202', student_record_id: 2, school_year_id: SY_2026_ID, section_id: null,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', created_at: '2026-06-05T08:05:00Z',
  });
  const sbB = createMockSupabase(dbB);
  const { rosterRes: resB } = await resolveScopeAndRoster(sbB, TEACHER_A, SY_2026);
  assert.deepEqual(resB.data.map(s => s.student_record_id), [1]);
});

await runTest('TF-U2', 'Finding 1: UUID enrollment contradictory chronology fails closed independent of row order', 'Behavioral (Mock DB)', async () => {
  const recA = { id: '44444444-4444-4444-8444-444444441301', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_DIAMOND, grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-01', created_at: '2026-06-01T08:00:00Z' };
  const recB = { id: '44444444-4444-4444-8444-444444441302', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-06-15', created_at: '2026-08-01T08:00:00Z' };
  const recC = { id: '44444444-4444-4444-8444-444444441303', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-08-01', created_at: '2026-08-01T08:00:00Z' };

  for (const perm of [[recA, recB, recC], [recA, recC, recB], [recC, recB, recA]]) {
    const db = createSyntheticDb();
    db.enrollments = db.enrollments.filter(e => e.student_record_id !== 2).concat(perm);
    const sbA = createMockSupabase(db);
    const { rosterRes: resA } = await resolveScopeAndRoster(sbA, TEACHER_A, SY_2026);
    assert.deepEqual(resA.data.map(s => s.student_record_id), [1]);

    const sbB = createMockSupabase(db);
    const { rosterRes: resB } = await resolveScopeAndRoster(sbB, TEACHER_B, SY_2026);
    assert.equal(resB.data.some(s => s.student_record_id === 2), false);
  }
});

await runTest('TF-U3', 'Finding 1: Stale students.current_section_id UUID never overrides authoritative enrollment UUID', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  // Student 2's profile still points at SEC_DIAMOND, while authoritative enrollment moved to SEC_RUBY
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441304', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-15', created_at: '2026-07-15T09:00:00Z',
  });
  const sbA = createMockSupabase(db);
  const { rosterRes: resA } = await resolveScopeAndRoster(sbA, TEACHER_A, SY_2026);
  assert.deepEqual(resA.data.map(s => s.student_record_id), [1]);
});

await runTest('TF-U4', 'Finding 1: UUID attendance write rejected after student transfers out of teacher UUID section', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441305', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-15', created_at: '2026-07-15T09:00:00Z',
  });
  const sbA = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sbA, TEACHER_A, SY_2026);
  const attDeny = await saveTeacherAttendance({
    supabase: sbA, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, date: '2026-07-16',
    attendanceLoadState: { ok: true, loaded: true, status: 'loaded' },
    records: [{ student_record_id: 2, status: 'Present', remarks: '' }],
  });
  assert.equal(attDeny.ok, false);
});

// === Finding 1 & Finding 2 (SQL Draft Static Contracts & Privilege Model): TF-H1 .. TF-H6 ===
await runTest('TF-H1', 'Finding 1: SQL drafts use UUID for all section IDs (no BIGINT section_id, no -1 sentinel, no MIN(uuid))', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const opt = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02b_TF_RC2_3_Adviser_Grade_View_Approved.sql'), 'utf8');
  const rb  = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '03_TF_RC2_3_Rollback.sql'), 'utf8');

  // Exact UUID signatures present
  assert.match(mig, /CREATE OR REPLACE FUNCTION public\.tf_authoritative_enrollment_section\(\s*p_student_record_id BIGINT,\s*p_school_year_id UUID\s*\)\s*RETURNS UUID/s);
  assert.match(mig, /CREATE OR REPLACE FUNCTION public\.tf_faculty_teaches_section_year\(\s*p_faculty_record_id BIGINT,\s*p_section_id UUID,\s*p_school_year_id UUID\s*\)\s*RETURNS BOOLEAN/s);
  assert.match(mig, /CREATE OR REPLACE FUNCTION public\.tf_faculty_advises_section_year\(\s*p_faculty_record_id BIGINT,\s*p_section_id UUID,\s*p_school_year_id UUID\s*\)\s*RETURNS BOOLEAN/s);
  assert.match(mig, /CREATE OR REPLACE FUNCTION public\.tf_faculty_can_read_enrollment\(\s*p_student_record_id BIGINT,\s*p_section_id UUID,\s*p_school_year_id UUID\s*\)\s*RETURNS BOOLEAN/s);

  // Zero numeric section sentinels or MIN(uuid) in executable SQL (strip -- comments)
  const migCode = mig.replace(/--[^\n]*/g, '');
  const rbCode = rb.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(migCode, /COALESCE\s*\(\s*e?\.?section_id\s*,\s*-1\s*\)/i);
  assert.doesNotMatch(migCode, /MIN\s*\(\s*e?\.?section_id\s*\)/i);
  assert.doesNotMatch(migCode, /p_section_id\s+BIGINT/i);
  assert.doesNotMatch(rbCode, /tf_faculty_teaches_section_year\s*\(\s*BIGINT\s*,\s*BIGINT/i);
  assert.doesNotMatch(rbCode, /tf_faculty_advises_section_year\s*\(\s*BIGINT\s*,\s*BIGINT/i);
  assert.doesNotMatch(rbCode, /tf_faculty_can_read_enrollment\s*\(\s*BIGINT\s*,\s*BIGINT/i);

  // Rollback drops exact UUID signatures
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_authoritative_enrollment_section\(BIGINT, UUID\);/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_faculty_teaches_section_year\(BIGINT, UUID, UUID\);/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_faculty_advises_section_year\(BIGINT, UUID, UUID\);/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_faculty_can_read_enrollment\(BIGINT, UUID, UUID\);/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_faculty_advises_student_year\(BIGINT, UUID\);/);
  assert.match(opt, /to_regprocedure\('public\.tf_authoritative_enrollment_section\(bigint,uuid\)'\)/);
});

await runTest('TF-H2', 'Finding 2: All 8 Tier-1 internal helpers explicitly REVOKED from PUBLIC, anon, authenticated', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const opt = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02b_TF_RC2_3_Adviser_Grade_View_Approved.sql'), 'utf8');
  const combined = mig + '\n' + opt;

  for (const fn of TIER1_INTERNAL_HELPERS) {
    const revokeRe = new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\([^)]*\\)\\s+FROM\\s+PUBLIC,\\s*anon,\\s*authenticated;`);
    const grantRe  = new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\([^)]*\\)\\s+TO\\s+(PUBLIC|anon|authenticated)`, 'i');
    assert.match(mig, revokeRe, `Missing REVOKE FROM PUBLIC, anon, authenticated for ${fn}`);
    assert.doesNotMatch(combined, grantRe, `Internal helper ${fn} must NOT be granted to PUBLIC/anon/authenticated`);
  }
});

await runTest('TF-H3', 'Finding 2: Tier-2 policy predicates return BOOLEAN, bind search_path, grant authenticated ONLY; approved 02b stays preflight-gated & SELECT-only', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const opt = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02b_TF_RC2_3_Adviser_Grade_View_Approved.sql'), 'utf8');

  for (const fn of TIER2_POLICY_PREDICATES) {
    assert.match(mig, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\([^)]*\\)\\s*RETURNS BOOLEAN\\s*LANGUAGE plpgsql\\s*STABLE\\s*SECURITY DEFINER\\s*SET search_path = pg_catalog, public, pg_temp`, 's'));
    assert.match(mig, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon;`));
    assert.match(mig, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO authenticated;`));
  }
  assert.match(opt, /absas\.tf_rc23_preflight_confirmed/);
  assert.match(opt, /CREATE OR REPLACE FUNCTION public\.tf_faculty_advises_student_year\(\s*p_student_record_id BIGINT,\s*p_school_year_id UUID\s*\)\s*RETURNS BOOLEAN/s);
  assert.match(opt, /REVOKE ALL ON FUNCTION public\.tf_faculty_advises_student_year\(BIGINT, UUID\) FROM PUBLIC, anon;/);
  assert.match(opt, /GRANT EXECUTE ON FUNCTION public\.tf_faculty_advises_student_year\(BIGINT, UUID\) TO authenticated;/);
});

await runTest('TF-H4', 'Finding 2: Direct RPC call to tf_authoritative_enrollment_section denied for anon, student, unassigned & assigned teachers', 'Behavioral (Privilege Model)', async () => {
  const db = createSyntheticDb();
  const model = createSqlPrivilegeModel(db);
  const callers = [
    ['anon', null],
    ['authenticated', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001'],
    ['authenticated', TEACHER_UNASSIGNED.user_id],
    ['authenticated', TEACHER_A.user_id],
    ['authenticated', TEACHER_ON_LEAVE.user_id],
  ];
  for (const [role, uid] of callers) {
    for (const helper of TIER1_INTERNAL_HELPERS) {
      const res = model.callRpcAsRole(role, uid, helper, [1, SY_2026_ID]);
      assert.equal(res.ok, false, `Expected ${helper} denied for ${role}/${uid}`);
      assert.equal(res.sqlstate, '42501');
    }
  }
});

await runTest('TF-H5', 'Finding 2: Tier-2 boolean predicates block unauthorized probing while preserving legitimate assigned access', 'Behavioral (Privilege Model)', async () => {
  const db = createSyntheticDb();
  const model = createSqlPrivilegeModel(db);

  // Student probing enrollment predicate -> false
  assert.equal(model.callRpcAsRole('authenticated', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).value, false);
  // On Leave teacher probing -> false
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_ON_LEAVE.user_id, 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).value, false);
  // Unassigned teacher probing -> false
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_UNASSIGNED.user_id, 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_UNASSIGNED.user_id, 'tf_faculty_can_read_student', [1]).value, false);
  // Teacher A probing unrelated section Ruby (student 3) -> false (no oracle leak!)
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_read_enrollment', [3, SEC_RUBY, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_read_student', [3]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_teaches_student_subject_year', [1, 'English', SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_access_attendance_year', [3, SY_2026_ID]).value, false);
  // Teacher A legitimate assigned student (Diamond / Mathematics) -> true
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).value, true);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_read_student', [1]).value, true);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_teaches_student_subject_year', [1, 'Mathematics', SY_2026_ID]).value, true);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_access_attendance_year', [1, SY_2026_ID]).value, true);
  // Anonymous call to any Tier-2 predicate -> 42501
  assert.equal(model.callRpcAsRole('anon', null, 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).sqlstate, '42501');
});

await runTest('TF-H6', 'Finding 2: Post-migration verification draft audits all 8 Tier-1 internal helpers for zero public/anon/auth EXECUTE', 'SQL Static Contract', async () => {
  const ver = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '04_TF_RC2_3_PostMigration_Verification.sql'), 'utf8');
  for (const fn of TIER1_INTERNAL_HELPERS) {
    assert.ok(ver.includes(`'${fn}'`), `04_TF_RC2_3_PostMigration_Verification.sql missing check for ${fn}`);
  }
  assert.match(ver, /has_function_privilege\('authenticated',\s*p\.oid,\s*'EXECUTE'\)/);
});

// === Owner-Approved Adviser Grade Visibility (Positive & Negative): TF-ADV1 .. TF-ADV8 ===
await runTest('TF-ADV1', 'Owner-Approved Positive: Class adviser can READ other teachers subjects (English) & overview for own advisory students', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);

  // Direct read of non-taught subject English for advisory section Diamond
  const engRes = await fetchScopedGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [1, 2], quarter: '1Q', subject: 'English',
  });
  assert.equal(engRes.ok, true);
  assert.deepEqual(engRes.data.map(g => g.grade_id), [2002]);

  // All-subjects overview read (subject: '') returns BOTH taught Math (2001) and advised-only English (2002)
  const allRes = await fetchScopedGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [1, 2], quarter: '1Q', subject: '',
  });
  assert.equal(allRes.ok, true);
  assert.deepEqual(allRes.data.map(g => g.grade_id).sort((a, b) => a - b), [2001, 2002]);

  // Recorded subjects helper surfaces English for Diamond advisory section
  const recSubj = await fetchScopedRecordedSubjects({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [1, 2],
  });
  assert.equal(recSubj.ok, true);
  assert.ok(recSubj.subjects.includes('English') && recSubj.subjects.includes('Mathematics'));
});

await runTest('TF-ADV2', 'Owner-Approved Positive: Adviser-only teacher (0 taught subjects in section) can READ all advisory grades read-only', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const ADVISER_ONLY = {
    faculty_record_id: 109,
    faculty_id: 'FAC-109',
    user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa109',
    email: 'adviser.pearl@school.edu',
    first_name: 'Grace',
    last_name: 'Lopez',
    employment_status: 'Active',
    is_archived: false,
    coverage_authorized: false,
  };
  db.faculty.push(ADVISER_ONLY);
  db.grades.push({
    grade_id: 2099, student_record_id: 6, subject: 'Physics', quarter: '1Q',
    school_year_id: SY_2026_ID, school_year: '2026-2027', quarter_grade: 93,
    written_works: 93, performance_tasks: 93, quarterly_assessment: 93,
  });
  const sb = createMockSupabase(db);
  const { scope, rosterRes, rosterContext } = await resolveScopeAndRoster(sb, ADVISER_ONLY, SY_2026);
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id), [6]);
  const stu6 = rosterRes.data[0];
  assert.equal(getTeacherGradeAccess({ profile: ADVISER_ONLY, student: stu6, subject: 'Physics', assignmentScope: scope }), 'view_advisory');
  assert.equal(canTeacherViewGrade({ profile: ADVISER_ONLY, student: stu6, subject: 'Physics', assignmentScope: scope }), true);
  assert.equal(canTeacherEditGrade({ profile: ADVISER_ONLY, student: stu6, subject: 'Physics', assignmentScope: scope }), false);

  const grRes = await fetchScopedGrades({
    supabase: sb, profile: ADVISER_ONLY, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [6], quarter: '1Q', subject: '',
  });
  assert.equal(grRes.ok, true);
  assert.deepEqual(grRes.data.map(g => g.grade_id), [2099]);
});

await runTest('TF-ADV3', 'Owner-Approved Positive: Adviser can READ all subjects for historical advisory year without cross-year leak', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  db.grades.push({
    grade_id: 2055, student_record_id: 7, subject: 'Filipino', quarter: '1Q',
    school_year_id: SY_2025_ID, school_year: '2025-2026', quarter_grade: 89,
    written_works: 89, performance_tasks: 89, quarterly_assessment: 89,
  });
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2025, { isHistoricalYear: true });
  const histGrades = await fetchScopedGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2025, isHistoricalYear: true,
    assignmentScope: scope, rosterContext, studentIds: [7, 1], quarter: '1Q', subject: '',
  });
  assert.equal(histGrades.ok, true);
  assert.deepEqual(histGrades.data.map(g => g.grade_id).sort((a, b) => a - b), [2004, 2055]);
});

await runTest('TF-ADV4', 'Owner-Approved Negative: Adviser CANNOT INSERT, UPDATE, or DELETE another teachers subject (even with coverage_authorized=true)', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A_WITH_COVERAGE_FLAG, SY_2026);
  const beforeGrades = JSON.stringify(db.grades);

  // Attempt INSERT on non-taught English for advisory student 2
  const insDeny = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A_WITH_COVERAGE_FLAG, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'English', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [{ student_record_id: 2, written_works: 80, performance_tasks: 80, quarterly_assessment: 80, quarter_grade: 80 }],
  });
  assert.equal(insDeny.ok, false);
  assert.equal(insDeny.code, 'UNAUTHORIZED_SUBJECT');

  // Attempt UPDATE on existing English grade 2002 for advisory student 1
  const updDeny = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A_WITH_COVERAGE_FLAG, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'English', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [{ student_record_id: 1, grade_id: 2002, written_works: 99, performance_tasks: 99, quarterly_assessment: 99, quarter_grade: 99 }],
  });
  assert.equal(updDeny.ok, false);
  assert.equal(updDeny.code, 'UNAUTHORIZED_SUBJECT');

  // Attempt DELETE (full score clear) on existing English grade 2002 for advisory student 1
  const delDeny = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A_WITH_COVERAGE_FLAG, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'English', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [{ student_record_id: 1, grade_id: 2002, written_works: null, performance_tasks: null, quarterly_assessment: null, quarter_grade: null, remarks: '' }],
  });
  assert.equal(delDeny.ok, false);
  assert.equal(delDeny.code, 'UNAUTHORIZED_SUBJECT');
  assert.equal(JSON.stringify(db.grades), beforeGrades, 'Adviser write attempts must leave grades table untouched');
});

await runTest('TF-ADV5', 'Owner-Approved Negative: Adviser CANNOT READ grades from non-advised sections or transferred-out students', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  // Add English grade for Ruby student 3 and transferred-out student 2 (Diamond -> Ruby)
  db.grades.push(
    { grade_id: 2033, student_record_id: 3, subject: 'English', quarter: '1Q', school_year_id: SY_2026_ID, school_year: '2026-2027', quarter_grade: 86, written_works: 86, performance_tasks: 86, quarterly_assessment: 86 },
    { grade_id: 2022, student_record_id: 2, subject: 'English', quarter: '1Q', school_year_id: SY_2026_ID, school_year: '2026-2027', quarter_grade: 85, written_works: 85, performance_tasks: 85, quarterly_assessment: 85 }
  );
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441501', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-05', created_at: '2026-07-05T09:00:00Z',
  });
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const res = await fetchScopedGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    assignmentScope: scope, rosterContext, studentIds: [1, 2, 3, 4], quarter: '1Q', subject: 'English',
  });
  assert.equal(res.ok, true);
  // Only Diamond student 1 (2002) visible; transferred student 2 (2022), Ruby student 3 (2033), Emerald student 4 excluded
  assert.deepEqual(res.data.map(g => g.grade_id), [2002]);
});

await runTest('TF-ADV6', 'Owner-Approved Negative: Non-advisory school year and On Leave adviser cannot read advisory grades', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  // Teacher B advises Ruby & Emerald in SY 2026, NOT anything in SY 2025
  const sbB = createMockSupabase(db);
  const { scope: scopeB25, rosterContext: ctxB25 } = await resolveScopeAndRoster(sbB, TEACHER_B, SY_2025, { isHistoricalYear: true });
  assert.equal(scopeB25.hasAnyAssignment, false);
  const resB25 = await fetchScopedGrades({
    supabase: sbB, profile: TEACHER_B, currentSy: SY_2025, isHistoricalYear: true,
    assignmentScope: scopeB25, rosterContext: ctxB25, studentIds: [7], quarter: '1Q', subject: '',
  });
  assert.deepEqual(resB25.data, []);

  // Make On Leave teacher adviser of Pearl -> Q7-B still blocks all access
  db.sections.find(s => s.id === SEC_PEARL).adviser_id = TEACHER_ON_LEAVE.faculty_record_id;
  const sbLeave = createMockSupabase(db);
  const scopeLeave = buildTeacherAssignmentScope({
    profile: TEACHER_ON_LEAVE, currentSy: SY_2026, sySections: db.sections, teacherSchedules: db.schedules,
  });
  assert.equal(scopeLeave.ok, false);
  const resLeave = await fetchScopedGrades({
    supabase: sbLeave, profile: TEACHER_ON_LEAVE, currentSy: SY_2026,
    assignmentScope: scopeLeave, studentIds: [6], quarter: '1Q', subject: '',
  });
  assert.equal(resLeave.ok, false);
  assert.deepEqual(resLeave.data, []);
});

await runTest('TF-ADV7', 'Owner-Approved SQL Contract: 02b creates SELECT-only adviser grades policy, zero write policies, keeps Tier-1 revoked', 'SQL Static Contract', async () => {
  const opt = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02b_TF_RC2_3_Adviser_Grade_View_Approved.sql'), 'utf8');
  const rb  = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '03_TF_RC2_3_Rollback.sql'), 'utf8');
  const ver = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '04_TF_RC2_3_PostMigration_Verification.sql'), 'utf8');
  const optCode = opt.replace(/--[^\n]*/g, '');

  assert.match(optCode, /CREATE POLICY tf_grades_faculty_adviser_select ON public\.grades\s*FOR SELECT TO authenticated\s*USING \(public\.tf_faculty_advises_student_year\(student_record_id::BIGINT, school_year_id\)\);/s);
  assert.doesNotMatch(optCode, /FOR\s+(INSERT|UPDATE|DELETE|ALL)\b/i, '02b must NEVER create INSERT/UPDATE/DELETE/ALL policies');
  assert.doesNotMatch(optCode, /absas\.tf_rc21_adviser_grade_view_approved/, '02b should no longer be blocked as pending owner approval');
  assert.match(rb, /DROP POLICY IF EXISTS tf_grades_faculty_adviser_select\s+ON public\.grades;/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_faculty_advises_student_year\(BIGINT, UUID\);/);
  assert.match(ver, /unexpected_adviser_grade_write_policy/);
});

await runTest('TF-ADV8', 'Owner-Approved Privilege Model: tf_faculty_advises_student_year scopes strictly to advised UUID section & SY while Tier-1 stays 42501', 'Behavioral (Privilege Model)', async () => {
  const db = createSyntheticDb();
  // Transfer student 2 from Diamond -> Ruby so Teacher A loses advisory visibility on student 2
  db.enrollments.push({
    id: '44444444-4444-4444-8444-444444441502', student_record_id: 2, school_year_id: SY_2026_ID, section_id: SEC_RUBY,
    grade_level: 7, enrollment_status: 'Enrolled', date_enrolled: '2026-07-05', created_at: '2026-07-05T09:00:00Z',
  });
  const model = createSqlPrivilegeModel(db);

  // Positive: Teacher A advises Diamond (student 1, SY 2026) and Topaz (student 7, SY 2025)
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [1, SY_2026_ID]).value, true);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [7, SY_2025_ID]).value, true);

  // Negative: Transferred student 2, Ruby student 3, Emerald student 4, Pearl student 6, cross-year mismatch
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [2, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [3, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [4, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [6, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_advises_student_year', [1, SY_2025_ID]).value, false);

  // Negative: Unassigned Teacher C, On Leave teacher, student, anon
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_UNASSIGNED.user_id, 'tf_faculty_advises_student_year', [1, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_ON_LEAVE.user_id, 'tf_faculty_advises_student_year', [1, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', 'tf_faculty_advises_student_year', [1, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('anon', null, 'tf_faculty_advises_student_year', [1, SY_2026_ID]).sqlstate, '42501');

  // Tier-1 internal helper remains 42501 denied even for approved adviser Teacher A
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_authoritative_enrollment_section', [1, SY_2026_ID]).sqlstate, '42501');
});


// === TF-RC2.2 Production Schema, Exact Policy, Linkage Guard, Portability & Runtime Harness: TF-P1 .. TF-P7 ===
await runTest('TF-P1', 'Objective 1: SQL drafts reconcile exact mixed INTEGER/BIGINT/UUID production schema without altering column types', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const opt = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02b_TF_RC2_3_Adviser_Grade_View_Approved.sql'), 'utf8');
  const migCode = mig.replace(/--[^\n]*/g, '');

  // Exact udt_name guards for mixed int4 / int8 / uuid production columns
  assert.match(migCode, /table_name='faculty'\s+AND column_name='faculty_record_id' AND udt_name='int4'/);
  assert.match(migCode, /table_name='students'\s+AND column_name='student_record_id' AND udt_name='int4'/);
  assert.match(migCode, /table_name='enrollments'\s+AND column_name='student_record_id' AND udt_name='int8'/);
  assert.match(migCode, /table_name='schedules'\s+AND column_name='faculty_record_id' AND udt_name='int4'/);
  assert.match(migCode, /table_name='schedules'\s+AND column_name='faculty_id'\s+AND udt_name='int8'/);
  assert.match(migCode, /table_name='sections'\s+AND column_name='adviser_id'\s+AND udt_name='int8'/);
  assert.match(migCode, /table_name='grades'\s+AND column_name='student_record_id' AND udt_name='int4'/);
  assert.match(migCode, /table_name='attendance'\s+AND column_name='student_record_id' AND udt_name='int4'/);

  // Explicit ::BIGINT casts in policy calls on int4 columns & zero ALTER TABLE
  assert.doesNotMatch(migCode, /ALTER\s+TABLE/i, 'TF-RC2.2 must NOT alter production column types');
  assert.match(migCode, /tf_faculty_can_read_schedule\(faculty_record_id::BIGINT,\s*faculty_id\)/);
  assert.match(migCode, /tf_faculty_can_read_student\(student_record_id::BIGINT\)/);
  assert.match(migCode, /tf_faculty_teaches_student_subject_year\(student_record_id::BIGINT,\s*subject::TEXT,\s*school_year_id\)/);
  assert.match(migCode, /tf_faculty_can_access_attendance_year\(student_record_id::BIGINT,\s*school_year_id\)/);
  assert.match(opt, /tf_faculty_advises_student_year\(student_record_id::BIGINT,\s*school_year_id\)/);
  assert.match(migCode, /IN \('enrolled', 'approved', 'active'\)/);
});

await runTest('TF-P2', 'Objective 2: Exact 6 legacy policies replaced, non-faculty schedules & sections preserved, rollback verbatim', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const rb  = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '03_TF_RC2_3_Rollback.sql'), 'utf8');
  const ver = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '04_TF_RC2_3_PostMigration_Verification.sql'), 'utf8');
  const migCode = mig.replace(/--[^\n]*/g, '');

  for (const pol of [
    ['students_faculty_select', 'students'],
    ['students_faculty_update', 'students'],
    ['enrollments_faculty_select', 'enrollments'],
    ['grades_faculty_all', 'grades'],
    ['attendance_faculty_all', 'attendance'],
    ['schedules_portal_select', 'schedules'],
  ]) {
    assert.match(migCode, new RegExp(`DROP POLICY IF EXISTS ${pol[0]}\\s+ON public\\.${pol[1]};`));
    assert.match(rb, new RegExp(`CREATE POLICY ${pol[0]} ON public\\.${pol[1]}`));
    assert.ok(ver.includes(`'${pol[0]}'`), `Verification audit must assert ${pol[0]} is gone`);
  }
  // Shared non-faculty schedules access preserved; sections_portal_select and faculty_self_select NOT dropped
  assert.match(migCode, /CREATE POLICY schedules_non_faculty_portal_select ON public\.schedules\s*FOR SELECT TO authenticated\s*USING \(public\.is_admin\(\) OR public\.is_active_student\(\)\);/s);
  assert.doesNotMatch(migCode, /DROP POLICY IF EXISTS sections_portal_select/i);
  assert.doesNotMatch(migCode, /DROP POLICY IF EXISTS faculty_self_select/i);
  // Intentional subject-teacher full grade clear supported via active-year taught DELETE policy
  assert.match(migCode, /CREATE POLICY tf_grades_faculty_taught_delete ON public\.grades\s*FOR DELETE TO authenticated/s);
});

await runTest('TF-P3', 'Objective 3: Aggregate-only 01b linkage readiness diagnostic & 02 unlinked faculty abort guard (zero email DB auth)', 'SQL Static Contract', async () => {
  const diag = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '01b_TF_RC2_3_Faculty_Linkage_Readiness_ReadOnly.sql'), 'utf8');
  const mig  = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const diagCode = diag.replace(/--[^\n]*/g, '');
  const migCode  = mig.replace(/--[^\n]*/g, '');

  assert.doesNotMatch(diagCode, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i, '01b diagnostic must be strictly read-only');
  assert.match(diagCode, /READY_FOR_ENFORCEMENT/);
  assert.match(diagCode, /BLOCKED_UNLINKED_ELIGIBLE_FACULTY/);
  assert.match(migCode, /IF v_unlinked_eligible > 0 THEN\s*RAISE EXCEPTION/s);
  assert.match(migCode, /IF v_dangling_user_id > 0 THEN\s*RAISE EXCEPTION/s);
  assert.doesNotMatch(migCode, /current_user_email\s*\(/i, 'TF-RC2.2 helpers must NEVER fall back to email-based DB auth');
});

await runTest('TF-P4', 'Objective 3: Unlinked active faculty (user_id=NULL) fails closed in DB privilege model (no email bypass)', 'Behavioral (Privilege Model)', async () => {
  const db = createSyntheticDb();
  const UNLINKED_ACTIVE = {
    ...TEACHER_A,
    faculty_record_id: 199,
    user_id: null,
    email: 'unlinked.teacher@school.edu',
  };
  db.faculty.push(UNLINKED_ACTIVE);
  const model = createSqlPrivilegeModel(db);
  // Attempting to call Tier-2 predicates with an unlinked auth.uid() fails closed
  const fakeUid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa199';
  assert.equal(model.callRpcAsRole('authenticated', fakeUid, 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', fakeUid, 'tf_faculty_can_read_student', [1]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', fakeUid, 'tf_faculty_teaches_student_subject_year', [1, 'Mathematics', SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', fakeUid, 'tf_faculty_advises_student_year', [1, SY_2026_ID]).value, false);
});

await runTest('TF-P5', 'Objective 5: Canonical SQL-Drafts directory casing matches across Linux and Windows without aliases', 'Portability Contract', async () => {
  const parent = path.dirname(SQL_DRAFTS_DIR);
  const entries = fs.readdirSync(parent);
  assert.ok(entries.includes('SQL-Drafts'), `Expected exact casing 'SQL-Drafts' in ${parent}; found: ${entries.join(', ')}`);
  const expectedDrafts = [
    '01_TF_RC2_3_Preflight_ReadOnly.sql',
    '01b_TF_RC2_3_Faculty_Linkage_Readiness_ReadOnly.sql',
    '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql',
    '02b_TF_RC2_3_Adviser_Grade_View_Approved.sql',
    '03_TF_RC2_3_Rollback.sql',
    '04_TF_RC2_3_PostMigration_Verification.sql',
  ];
  for (const name of expectedDrafts) {
    assert.ok(fs.existsSync(path.join(SQL_DRAFTS_DIR, name)), `Missing canonical SQL draft: SQL-Drafts/${name}`);
  }
});

await runTest('TF-P6', 'Objective 6: Isolated synthetic PG17 runtime verification suite present and strictly loopback-only', 'Isolated Harness Contract', async () => {
  const files = [
    '00_Synthetic_Production_Mirror_Schema.sql',
    '01_Synthetic_Seed_Data.sql',
    '02_Runtime_Verification_Suite.sql',
    'run-isolated-runtime-tests.mjs',
  ];
  for (const f of files) {
    assert.ok(fs.existsSync(path.join(RUNTIME_TESTS_DIR, f)), `Missing isolated runtime harness file: ${f}`);
  }
  const runner = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, 'run-isolated-runtime-tests.mjs'), 'utf8');
  assert.match(runner, /REQUIRED_HOST = '127\.0\.0\.1'/);
  assert.match(runner, /REQUIRED_PORT = '5443'/);
  assert.match(runner, /RT-01/);
  assert.match(runner, /RT-14/);
});

await runTest('TF-P7', 'Objective 4: Active taught grade clear/delete succeeds, historical delete blocked, historical roster omits sensitive PII columns', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);

  // Active-year taught subject intentional grade clear (DELETE) succeeds
  const clearOk = await saveTeacherGrades({
    supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
    isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
    assignmentScope: scope, rosterContext, subject: 'Mathematics', quarter: '1Q', quarterRecord: Q1_2026,
    gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
    entries: [{ student_record_id: 1, grade_id: 2001, written_works: null, performance_tasks: null, quarterly_assessment: null, quarter_grade: null, remarks: '' }],
  });
  assert.equal(clearOk.ok, true);

  // Historical-year student roster uses minimal BASIC_STUDENT_COLUMNS projection (omits email/contact/guardian/photo)
  const sbHist = createMockSupabase(db);
  const { rosterRes: histRoster } = await resolveScopeAndRoster(sbHist, TEACHER_A, SY_2025, { isHistoricalYear: true });
  assert.equal(histRoster.data.length, 1);
  const histStu = histRoster.data[0];
  assert.equal(histStu.email, undefined);
  assert.equal(histStu.contact_number, undefined);
  assert.equal(histStu.guardian_contact, undefined);
  assert.equal(histStu.photo_url, undefined);
});

// === TF-RC2.3 Targeted Corrections (Findings 1–4): TF-R1 .. TF-R10 ===
await runTest('TF-R1', 'Finding 1: Runtime runner requires dedicated TF-RC2.3 DB/port 5443, forbids DB2.6, rejects inherited env, enforces non-interactive timeouts & secret redaction', 'Isolated Harness Contract', async () => {
  const runner = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, 'run-isolated-runtime-tests.mjs'), 'utf8');
  assert.match(runner, /REQUIRED_HOST = '127\.0\.0\.1'/);
  assert.match(runner, /REQUIRED_PORT = '5443'/);
  assert.match(runner, /REQUIRED_DB = 'absas_sims_tf_rc23_isolated'/);
  assert.match(runner, /REQUIRED_CLUSTER_MARKER = 'tf-rc23-isolated-pg17'/);
  assert.match(runner, /db26-isolated-pg17/);
  assert.match(runner, /absas_sims_db26_isolated/);
  assert.match(runner, /FORBIDDEN_INHERITED_ENV/);
  assert.match(runner, /'-w'/);
  assert.match(runner, /'-X'/);
  assert.match(runner, /SUBPROCESS_TIMEOUT_MS/);
  assert.match(runner, /redactSecrets/);
  assert.match(runner, /NON_EMPTY_DATABASE_ABORT/);
});

await runTest('TF-R2', 'Finding 1: Mirror schema contains ZERO destructive DROP TABLE statements and aborts on non-empty DB', 'Isolated Harness Contract', async () => {
  const mirror = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, '00_Synthetic_Production_Mirror_Schema.sql'), 'utf8');
  const mirrorCode = mirror.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(mirrorCode, /\bDROP\s+TABLE\b/i, 'Mirror schema must NOT run DROP TABLE');
  assert.doesNotMatch(mirrorCode, /\bDROP\s+SCHEMA\b/i, 'Mirror schema must NOT run DROP SCHEMA');
  assert.match(mirrorCode, /SAFETY ABORT: expected a fresh empty public schema/);
});

await runTest('TF-R3', 'Finding 2 (Positive): Historical fetchScopedStudents calls tf_get_historical_scoped_students RPC with ZERO direct students queries and omits sensitive PII', 'Behavioral (Mock DB + Historical RPC)', async () => {
  const db = createSyntheticDb();
  // Populate sensitive PII on historical-only student 7
  const stu7 = db.students.find(s => s.student_record_id === 7);
  Object.assign(stu7, {
    email: 'gino@student.edu',
    contact_number: '09000000007',
    guardian_name: 'Private Guardian',
    guardian_contact: '09000000107',
    birthdate: '2014-07-16',
    photo_url: 'https://example.invalid/7.png',
  });
  const baseSb = createMockSupabase(db);
  const rpcCalls = [];
  const sbWithRpc = {
    ...baseSb,
    async rpc(fnName, params) {
      rpcCalls.push({ fnName, params });
      assert.equal(fnName, 'tf_get_historical_scoped_students');
      assert.equal(params.p_school_year_id, SY_2025_ID);
      return {
        data: [{
          student_record_id: 7,
          student_id: 'STU-007',
          lrn_id: '100000000007',
          first_name: 'Gino',
          middle_name: null,
          last_name: 'Garcia',
          grade_level: 6,
          section_name: 'Topaz',
          status: 'Active',
          is_archived: false,
          section_id: SEC_TOPAZ,
          enrollment_status: 'Enrolled',
        }],
        error: null,
      };
    },
  };
  const { rosterRes } = await resolveScopeAndRoster(sbWithRpc, TEACHER_A, SY_2025, { isHistoricalYear: true });
  assert.equal(rosterRes.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(baseSb.queryLog.some(q => q.table === 'students'), false, 'Historical RPC path must NOT query public.students directly');
  assert.deepEqual(rosterRes.data.map(s => s.student_record_id), [7]);
  const r7 = rosterRes.data[0];
  assert.equal(r7.email, undefined);
  assert.equal(r7.contact_number, undefined);
  assert.equal(r7.guardian_name, undefined);
  assert.equal(r7.guardian_contact, undefined);
  assert.equal(r7.birthdate, undefined);
  assert.equal(r7.photo_url, undefined);
});

await runTest('TF-R4', 'Finding 2 (Negative): Historical RPC permission denial (42501) fails closed without falling back to students; missing RPC (42883) uses BASIC columns only', 'Behavioral (Mock DB + Historical RPC)', async () => {
  const db = createSyntheticDb();
  // Case 1: 42501 error MUST fail closed (0 students queries)
  const sbDeny = createMockSupabase(db);
  const clientDeny = {
    ...sbDeny,
    async rpc() { return { data: null, error: { code: '42501', message: 'permission denied for function tf_get_historical_scoped_students' } }; },
  };
  const { rosterRes: denyRes } = await resolveScopeAndRoster(clientDeny, TEACHER_A, SY_2025, { isHistoricalYear: true });
  assert.equal(denyRes.ok, false);
  assert.deepEqual(denyRes.data, []);
  assert.equal(sbDeny.queryLog.some(q => q.table === 'students'), false);

  // Case 2: 42883 missing RPC falls back strictly to BASIC_STUDENT_COLUMNS (never contact/guardian/photo)
  const sbCompat = createMockSupabase(db);
  const clientCompat = {
    ...sbCompat,
    async rpc() { return { data: null, error: { code: '42883', message: 'function public.tf_get_historical_scoped_students(uuid, bigint[]) does not exist' } }; },
  };
  const { rosterRes: compatRes } = await resolveScopeAndRoster(clientCompat, TEACHER_A, SY_2025, { isHistoricalYear: true });
  assert.equal(compatRes.ok, true);
  assert.deepEqual(compatRes.data.map(s => s.student_record_id), [7]);
  const stuQ = sbCompat.queryLog.find(q => q.table === 'students');
  const selCols = stuQ.ops.find(o => o.type === 'select')?.cols || '';
  assert.doesNotMatch(selCols, /contact_number|guardian_name|guardian_contact|birthdate|photo_url|\bemail\b/);
});

await runTest('TF-R5', 'Finding 2 (SQL Contract): students policy restricted to ACTIVE SY only; historical RPC omits all sensitive PII columns and revokes PUBLIC/anon', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const migCode = mig.replace(/--[^\n]*/g, '');
  // tf_faculty_can_read_student joins active school_years ONLY
  assert.match(migCode, /CREATE OR REPLACE FUNCTION public\.tf_faculty_can_read_student\(.*?JOIN public\.school_years sy ON sy\.id = sc\.school_year_id AND sy\.is_active IS TRUE.*?JOIN public\.school_years sy ON sy\.id = sec\.school_year_id AND sy\.is_active IS TRUE/s);
  // tf_get_historical_scoped_students signature & return columns omit all PII
  const rpcMatch = migCode.match(/CREATE OR REPLACE FUNCTION public\.tf_get_historical_scoped_students\([\s\S]*?\$\$;/);
  assert.ok(rpcMatch, 'Missing tf_get_historical_scoped_students definition');
  assert.doesNotMatch(rpcMatch[0], /\b(email|contact_number|guardian_name|guardian_contact|birthdate|home_address|photo_url|scholarship_id)\b/i);
  assert.match(migCode, /REVOKE ALL ON FUNCTION public\.tf_get_historical_scoped_students\(UUID, BIGINT\[\]\) FROM PUBLIC, anon;/);
  assert.match(migCode, /GRANT EXECUTE ON FUNCTION public\.tf_get_historical_scoped_students\(UUID, BIGINT\[\]\) TO authenticated;/);
});

await runTest('TF-R6', 'Finding 3 (SQL Contract): quarters.is_grading_open guarded & enforced on grade INSERT/UPDATE(USING+WITH CHECK)/DELETE; reads preserved', 'SQL Static Contract', async () => {
  const mig = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const migCode = mig.replace(/--[^\n]*/g, '');
  assert.match(migCode, /table_name='quarters'\s+AND column_name='is_grading_open'\s+AND udt_name='bool'/);
  assert.match(migCode, /CREATE OR REPLACE FUNCTION public\.tf_grade_quarter_is_open\(\s*p_school_year_id UUID,\s*p_quarter TEXT\s*\)\s*RETURNS BOOLEAN/s);
  assert.match(migCode, /REVOKE ALL ON FUNCTION public\.tf_grade_quarter_is_open\(UUID, TEXT\) FROM PUBLIC, anon, authenticated;/);
  assert.match(migCode, /CREATE POLICY tf_grades_faculty_taught_insert ON public\.grades\s*FOR INSERT TO authenticated\s*WITH CHECK \(\s*public\.tf_faculty_can_write_grade_quarter/s);
  assert.match(migCode, /CREATE POLICY tf_grades_faculty_taught_update ON public\.grades\s*FOR UPDATE TO authenticated\s*USING \(\s*public\.tf_faculty_can_write_grade_quarter[\s\S]*?\)\s*WITH CHECK \(\s*public\.tf_faculty_can_write_grade_quarter/s);
  assert.match(migCode, /CREATE POLICY tf_grades_faculty_taught_delete ON public\.grades\s*FOR DELETE TO authenticated\s*USING \(\s*public\.tf_faculty_can_write_grade_quarter/s);
  // Read policy still uses tf_faculty_teaches_student_subject_year (NOT blocked when quarter closes)
  assert.match(migCode, /CREATE POLICY tf_grades_faculty_taught_select ON public\.grades\s*FOR SELECT TO authenticated\s*USING \(public\.tf_faculty_teaches_student_subject_year/s);
});

await runTest('TF-R7', 'Finding 3 (Behavioral Model): Open 1Q allowed; closed 2Q, NULL 3Q, missing 4Q, invalid 5Q, and historical SY25 1Q all fail closed', 'Behavioral (Privilege Model)', async () => {
  const quarters = [
    { school_year_id: SY_2026_ID, quarter_number: 1, is_grading_open: true },
    { school_year_id: SY_2026_ID, quarter_number: 2, is_grading_open: false },
    { school_year_id: SY_2026_ID, quarter_number: 3, is_grading_open: null },
    { school_year_id: SY_2025_ID, quarter_number: 1, is_grading_open: true },
  ];
  const years = [SY_2026, SY_2025];
  function gradeQuarterIsOpenModel(syId, qStr) {
    if (!syId) return false;
    const norm = String(qStr || '').trim().toUpperCase();
    if (!['1Q', '2Q', '3Q', '4Q'].includes(norm)) return false;
    const sy = years.find(y => y.id === syId);
    if (!sy || sy.is_active !== true) return false;
    const num = Number(norm[0]);
    const matches = quarters.filter(q => q.school_year_id === syId && q.quarter_number === num);
    return matches.length === 1 && matches[0].is_grading_open === true;
  }
  assert.equal(gradeQuarterIsOpenModel(SY_2026_ID, '1Q'), true);
  assert.equal(gradeQuarterIsOpenModel(SY_2026_ID, '2Q'), false);
  assert.equal(gradeQuarterIsOpenModel(SY_2026_ID, '3Q'), false);
  assert.equal(gradeQuarterIsOpenModel(SY_2026_ID, '4Q'), false);
  assert.equal(gradeQuarterIsOpenModel(SY_2026_ID, '5Q'), false);
  assert.equal(gradeQuarterIsOpenModel(SY_2026_ID, null), false);
  assert.equal(gradeQuarterIsOpenModel(SY_2025_ID, '1Q'), false);
  assert.equal(gradeQuarterIsOpenModel(null, '1Q'), false);
});

await runTest('TF-R8', 'Finding 3 (Frontend Guard): saveTeacherGrades rejects closed 2Q, NULL is_grading_open, and missing quarterRecord', 'Behavioral (Mock DB)', async () => {
  const db = createSyntheticDb();
  const sb = createMockSupabase(db);
  const { scope, rosterContext } = await resolveScopeAndRoster(sb, TEACHER_A, SY_2026);
  const Q2_CLOSED = { id: '33333333-3333-4333-8333-333333332602', school_year_id: SY_2026_ID, quarter_number: 2, is_grading_open: false, is_locked: true };
  const Q3_NULL = { id: '33333333-3333-4333-8333-333333332603', school_year_id: SY_2026_ID, quarter_number: 3, is_grading_open: null };

  for (const [qKey, qRec] of [['2Q', Q2_CLOSED], ['3Q', Q3_NULL], ['4Q', null]]) {
    const res = await saveTeacherGrades({
      supabase: sb, profile: TEACHER_A, currentSy: SY_2026,
      isHistoricalYear: false, hasActiveSchoolYear: true, academicInfoLoading: false, academicInfoError: '',
      assignmentScope: scope, rosterContext, subject: 'Mathematics', quarter: qKey, quarterRecord: qRec,
      gradesLoadState: { ok: true, loaded: true, status: 'loaded' },
      entries: [{ student_record_id: 1, written_works: 85, performance_tasks: 85, quarterly_assessment: 85, quarter_grade: 85 }],
    });
    assert.equal(res.ok, false, `Expected ${qKey} grade write blocked`);
  }
});

await runTest('TF-R9', 'Finding 4 (Evidence Integrity): Runtime harness tracks explicit RT-01..RT-16, exact IDs, ROW_COUNT, automated 04 audit, full rollback JSON diff, and synthetic parity label', 'Isolated Harness Contract', async () => {
  const runner = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, 'run-isolated-runtime-tests.mjs'), 'utf8');
  const suite  = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, '02_Runtime_Verification_Suite.sql'), 'utf8');
  for (let i = 1; i <= 16; i++) {
    const id = `RT-${String(i).padStart(2, '0')}`;
    assert.ok(runner.includes(`'${id}'`), `Runner missing ${id} in EXPECTED_SCENARIOS`);
  }
  for (const id of ['RT-03','RT-04','RT-05','RT-06','RT-07','RT-08','RT-09','RT-10','RT-11','RT-12','RT-13','RT-15','RT-16']) {
    assert.ok(suite.includes(`SCENARIO_RESULT|${id}|PASS|`), `Suite missing explicit SCENARIO_RESULT marker for ${id}`);
  }
  assert.match(suite, /GET DIAGNOSTICS v_rows = ROW_COUNT/);
  assert.match(suite, /ARRAY_AGG\(student_record_id ORDER BY student_record_id\)/);
  assert.match(suite, /ARRAY_AGG\(schedule_id ORDER BY schedule_id\)/);
  assert.match(runner, /prePoliciesJson === postPoliciesJson/);
  assert.match(runner, /0\|0\|0\|17\|11/);
  assert.match(runner, /SYNTHETIC_LOCAL_PG17_NOT_LIVE_SUPABASE/);
});

await runTest('TF-R10', 'Findings 2 & 3 (Rollback & Audit): 03 drops all 17 tf_* functions cleanly; 04 audits all 9 Tier-1 internal helpers', 'SQL Static Contract', async () => {
  const rb  = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '03_TF_RC2_3_Rollback.sql'), 'utf8');
  const ver = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '04_TF_RC2_3_PostMigration_Verification.sql'), 'utf8');
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_get_historical_scoped_students\(UUID, BIGINT\[\]\);/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_faculty_can_write_grade_quarter\(BIGINT, TEXT, TEXT, UUID\);/);
  assert.match(rb, /DROP FUNCTION IF EXISTS public\.tf_grade_quarter_is_open\(UUID, TEXT\);/);
  assert.ok(ver.includes("'tf_grade_quarter_is_open'"), '04 verification must audit tf_grade_quarter_is_open');
  assert.ok(ver.includes("'quarters'"), '04 verification must audit quarters RLS');
});

// === Owner Faculty Identity Verification Update (Partially Linked + Missing Auth Account): TF-R11 .. TF-R14 ===
await runTest('TF-R11', 'Owner Update (Behavioral Readiness Model): Exact 3-active-faculty scenario (0/3 unlinked, 2/3 partially linked + 1 missing Auth, dangling UID, cross-role collision -> BLOCKED; 3/3 verified -> READY)', 'Behavioral (Readiness Guard Model)', async () => {
  function evaluateReadiness({ facultyRows, authUsers, adminUids = [], studentUids = [] }) {
    const normEmail = e => String(e || '').trim().toLowerCase();
    const normStatus = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const eligible = facultyRows.filter(f => f.is_archived !== true && ['active', 'part-time'].includes(normStatus(f.employment_status)));
    const authById = new Map(authUsers.map(u => [u.id, u]));
    const claimed = new Set([
      ...facultyRows.filter(f => f.user_id).map(f => f.user_id),
      ...adminUids,
      ...studentUids,
    ]);
    const linkedVerified = eligible.filter(f => f.user_id && authById.has(f.user_id));
    const unlinked = eligible.filter(f => !f.user_id);
    const dangling = eligible.filter(f => f.user_id && !authById.has(f.user_id));
    const uidCounts = new Map();
    for (const f of eligible) {
      if (f.user_id) uidCounts.set(f.user_id, (uidCounts.get(f.user_id) || 0) + 1);
    }
    const dupUids = [...uidCounts.values()].filter(c => c > 1).length;
    const crossRoleCollisions = eligible.filter(f => f.user_id && (adminUids.includes(f.user_id) || studentUids.includes(f.user_id))).length;
    let unlinkedExactVerified = 0;
    let unlinkedZeroMatch = 0;
    let unlinkedAmbiguousOrCollision = 0;
    for (const f of unlinked) {
      const em = normEmail(f.email);
      const matches = em ? authUsers.filter(u => normEmail(u.email) === em) : [];
      const collisions = matches.filter(u => claimed.has(u.id)).length;
      if (matches.length === 0) unlinkedZeroMatch++;
      else if (matches.length > 1 || collisions > 0) unlinkedAmbiguousOrCollision++;
      else if (matches[0].email_confirmed_at) unlinkedExactVerified++;
    }
    const linkageState =
      eligible.length === 0 ? 'NO_ELIGIBLE_FACULTY'
      : linkedVerified.length === 0 && unlinked.length > 0 ? 'NONE_LINKED'
      : linkedVerified.length > 0 && unlinked.length > 0 ? 'PARTIALLY_LINKED'
      : 'ALL_LINKED';
    const verdict =
      eligible.length === 0 ? 'BLOCKED_NO_ELIGIBLE_FACULTY'
      : unlinked.length > 0 ? 'BLOCKED_UNLINKED_ELIGIBLE_FACULTY'
      : dangling.length > 0 ? 'BLOCKED_DANGLING_USER_ID'
      : dupUids > 0 ? 'BLOCKED_DUPLICATE_USER_ID'
      : crossRoleCollisions > 0 ? 'BLOCKED_CROSS_ROLE_USER_ID_COLLISION'
      : 'READY_FOR_ENFORCEMENT';
    return {
      eligibleCount: eligible.length,
      linkedVerifiedCount: linkedVerified.length,
      unlinkedCount: unlinked.length,
      unlinkedExactVerified,
      unlinkedZeroMatch,
      unlinkedAmbiguousOrCollision,
      crossRoleCollisions,
      linkageState,
      verdict,
      migrationAllowed: verdict === 'READY_FOR_ENFORCEMENT',
    };
  }

  const AUTH_1 = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'fac1@school.edu', email_confirmed_at: '2026-01-01T00:00:00Z' };
  const AUTH_2 = { id: 'aaaaaaaa-0000-4000-8000-000000000002', email: 'fac2@school.edu', email_confirmed_at: '2026-01-01T00:00:00Z' };
  const AUTH_3 = { id: 'aaaaaaaa-0000-4000-8000-000000000003', email: 'fac3@school.edu', email_confirmed_at: '2026-01-01T00:00:00Z' };
  const ADMIN_UID = 'cccccccc-0000-4000-8000-000000000001';

  // Stage 1: Exact owner-verified production state (3 unlinked, 2 verified 1:1 Auth, 1 missing Auth)
  const s1 = evaluateReadiness({
    facultyRows: [
      { faculty_record_id: 1, user_id: null, email: 'fac1@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 2, user_id: null, email: 'fac2@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 3, user_id: null, email: 'fac3@school.edu', employment_status: 'Active', is_archived: false },
    ],
    authUsers: [AUTH_1, AUTH_2],
    adminUids: [ADMIN_UID],
  });
  assert.equal(s1.linkageState, 'NONE_LINKED');
  assert.equal(s1.unlinkedCount, 3);
  assert.equal(s1.unlinkedExactVerified, 2);
  assert.equal(s1.unlinkedZeroMatch, 1);
  assert.equal(s1.unlinkedAmbiguousOrCollision, 0);
  assert.equal(s1.verdict, 'BLOCKED_UNLINKED_ELIGIBLE_FACULTY');
  assert.equal(s1.migrationAllowed, false);

  // Stage 2: Partially linked (2/3 linked, 1 still missing Auth account) -> MUST REMAIN BLOCKED
  const s2 = evaluateReadiness({
    facultyRows: [
      { faculty_record_id: 1, user_id: AUTH_1.id, email: 'fac1@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 2, user_id: AUTH_2.id, email: 'fac2@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 3, user_id: null,      email: 'fac3@school.edu', employment_status: 'Active', is_archived: false },
    ],
    authUsers: [AUTH_1, AUTH_2],
    adminUids: [ADMIN_UID],
  });
  assert.equal(s2.linkageState, 'PARTIALLY_LINKED');
  assert.equal(s2.linkedVerifiedCount, 2);
  assert.equal(s2.unlinkedCount, 1);
  assert.equal(s2.unlinkedZeroMatch, 1);
  assert.equal(s2.verdict, 'BLOCKED_UNLINKED_ELIGIBLE_FACULTY');
  assert.equal(s2.migrationAllowed, false);

  // Stage 3: Dangling user_id (assigned UUID not present in auth.users) -> BLOCKED
  const s3 = evaluateReadiness({
    facultyRows: [
      { faculty_record_id: 1, user_id: AUTH_1.id, email: 'fac1@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 2, user_id: AUTH_2.id, email: 'fac2@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 3, user_id: 'aaaaaaaa-0000-4000-8000-ffffffffffff', email: 'fac3@school.edu', employment_status: 'Active', is_archived: false },
    ],
    authUsers: [AUTH_1, AUTH_2],
    adminUids: [ADMIN_UID],
  });
  assert.equal(s3.verdict, 'BLOCKED_DANGLING_USER_ID');
  assert.equal(s3.migrationAllowed, false);

  // Stage 4: Cross-role collision (faculty linked to admin user_id) -> BLOCKED
  const s4 = evaluateReadiness({
    facultyRows: [
      { faculty_record_id: 1, user_id: AUTH_1.id, email: 'fac1@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 2, user_id: AUTH_2.id, email: 'fac2@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 3, user_id: ADMIN_UID, email: 'fac3@school.edu', employment_status: 'Active', is_archived: false },
    ],
    authUsers: [AUTH_1, AUTH_2, { id: ADMIN_UID, email: 'admin@school.edu', email_confirmed_at: '2026-01-01T00:00:00Z' }],
    adminUids: [ADMIN_UID],
  });
  assert.equal(s4.verdict, 'BLOCKED_CROSS_ROLE_USER_ID_COLLISION');
  assert.equal(s4.migrationAllowed, false);

  // Stage 5: All 3 active faculty properly linked to unique verified Auth accounts -> READY
  const s5 = evaluateReadiness({
    facultyRows: [
      { faculty_record_id: 1, user_id: AUTH_1.id, email: 'fac1@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 2, user_id: AUTH_2.id, email: 'fac2@school.edu', employment_status: 'Active', is_archived: false },
      { faculty_record_id: 3, user_id: AUTH_3.id, email: 'fac3@school.edu', employment_status: 'Active', is_archived: false },
    ],
    authUsers: [AUTH_1, AUTH_2, AUTH_3],
    adminUids: [ADMIN_UID],
  });
  assert.equal(s5.linkageState, 'ALL_LINKED');
  assert.equal(s5.verdict, 'READY_FOR_ENFORCEMENT');
  assert.equal(s5.migrationAllowed, true);
});

await runTest('TF-R12', 'Owner Update (Behavioral Privilege + Frontend): Partially linked roster keeps linked teachers isolated while missing-Auth / mismatched-UID sessions fail closed', 'Behavioral (Privilege Model + Mock DB)', async () => {
  const db = createSyntheticDb();
  const MISSING_AUTH_FACULTY = {
    faculty_record_id: 198,
    user_id: null,
    faculty_id: 'FAC-198',
    first_name: 'Hannah',
    last_name: 'Mendoza',
    email: 'teacher.missing.auth@school.edu',
    employment_status: 'Active',
    is_archived: false,
    coverage_authorized: false,
  };
  db.faculty.push(MISSING_AUTH_FACULTY);
  db.schedules.push({
    id: 597,
    schedule_id: 597,
    grade_level: 7,
    section_name: 'Diamond',
    section_id: SEC_DIAMOND,
    subject: 'Arts',
    faculty_record_id: 198,
    faculty_id: 198,
    school_year_id: SY_2026_ID,
    school_year: '2026-2027',
    teacher: 'teacher.missing.auth@school.edu',
  });

  const model = createSqlPrivilegeModel(db);
  // Linked Teacher A remains properly scoped to Diamond student 1 (Math) and denied Ruby student 3
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_read_student', [1]).value, true);
  assert.equal(model.callRpcAsRole('authenticated', TEACHER_A.user_id, 'tf_faculty_can_read_student', [3]).value, false);

  // Missing-Auth / mismatched-UID session cannot read any student, enrollment, or taught grade (zero email fallback)
  const mismatchedUid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa998';
  assert.equal(model.callRpcAsRole('authenticated', mismatchedUid, 'tf_faculty_can_read_student', [1]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', mismatchedUid, 'tf_faculty_can_read_enrollment', [1, SEC_DIAMOND, SY_2026_ID]).value, false);
  assert.equal(model.callRpcAsRole('authenticated', mismatchedUid, 'tf_faculty_teaches_student_subject_year', [1, 'Arts', SY_2026_ID]).value, false);

  // Frontend with missing/unmatched faculty profile fails closed with ZERO table queries
  const sb = createMockSupabase(db);
  const ctx = resolveTeacherPageContext({
    supabase: sb, profile: null, currentSy: SY_2026,
    isHistoricalYear: false, academicInfoLoading: false, academicInfoError: '', hasActiveSchoolYear: true,
  });
  assert.equal(ctx.ok, false);
  const roster = await fetchScopedStudents({ supabase: sb, profile: null, currentSy: SY_2026, assignmentScope: null, returnResult: true });
  assert.equal(roster.ok, false);
  assert.equal(sb.queryLog.length, 0);
});

await runTest('TF-R13', 'Owner Update (SQL Contract): 01b diagnostic & 02 migration guard enforce strict partial-linkage, missing-Auth, and cross-role collision blocking', 'SQL Static Contract', async () => {
  const diag = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '01b_TF_RC2_3_Faculty_Linkage_Readiness_ReadOnly.sql'), 'utf8');
  const mig  = fs.readFileSync(path.join(SQL_DRAFTS_DIR, '02_TF_RC2_3_Minimal_Teacher_Filtering_Migration.sql'), 'utf8');
  const diagCode = diag.replace(/--[^\n]*/g, '');
  const migCode  = mig.replace(/--[^\n]*/g, '');

  assert.doesNotMatch(diagCode, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i);
  assert.match(diagCode, /'PARTIALLY_LINKED'/);
  assert.match(diagCode, /unlinked_verified_exact_auth_match_count/);
  assert.match(diagCode, /unlinked_zero_auth_match_count/);
  assert.match(diagCode, /eligible_admin_student_collision_count/);
  assert.match(diagCode, /'BLOCKED_CROSS_ROLE_USER_ID_COLLISION'/);
  assert.match(migCode, /v_cross_role_collision/);
  assert.match(migCode, /IF v_cross_role_collision > 0 THEN\s*RAISE EXCEPTION/s);
  assert.match(migCode, /IF v_unlinked_eligible > 0 THEN\s*RAISE EXCEPTION/s);
});

await runTest('TF-R14', 'Owner Update (Isolated Harness Contract): RT-17 explicitly verifies partially linked faculty + missing Auth account abort before RT-02', 'Isolated Harness Contract', async () => {
  const seed   = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, '01_Synthetic_Seed_Data.sql'), 'utf8');
  const suite  = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, '02_Runtime_Verification_Suite.sql'), 'utf8');
  const runner = fs.readFileSync(path.join(RUNTIME_TESTS_DIR, 'run-isolated-runtime-tests.mjs'), 'utf8');

  assert.match(seed, /teacher\.missing\.auth@school\.edu/);
  assert.match(runner, /'RT-17'/);
  assert.match(runner, /diagPartial\.includes\('PARTIALLY_LINKED'\)/);
  assert.match(runner, /diagPartial\.includes\('BLOCKED_UNLINKED_ELIGIBLE_FACULTY'\)/);
  assert.match(runner, /prePoliciesJson === midPoliciesJson/);
  assert.match(suite, /teacher\.missing\.auth@school\.edu/);
});
const passed = results.filter(r => r.status === 'PASS').length;
const failed = results.filter(r => r.status === 'FAIL').length;
console.log(`\nTF-RC2.3 SUMMARY: ${passed}/${results.length} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
