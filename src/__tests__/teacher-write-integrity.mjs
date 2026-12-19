/**
 * Offline behavioral regression suite for Batch T2.1 & Batch T2.1.1:
 * Grade & Attendance Write Integrity (G01-G30, A01-A15, C01-C08).
 *
 * Uses strictly synthetic records and an in-memory mock Supabase client supporting
 * SELECT, INSERT, UPDATE, UPSERT, DELETE, column projection, missing-column simulation,
 * local DDL unique-constraint enforcement (`grades_student_subject_quarter_sy_unique` and
 * `attendance_student_date_unique`), and async concurrency hooks.
 * Tests the ACTUAL production mutation functions in `src/utils/teacherMutationGuards.js`
 * together with `src/utils/teacherRoster.js`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveTeacherAssignmentScope,
  fetchScopedStudents,
  buildAuthorizedRosterContext,
} from '../utils/teacherRoster.js';
import {
  GRADE_MUTATION_STRATEGY,
  GRADE_ASSESSMENT_FIELDS,
  GRADE_IDENTITY_SELECT_COLUMNS,
  GRADE_ASSESSMENT_SELECT_COLUMNS,
  MUTATION_OUTCOMES,
  createMutationSubmissionGuard,
  buildGradeMutationContextKey,
  buildAttendanceMutationContextKey,
  saveTeacherGrades,
  saveTeacherAttendance,
} from '../utils/teacherMutationGuards.js';

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function parseSelectCols(selectExpr) {
  if (!selectExpr || String(selectExpr).trim() === '*') return null;
  return String(selectExpr)
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const m = part.match(/^([a-zA-Z0-9_]+)(?::([a-zA-Z0-9_]+))?/);
      return m ? (m[2] || m[1]) : part;
    });
}

function projectRow(row, selectExpr) {
  const cols = parseSelectCols(selectExpr);
  if (!cols) return deepClone(row);
  const out = {};
  for (const col of cols) {
    if (Object.prototype.hasOwnProperty.call(row, col)) {
      out[col] = row[col];
    }
  }
  return out;
}

function matchesSingleCondition(row, cond) {
  const mIs = cond.match(/^([a-zA-Z0-9_]+)\.is\.(.+)$/);
  if (mIs) {
    const col = mIs[1];
    const val = mIs[2].trim().toLowerCase();
    if (val === 'null') return row[col] === null || row[col] === undefined;
    if (val === 'true') return row[col] === true;
    if (val === 'false') return row[col] === false;
    return false;
  }
  const mEq = cond.match(/^([a-zA-Z0-9_]+)\.eq\.(.+)$/);
  if (mEq) {
    const col = mEq[1];
    let val = mEq[2].trim();
    if (val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    return row[col] !== null && row[col] !== undefined && String(row[col]) === val;
  }
  return false;
}

function splitTopLevelCommas(expr) {
  const parts = [];
  let current = '';
  let inQuotes = false;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '"' && expr[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      else if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function extractColsFromOrExpr(expr) {
  const cols = [];
  if (!expr) return cols;
  const re = /(?:^|[(,])\s*([a-zA-Z0-9_]+)\.(?:eq|is|ilike|in)\./g;
  let m;
  while ((m = re.exec(String(expr))) !== null) {
    cols.push(m[1]);
  }
  return cols;
}

function matchesOrClause(row, expr) {
  const parts = splitTopLevelCommas(expr);
  return parts.some(part => {
    const mAnd = part.match(/^and\((.+)\)$/);
    if (mAnd) {
      return splitTopLevelCommas(mAnd[1]).every(sub => matchesSingleCondition(row, sub));
    }
    return matchesSingleCondition(row, part);
  });
}

function applyFilters(rows, filters) {
  return rows.filter(row => {
    for (const f of filters) {
      const v = row[f.col];
      if (f.op === 'eq') {
        if (v === null || v === undefined || String(v) !== String(f.val)) return false;
      } else if (f.op === 'in') {
        const set = new Set((f.vals || []).map(x => String(x)));
        if (v === null || v === undefined || !set.has(String(v))) return false;
      } else if (f.op === 'is') {
        if (f.val === null) {
          if (v !== null && v !== undefined) return false;
        } else if (v !== f.val) {
          return false;
        }
      } else if (f.op === 'ilike') {
        const target = String(v ?? '').toLowerCase();
        const pat = String(f.val ?? '').toLowerCase().replace(/%/g, '');
        if (target !== pat) return false;
      } else if (f.op === 'or') {
        if (!matchesOrClause(row, f.expr)) return false;
      }
    }
    return true;
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Behavioral in-memory Supabase mock with full read + write support,
 * missing-column simulation, conflict enforcement, and async hooks.
 */
function createWriteMockSupabase(initialTables, options = {}) {
  const db = {};
  for (const [k, v] of Object.entries(initialTables)) {
    db[k] = deepClone(v);
  }
  const missingColumns = options.missingColumns || {};
  const queryLog = [];
  const writeLog = [];
  let nextGradeId = options.nextGradeId ?? 9000;
  let nextAttendanceId = options.nextAttendanceId ?? 8000;

  function checkMissingCols(table, cols) {
    const missing = new Set(missingColumns[table] || []);
    if (missing.size === 0) return null;
    for (const c of cols) {
      if (missing.has(c)) {
        return {
          code: '42703',
          message: `column ${table}.${c} does not exist`,
        };
      }
    }
    return null;
  }

  function makeBuilder(table) {
    const state = {
      table,
      op: 'select',
      selectExpr: '*',
      payload: null,
      upsertOpts: null,
      filters: [],
      orders: [],
      rangeBounds: null,
      limitCount: null,
      singleMode: null,
    };

    const builder = {
      select(expr = '*') {
        state.selectExpr = expr;
        return builder;
      },
      insert(rows) {
        state.op = 'insert';
        state.payload = Array.isArray(rows) ? deepClone(rows) : [deepClone(rows)];
        return builder;
      },
      update(patch) {
        state.op = 'update';
        state.payload = deepClone(patch);
        return builder;
      },
      upsert(rows, opts = {}) {
        state.op = 'upsert';
        state.payload = Array.isArray(rows) ? deepClone(rows) : [deepClone(rows)];
        state.upsertOpts = deepClone(opts);
        return builder;
      },
      delete() {
        state.op = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push({ op: 'eq', col, val });
        return builder;
      },
      in(col, vals) {
        state.filters.push({ op: 'in', col, vals: [...(vals || [])] });
        return builder;
      },
      is(col, val) {
        state.filters.push({ op: 'is', col, val });
        return builder;
      },
      ilike(col, val) {
        state.filters.push({ op: 'ilike', col, val });
        return builder;
      },
      or(expr) {
        state.filters.push({ op: 'or', expr });
        return builder;
      },
      order(col, opts = {}) {
        state.orders.push({ col, ascending: opts.ascending !== false });
        return builder;
      },
      range(from, to) {
        state.rangeBounds = [from, to];
        return builder;
      },
      limit(n) {
        state.limitCount = n;
        return builder;
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return builder;
      },
      async execute() {
        const entry = {
          table: state.table,
          op: state.op,
          selectExpr: state.selectExpr,
          filters: deepClone(state.filters),
          orders: deepClone(state.orders),
          range: state.rangeBounds ? [...state.rangeBounds] : null,
          payload: deepClone(state.payload),
          upsertOpts: deepClone(state.upsertOpts),
          returnedRows: [],
        };
        queryLog.push(entry);
        if (state.op !== 'select') {
          writeLog.push(entry);
        }

        const tableRows = db[state.table] || [];

        if (state.op === 'select') {
          if (typeof options.onSelect === 'function') {
            const custom = await options.onSelect(entry, db);
            if (custom !== undefined) {
              if (Array.isArray(custom?.data)) {
                entry.returnedRows = deepClone(custom.data);
              }
              return custom;
            }
          }
          const selCols = parseSelectCols(state.selectExpr) || [];
          const filtCols = state.filters.flatMap(f =>
            f.op === 'or' ? extractColsFromOrExpr(f.expr) : (f.col ? [f.col] : [])
          );
          const orderCols = state.orders.map(o => o.col).filter(Boolean);
          const colErr = checkMissingCols(state.table, [...selCols, ...filtCols, ...orderCols]);
          if (colErr) return { data: null, error: colErr };

          let matched = applyFilters(tableRows, state.filters);
          for (const ord of state.orders) {
            matched = [...matched].sort((a, b) => {
              const av = a[ord.col];
              const bv = b[ord.col];
              if (av === bv) return 0;
              if (av === null || av === undefined) return 1;
              if (bv === null || bv === undefined) return -1;
              return (av < bv ? -1 : 1) * (ord.ascending ? 1 : -1);
            });
          }
          if (state.rangeBounds) {
            const [from, to] = state.rangeBounds;
            matched = matched.slice(from, to + 1);
          }
          if (state.limitCount != null) {
            matched = matched.slice(0, state.limitCount);
          }
          if (options.maxSelectRows && matched.length > options.maxSelectRows) {
            matched = matched.slice(0, options.maxSelectRows);
          }
          const projected = matched.map(r => projectRow(r, state.selectExpr));
          entry.returnedRows = deepClone(projected);
          if (state.singleMode === 'maybeSingle') {
            return { data: projected[0] ?? null, error: null };
          }
          return { data: projected, error: null };
        }

        if (state.op === 'delete') {
          if (typeof options.onDelete === 'function') {
            const custom = await options.onDelete(entry, db);
            if (custom !== undefined) return custom;
          }
          const filtCols = state.filters.map(f => f.col).filter(Boolean);
          const selCols = parseSelectCols(state.selectExpr) || [];
          const colErr = checkMissingCols(state.table, [...filtCols, ...selCols]);
          if (colErr) return { data: null, error: colErr };

          const matched = applyFilters(tableRows, state.filters);
          const matchedSet = new Set(matched);
          db[state.table] = tableRows.filter(r => !matchedSet.has(r));
          return {
            data: matched.map(r => projectRow(r, state.selectExpr)),
            error: null,
          };
        }

        if (state.op === 'upsert') {
          if (typeof options.onUpsert === 'function') {
            const custom = await options.onUpsert(entry, db);
            if (custom !== undefined) return custom;
          }
          const payloadCols = Array.from(
            new Set(state.payload.flatMap(r => Object.keys(r || {})))
          );
          const selCols = parseSelectCols(state.selectExpr) || [];
          const colErr = checkMissingCols(state.table, [...payloadCols, ...selCols]);
          if (colErr) return { data: null, error: colErr };

          const conflictCols = String(state.upsertOpts?.onConflict || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);

          const affected = [];
          for (const row of state.payload) {
            let existing = null;
            if (conflictCols.length > 0) {
              existing = tableRows.find(r =>
                conflictCols.every(col => String(r[col] ?? '') === String(row[col] ?? ''))
              );
            }
            if (existing) {
              Object.assign(existing, row);
              affected.push(projectRow(existing, state.selectExpr));
            } else {
              const inserted = { ...row };
              if (state.table === 'grades' && inserted.grade_id == null) {
                nextGradeId += 1;
                inserted.grade_id = nextGradeId;
              }
              if (state.table === 'attendance' && inserted.attendance_id == null) {
                nextAttendanceId += 1;
                inserted.attendance_id = nextAttendanceId;
              }
              tableRows.push(inserted);
              affected.push(projectRow(inserted, state.selectExpr));
            }
          }
          return { data: affected, error: null };
        }

        if (state.op === 'update') {
          if (typeof options.onUpdate === 'function') {
            const custom = await options.onUpdate(entry, db);
            if (custom !== undefined) return custom;
          }
          const patchCols = Object.keys(state.payload || {});
          const filtCols = state.filters.map(f => f.col).filter(Boolean);
          const selCols = parseSelectCols(state.selectExpr) || [];
          const colErr = checkMissingCols(state.table, [...patchCols, ...filtCols, ...selCols]);
          if (colErr) return { data: null, error: colErr };

          const matched = applyFilters(tableRows, state.filters);
          if (state.table === 'grades' && options.enforceGradesUnique !== false) {
            for (const row of matched) {
              const candidate = { ...row, ...state.payload };
              const dup = tableRows.find(
                r =>
                  r !== row &&
                  String(r.student_record_id) === String(candidate.student_record_id) &&
                  String(r.subject ?? '') === String(candidate.subject ?? '') &&
                  String(r.quarter ?? '') === String(candidate.quarter ?? '') &&
                  String(r.school_year ?? '') === String(candidate.school_year ?? '')
              );
              if (dup) {
                return {
                  data: null,
                  error: {
                    code: '23505',
                    message: 'duplicate key value violates unique constraint "grades_student_subject_quarter_sy_unique"',
                  },
                };
              }
            }
          }
          for (const row of matched) {
            Object.assign(row, state.payload);
          }
          return {
            data: matched.map(r => projectRow(r, state.selectExpr)),
            error: null,
          };
        }

        if (state.op === 'insert') {
          if (typeof options.onInsert === 'function') {
            const custom = await options.onInsert(entry, db);
            if (custom !== undefined) return custom;
          }
          const payloadCols = Array.from(
            new Set(state.payload.flatMap(r => Object.keys(r || {})))
          );
          const selCols = parseSelectCols(state.selectExpr) || [];
          const colErr = checkMissingCols(state.table, [...payloadCols, ...selCols]);
          if (colErr) return { data: null, error: colErr };

          // Enforce local DDL UNIQUE(student_record_id, subject, quarter, school_year) on grades inserts
          if (state.table === 'grades' && options.enforceGradesUnique !== false) {
            for (const row of state.payload) {
              const dup = tableRows.find(
                r =>
                  String(r.student_record_id) === String(row.student_record_id) &&
                  String(r.subject ?? '') === String(row.subject ?? '') &&
                  String(r.quarter ?? '') === String(row.quarter ?? '') &&
                  String(r.school_year ?? '') === String(row.school_year ?? '')
              );
              if (dup) {
                return {
                  data: null,
                  error: {
                    code: '23505',
                    message: 'duplicate key value violates unique constraint "grades_student_subject_quarter_sy_unique"',
                  },
                };
              }
            }
          }

          // Enforce local DDL UNIQUE(student_record_id, date) on attendance inserts
          if (state.table === 'attendance') {
            for (const row of state.payload) {
              const dup = tableRows.find(
                r =>
                  String(r.student_record_id) === String(row.student_record_id) &&
                  String(r.date).slice(0, 10) === String(row.date).slice(0, 10)
              );
              if (dup) {
                return {
                  data: null,
                  error: {
                    code: '23505',
                    message: 'duplicate key value violates unique constraint "attendance_student_date_unique"',
                  },
                };
              }
            }
          }

          const insertedOut = [];
          for (const row of state.payload) {
            const rec = { ...row };
            if (state.table === 'attendance' && rec.attendance_id == null) {
              nextAttendanceId += 1;
              rec.attendance_id = nextAttendanceId;
            }
            if (state.table === 'grades' && rec.grade_id == null) {
              nextGradeId += 1;
              rec.grade_id = nextGradeId;
            }
            tableRows.push(rec);
            insertedOut.push(projectRow(rec, state.selectExpr));
          }
          return { data: insertedOut, error: null };
        }

        return { data: [], error: null };
      },
      then(resolve, reject) {
        return builder.execute().then(resolve, reject);
      },
    };

    return builder;
  }

  return {
    from: makeBuilder,
    db,
    queryLog,
    writeLog,
    resetLogs() {
      queryLog.length = 0;
      writeLog.length = 0;
    },
  };
}

function buildWriteFixture() {
  const sy2026 = {
    id: 'sy-2026',
    year_label: '2026-2027',
    start_date: '2026-06-01',
    end_date: '2027-03-31',
    is_active: true,
  };
  const sy2025 = {
    id: 'sy-2025',
    year_label: '2025-2026',
    start_date: '2025-06-01',
    end_date: '2026-03-31',
    is_active: false,
  };

  const openQ1_2026 = {
    id: 'q-2026-1',
    school_year_id: 'sy-2026',
    quarter_number: 1,
    quarter_name: '1st Quarter',
    is_grading_open: true,
  };
  const closedQ2_2026 = {
    id: 'q-2026-2',
    school_year_id: 'sy-2026',
    quarter_number: 2,
    quarter_name: '2nd Quarter',
    is_grading_open: false,
  };
  const openQ1_2025 = {
    id: 'q-2025-1',
    school_year_id: 'sy-2025',
    quarter_number: 1,
    quarter_name: '1st Quarter',
    is_grading_open: true,
  };

  const teacherDiamond = {
    faculty_record_id: 101,
    faculty_id: 'FAC-2026-0101',
    first_name: 'Elena',
    last_name: 'Cruz',
    email: 'elena.cruz@example.test',
    role: 'Teacher',
    coverage_authorized: false,
    status: 'Active',
  };

  const adviserAraneta = {
    faculty_record_id: 202,
    faculty_id: 'FAC-2026-0202',
    first_name: 'Ramon',
    last_name: 'Diaz',
    email: 'ramon.diaz@example.test',
    role: 'Teacher',
    coverage_authorized: false,
    status: 'Active',
  };

  const coverageTeacher = {
    faculty_record_id: 303,
    faculty_id: 'FAC-2026-0303',
    first_name: 'Clara',
    last_name: 'Reyes',
    email: 'clara.reyes@example.test',
    role: 'Teacher',
    coverage_authorized: true,
    status: 'Active',
  };

  const tables = {
    school_years: [sy2026, sy2025],
    quarters: [openQ1_2026, closedQ2_2026, openQ1_2025],
    sections: [
      { id: 'sec-7-diamond-26', grade_level: 7, section_name: 'Diamond', school_year_id: 'sy-2026', adviser_id: null, status: 'Active' },
      { id: 'sec-6-araneta-26', grade_level: 6, section_name: 'Araneta', school_year_id: 'sy-2026', adviser_id: 202, status: 'Active' },
      { id: 'sec-8-ruby-26', grade_level: 8, section_name: 'Ruby', school_year_id: 'sy-2026', adviser_id: null, status: 'Active' },
      { id: 'sec-6-araneta-25', grade_level: 6, section_name: 'Araneta', school_year_id: 'sy-2025', adviser_id: 202, status: 'Inactive' },
    ],
    schedules: [
      {
        schedule_id: 1,
        faculty_record_id: 101,
        faculty_id: 101,
        teacher: 'FAC-2026-0101',
        teacher_name: 'Elena Cruz',
        grade_level: 7,
        section_id: 'sec-7-diamond-26',
        section_name: 'Diamond',
        subject: 'Mathematics',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
      },
      {
        schedule_id: 2,
        faculty_record_id: 101,
        faculty_id: 101,
        teacher: 'FAC-2026-0101',
        teacher_name: 'Elena Cruz',
        grade_level: 7,
        section_id: 'sec-7-diamond-26',
        section_name: 'Diamond',
        subject: 'Science',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
      },
      {
        schedule_id: 3,
        faculty_record_id: 202,
        faculty_id: 202,
        teacher: 'FAC-2026-0202',
        teacher_name: 'Ramon Diaz',
        grade_level: 6,
        section_id: 'sec-6-araneta-26',
        section_name: 'Araneta',
        subject: 'English',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
      },
    ],
    students: [
      { student_record_id: 1, student_id: '26-0001', lrn_id: '100000000001', first_name: 'Student', last_name: 'Alpha', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      { student_record_id: 2, student_id: '26-0002', lrn_id: '100000000002', first_name: 'Student', last_name: 'Beta', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      { student_record_id: 3, student_id: '26-0003', lrn_id: '100000000003', first_name: 'Student', last_name: 'Gamma', grade_level: 6, section_name: 'Araneta', status: 'Active', is_archived: false },
      { student_record_id: 4, student_id: '26-0004', lrn_id: '100000000004', first_name: 'Student', last_name: 'Delta', grade_level: 8, section_name: 'Ruby', status: 'Active', is_archived: false },
    ],
    enrollments: [
      { id: 'enr-1', student_record_id: 1, section_id: 'sec-7-diamond-26', grade_level: 7, school_year_id: 'sy-2026', enrollment_status: 'Enrolled', updated_at: '2026-06-05T00:00:00Z' },
      { id: 'enr-2', student_record_id: 2, section_id: 'sec-7-diamond-26', grade_level: 7, school_year_id: 'sy-2026', enrollment_status: 'Enrolled', updated_at: '2026-06-05T00:00:00Z' },
      { id: 'enr-3', student_record_id: 3, section_id: 'sec-6-araneta-26', grade_level: 6, school_year_id: 'sy-2026', enrollment_status: 'Enrolled', updated_at: '2026-06-05T00:00:00Z' },
      { id: 'enr-4', student_record_id: 4, section_id: 'sec-8-ruby-26', grade_level: 8, school_year_id: 'sy-2026', enrollment_status: 'Enrolled', updated_at: '2026-06-05T00:00:00Z' },
      { id: 'enr-3-25', student_record_id: 3, section_id: 'sec-6-araneta-25', grade_level: 6, school_year_id: 'sy-2025', enrollment_status: 'Enrolled', updated_at: '2025-06-05T00:00:00Z' },
    ],
    grades: [
      // Historical 2025-2026 grade for Student 1 in Mathematics 1Q (must never be overwritten or deleted from 2026-2027)
      {
        grade_id: 500,
        student_record_id: 1,
        subject: 'Mathematics',
        quarter: '1Q',
        school_year_id: 'sy-2025',
        school_year: '2025-2026',
        written_works: 81,
        performance_tasks: 82,
        quarterly_assessment: 80,
        quarter_grade: 88,
        remarks: 'Historical',
      },
      // Existing 2026-2027 grade for Student 1 in Mathematics 1Q
      {
        grade_id: 501,
        student_record_id: 1,
        subject: 'Mathematics',
        quarter: '1Q',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
        written_works: 90,
        performance_tasks: 92,
        quarterly_assessment: 88,
        quarter_grade: 94,
        remarks: 'Good',
      },
      // Existing 2026-2027 grade for Student 1 in Science 1Q (different subject)
      {
        grade_id: 502,
        student_record_id: 1,
        subject: 'Science',
        quarter: '1Q',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
        written_works: 85,
        performance_tasks: 86,
        quarterly_assessment: 84,
        quarter_grade: 90,
        remarks: 'Science row',
      },
      // Existing 2026-2027 grade for Student 1 in Mathematics 2Q (different quarter)
      {
        grade_id: 503,
        student_record_id: 1,
        subject: 'Mathematics',
        quarter: '2Q',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
        written_works: 87,
        performance_tasks: 88,
        quarterly_assessment: 86,
        quarter_grade: 91,
        remarks: 'Q2 row',
      },
    ],
    attendance: [
      // Existing same-S.Y. attendance for Student 1 on 2026-08-10
      {
        attendance_id: 701,
        student_record_id: 1,
        date: '2026-08-10',
        status: 'Present',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
      },
      // Conflicting cross-S.Y. attendance for Student 1 on 2026-06-05 belonging to sy-2025
      {
        attendance_id: 702,
        student_record_id: 1,
        date: '2026-06-05',
        status: 'Absent',
        school_year_id: 'sy-2025',
        school_year: '2025-2026',
      },
      // Unattributed legacy attendance for Student 2 on 2026-06-06 (missing both school_year_id and school_year)
      {
        attendance_id: 703,
        student_record_id: 2,
        date: '2026-06-06',
        status: 'Late',
        school_year_id: null,
        school_year: null,
      },
    ],
  };

  return {
    sy2026,
    sy2025,
    openQ1_2026,
    closedQ2_2026,
    openQ1_2025,
    teacherDiamond,
    adviserAraneta,
    coverageTeacher,
    tables,
  };
}

async function resolveScopeAndRoster(mock, profile, currentSy, isHistoricalYear = false) {
  const scope = await resolveTeacherAssignmentScope({
    supabase: mock,
    profile,
    currentSy,
    isHistoricalYear,
  });
  const roster = await fetchScopedStudents({
    supabase: mock,
    profile,
    currentSy,
    isHistoricalYear,
    assignmentScope: scope,
    returnResult: true,
  });
  mock.resetLogs();
  return { scope, roster };
}

export async function runTeacherWriteIntegrityTests({ testAsync, rootDir }) {
  console.log('----------------------------------------------------');
  console.log('TEST SUITE 12: Batch T2.1 + T2.1.1 — Grade & Attendance Write Integrity (G01-G30, A01-A15, C01-C08)');
  console.log('----------------------------------------------------');

  const FULL_CLEAR_FIELDS = {
    written_works: '',
    performance_tasks: '',
    quarterly_assessment: '',
    participation: '',
    quarter_grade: '',
    remarks: '',
  };

  // ── GRADE WRITE INTEGRITY (G01–G15) ───────────────────────

  await testAsync('G01: Missing school-year ID blocks grade saves', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    for (const badSy of [null, {}, { year_label: '2026-2027', is_active: true }, { id: '', year_label: '2026-2027', is_active: true }]) {
      const res = await saveTeacherGrades({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: badSy,
        assignmentScope: scope,
        rosterContext: roster.rosterContext,
        subject: 'Mathematics',
        quarter: '1Q',
        quarterRecord: fx.openQ1_2026,
        entries: [{ student_record_id: 1, written_works: 90, performance_tasks: 90, quarterly_assessment: 90, quarter_grade: 93 }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
      assert.equal(res.code, 'MISSING_SCHOOL_YEAR_ID');
    }
    assert.equal(mock.queryLog.length, 0, 'Missing school_year_id must issue zero DB queries');
  });

  await testAsync('G02: Historical school year blocks grade saves', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.adviserAraneta, fx.sy2025, true);

    // Also test elevated coverage teacher in historical year AND caller passing isHistoricalYear:false on inactive S.Y.
    const { scope: covScope, roster: covRoster } = await resolveScopeAndRoster(mock, fx.coverageTeacher, fx.sy2025, true);

    const resAdv = await saveTeacherGrades({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'English',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2025,
      entries: [{ student_record_id: 3, written_works: 88 }],
    });
    assert.equal(resAdv.ok, false);
    assert.equal(resAdv.code, 'HISTORICAL_SCHOOL_YEAR');
    assert.equal(resAdv.message, 'This school year is read-only.');

    const resCov = await saveTeacherGrades({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: false, // Even if caller forgets flag, is_active:false must still block
      assignmentScope: covScope,
      rosterContext: covRoster.rosterContext,
      subject: 'English',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2025,
      entries: [{ student_record_id: 3, written_works: 88 }],
    });
    assert.equal(resCov.ok, false);
    assert.equal(resCov.code, 'HISTORICAL_SCHOOL_YEAR');
    assert.equal(mock.writeLog.length, 0, 'Historical school year must issue zero write queries');
  });

  await testAsync('G03: Unauthorized student blocks the mutation', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 4, written_works: 95, performance_tasks: 95, quarterly_assessment: 95, quarter_grade: 97 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'UNAUTHORIZED_STUDENT');
    assert.equal(mock.writeLog.length, 0);
  });

  await testAsync('G04: Adviser cannot edit another teacher\'s subject', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.adviserAraneta, fx.sy2026);

    // Ramon advises 6-Araneta and teaches English only; Mathematics is advisory-view-only
    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 3, written_works: 90, performance_tasks: 90, quarterly_assessment: 90, quarter_grade: 93 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'UNAUTHORIZED_SUBJECT');
    assert.equal(res.message, 'You are not authorized to edit this subject.');
    assert.equal(mock.writeLog.length, 0);
  });

  await testAsync('G05: Correctly assigned teacher can save a grade', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 2, written_works: 92, performance_tasks: 94, quarterly_assessment: 90, quarter_grade: 95, remarks: 'Excellent' },
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, MUTATION_OUTCOMES.SUCCESS);
    assert.equal(res.savedRows.length, 1);
    assert.equal(res.insertedCount, 1);
    assert.equal(res.savedRows[0].student_record_id, 2);
    assert.ok(res.savedRows[0].grade_id != null);
    assert.equal(mock.writeLog.length, 1);
    assert.equal(mock.writeLog[0].op, 'insert');
  });

  await testAsync('G06: Grade writes preserve school-year scope without text-label upsert', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 99, performance_tasks: 99, quarterly_assessment: 99, quarter_grade: 99, remarks: 'Updated 2026' },
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(GRADE_MUTATION_STRATEGY, 'identity-preserving-update-insert-only');
    assert.equal(mock.writeLog.length, 1);
    assert.equal(mock.writeLog[0].op, 'update');
    assert.ok(mock.writeLog[0].filters.some(f => f.op === 'eq' && f.col === 'school_year_id' && f.val === 'sy-2026'));
    assert.ok(mock.writeLog[0].filters.some(f => f.op === 'eq' && f.col === 'school_year' && f.val === '2026-2027'));
    assert.equal(mock.writeLog.some(w => w.op === 'upsert'), false, 'Must never use unsafe text-label upsert');

    // Historical 2025-2026 row (grade_id 500) must remain completely intact!
    const histRow = mock.db.grades.find(g => g.grade_id === 500);
    assert.ok(histRow, 'Historical 2025-2026 grade must still exist');
    assert.equal(histRow.written_works, 81);
    assert.equal(histRow.remarks, 'Historical');

    const currRow = mock.db.grades.find(g => g.grade_id === 501);
    assert.equal(currRow.written_works, 99);
  });

  await testAsync('G07: Missing database column or constraint does not trigger a non-school-year fallback', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({
        data: null,
        error: {
          code: '42703',
          message: 'column grades.school_year_id does not exist',
        },
      }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 95 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'SCHEMA_INCOMPATIBLE');
    assert.equal(res.message, 'The database does not support safe school-year saving.');
    assert.equal(mock.writeLog.length, 1, 'Must never issue fallback write after schema error');
    assert.equal(mock.writeLog[0].op, 'insert');
    assert.equal(mock.writeLog[0].payload[0].school_year_id, 'sy-2026');
  });

  await testAsync('G08: Zero-row grade deletion does not report success and halts dependent insert', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables, {
      onDelete: async () => ({ data: [], error: null }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        // Student 1 explicitly cleared -> triggers delete
        { student_record_id: 1, grade_id: 501, existingRowSchoolYearId: 'sy-2026', existingRowSchoolYear: '2026-2027', ...FULL_CLEAR_FIELDS },
        // Student 2 has score -> dependent insert must NOT run after zero-row delete
        { student_record_id: 2, written_works: 91 },
      ],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'DELETE_ZERO_ROWS');
    assert.deepEqual(res.deletedIds, [], 'Zero-row delete must not mark grade_id as deleted');
    assert.equal(res.needsReload, true);
    assert.equal(mock.writeLog.length, 1, 'Dependent insert must not execute after zero-row delete');
    assert.equal(mock.writeLog[0].op, 'delete');
  });

  await testAsync('G09: Wrong-school-year grade cannot be deleted', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Case 1: Metadata reveals wrong S.Y. -> blocked BEFORE any query
    const resPre = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 500, existingRowSchoolYearId: 'sy-2025', existingRowSchoolYear: '2025-2026', ...FULL_CLEAR_FIELDS },
      ],
    });
    assert.equal(resPre.ok, false);
    assert.equal(resPre.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(resPre.code, 'WRONG_SCHOOL_YEAR_DELETE');
    assert.equal(mock.writeLog.length, 0);

    // Case 2: Metadata omitted, caller supplies historical grade_id 500 -> pre-write ownership lookup rejects BEFORE issuing any delete
    const resDb = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 500, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(resDb.ok, false);
    assert.equal(resDb.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(resDb.code, 'WRONG_SCHOOL_YEAR_DELETE');
    assert.equal(mock.writeLog.length, 0, 'Wrong-S.Y. grade_id must be rejected before issuing delete');
    assert.ok(mock.db.grades.some(g => g.grade_id === 500), 'Historical grade 500 must NOT be deleted');
  });

  await testAsync('G10: Invalid or stale assignment scope blocks saving', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope: advScope, roster: diaRoster } = await (async () => {
      const s = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.adviserAraneta, currentSy: fx.sy2026 });
      const rScope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.teacherDiamond, currentSy: fx.sy2026 });
      const r = await fetchScopedStudents({ supabase: mock, profile: fx.teacherDiamond, currentSy: fx.sy2026, assignmentScope: rScope, returnResult: true });
      mock.resetLogs();
      return { scope: s, roster: r };
    })();

    const fakeScope = { ok: true, isElevated: true, authorizedSections: [], authorizedSectionIds: [], authorizedSectionIdSet: new Set(), authorizedSectionKeySet: new Set(), advisorySections: [], advisorySectionIds: new Set(), advisorySectionKeys: new Set(), taughtAssignments: [], sectionById: new Map() };

    for (const badScope of [null, undefined, {}, fakeScope, advScope]) {
      const res = await saveTeacherGrades({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: fx.sy2026,
        assignmentScope: badScope,
        rosterContext: diaRoster.rosterContext,
        subject: 'Mathematics',
        quarter: '1Q',
        quarterRecord: fx.openQ1_2026,
        entries: [{ student_record_id: 1, written_works: 90 }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
      assert.equal(res.code, 'INVALID_AUTHORIZATION_SCOPE');
    }
    assert.equal(mock.writeLog.length, 0);
  });

  await testAsync('G11: Mixed authorized and unauthorized grade rows are rejected before any mutation', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, ...FULL_CLEAR_FIELDS }, // valid delete
        { student_record_id: 2, written_works: 93 }, // valid insert
        { student_record_id: 4, written_works: 99 }, // unauthorized student (8-Ruby)
      ],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'UNAUTHORIZED_STUDENT');
    assert.equal(mock.writeLog.length, 0, 'Mixed batch must fail before any delete or upsert');
    assert.ok(mock.db.grades.some(g => g.grade_id === 501), 'Grade 501 must not have been deleted');
  });

  await testAsync('G12: Unexpected returned row identities or counts produce a controlled failure', async () => {
    const fx = buildWriteFixture();
    // Remove existing 501 so Case A tests 2 new inserts cleanly
    const fxNo501 = buildWriteFixture();
    fxNo501.tables.grades = fxNo501.tables.grades.filter(g => g.grade_id !== 501);

    // Case A: Insert returns fewer rows than submitted (1 instead of 2)
    const mockShort = createWriteMockSupabase(fxNo501.tables, {
      onInsert: async () => ({
        data: [{ grade_id: 9001, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', school_year_id: 'sy-2026', school_year: '2026-2027' }],
        error: null,
      }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mockShort, fxNo501.teacherDiamond, fxNo501.sy2026);
    const resShort = await saveTeacherGrades({
      supabase: mockShort,
      profile: fxNo501.teacherDiamond,
      currentSy: fxNo501.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fxNo501.openQ1_2026,
      entries: [
        { student_record_id: 1, written_works: 91 },
        { student_record_id: 2, written_works: 92 },
      ],
    });
    assert.equal(resShort.ok, false);
    assert.equal(resShort.code, 'UNEXPECTED_SAVE_RESULT');
    assert.equal(resShort.needsReload, true);

    // Case B: Insert returns unexpected student identity (student 4 instead of student 2)
    const mockWrongId = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({
        data: [{ grade_id: 999, student_record_id: 4, subject: 'Mathematics', quarter: '1Q', school_year_id: 'sy-2026', school_year: '2026-2027' }],
        error: null,
      }),
    });
    const resWrong = await saveTeacherGrades({
      supabase: mockWrongId,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 91 }],
    });
    assert.equal(resWrong.ok, false);
    assert.equal(resWrong.code, 'UNEXPECTED_RETURNED_ROW');
    assert.equal(resWrong.needsReload, true);

    // Case C: Delete returns 2 rows instead of 1
    const mockExtraDel = createWriteMockSupabase(fx.tables, {
      onDelete: async () => ({
        data: [
          { grade_id: 501, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', school_year_id: 'sy-2026', school_year: '2026-2027' },
          { grade_id: 509, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', school_year_id: 'sy-2026', school_year: '2026-2027' },
        ],
        error: null,
      }),
    });
    const resExtraDel = await saveTeacherGrades({
      supabase: mockExtraDel,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(resExtraDel.ok, false);
    assert.equal(resExtraDel.code, 'UNEXPECTED_AFFECTED_COUNT');
    assert.equal(resExtraDel.needsReload, true);
  });

  await testAsync('G13: Missing or closed grading quarter blocks saving', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const cases = [
      { quarter: '', quarterRecord: fx.openQ1_2026, gradingLocked: false, expected: 'INVALID_QUARTER' },
      { quarter: '5Q', quarterRecord: fx.openQ1_2026, gradingLocked: false, expected: 'INVALID_QUARTER' },
      { quarter: '1Q', quarterRecord: null, gradingLocked: false, expected: 'MISSING_QUARTER_RECORD' },
      { quarter: '2Q', quarterRecord: fx.closedQ2_2026, gradingLocked: false, expected: 'QUARTER_CLOSED' },
      { quarter: '1Q', quarterRecord: fx.openQ1_2025, gradingLocked: false, expected: 'QUARTER_SCHOOL_YEAR_MISMATCH' },
      { quarter: '1Q', quarterRecord: fx.openQ1_2026, gradingLocked: true, expected: 'QUARTER_LOCKED' },
    ];
    for (const c of cases) {
      const res = await saveTeacherGrades({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: fx.sy2026,
        assignmentScope: scope,
        rosterContext: roster.rosterContext,
        subject: 'Mathematics',
        quarter: c.quarter,
        quarterRecord: c.quarterRecord,
        gradingLocked: c.gradingLocked,
        entries: [{ student_record_id: 1, written_works: 90 }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, c.expected);
    }
    assert.equal(mock.writeLog.length, 0);
  });

  await testAsync('G14: Grade payload retains correct school-year identity', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Science',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 88, performance_tasks: 90, quarterly_assessment: 87, quarter_grade: 92 }],
    });
    assert.equal(res.ok, true);
    const sentRow = mock.writeLog[0].payload[0];
    assert.equal(sentRow.school_year_id, 'sy-2026');
    assert.equal(sentRow.school_year, '2026-2027');
    assert.equal(sentRow.subject, 'Science');
    assert.equal(sentRow.quarter, '1Q');
  });

  await testAsync('G15: Grade deletion requires the intended subject and quarter', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Prevalidation rejects explicit mismatched subject or quarter metadata
    const resSubjMeta = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 502, existingRowSubject: 'Science', existingRowQuarter: '1Q', ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(resSubjMeta.ok, false);
    assert.equal(resSubjMeta.code, 'WRONG_SUBJECT_DELETE');
    assert.equal(mock.writeLog.length, 0);

    const resQMeta = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 503, existingRowSubject: 'Mathematics', existingRowQuarter: '2Q', ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(resQMeta.ok, false);
    assert.equal(resQMeta.code, 'WRONG_QUARTER_DELETE');
    assert.equal(mock.writeLog.length, 0);

    // Even if metadata is omitted, pre-write ownership lookup verifies DB row subject & quarter -> rejects before any delete
    const resDbSubj = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 502, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(resDbSubj.ok, false);
    assert.equal(resDbSubj.code, 'GRADE_ID_SUBJECT_OR_QUARTER_MISMATCH');
    assert.equal(mock.writeLog.length, 0);
    assert.ok(mock.db.grades.some(g => g.grade_id === 502), 'Science grade 502 must survive');

    const resDbQ = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 503, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(resDbQ.ok, false);
    assert.equal(resDbQ.code, 'GRADE_ID_SUBJECT_OR_QUARTER_MISMATCH');
    assert.equal(mock.writeLog.length, 0);
    assert.ok(mock.db.grades.some(g => g.grade_id === 503), '2Q grade 503 must survive');
  });

  // ── BATCH T2.1.1 — GRADE CONFLICT CORRECTION (G16–G30) ───

  await testAsync('G16: Matching school-year text with conflicting non-null historical school_year_id never overwrites historical row', async () => {
    const fx = buildWriteFixture();
    // Exact independent-review reproduction fixture:
    // grade_id 500 has historical school_year_id='sy-2025' but colliding text school_year='2026-2027'
    const originalHistoricalRow = {
      grade_id: 500,
      student_record_id: 1,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2025',
      school_year: '2026-2027',
      written_works: 81,
      performance_tasks: 82,
      quarterly_assessment: 80,
      quarter_grade: 88,
      remarks: 'Historical record with contradictory text label',
    };
    fx.tables.grades = [deepClone(originalHistoricalRow)];
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, quarter_grade: 95 }],
    });

    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');
    assert.equal(res.needsReload, true);
    assert.equal(mock.writeLog.length, 0, 'Zero write mutations may execute against contradictory historical row');

    // Verify EVERY field of original DB record remains byte-for-byte unchanged
    const afterRow = mock.db.grades.find(g => g.grade_id === 500);
    assert.deepEqual(afterRow, originalHistoricalRow);
    assert.equal(mock.db.grades.length, 1);
  });

  await testAsync('G17: Matching school_year_id with contradictory school_year text fails safely without auto-normalizing', async () => {
    const fx = buildWriteFixture();
    const contradictoryActiveRow = {
      grade_id: 510,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2026',
      school_year: '2025-2026', // Contradicts sy-2026 ('2026-2027')
      written_works: 79,
      performance_tasks: 80,
      quarterly_assessment: 78,
      quarter_grade: 86,
      remarks: 'Contradictory label',
    };
    fx.tables.grades.push(deepClone(contradictoryActiveRow));
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, grade_id: 510, quarter_grade: 92 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');
    assert.equal(mock.writeLog.length, 0, 'Must never auto-normalize contradictory row');
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 510), contradictoryActiveRow);
  });

  await testAsync('G18: New grade insert encountering a unique constraint conflict does not overwrite an existing grade', async () => {
    const fx = buildWriteFixture();
    const original501 = deepClone(fx.tables.grades.find(g => g.grade_id === 501));
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Case A: Client omits grade_id for Student 1 even though active-S.Y. grade 501 already exists in DB
    const resSeen = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, written_works: 70, quarter_grade: 75 }],
    });
    assert.equal(resSeen.ok, false);
    assert.equal(resSeen.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(resSeen.code, 'EXISTING_GRADE_CONFLICT');
    assert.equal(resSeen.needsReload, true);
    assert.equal(mock.writeLog.length, 0);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 501), original501);

    // Case B: Direct DB 23505 unique conflict on insert for Student 2 does NOT retry as update/upsert
    const mockDup = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({
        data: null,
        error: { code: '23505', message: 'duplicate key value violates unique constraint "grades_student_subject_quarter_sy_unique"' },
      }),
    });
    const resDup = await saveTeacherGrades({
      supabase: mockDup,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 88 }],
    });
    assert.equal(resDup.ok, false);
    assert.equal(resDup.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(resDup.code, 'CONCURRENT_CONFLICT');
    assert.equal(resDup.needsReload, true);
    assert.equal(mockDup.writeLog.length, 1, 'Unique violation must NOT trigger fallback update or upsert');
    assert.equal(mockDup.writeLog[0].op, 'insert');
  });

  await testAsync('G19: Existing grade update preserves immutable academic identity fields', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95, quarter_grade: 96 }],
    });
    assert.equal(res.ok, true);
    assert.equal(res.updatedCount, 1);
    assert.equal(mock.writeLog.length, 1);
    assert.equal(mock.writeLog[0].op, 'update');

    const patchKeys = Object.keys(mock.writeLog[0].payload);
    for (const immutableField of ['grade_id', 'student_record_id', 'subject', 'quarter', 'school_year_id', 'school_year']) {
      assert.equal(patchKeys.includes(immutableField), false, `UPDATE payload must never rewrite immutable field ${immutableField}`);
    }
    const updatedRow = mock.db.grades.find(g => g.grade_id === 501);
    assert.equal(updatedRow.grade_id, 501);
    assert.equal(updatedRow.student_record_id, 1);
    assert.equal(updatedRow.subject, 'Mathematics');
    assert.equal(updatedRow.quarter, '1Q');
    assert.equal(updatedRow.school_year_id, 'sy-2026');
    assert.equal(updatedRow.school_year, '2026-2027');
    assert.equal(updatedRow.written_works, 95);
    assert.equal(updatedRow.quarter_grade, 96);
  });

  await testAsync('G20: Existing grade identifier belonging to another student is rejected', async () => {
    const fx = buildWriteFixture();
    const stu2Row = {
      grade_id: 520,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2026',
      school_year: '2026-2027',
      written_works: 84,
      performance_tasks: 85,
      quarterly_assessment: 83,
      quarter_grade: 89,
      remarks: 'Student 2 grade',
    };
    fx.tables.grades.push(deepClone(stu2Row));
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Attempt to save Student 1 using Student 2's grade_id 520
    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 520, written_works: 99 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'GRADE_ID_STUDENT_MISMATCH');
    assert.equal(mock.writeLog.length, 0);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 520), stu2Row);
  });

  await testAsync('G21: Existing grade identifier belonging to another subject or quarter is rejected', async () => {
    const fx = buildWriteFixture();
    const original502 = deepClone(fx.tables.grades.find(g => g.grade_id === 502));
    const original503 = deepClone(fx.tables.grades.find(g => g.grade_id === 503));
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Wrong subject: grade_id 502 is Science 1Q, attempting update under Mathematics 1Q
    const resSubj = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 502, written_works: 99 }],
    });
    assert.equal(resSubj.ok, false);
    assert.equal(resSubj.code, 'GRADE_ID_SUBJECT_OR_QUARTER_MISMATCH');

    // Wrong quarter: grade_id 503 is Mathematics 2Q, attempting update under Mathematics 1Q
    const resQuarter = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 503, written_works: 99 }],
    });
    assert.equal(resQuarter.ok, false);
    assert.equal(resQuarter.code, 'GRADE_ID_SUBJECT_OR_QUARTER_MISMATCH');
    assert.equal(mock.writeLog.length, 0);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 502), original502);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 503), original503);
  });

  await testAsync('G22: Concurrent insertion resulting in a duplicate-key error does not trigger an automatic overwrite', async () => {
    const fx = buildWriteFixture();
    const concurrentRow = {
      grade_id: 8888,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2026',
      school_year: '2026-2027',
      written_works: 85,
      performance_tasks: 85,
      quarterly_assessment: 85,
      quarter_grade: 90,
      remarks: 'Inserted concurrently by another session',
    };
    let raceInjected = false;
    const mock = createWriteMockSupabase(fx.tables, {
      onInsert: async (entry, dbRef) => {
        if (!raceInjected && entry.table === 'grades') {
          raceInjected = true;
          // Another session inserts the row right before our INSERT executes -> mock enforces 23505
          dbRef.grades.push(deepClone(concurrentRow));
        }
        return undefined; // fall through to mock's real unique constraint enforcement
      },
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 99, quarter_grade: 99 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'CONCURRENT_CONFLICT');
    assert.equal(res.needsReload, true);
    assert.equal(mock.writeLog.length, 1, 'Must never convert failed concurrent insert into an automatic overwrite');
    assert.equal(mock.writeLog[0].op, 'insert');
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 8888), concurrentRow);
  });

  await testAsync('G23: Unexpected zero-row UPDATE cannot report success', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables, {
      onUpdate: async () => ({ data: [], error: null }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'UPDATE_ZERO_ROWS');
    assert.equal(res.needsReload, true);
    assert.equal(res.updatedCount, 0);
  });

  await testAsync('G24: Existing assessment values are preserved when fields are omitted unintentionally or loading failed', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Case A: Partial update omits written_works, performance_tasks, quarterly_assessment, remarks -> preserves all of them!
    const resPartial = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, quarter_grade: 96 }],
    });
    assert.equal(resPartial.ok, true);
    assert.deepEqual(mock.writeLog[0].payload, { quarter_grade: 96 });
    const rowAfterA = mock.db.grades.find(g => g.grade_id === 501);
    assert.equal(rowAfterA.written_works, 90);
    assert.equal(rowAfterA.performance_tasks, 92);
    assert.equal(rowAfterA.quarterly_assessment, 88);
    assert.equal(rowAfterA.quarter_grade, 96);
    assert.equal(rowAfterA.remarks, 'Good');

    // Case B: Explicitly clearing ONLY written_works while omitting performance_tasks updates written_works=null without deleting or wiping performance_tasks
    mock.resetLogs();
    const resSingleClear = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: '' }],
    });
    assert.equal(resSingleClear.ok, true);
    assert.equal(mock.writeLog[0].op, 'update');
    assert.deepEqual(mock.writeLog[0].payload, { written_works: null });
    const rowAfterB = mock.db.grades.find(g => g.grade_id === 501);
    assert.equal(rowAfterB.written_works, null);
    assert.equal(rowAfterB.performance_tasks, 92);
    assert.equal(rowAfterB.remarks, 'Good');

    // Case C: Failed/incomplete gradesLoadState blocks saving completely
    mock.resetLogs();
    const resBadLoad = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      gradesLoadState: { status: 'error' },
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95 }],
    });
    assert.equal(resBadLoad.ok, false);
    assert.equal(resBadLoad.code, 'GRADES_LOAD_UNVERIFIED');
    assert.equal(mock.queryLog.length, 0);
  });

  await testAsync('G25: Explicit intentional grade clearing continues to delete verified grade records', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        {
          student_record_id: 1,
          grade_id: 501,
          existingRowSchoolYearId: 'sy-2026',
          existingRowSchoolYear: '2026-2027',
          ...FULL_CLEAR_FIELDS,
        },
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, MUTATION_OUTCOMES.SUCCESS);
    assert.deepEqual(res.deletedIds, [501]);
    assert.equal(mock.db.grades.some(g => g.grade_id === 501), false, 'Cleared active grade 501 must be removed');
    assert.equal(mock.db.grades.some(g => g.grade_id === 500), true, 'Historical grade 500 must remain untouched');
    assert.ok(mock.writeLog[0].filters.some(f => f.col === 'school_year_id' && f.val === 'sy-2026'));
    assert.ok(mock.writeLog[0].filters.some(f => f.col === 'school_year' && f.val === '2026-2027'));
  });

  await testAsync('G26: Conflicting school-year records cannot be deleted', async () => {
    const fx = buildWriteFixture();
    const conflictHist = {
      grade_id: 550,
      student_record_id: 1,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2025',
      school_year: '2026-2027',
      written_works: 81,
      quarter_grade: 88,
    };
    const conflictLabel = {
      grade_id: 551,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2026',
      school_year: '2025-2026',
      written_works: 82,
      quarter_grade: 89,
    };
    fx.tables.grades = [deepClone(conflictHist), deepClone(conflictLabel)];
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const r1 = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 550, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(r1.ok, false);
    assert.equal(r1.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');

    const r2 = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, grade_id: 551, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');
    assert.equal(mock.writeLog.length, 0);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 550), conflictHist);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 551), conflictLabel);
  });

  await testAsync('G27: Known contradictory academic records are detected before dependent batch mutations whenever observable', async () => {
    const fx = buildWriteFixture();
    // Student 1 has valid active row 501 (to be deleted), Student 2 has contradictory historical row 560
    const conflictStu2 = {
      grade_id: 560,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2025',
      school_year: '2026-2027',
      written_works: 80,
      quarter_grade: 87,
      remarks: 'Conflicting row',
    };
    fx.tables.grades.push(deepClone(conflictStu2));
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, ...FULL_CLEAR_FIELDS }, // valid delete placed first
        { student_record_id: 2, written_works: 93, quarter_grade: 95 }, // hits contradictory row 560
      ],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');
    assert.equal(mock.writeLog.length, 0, 'Contradictory row in batch must abort BEFORE deleting Student 1 grade 501');
    assert.ok(mock.db.grades.some(g => g.grade_id === 501), 'Grade 501 must NOT be deleted');
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 560), conflictStu2);
  });

  await testAsync('G28: Normal authorized teacher can create, update, and intentionally remove an eligible grade', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // 1. Create (INSERT)
    const created = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 88, performance_tasks: 90, quarterly_assessment: 87, quarter_grade: 92, remarks: 'Created' }],
    });
    assert.equal(created.ok, true);
    assert.equal(created.insertedCount, 1);
    const newId = created.savedRows[0].grade_id;
    assert.ok(newId != null);

    // 2. Update (targeted UPDATE)
    const updated = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, grade_id: newId, written_works: 94, quarter_grade: 95, remarks: 'Updated' }],
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.updatedCount, 1);
    const rowMid = mock.db.grades.find(g => g.grade_id === newId);
    assert.equal(rowMid.written_works, 94);
    assert.equal(rowMid.performance_tasks, 90, 'Omitted performance_tasks preserved across update');
    assert.equal(rowMid.remarks, 'Updated');

    // 3. Remove (intentional full clear DELETE)
    const removed = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, grade_id: newId, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(removed.ok, true);
    assert.deepEqual(removed.deletedIds, [newId]);
    assert.equal(mock.db.grades.some(g => g.grade_id === newId), false);
  });

  await testAsync('G29: Database permission failures never trigger weaker mutation targeting', async () => {
    const fx = buildWriteFixture();
    const permErr = { data: null, error: { code: '42501', message: 'new row violates row-level security policy for table "grades"' } };
    const mockPerm = createWriteMockSupabase(fx.tables, {
      onDelete: async () => permErr,
      onUpdate: async () => permErr,
      onInsert: async () => permErr,
    });
    const { scope, roster } = await resolveScopeAndRoster(mockPerm, fx.teacherDiamond, fx.sy2026);

    // Update permission error
    const rUpd = await saveTeacherGrades({
      supabase: mockPerm,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95 }],
    });
    assert.equal(rUpd.ok, false);
    assert.equal(rUpd.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(rUpd.message, 'You are not authorized to edit these records.');
    assert.equal(mockPerm.writeLog.length, 1, 'Must never retry update with weaker targeting on 42501');

    // Insert permission error
    mockPerm.resetLogs();
    const rIns = await saveTeacherGrades({
      supabase: mockPerm,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 95 }],
    });
    assert.equal(rIns.ok, false);
    assert.equal(rIns.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(rIns.message, 'You are not authorized to edit these records.');
    assert.equal(mockPerm.writeLog.length, 1, 'Must never retry insert with weaker targeting on 42501');

    // Delete permission error
    mockPerm.resetLogs();
    const rDel = await saveTeacherGrades({
      supabase: mockPerm,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, ...FULL_CLEAR_FIELDS }],
    });
    assert.equal(rDel.ok, false);
    assert.equal(rDel.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(mockPerm.writeLog.length, 1, 'Must never retry delete with weaker targeting on 42501');
  });

  await testAsync('G30: Partial multi-request completion remains visible and does not trigger blind retries', async () => {
    const fx = buildWriteFixture();
    // Update on Student 1 (501) succeeds, followed by Insert on Student 2 failing with statement timeout
    const mockPartial = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({ data: null, error: { code: '57014', message: 'statement timeout' } }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mockPartial, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mockPartial,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 97 }, // succeeds via UPDATE
        { student_record_id: 2, written_works: 91 },                // fails via INSERT
      ],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.PARTIAL);
    assert.equal(res.updatedCount, 1);
    assert.equal(res.insertedCount, 0);
    assert.equal(res.savedRows.length, 1);
    assert.equal(res.savedRows[0].grade_id, 501);
    assert.equal(res.needsReload, true);
    assert.equal(mockPartial.writeLog.length, 2, 'Exactly 1 update + 1 failed insert, zero blind retries');
  });

  // ── ATTENDANCE WRITE INTEGRITY (A01–A15) ──────────────────

  await testAsync('A01: Missing school-year identity blocks attendance save', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    for (const badSy of [null, {}, { year_label: '2026-2027', is_active: true }, { id: 'sy-2026', is_active: true }]) {
      const res = await saveTeacherAttendance({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: badSy,
        assignmentScope: scope,
        rosterContext: roster.rosterContext,
        date: '2026-08-10',
        attendanceLoadState: { status: 'loaded' },
        records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    }
    assert.equal(mock.queryLog.length, 0);
  });

  await testAsync('A02: Historical school year blocks attendance save', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.coverageTeacher, fx.sy2025, true);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2025-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 3, status: 'Present', source: 'explicit' }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'HISTORICAL_SCHOOL_YEAR');
    assert.equal(res.message, 'This school year is read-only.');
    assert.equal(mock.queryLog.length, 0);
  });

  await testAsync('A03: Unauthorized student cannot receive attendance', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [
        { student_record_id: 1, status: 'Present', source: 'explicit' },
        { student_record_id: 4, status: 'Absent', source: 'explicit' }, // 8-Ruby student
      ],
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'UNAUTHORIZED_STUDENT');
    assert.equal(mock.queryLog.length, 0);
  });

  await testAsync('A04: Attendance outside verified year boundaries is rejected', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    for (const badDate of ['2026-05-31', '2027-04-01', '2025-08-10']) {
      const res = await saveTeacherAttendance({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: fx.sy2026,
        assignmentScope: scope,
        rosterContext: roster.rosterContext,
        date: badDate,
        attendanceLoadState: { status: 'loaded' },
        records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, 'DATE_OUT_OF_SCHOOL_YEAR_RANGE');
    }

    // Ambiguous/inverted boundaries must also fail closed
    const badBoundSy = { ...fx.sy2026, start_date: '2027-06-01', end_date: '2026-03-31' };
    const resAmbig = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: badBoundSy,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
    });
    assert.equal(resAmbig.ok, false);
    assert.equal(resAmbig.code, 'AMBIGUOUS_SCHOOL_YEAR_DATES');
    assert.equal(mock.queryLog.length, 0);
  });

  await testAsync('A05: Attendance save never strips school-year identity', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [
        { student_record_id: 1, status: 'Late', source: 'explicit' },    // updates existing 701
        { student_record_id: 2, status: 'Present', source: 'explicit' }, // inserts new
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(mock.writeLog.length, 2);
    const updCall = mock.writeLog.find(w => w.op === 'update');
    const insCall = mock.writeLog.find(w => w.op === 'insert');
    assert.equal(updCall.payload.school_year_id, 'sy-2026');
    assert.equal(updCall.payload.school_year, '2026-2027');
    assert.equal(insCall.payload[0].school_year_id, 'sy-2026');
    assert.equal(insCall.payload[0].school_year, '2026-2027');
    assert.equal(mock.writeLog.some(w => w.op === 'upsert'), false, 'Must not use unsafe non-S.Y. upsert');
  });

  await testAsync('A06: Existing attendance belonging to another school year cannot be updated', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Date 2026-06-05 is inside sy-2026 range, but row 702 belongs to sy-2025!
    const resCross = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-06-05',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
    });
    assert.equal(resCross.ok, false);
    assert.equal(resCross.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(resCross.code, 'CROSS_SCHOOL_YEAR_CONFLICT');
    assert.equal(mock.writeLog.length, 0, 'Must issue zero writes on cross-S.Y. attendance conflict');
    assert.equal(mock.db.attendance.find(a => a.attendance_id === 702).status, 'Absent', 'sy-2025 record must remain intact');

    // Also test unattributed legacy row (703, missing both school_year_id and school_year)
    const resUnattr = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-06-06',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 2, status: 'Present', source: 'explicit' }],
    });
    assert.equal(resUnattr.ok, false);
    assert.equal(resUnattr.code, 'UNATTRIBUTED_EXISTING_RECORD');
    assert.equal(mock.writeLog.length, 0);
  });

  await testAsync('A07: Missing database column fails safely', async () => {
    const fx = buildWriteFixture();
    const mockSetup = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mockSetup, fx.teacherDiamond, fx.sy2026);

    const mockMissingCol = createWriteMockSupabase(fx.tables, {
      missingColumns: { attendance: ['school_year_id'] },
    });
    const res = await saveTeacherAttendance({
      supabase: mockMissingCol,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-12',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'SCHEMA_INCOMPATIBLE');
    assert.equal(res.message, 'The database does not support safe school-year saving.');
    assert.equal(mockMissingCol.writeLog.length, 0, 'Missing S.Y. column must abort before any write');
  });

  await testAsync('A08: Incomplete or failed attendance loading does not mark students Present', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    for (const badLoadState of [null, { status: 'idle' }, { status: 'loading' }, { status: 'error' }]) {
      const res = await saveTeacherAttendance({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: fx.sy2026,
        assignmentScope: scope,
        rosterContext: roster.rosterContext,
        date: '2026-08-10',
        attendanceLoadState: badLoadState,
        records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, 'ATTENDANCE_LOAD_UNVERIFIED');
      assert.equal(res.message, 'Attendance data could not be verified.');
    }

    // Passing unmarked or empty status must also be rejected rather than defaulted to Present
    const resUnmarked = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-12',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: '', source: 'unmarked' }],
    });
    assert.equal(resUnmarked.ok, false);
    assert.equal(resUnmarked.code, 'UNMARKED_ATTENDANCE');
    assert.equal(mock.queryLog.length, 0);

    // Static check on TeacherAttendancePage.jsx: never auto-fills missing loaded rows with 'Present'
    const attPageCode = fs.readFileSync(
      path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'),
      'utf8'
    );
    assert.equal(attPageCode.includes("if (!map[id]) map[id] = 'Present'"), false, 'Must not auto-mark missing attendance as Present');
    assert.equal(attPageCode.includes("attendance[s.student_record_id] ?? 'Present'"), false, 'Must not default missing status to Present');
  });

  await testAsync('A09: Zero-row attendance update reports failure', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables, {
      onUpdate: async () => ({ data: [], error: null }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Absent', source: 'explicit' }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'UPDATE_ZERO_ROWS');
    assert.equal(res.needsReload, true);
  });

  await testAsync('A10: Valid authorized attendance is saved correctly (targeted update + safe insert)', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [
        { student_record_id: 1, status: 'Excused', source: 'explicit' }, // updates existing 701
        { student_record_id: 2, status: 'Absent', source: 'explicit' },  // inserts new
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, MUTATION_OUTCOMES.SUCCESS);
    assert.equal(res.updatedCount, 1);
    assert.equal(res.insertedCount, 1);
    assert.equal(res.savedRecords.length, 2);

    const row1 = mock.db.attendance.find(a => a.attendance_id === 701);
    const row2 = mock.db.attendance.find(a => a.student_record_id === 2 && a.date === '2026-08-10');
    assert.equal(row1.status, 'Excused');
    assert.equal(row1.school_year_id, 'sy-2026');
    assert.ok(row2);
    assert.equal(row2.status, 'Absent');
    assert.equal(row2.school_year_id, 'sy-2026');
    assert.equal(row2.school_year, '2026-2027');
  });

  await testAsync('A11: Unexpected affected-row count reports failure', async () => {
    const fx = buildWriteFixture();
    // Case A: Update returns 2 rows instead of 1
    const mockTwoUpd = createWriteMockSupabase(fx.tables, {
      onUpdate: async () => ({
        data: [
          { attendance_id: 701, student_record_id: 1, date: '2026-08-10', status: 'Late', school_year_id: 'sy-2026', school_year: '2026-2027' },
          { attendance_id: 799, student_record_id: 1, date: '2026-08-10', status: 'Late', school_year_id: 'sy-2026', school_year: '2026-2027' },
        ],
        error: null,
      }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mockTwoUpd, fx.teacherDiamond, fx.sy2026);
    const resUpd = await saveTeacherAttendance({
      supabase: mockTwoUpd,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Late', source: 'explicit' }],
    });
    assert.equal(resUpd.ok, false);
    assert.equal(resUpd.code, 'UNEXPECTED_AFFECTED_COUNT');
    assert.equal(resUpd.needsReload, true);

    // Case B: Insert returns 1 row when 2 were submitted
    const mockShortIns = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({
        data: [{ attendance_id: 8010, student_record_id: 1, date: '2026-08-15', status: 'Present', school_year_id: 'sy-2026', school_year: '2026-2027' }],
        error: null,
      }),
    });
    const resIns = await saveTeacherAttendance({
      supabase: mockShortIns,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-15',
      attendanceLoadState: { status: 'loaded' },
      records: [
        { student_record_id: 1, status: 'Present', source: 'explicit' },
        { student_record_id: 2, status: 'Present', source: 'explicit' },
      ],
    });
    assert.equal(resIns.ok, false);
    assert.equal(resIns.code, 'UNEXPECTED_SAVE_RESULT');
    assert.equal(resIns.needsReload, true);
  });

  await testAsync('A12: Invalid date input is rejected', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    for (const badDate of ['', null, undefined, 'not-a-date', '2026-02-30', '2026-13-01', '2026-8-10']) {
      const res = await saveTeacherAttendance({
        supabase: mock,
        profile: fx.teacherDiamond,
        currentSy: fx.sy2026,
        assignmentScope: scope,
        rosterContext: roster.rosterContext,
        date: badDate,
        attendanceLoadState: { status: 'loaded' },
        records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, 'INVALID_DATE');
    }
    assert.equal(mock.queryLog.length, 0);
  });

  await testAsync('A13: Duplicate attendance rows do not produce ambiguous updates', async () => {
    const fx = buildWriteFixture();
    fx.tables.attendance.push({
      attendance_id: 799,
      student_record_id: 1,
      date: '2026-08-10',
      status: 'Late',
      school_year_id: 'sy-2026',
      school_year: '2026-2027',
    });
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'DUPLICATE_ATTENDANCE_ROWS');
    assert.equal(mock.writeLog.length, 0, 'Duplicate rows must abort before any update or insert');
  });

  await testAsync('A14: Schema incompatibility never triggers a broader mutation retry', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({
        data: null,
        error: { code: 'PGRST204', message: "Could not find the 'school_year_id' column of 'attendance' in the schema cache" },
      }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-20',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.code, 'SCHEMA_INCOMPATIBLE');
    assert.equal(res.message, 'The database does not support safe school-year saving.');
    assert.equal(mock.writeLog.length, 1, 'Must never retry without school_year_id/school_year after schema error');
    assert.equal(mock.writeLog[0].payload[0].school_year_id, 'sy-2026');
  });

  await testAsync('A15: Historical adviser access remains read-only', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.adviserAraneta, fx.sy2025, true);

    const resAtt = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2025-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 3, status: 'Present', source: 'explicit' }],
    });
    assert.equal(resAtt.ok, false);
    assert.equal(resAtt.code, 'HISTORICAL_SCHOOL_YEAR');

    const resGrade = await saveTeacherGrades({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'English',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2025,
      entries: [{ student_record_id: 3, written_works: 90 }],
    });
    assert.equal(resGrade.ok, false);
    assert.equal(resGrade.code, 'HISTORICAL_SCHOOL_YEAR');
    assert.equal(mock.queryLog.length, 0);
  });

  // ── CONCURRENCY & ASYNC SAFETY (C01–C08) ──────────────────

  await testAsync('C01: Two rapid submissions cannot start duplicate writes', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables, {
      onUpsert: async () => {
        await sleep(30);
        return undefined; // fall through to normal in-memory upsert
      },
      onInsert: async () => {
        await sleep(30);
        return undefined;
      },
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    // Grades double-click
    const gradeGuard = createMutationSubmissionGuard();
    const gradeCtx = buildGradeMutationContextKey({
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      subject: 'Mathematics',
      quarter: '1Q',
    });
    const p1 = saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 90 }],
      submissionGuard: gradeGuard,
      getContextKey: () => gradeCtx,
    });
    const p2 = saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 90 }],
      submissionGuard: gradeGuard,
      getContextKey: () => gradeCtx,
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'DUPLICATE_SUBMISSION');
    assert.equal(mock.writeLog.length, 1, 'Second rapid grade click must issue zero DB writes');

    // Attendance double-click
    mock.resetLogs();
    const attGuard = createMutationSubmissionGuard();
    const attCtx = buildAttendanceMutationContextKey({
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      date: '2026-08-22',
    });
    const a1 = saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-22',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      submissionGuard: attGuard,
      getContextKey: () => attCtx,
    });
    const a2 = saveTeacherAttendance({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-22',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      submissionGuard: attGuard,
      getContextKey: () => attCtx,
    });
    const [ar1, ar2] = await Promise.all([a1, a2]);
    assert.equal(ar1.ok, true);
    assert.equal(ar2.ok, false);
    assert.equal(ar2.code, 'DUPLICATE_SUBMISSION');
    assert.equal(mock.writeLog.length, 1, 'Second rapid attendance click must issue zero DB writes');
  });

  await testAsync('C02: School-year change during save invalidates stale UI completion', async () => {
    const fx = buildWriteFixture();
    let liveCtx = buildGradeMutationContextKey({
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      subject: 'Mathematics',
      quarter: '1Q',
    });
    const guard = createMutationSubmissionGuard();

    const mock = createWriteMockSupabase(fx.tables, {
      onInsert: async () => {
        // User switches selected school year mid-save!
        liveCtx = buildGradeMutationContextKey({
          profile: fx.teacherDiamond,
          currentSy: fx.sy2025,
          isHistoricalYear: true,
          subject: 'Mathematics',
          quarter: '1Q',
        });
        guard.invalidate();
        return undefined;
      },
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 89 }],
      submissionGuard: guard,
      getContextKey: () => liveCtx,
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.STALE_CONTEXT);
    assert.equal(res.staleContext, true);
    assert.equal(res.needsReload, true);
    assert.equal(res.message, 'The selected class has changed. Reload its records.');
  });

  await testAsync('C03: Teacher identity change prevents stale context from triggering dependent writes', async () => {
    const fx = buildWriteFixture();

    // Grade flow: delete runs first, teacher account switches during delete -> dependent upsert MUST NOT execute!
    let liveGradeCtx = buildGradeMutationContextKey({
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      subject: 'Mathematics',
      quarter: '1Q',
    });
    const gradeGuard = createMutationSubmissionGuard();
    const mockGrade = createWriteMockSupabase(fx.tables, {
      onDelete: async () => {
        liveGradeCtx = buildGradeMutationContextKey({
          profile: fx.adviserAraneta,
          currentSy: fx.sy2026,
          subject: 'English',
          quarter: '1Q',
        });
        gradeGuard.invalidate();
        return undefined; // let delete complete, then dependent upsert must be aborted
      },
    });
    const { scope, roster } = await resolveScopeAndRoster(mockGrade, fx.teacherDiamond, fx.sy2026);
    const gradeRes = await saveTeacherGrades({
      supabase: mockGrade,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, existingRowSchoolYearId: 'sy-2026', existingRowSchoolYear: '2026-2027', ...FULL_CLEAR_FIELDS },
        { student_record_id: 2, written_works: 94 },
      ],
      submissionGuard: gradeGuard,
      getContextKey: () => liveGradeCtx,
    });
    assert.equal(gradeRes.ok, false);
    assert.equal(gradeRes.staleContext, true);
    assert.equal(gradeRes.outcome, MUTATION_OUTCOMES.PARTIAL);
    assert.deepEqual(gradeRes.deletedIds, [501]);
    assert.equal(mockGrade.writeLog.length, 1, 'Insert must NOT execute after teacher identity changed');
    assert.equal(mockGrade.writeLog[0].op, 'delete');

    // Attendance flow: lookup runs first, teacher switches during lookup -> update & insert MUST NOT execute!
    let liveAttCtx = buildAttendanceMutationContextKey({
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      date: '2026-08-10',
    });
    const attGuard = createMutationSubmissionGuard();
    const mockAtt = createWriteMockSupabase(fx.tables, {
      onSelect: async (entry) => {
        if (entry.table === 'attendance') {
          liveAttCtx = buildAttendanceMutationContextKey({
            profile: fx.adviserAraneta,
            currentSy: fx.sy2026,
            date: '2026-08-10',
          });
          attGuard.invalidate();
        }
        return undefined;
      },
    });
    const attRes = await saveTeacherAttendance({
      supabase: mockAtt,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [
        { student_record_id: 1, status: 'Late', source: 'explicit' },
        { student_record_id: 2, status: 'Present', source: 'explicit' },
      ],
      submissionGuard: attGuard,
      getContextKey: () => liveAttCtx,
    });
    assert.equal(attRes.ok, false);
    assert.equal(attRes.staleContext, true);
    assert.equal(attRes.outcome, MUTATION_OUTCOMES.STALE_CONTEXT);
    assert.equal(mockAtt.writeLog.length, 0, 'Neither update nor insert may run after teacher changed during lookup');
  });

  await testAsync('C04: Delayed failed responses do not produce false success', async () => {
    const fx = buildWriteFixture();
    let liveCtx = buildGradeMutationContextKey({
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      subject: 'Mathematics',
      quarter: '1Q',
    });
    const guard = createMutationSubmissionGuard();

    const mock = createWriteMockSupabase(fx.tables, {
      onUpdate: async () => {
        await sleep(20);
        liveCtx = buildGradeMutationContextKey({
          profile: fx.teacherDiamond,
          currentSy: fx.sy2026,
          subject: 'Science',
          quarter: '1Q',
        });
        guard.invalidate();
        return { data: null, error: { code: '42501', message: 'permission denied for table grades' } };
      },
    });
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 90 }],
      submissionGuard: guard,
      getContextKey: () => liveCtx,
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(res.staleContext, true);
    assert.equal(res.savedRows.length, 0);
  });

  await testAsync('C05: Partial completion is reported separately from complete failure', async () => {
    const fx = buildWriteFixture();
    // 1. Grades: delete succeeds, subsequent insert fails -> PARTIAL (distinct from FAILED)
    const mockGradePartial = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({ data: null, error: { code: '57014', message: 'statement timeout' } }),
    });
    const { scope, roster } = await resolveScopeAndRoster(mockGradePartial, fx.teacherDiamond, fx.sy2026);
    const resGPartial = await saveTeacherGrades({
      supabase: mockGradePartial,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, existingRowSchoolYearId: 'sy-2026', existingRowSchoolYear: '2026-2027', ...FULL_CLEAR_FIELDS },
        { student_record_id: 2, written_works: 90 },
      ],
    });
    assert.equal(resGPartial.ok, false);
    assert.equal(resGPartial.outcome, MUTATION_OUTCOMES.PARTIAL);
    assert.deepEqual(resGPartial.deletedIds, [501]);
    assert.equal(resGPartial.needsReload, true);

    // 2. Attendance: existing update succeeds, subsequent new insert fails -> PARTIAL
    const mockAttPartial = createWriteMockSupabase(fx.tables, {
      onInsert: async () => ({ data: null, error: { code: '42501', message: 'permission denied' } }),
    });
    const resAPartial = await saveTeacherAttendance({
      supabase: mockAttPartial,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-10',
      attendanceLoadState: { status: 'loaded' },
      records: [
        { student_record_id: 1, status: 'Late', source: 'explicit' },    // updates 701 -> succeeds
        { student_record_id: 2, status: 'Present', source: 'explicit' }, // insert -> fails
      ],
    });
    assert.equal(resAPartial.ok, false);
    assert.equal(resAPartial.outcome, MUTATION_OUTCOMES.PARTIAL);
    assert.equal(resAPartial.updatedCount, 1);
    assert.equal(resAPartial.insertedCount, 0);
    assert.equal(resAPartial.savedRecords.length, 1);
    assert.equal(resAPartial.needsReload, true);
  });

  await testAsync('C06: Network uncertainty does not trigger blind retries', async () => {
    const fx = buildWriteFixture();
    const mockNet = createWriteMockSupabase(fx.tables, {
      onUpsert: async () => {
        throw new TypeError('Failed to fetch');
      },
      onInsert: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const { scope, roster } = await resolveScopeAndRoster(mockNet, fx.teacherDiamond, fx.sy2026);

    const resG = await saveTeacherGrades({
      supabase: mockNet,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 88 }],
    });
    assert.equal(resG.ok, false);
    assert.equal(resG.outcome, MUTATION_OUTCOMES.UNKNOWN);
    assert.equal(resG.code, 'NETWORK_UNCERTAIN');
    assert.equal(resG.needsReload, true);
    assert.equal(mockNet.writeLog.length, 1, 'Must never blindly retry grade write on network uncertainty');

    mockNet.resetLogs();
    const resA = await saveTeacherAttendance({
      supabase: mockNet,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-25',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 2, status: 'Present', source: 'explicit' }],
    });
    assert.equal(resA.ok, false);
    assert.equal(resA.outcome, MUTATION_OUTCOMES.UNKNOWN);
    assert.equal(resA.code, 'NETWORK_UNCERTAIN');
    assert.equal(resA.needsReload, true);
    assert.equal(mockNet.writeLog.length, 1, 'Must never blindly retry attendance write on network uncertainty');
  });

  await testAsync('C07: Existing T1.1 authorization & roster helpers interoperate cleanly with T2.1 write guards', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.adviserAraneta, fx.sy2026);

    // Adviser can edit taught subject (English) and record attendance for advised section (6-Araneta),
    // while still blocked from editing untaught subject (Science) or unrelated student (1).
    const okGrade = await saveTeacherGrades({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'English',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 3, written_works: 90, performance_tasks: 91, quarterly_assessment: 89, quarter_grade: 94 }],
    });
    assert.equal(okGrade.ok, true);

    const okAtt = await saveTeacherAttendance({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      date: '2026-08-18',
      attendanceLoadState: { status: 'loaded' },
      records: [{ student_record_id: 3, status: 'Present', source: 'explicit' }],
    });
    assert.equal(okAtt.ok, true);

    const blockedSubj = await saveTeacherGrades({
      supabase: mock,
      profile: fx.adviserAraneta,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Science',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 3, written_works: 90 }],
    });
    assert.equal(blockedSubj.ok, false);
    assert.equal(blockedSubj.code, 'UNAUTHORIZED_SUBJECT');

    // Static architecture guard: TeacherGradesPage and TeacherAttendancePage delegate mutations to teacherMutationGuards
    const tgCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'), 'utf8');
    const taCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'), 'utf8');
    assert.ok(tgCode.includes('saveTeacherGrades('), 'TeacherGradesPage must use saveTeacherGrades');
    assert.ok(!tgCode.includes("onConflict: 'student_record_id,subject,quarter'"), 'TeacherGradesPage must not contain non-S.Y. conflict fallback');
    assert.ok(!tgCode.includes('delete rest.school_year_id'), 'TeacherGradesPage must not strip school_year_id');
    assert.ok(taCode.includes('saveTeacherAttendance('), 'TeacherAttendancePage must use saveTeacherAttendance');
    assert.ok(!taCode.includes("onConflict: 'student_record_id,date'"), 'TeacherAttendancePage must not use unsafe non-S.Y. attendance upsert');
  });

  await testAsync('C08: No protected mutations occur when authorization information cannot be established', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    const staleRoster = buildAuthorizedRosterContext({
      profile: fx.adviserAraneta,
      currentSy: fx.sy2026,
      assignmentScope: await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.adviserAraneta, currentSy: fx.sy2026 }),
      students: [{ student_record_id: 3, section_id: 'sec-6-araneta-26', grade_level: 6, section_name: 'Araneta' }],
    });
    mock.resetLogs();

    const badAuthCases = [
      { profile: null, scope, rosterContext: roster.rosterContext },
      { profile: { first_name: 'No', last_name: 'Ids' }, scope, rosterContext: roster.rosterContext },
      { profile: fx.teacherDiamond, scope: { ok: false, error: 'Scope error' }, rosterContext: roster.rosterContext },
      { profile: fx.teacherDiamond, scope, rosterContext: null },
      { profile: fx.teacherDiamond, scope, rosterContext: staleRoster },
    ];

    for (const c of badAuthCases) {
      const rg = await saveTeacherGrades({
        supabase: mock,
        profile: c.profile,
        currentSy: fx.sy2026,
        assignmentScope: c.scope,
        rosterContext: c.rosterContext,
        subject: 'Mathematics',
        quarter: '1Q',
        quarterRecord: fx.openQ1_2026,
        entries: [{ student_record_id: 1, written_works: 90 }],
      });
      assert.equal(rg.ok, false);
      assert.equal(rg.outcome, MUTATION_OUTCOMES.BLOCKED);

      const ra = await saveTeacherAttendance({
        supabase: mock,
        profile: c.profile,
        currentSy: fx.sy2026,
        assignmentScope: c.scope,
        rosterContext: c.rosterContext,
        date: '2026-08-10',
        attendanceLoadState: { status: 'loaded' },
        records: [{ student_record_id: 1, status: 'Present', source: 'explicit' }],
      });
      assert.equal(ra.ok, false);
      assert.equal(ra.outcome, MUTATION_OUTCOMES.BLOCKED);
    }
    assert.equal(mock.queryLog.length, 0, 'Unestablished authorization must issue zero DB queries');
  });

  // ── HISTORICAL GRADE PRIVACY & MINIMUM-DATA VALIDATION (P01–P15) ──

  console.log('----------------------------------------------------');
  console.log('TEST SUITE 11B: Batch T2.2 — Historical Grade Privacy (P01–P15)');
  console.log('----------------------------------------------------');

  const PROTECTED_ASSESSMENT_COLS = new Set(GRADE_ASSESSMENT_FIELDS);

  function getGradeSelectQueries(mock) {
    return mock.queryLog.filter(q => q.table === 'grades' && q.op === 'select');
  }

  function hasAnyAssessmentColumnSelected(selectExpr) {
    const cols = parseSelectCols(selectExpr);
    if (!cols) return true; // '*' includes assessment columns
    return cols.some(c => PROTECTED_ASSESSMENT_COLS.has(c));
  }

  await testAsync('P01: Historical grade assessment values are absent from cross-year identity-only query results', async () => {
    const fx = buildWriteFixture();
    // Enrich historical 2025-2026 grade_id 500 with distinct synthetic assessment values + participation
    const histRow = fx.tables.grades.find(g => g.grade_id === 500);
    histRow.written_works = 71;
    histRow.performance_tasks = 72;
    histRow.quarterly_assessment = 73;
    histRow.participation = 74;
    histRow.quarter_grade = 75;
    histRow.remarks = 'SYNTH_HIST_2025_PRIVATE';

    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95, quarter_grade: 96 }],
    });
    assert.equal(res.ok, true);

    const gradeSelects = getGradeSelectQueries(mock);
    assert.equal(gradeSelects.length, 2, 'Expected exactly 1 identity-only query + 1 authorized assessment query');

    // Step 1 identity query must select ONLY the 6 identity fields and return ZERO assessment keys or historical rows
    const step1 = gradeSelects[0];
    assert.equal(step1.selectExpr, GRADE_IDENTITY_SELECT_COLUMNS);
    assert.equal(hasAnyAssessmentColumnSelected(step1.selectExpr), false);
    for (const rawRow of step1.returnedRows) {
      assert.notEqual(rawRow.school_year_id, 'sy-2025', 'Clean historical sy-2025 row must not be returned in Step 1');
      for (const col of PROTECTED_ASSESSMENT_COLS) {
        assert.equal(Object.prototype.hasOwnProperty.call(rawRow, col), false, `Step 1 raw row must not expose ${col}`);
      }
    }

    // Step 2 authorized assessment query must return ONLY active sy-2026 grade_id 501
    const step2 = gradeSelects[1];
    assert.equal(step2.selectExpr, GRADE_ASSESSMENT_SELECT_COLUMNS);
    assert.deepEqual(step2.returnedRows.map(r => r.grade_id), [501]);
    assert.equal(step2.returnedRows.every(r => r.school_year_id === 'sy-2026'), true);
  });

  await testAsync('P02: Historical remarks are never retrieved during current-year grade saving', async () => {
    const fx = buildWriteFixture();
    const secretRemark1 = 'CONFIDENTIAL_HIST_REMARK_STU1_2025';
    const secretRemark2 = 'CONFIDENTIAL_HIST_REMARK_STU2_2025';
    fx.tables.grades.find(g => g.grade_id === 500).remarks = secretRemark1;
    fx.tables.grades.push({
      grade_id: 550,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2025',
      school_year: '2025-2026',
      written_works: 70,
      performance_tasks: 71,
      quarterly_assessment: 72,
      participation: 73,
      quarter_grade: 74,
      remarks: secretRemark2,
    });

    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    // Mixed save: update Student 1 (501) + insert new grade for Student 2
    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 93, quarter_grade: 95 },
        { student_record_id: 2, written_works: 88, performance_tasks: 89, quarterly_assessment: 87, quarter_grade: 90, remarks: 'Current active remark' },
      ],
    });
    assert.equal(res.ok, true);

    // Inspect EVERY raw query response in the entire log
    const allRawReturned = JSON.stringify(mock.queryLog.map(q => q.returnedRows));
    assert.equal(allRawReturned.includes(secretRemark1), false, 'Student 1 historical remark must NEVER be retrieved');
    assert.equal(allRawReturned.includes(secretRemark2), false, 'Student 2 historical remark must NEVER be retrieved');
    assert.equal(allRawReturned.includes('2025-2026'), false, 'Clean 2025-2026 rows must NEVER be returned');
  });

  await testAsync('P03: Existing authorized current-year assessment values remain available for partial updates', async () => {
    const fx = buildWriteFixture();
    fx.tables.grades.find(g => g.grade_id === 501).participation = 91;
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    // Partial update: ONLY written_works supplied; other fields omitted (must stay intact, not nulled or deleted)
    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 97 }],
    });
    assert.equal(res.ok, true);
    assert.equal(res.updatedCount, 1);

    const updated = mock.db.grades.find(g => g.grade_id === 501);
    assert.equal(updated.written_works, 97);
    assert.equal(updated.performance_tasks, 92);
    assert.equal(updated.quarterly_assessment, 88);
    assert.equal(updated.participation, 91);
    assert.equal(updated.quarter_grade, 94);
    assert.equal(updated.remarks, 'Good');

    // Step 2 strictly requested ONLY grade_id 501 in sy-2026
    const assessmentQueries = getGradeSelectQueries(mock).filter(q => hasAnyAssessmentColumnSelected(q.selectExpr));
    assert.equal(assessmentQueries.length, 1);
    assert.deepEqual(assessmentQueries[0].returnedRows.map(r => r.grade_id), [501]);
  });

  await testAsync('P04: Contradictory school-year ID and label records are detected without retrieving their assessment data', async () => {
    const fx = buildWriteFixture();
    // Case A: Historical sy-2025 ID carrying active label '2026-2027' (T2.1.1 scenario)
    const rowA = fx.tables.grades.find(g => g.grade_id === 500);
    rowA.school_year_id = 'sy-2025';
    rowA.school_year = '2026-2027';
    rowA.participation = 79;
    rowA.remarks = 'PRIVATE_CONTRADICTORY_A_REMARK';
    // Remove active row 501 so teacher tries inserting for Student 1
    fx.tables.grades = fx.tables.grades.filter(g => g.grade_id !== 501);

    // Case B: Active sy-2026 ID carrying historical label '2025-2026' for Student 2
    fx.tables.grades.push({
      grade_id: 511,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2026',
      school_year: '2025-2026',
      written_works: 66,
      performance_tasks: 67,
      quarterly_assessment: 68,
      participation: 69,
      quarter_grade: 70,
      remarks: 'PRIVATE_CONTRADICTORY_B_REMARK',
    });

    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const resA = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, quarter_grade: 95 }],
    });
    assert.equal(resA.ok, false);
    assert.equal(resA.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');

    const resB = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, quarter_grade: 91 }],
    });
    assert.equal(resB.ok, false);
    assert.equal(resB.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');

    assert.equal(mock.writeLog.length, 0, 'Contradictory records must trigger ZERO writes');
    const gradeSelects = getGradeSelectQueries(mock);
    assert.equal(gradeSelects.length, 2, 'Only identity-only Step 1 queries should have executed');
    for (const q of gradeSelects) {
      assert.equal(hasAnyAssessmentColumnSelected(q.selectExpr), false, 'Step 2 assessment query must NEVER run on contradictory records');
      assert.ok(q.returnedRows.length === 1, 'Conflicting identity row must be observed in Step 1');
      for (const col of PROTECTED_ASSESSMENT_COLS) {
        assert.equal(Object.prototype.hasOwnProperty.call(q.returnedRows[0], col), false, `Conflicting row must NOT expose ${col}`);
      }
    }
    const rawDump = JSON.stringify(gradeSelects.map(q => q.returnedRows));
    assert.equal(rawDump.includes('PRIVATE_CONTRADICTORY_A_REMARK'), false);
    assert.equal(rawDump.includes('PRIVATE_CONTRADICTORY_B_REMARK'), false);
  });

  await testAsync('P05: New grade creation does not retrieve unnecessary historical assessment values', async () => {
    const fx = buildWriteFixture();
    // Give Student 2 a historical 2025-2026 Mathematics 1Q grade with sensitive remarks
    fx.tables.grades.push({
      grade_id: 552,
      student_record_id: 2,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2025',
      school_year: '2025-2026',
      written_works: 65,
      performance_tasks: 66,
      quarterly_assessment: 64,
      participation: 63,
      quarter_grade: 68,
      remarks: 'HIST_ONLY_NEW_INSERT_NEVER_SEEN',
    });
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 2, written_works: 90, performance_tasks: 91, quarterly_assessment: 89, quarter_grade: 92 }],
    });
    assert.equal(res.ok, true);
    assert.equal(res.insertedCount, 1);

    const gradeSelects = getGradeSelectQueries(mock);
    assert.equal(gradeSelects.length, 1, 'Insert-only batch must run ONLY 1 identity-only SELECT and ZERO assessment SELECTs');
    assert.equal(gradeSelects[0].selectExpr, GRADE_IDENTITY_SELECT_COLUMNS);
    assert.deepEqual(gradeSelects[0].returnedRows, [], 'Clean historical row must not even be returned');
    assert.equal(
      gradeSelects.some(q => hasAnyAssessmentColumnSelected(q.selectExpr)),
      false,
      'Brand-new insert must issue ZERO assessment SELECTs'
    );
  });

  await testAsync('P06: Existing grade ownership verification remains strictly scoped to permitted records', async () => {
    const fx = buildWriteFixture();
    // Add an unauthorized student's grade (Student 4 in Grade 8 Ruby) AND an unauthorized subject grade (Student 1 in English)
    fx.tables.grades.push(
      {
        grade_id: 9901,
        student_record_id: 4,
        subject: 'Mathematics',
        quarter: '1Q',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
        written_works: 77,
        quarter_grade: 78,
        remarks: 'UNAUTH_RUBY_STUDENT_GRADE',
      },
      {
        grade_id: 9902,
        student_record_id: 1,
        subject: 'English',
        quarter: '1Q',
        school_year_id: 'sy-2026',
        school_year: '2026-2027',
        written_works: 81,
        quarter_grade: 82,
        remarks: 'UNAUTH_ENGLISH_SUBJECT_GRADE',
      }
    );
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    // Case A: Caller passes unauthorized Student 4's grade_id 9901 -> Step 1b must NOT return Student 4's row at all
    const resUnauthStu = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 9901, written_works: 95 }],
    });
    assert.equal(resUnauthStu.ok, false);
    assert.equal(resUnauthStu.code, 'GRADE_NOT_FOUND');

    // Case B: Caller passes unauthorized subject 'English' grade_id 9902 -> Step 1b must NOT return English row at all
    const resUnauthSubj = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 9902, written_works: 95 }],
    });
    assert.equal(resUnauthSubj.ok, false);
    assert.equal(resUnauthSubj.code, 'GRADE_NOT_FOUND');

    // Verify raw Step 1b queries strictly scoped student_record_id and subject, returning ZERO rows for 9901 & 9902
    const idLookups = getGradeSelectQueries(mock).filter(q => q.filters.some(f => f.op === 'in' && f.col === 'grade_id'));
    assert.equal(idLookups.length, 2);
    for (const q of idLookups) {
      assert.equal(q.selectExpr, GRADE_IDENTITY_SELECT_COLUMNS);
      assert.ok(q.filters.some(f => f.op === 'in' && f.col === 'student_record_id'), 'Step 1b must scope by permitted student_record_id');
      assert.ok(q.filters.some(f => f.op === 'in' && f.col === 'subject'), 'Step 1b must scope by permitted subjects for subject-only teacher');
      assert.deepEqual(q.returnedRows, [], 'Unauthorized student/subject grade_id must return zero rows from DB');
    }
    assert.equal(mock.writeLog.length, 0);
  });

  await testAsync('P07: Failure of the authorized assessment query blocks all dependent writes', async () => {
    const fx = buildWriteFixture();
    const original501 = deepClone(fx.tables.grades.find(g => g.grade_id === 501));

    // Case A: Non-timeout DB failure on Step 2 assessment query -> FAILED / ASSESSMENT_LOOKUP_FAILED, zero writes
    const mockFail = createWriteMockSupabase(fx.tables, {
      onSelect: async (entry) => {
        if (entry.table === 'grades' && hasAnyAssessmentColumnSelected(entry.selectExpr)) {
          return { data: null, error: { code: '42501', message: 'permission denied for table grades' } };
        }
        return undefined;
      },
    });
    const { scope: scopeA, roster: rosterA } = await resolveScopeAndRoster(mockFail, fx.teacherDiamond, fx.sy2026);
    mockFail.resetLogs();

    const resFail = await saveTeacherGrades({
      supabase: mockFail,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scopeA,
      rosterContext: rosterA.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 95 },
        { student_record_id: 2, written_works: 88, quarter_grade: 90 },
      ],
    });
    assert.equal(resFail.ok, false);
    assert.equal(resFail.outcome, MUTATION_OUTCOMES.FAILED);
    assert.equal(resFail.code, 'ASSESSMENT_LOOKUP_FAILED');
    assert.equal(resFail.needsReload, true);
    assert.equal(mockFail.writeLog.length, 0, 'Step 2 assessment query failure must block ALL dependent writes');
    assert.deepEqual(mockFail.db.grades.find(g => g.grade_id === 501), original501);
    assert.equal(mockFail.db.grades.some(g => g.student_record_id === 2 && g.subject === 'Mathematics'), false);

    // Case B: Timeout failure on Step 2 assessment query -> UNKNOWN / NETWORK_UNCERTAIN, zero writes
    const mockTimeout = createWriteMockSupabase(fx.tables, {
      onSelect: async (entry) => {
        if (entry.table === 'grades' && hasAnyAssessmentColumnSelected(entry.selectExpr)) {
          return { data: null, error: { code: '57014', message: 'statement timeout during assessment lookup' } };
        }
        return undefined;
      },
    });
    const { scope: scopeB, roster: rosterB } = await resolveScopeAndRoster(mockTimeout, fx.teacherDiamond, fx.sy2026);
    mockTimeout.resetLogs();

    const resTimeout = await saveTeacherGrades({
      supabase: mockTimeout,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scopeB,
      rosterContext: rosterB.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 95 },
        { student_record_id: 2, written_works: 88, quarter_grade: 90 },
      ],
    });
    assert.equal(resTimeout.ok, false);
    assert.equal(resTimeout.outcome, MUTATION_OUTCOMES.UNKNOWN);
    assert.equal(resTimeout.code, 'NETWORK_UNCERTAIN');
    assert.equal(resTimeout.needsReload, true);
    assert.equal(mockTimeout.writeLog.length, 0, 'Step 2 timeout must block ALL dependent writes');
  });

  await testAsync('P08: Missing-column errors never trigger broader assessment retrieval', async () => {
    // Case A: school_year_id missing -> Step 1 fails with 42703, ZERO Step 2 or fallback queries
    const fxA = buildWriteFixture();
    const mockA = createWriteMockSupabase(fxA.tables, { missingColumns: { grades: ['school_year_id'] } });
    const { scope: scopeA, roster: rosterA } = await resolveScopeAndRoster(mockA, fxA.teacherDiamond, fxA.sy2026);
    mockA.resetLogs();

    const resA = await saveTeacherGrades({
      supabase: mockA,
      profile: fxA.teacherDiamond,
      currentSy: fxA.sy2026,
      assignmentScope: scopeA,
      rosterContext: rosterA.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fxA.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95 }],
    });
    assert.equal(resA.ok, false);
    assert.equal(resA.code, 'SCHEMA_INCOMPATIBLE');
    assert.equal(getGradeSelectQueries(mockA).length, 1, 'Missing school_year_id must NOT retry with a broader query');
    assert.equal(mockA.writeLog.length, 0);

    // Case B: participation column missing -> Step 1 succeeds (6 identity cols), Step 2 fails with 42703 and NEVER falls back
    const fxB = buildWriteFixture();
    const mockB = createWriteMockSupabase(fxB.tables, { missingColumns: { grades: ['participation'] } });
    const { scope: scopeB, roster: rosterB } = await resolveScopeAndRoster(mockB, fxB.teacherDiamond, fxB.sy2026);
    mockB.resetLogs();

    const resB = await saveTeacherGrades({
      supabase: mockB,
      profile: fxB.teacherDiamond,
      currentSy: fxB.sy2026,
      assignmentScope: scopeB,
      rosterContext: rosterB.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fxB.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95 }],
    });
    assert.equal(resB.ok, false);
    assert.equal(resB.code, 'SCHEMA_INCOMPATIBLE');
    const gradeSelectsB = getGradeSelectQueries(mockB);
    assert.equal(gradeSelectsB.length, 2, 'Expected 1 Step 1 identity query + 1 failed Step 2 query with ZERO fallback retry');
    assert.equal(hasAnyAssessmentColumnSelected(gradeSelectsB[0].selectExpr), false);
    assert.equal(mockB.writeLog.length, 0);
  });

  await testAsync('P09: Multi-student saves preserve per-student authorization and academic identity', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 96 }, // Update Student 1
        { student_record_id: 2, written_works: 85, performance_tasks: 86, quarterly_assessment: 87, quarter_grade: 88, remarks: 'Stu 2 Active' }, // Insert Student 2
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.updatedCount, 1);
    assert.equal(res.insertedCount, 1);

    // Step 2 assessment query must ONLY request verified existing grade_id 501 for Student 1
    const step2 = getGradeSelectQueries(mock).filter(q => hasAnyAssessmentColumnSelected(q.selectExpr));
    assert.equal(step2.length, 1);
    assert.deepEqual(step2[0].filters.find(f => f.col === 'grade_id')?.vals, [501]);
    assert.deepEqual(step2[0].filters.find(f => f.col === 'student_record_id')?.vals, [1]);

    // Verify per-student persisted rows
    const row1 = mock.db.grades.find(g => g.grade_id === 501);
    const row2 = mock.db.grades.find(g => g.student_record_id === 2 && g.subject === 'Mathematics' && g.school_year_id === 'sy-2026');
    assert.equal(row1.written_works, 96);
    assert.equal(row1.performance_tasks, 92); // preserved!
    assert.equal(row1.school_year_id, 'sy-2026');
    assert.ok(row2);
    assert.equal(row2.school_year_id, 'sy-2026');
    assert.equal(row2.school_year, '2026-2027');
    assert.equal(row2.quarter_grade, 88);
    // Historical row 500 untouched
    assert.equal(mock.db.grades.find(g => g.grade_id === 500).quarter_grade, 88);
    assert.equal(mock.db.grades.find(g => g.grade_id === 500).school_year_id, 'sy-2025');
  });

  await testAsync('P10: Historical grade overwrite regression from Batch T2.1.1 remains permanently protected without exposing scores', async () => {
    const fx = buildWriteFixture();
    // Exact Batch T2.1.1 synthetic overwrite reproduction
    const conflictingHist = {
      grade_id: 500,
      student_record_id: 1,
      subject: 'Mathematics',
      quarter: '1Q',
      school_year_id: 'sy-2025',
      school_year: '2026-2027',
      written_works: 81,
      performance_tasks: 82,
      quarterly_assessment: 80,
      participation: 83,
      quarter_grade: 88,
      remarks: 'HISTORICAL_PROTECTED_T211',
    };
    fx.tables.grades = [deepClone(conflictingHist)];

    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, quarter_grade: 95 }],
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, MUTATION_OUTCOMES.BLOCKED);
    assert.equal(res.code, 'CONFLICTING_SCHOOL_YEAR_RECORD');
    assert.equal(mock.writeLog.length, 0);
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 500), conflictingHist, 'Conflicting historical row must remain completely unchanged');

    // AND its scores/remarks were NEVER returned in raw query results!
    const gradeSelects = getGradeSelectQueries(mock);
    assert.equal(gradeSelects.length, 1);
    assert.equal(gradeSelects[0].selectExpr, GRADE_IDENTITY_SELECT_COLUMNS);
    assert.equal(gradeSelects[0].returnedRows.length, 1);
    for (const col of PROTECTED_ASSESSMENT_COLS) {
      assert.equal(Object.prototype.hasOwnProperty.call(gradeSelects[0].returnedRows[0], col), false);
    }
  });

  await testAsync('P11: Large authorized grade batch remains complete across chunk and pagination limits without leaking history', async () => {
    const fx = buildWriteFixture();
    // Create 125 authorized Diamond students (crosses ID_CHUNK_SIZE=100 AND pageSize=30 with maxSelectRows=30)
    const largeStudents = [];
    const largeEnrollments = [];
    const largeGrades = [];
    const entries = [];

    for (let i = 1; i <= 125; i++) {
      const stuId = 1000 + i;
      largeStudents.push({
        student_record_id: stuId,
        student_id: `26-${stuId}`,
        lrn_id: `10000000${stuId}`,
        first_name: `BatchStu${i}`,
        last_name: 'Diamond',
        grade_level: 7,
        section_name: 'Diamond',
        status: 'Active',
        is_archived: false,
      });
      largeEnrollments.push({
        id: `enr-big-${i}`,
        student_record_id: stuId,
        section_id: 'sec-7-diamond-26',
        grade_level: 7,
        school_year_id: 'sy-2026',
        enrollment_status: 'Enrolled',
        created_at: '2026-06-05T00:00:00Z',
      });
      // Every student has a historical 2025-2026 grade with private remark
      largeGrades.push({
        grade_id: 20000 + i,
        student_record_id: stuId,
        subject: 'Mathematics',
        quarter: '1Q',
        school_year_id: 'sy-2025',
        school_year: '2025-2026',
        written_works: 70,
        quarter_grade: 75,
        remarks: `HIST_BIG_SECRET_${i}`,
      });
      if (i <= 75) {
        // First 75 students have existing active 2026-2027 grades -> targeted UPDATE
        largeGrades.push({
          grade_id: 30000 + i,
          student_record_id: stuId,
          subject: 'Mathematics',
          quarter: '1Q',
          school_year_id: 'sy-2026',
          school_year: '2026-2027',
          written_works: 80,
          performance_tasks: 81,
          quarterly_assessment: 82,
          quarter_grade: 83,
          remarks: `Active_${i}`,
        });
        entries.push({ student_record_id: stuId, grade_id: 30000 + i, written_works: 90, quarter_grade: 91 });
      } else {
        // Remaining 50 students are brand-new INSERTs
        entries.push({ student_record_id: stuId, written_works: 88, performance_tasks: 89, quarterly_assessment: 87, quarter_grade: 90 });
      }
    }

    const tables = {
      ...fx.tables,
      students: largeStudents,
      enrollments: largeEnrollments,
      grades: largeGrades,
    };

    const mock = createWriteMockSupabase(tables, { maxSelectRows: 30 });
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
    });
    const roster = await fetchScopedStudents({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      pageSize: 30,
      returnResult: true,
    });
    assert.equal(roster.students.length, 125);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries,
      pageSize: 30,
    });
    assert.equal(res.ok, true);
    assert.equal(res.updatedCount, 75, 'All 75 existing grades must be updated across pagination boundaries');
    assert.equal(res.insertedCount, 50, 'All 50 new grades must be inserted across chunk boundaries');
    assert.equal(res.savedRows.length, 125);

    // Zero historical remarks or sy-2025 rows in raw query results
    const rawSelectDump = JSON.stringify(getGradeSelectQueries(mock).map(q => q.returnedRows));
    assert.equal(rawSelectDump.includes('HIST_BIG_SECRET_'), false);
    assert.equal(rawSelectDump.includes('sy-2025'), false);
    // Verify pagination actually ran (>1 page for 75 active grades at pageSize 30)
    const step2Queries = getGradeSelectQueries(mock).filter(q => hasAnyAssessmentColumnSelected(q.selectExpr));
    assert.ok(step2Queries.length >= 3, '75 active grades at pageSize=30 must paginate cleanly across 3 pages');
  });

  await testAsync('P12: Unauthorized students or subjects generate zero protected assessment requests', async () => {
    const fx = buildWriteFixture();
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    // Unauthorized student 4 (Ruby)
    const resStu = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 4, quarter_grade: 90 }],
    });
    assert.equal(resStu.ok, false);
    assert.equal(resStu.outcome, MUTATION_OUTCOMES.BLOCKED);

    // Unauthorized subject 'English' for authorized student 1
    const resSubj = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'English',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, quarter_grade: 90 }],
    });
    assert.equal(resSubj.ok, false);
    assert.equal(resSubj.outcome, MUTATION_OUTCOMES.BLOCKED);

    assert.equal(mock.queryLog.length, 0, 'Unauthorized students or subjects must issue ZERO DB requests');
  });

  await testAsync('P13: Raw mock query logs prove protected historical assessment fields were never returned unnecessarily', async () => {
    const fx = buildWriteFixture();
    // Seed multiple prior school years with distinct protected scores & remarks
    fx.tables.grades.push(
      {
        grade_id: 601,
        student_record_id: 1,
        subject: 'Mathematics',
        quarter: '1Q',
        school_year_id: 'sy-2024',
        school_year: '2024-2025',
        written_works: 61,
        performance_tasks: 62,
        quarterly_assessment: 63,
        participation: 64,
        quarter_grade: 65,
        remarks: 'RAW_HIST_2024_DO_NOT_LEAK',
      },
      {
        grade_id: 602,
        student_record_id: 1,
        subject: 'Mathematics',
        quarter: '1Q',
        school_year_id: 'sy-2023',
        school_year: '2023-2024',
        written_works: 51,
        performance_tasks: 52,
        quarterly_assessment: 53,
        participation: 54,
        quarter_grade: 55,
        remarks: 'RAW_HIST_2023_DO_NOT_LEAK',
      }
    );
    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 94 }],
    });
    assert.equal(res.ok, true);

    // Exhaustive raw query log audit
    for (const q of getGradeSelectQueries(mock)) {
      const includesAssessment = hasAnyAssessmentColumnSelected(q.selectExpr);
      for (const rawRow of q.returnedRows) {
        if (!includesAssessment) {
          for (const col of PROTECTED_ASSESSMENT_COLS) {
            assert.equal(Object.prototype.hasOwnProperty.call(rawRow, col), false, `Identity query leaked ${col}`);
          }
        } else {
          // Any query returning assessment columns MUST ONLY return verified active sy-2026 rows
          assert.equal(rawRow.school_year_id, 'sy-2026');
          assert.equal(rawRow.school_year, '2026-2027');
          assert.equal(rawRow.grade_id, 501);
        }
        assert.notEqual(rawRow.school_year_id, 'sy-2025');
        assert.notEqual(rawRow.school_year_id, 'sy-2024');
        assert.notEqual(rawRow.school_year_id, 'sy-2023');
      }
    }
  });

  await testAsync('P14: Legitimate intentional clearing remains functional without exposing unrelated grade histories', async () => {
    const fx = buildWriteFixture();
    const originalHist500 = deepClone(fx.tables.grades.find(g => g.grade_id === 500));
    originalHist500.remarks = 'HIST_CLEAR_PRIVATE_REMARK';
    fx.tables.grades.find(g => g.grade_id === 500).remarks = 'HIST_CLEAR_PRIVATE_REMARK';

    const mock = createWriteMockSupabase(fx.tables);
    const { scope, roster } = await resolveScopeAndRoster(mock, fx.teacherDiamond, fx.sy2026);
    mock.resetLogs();

    const res = await saveTeacherGrades({
      supabase: mock,
      profile: fx.teacherDiamond,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: roster.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fx.openQ1_2026,
      entries: [
        {
          student_record_id: 1,
          grade_id: 501,
          written_works: null,
          performance_tasks: null,
          quarterly_assessment: null,
          participation: null,
          quarter_grade: null,
          remarks: null,
        },
      ],
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.deletedIds, [501]);
    assert.equal(mock.db.grades.some(g => g.grade_id === 501), false, 'Active grade 501 must be intentionally deleted');
    assert.deepEqual(mock.db.grades.find(g => g.grade_id === 500), originalHist500, 'Historical grade 500 must remain untouched');

    const rawDump = JSON.stringify(getGradeSelectQueries(mock).map(q => q.returnedRows));
    assert.equal(rawDump.includes('HIST_CLEAR_PRIVATE_REMARK'), false, 'Historical remark must never appear during clearing');
    assert.equal(rawDump.includes('sy-2025'), false);
  });

  await testAsync('P15: Stale context during multi-step validation prevents subsequent queries and mutations', async () => {
    // Case A: Context changes during Step 1 identity lookup -> blocks BEFORE Step 2 assessment query and BEFORE any write
    const fxA = buildWriteFixture();
    let liveCtxA = buildGradeMutationContextKey({
      profile: fxA.teacherDiamond,
      currentSy: fxA.sy2026,
      subject: 'Mathematics',
      quarter: '1Q',
    });
    const mockA = createWriteMockSupabase(fxA.tables, {
      onSelect: async (entry) => {
        if (entry.table === 'grades' && !hasAnyAssessmentColumnSelected(entry.selectExpr)) {
          liveCtxA = buildGradeMutationContextKey({
            profile: fxA.teacherDiamond,
            currentSy: fxA.sy2025,
            subject: 'Mathematics',
            quarter: '1Q',
          });
        }
        return undefined;
      },
    });
    const { scope: scopeA, roster: rosterA } = await resolveScopeAndRoster(mockA, fxA.teacherDiamond, fxA.sy2026);
    mockA.resetLogs();

    const guardA = createMutationSubmissionGuard();
    const resA = await saveTeacherGrades({
      supabase: mockA,
      profile: fxA.teacherDiamond,
      currentSy: fxA.sy2026,
      assignmentScope: scopeA,
      rosterContext: rosterA.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fxA.openQ1_2026,
      submissionGuard: guardA,
      getContextKey: () => liveCtxA,
      entries: [{ student_record_id: 1, grade_id: 501, written_works: 95 }],
    });
    assert.equal(resA.ok, false);
    assert.equal(resA.outcome, MUTATION_OUTCOMES.STALE_CONTEXT);
    assert.equal(resA.staleContext, true);
    assert.equal(
      getGradeSelectQueries(mockA).some(q => hasAnyAssessmentColumnSelected(q.selectExpr)),
      false,
      'Stale context during Step 1 must prevent Step 2 assessment query'
    );
    assert.equal(mockA.writeLog.length, 0);

    // Case B: Context changes during Step 2 assessment lookup -> blocks BEFORE any delete/update/insert
    const fxB = buildWriteFixture();
    let liveCtxB = buildGradeMutationContextKey({
      profile: fxB.teacherDiamond,
      currentSy: fxB.sy2026,
      subject: 'Mathematics',
      quarter: '1Q',
    });
    const mockB = createWriteMockSupabase(fxB.tables, {
      onSelect: async (entry) => {
        if (entry.table === 'grades' && hasAnyAssessmentColumnSelected(entry.selectExpr)) {
          liveCtxB = buildGradeMutationContextKey({
            profile: fxB.adviserAraneta,
            currentSy: fxB.sy2026,
            subject: 'Mathematics',
            quarter: '1Q',
          });
        }
        return undefined;
      },
    });
    const { scope: scopeB, roster: rosterB } = await resolveScopeAndRoster(mockB, fxB.teacherDiamond, fxB.sy2026);
    mockB.resetLogs();

    const resB = await saveTeacherGrades({
      supabase: mockB,
      profile: fxB.teacherDiamond,
      currentSy: fxB.sy2026,
      assignmentScope: scopeB,
      rosterContext: rosterB.rosterContext,
      subject: 'Mathematics',
      quarter: '1Q',
      quarterRecord: fxB.openQ1_2026,
      getContextKey: () => liveCtxB,
      entries: [
        { student_record_id: 1, grade_id: 501, written_works: 95 },
        { student_record_id: 2, written_works: 89, quarter_grade: 90 },
      ],
    });
    assert.equal(resB.ok, false);
    assert.equal(resB.outcome, MUTATION_OUTCOMES.STALE_CONTEXT);
    assert.equal(resB.staleContext, true);
    assert.equal(mockB.writeLog.length, 0, 'Stale context during Step 2 must prevent ALL subsequent mutations');
  });
}
