import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  NO_ASSIGNED_CLASSES_MESSAGE,
  hasElevatedTeacherAccess,
  isLeadershipProfile,
  recordMatchesSchoolYear,
  quotePostgrestFilterValue,
  isSpecificMissingColumnError,
  scheduleMatchesTeacherProfile,
  isFacultyAssignedInSy,
  createLatestRequestTracker,
  fetchSySections,
  fetchTeacherSchedules,
  resolveTeacherAssignmentScope,
  buildTeacherAssignmentScope,
  validateTeacherAuthorizationContext,
  buildAuthorizedRosterContext,
  validateAuthorizedStudentSelection,
  resolveAuthoritativeEnrollment,
  isEnrollmentStatusEligible,
  isStudentInAssignmentScope,
  isAdviserForClass,
  scheduleMatchesClassSubject,
  getTeacherGradeAccess,
  canTeacherViewGrade,
  canTeacherEditGrade,
  getAuthorizedSubjectsForScope,
  getAuthorizedSectionsForFilter,
  sanitizeTeacherSelection,
  isStudentAccessibleInRoster,
  filterAuthorizedRoster,
  fetchScopedStudents,
  fetchScopedGrades,
  fetchScopedRecordedSubjects,
  fetchScopedAttendance,
} from '../utils/teacherRoster.js';

function splitTopLevelCommas(expr) {
  const parts = [];
  let depth = 0;
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '"' && expr[i - 1] !== '\\') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(expr.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  parts.push(expr.slice(start).trim());
  return parts.filter(Boolean);
}

function unquotePostgrestValue(raw) {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return trimmed;
}

function evalSimpleCondition(row, cond) {
  const m = cond.match(/^([a-zA-Z0-9_]+)\.(eq|is)\.(.+)$/);
  if (!m) return false;
  const [, col, op, rawVal] = m;
  if (op === 'is') {
    if (rawVal === 'null') return row[col] === null || row[col] === undefined;
    return false;
  }
  if (row[col] === null || row[col] === undefined) return false;
  return String(row[col]) === unquotePostgrestValue(rawVal);
}

function evalOrExpression(row, expr) {
  const clauses = splitTopLevelCommas(expr);
  return clauses.some(clause => {
    if (clause.startsWith('and(') && clause.endsWith(')')) {
      const inner = clause.slice(4, -1);
      return splitTopLevelCommas(inner).every(c => evalSimpleCondition(row, c));
    }
    return evalSimpleCondition(row, clause);
  });
}

function extractColumnsFromExpr(expr) {
  const cols = new Set();
  const re = /([a-zA-Z0-9_]+)\.(eq|is)\./g;
  let m;
  while ((m = re.exec(expr)) !== null) {
    cols.add(m[1]);
  }
  return Array.from(cols);
}

function parseSelectedColumns(selectCols) {
  const raw = String(selectCols || '*').trim();
  if (!raw || raw === '*') return null;
  return raw
    .split(',')
    .map(part => part.trim().split(/\s+/)[0])
    .filter(Boolean);
}

function projectRow(row, selectedCols) {
  if (!selectedCols) return { ...row };
  const projected = {};
  for (const col of selectedCols) {
    if (Object.prototype.hasOwnProperty.call(row, col)) {
      projected[col] = row[col];
    } else {
      projected[col] = null;
    }
  }
  return projected;
}

/**
 * In-memory offline Supabase mock implementing PostgREST query chaining,
 * server-side filtering BEFORE strict `.select(cols)` column projection,
 * multi-column ordering, `.range()` pagination, schema column errors (42703),
 * injected table/query errors, and raw returned-row logging.
 * Never applies hidden authorization logic not requested by the production query.
 */
export function createMockSupabase(tables = {}, options = {}) {
  const queryLog = [];
  const errors = options.errors || {};
  const errorForQuery = options.errorForQuery || null;
  const missingColumns = options.missingColumns || {};
  const onQuery = options.onQuery || null;

  class MockQueryBuilder {
    constructor(table) {
      this.table = table;
      this.selectCols = '*';
      this.filters = [];
      this.orders = [];
      this.rangeBounds = null;
      this.limitCount = null;
      this.singleMode = false;
    }
    select(cols = '*') {
      this.selectCols = cols;
      return this;
    }
    eq(col, val) {
      this.filters.push({ op: 'eq', col, val });
      return this;
    }
    in(col, vals) {
      this.filters.push({ op: 'in', col, vals: Array.from(vals || []) });
      return this;
    }
    ilike(col, val) {
      this.filters.push({ op: 'ilike', col, val });
      return this;
    }
    or(expr) {
      this.filters.push({ op: 'or', expr });
      return this;
    }
    order(col, opts = {}) {
      this.orders.push({ col, ascending: opts.ascending !== false });
      return this;
    }
    range(from, to) {
      this.rangeBounds = [from, to];
      return this;
    }
    limit(n) {
      this.limitCount = n;
      return this;
    }
    maybeSingle() {
      this.singleMode = true;
      return this;
    }
    async execute() {
      const entry = {
        table: this.table,
        select: this.selectCols,
        filters: this.filters.map(f => ({ ...f })),
        orders: this.orders.map(o => ({ ...o })),
        range: this.rangeBounds ? [...this.rangeBounds] : null,
        returnedRows: [],
      };
      queryLog.push(entry);

      if (onQuery) {
        await onQuery(entry);
      }

      if (errorForQuery) {
        const dynamicErr = errorForQuery(entry);
        if (dynamicErr) return { data: null, error: dynamicErr };
      }

      if (errors[this.table]) {
        return { data: null, error: errors[this.table] };
      }

      const selectedCols = parseSelectedColumns(this.selectCols);
      const missing = new Set(missingColumns[this.table] || []);
      if (missing.size > 0) {
        const referenced = new Set();
        if (selectedCols) {
          for (const col of selectedCols) referenced.add(col);
        }
        for (const f of this.filters) {
          if (f.col) referenced.add(f.col);
          if (f.expr) {
            for (const c of extractColumnsFromExpr(f.expr)) referenced.add(c);
          }
        }
        for (const o of this.orders) {
          if (o.col) referenced.add(o.col);
        }
        for (const col of referenced) {
          if (missing.has(col)) {
            return {
              data: null,
              error: {
                code: '42703',
                message: `column ${this.table}.${col} does not exist`,
              },
            };
          }
        }
      }

      // Apply filters and ordering to full underlying fixture records BEFORE column projection
      let rows = (tables[this.table] || []).map(r => ({ ...r }));

      for (const f of this.filters) {
        if (f.op === 'eq') {
          rows = rows.filter(r => r[f.col] !== null && r[f.col] !== undefined && String(r[f.col]) === String(f.val));
        } else if (f.op === 'in') {
          const allowed = new Set(f.vals.map(String));
          rows = rows.filter(r => r[f.col] !== null && r[f.col] !== undefined && allowed.has(String(r[f.col])));
        } else if (f.op === 'ilike') {
          const target = String(f.val || '').toLowerCase();
          rows = rows.filter(r => String(r[f.col] || '').toLowerCase() === target);
        } else if (f.op === 'or') {
          rows = rows.filter(r => evalOrExpression(r, f.expr));
        }
      }

      if (this.orders.length > 0) {
        rows.sort((a, b) => {
          for (const { col, ascending } of this.orders) {
            const av = a[col];
            const bv = b[col];
            let cmp = 0;
            if (typeof av === 'number' && typeof bv === 'number') {
              cmp = av - bv;
            } else {
              cmp = String(av ?? '').localeCompare(String(bv ?? ''));
            }
            if (cmp !== 0) return ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      if (this.rangeBounds) {
        const [from, to] = this.rangeBounds;
        rows = rows.slice(from, to + 1);
      }
      if (this.limitCount != null) {
        rows = rows.slice(0, this.limitCount);
      }

      // Project strictly to selected columns
      const projected = rows.map(r => projectRow(r, selectedCols));
      entry.returnedRows = projected.map(r => ({ ...r }));

      if (this.singleMode) {
        return { data: projected[0] ?? null, error: null };
      }
      return { data: projected, error: null };
    }
    then(resolve, reject) {
      return this.execute().then(resolve, reject);
    }
  }

  return {
    from(table) {
      return new MockQueryBuilder(table);
    },
    queryLog,
  };
}

/** Build the synthetic school dataset centered around the owner's example teacher. */
function buildSyntheticSchoolFixture() {
  const sy2026 = {
    id: 'sy-2026-uuid',
    year_label: '2026-2027',
    start_date: '2026-06-01',
    end_date: '2027-04-30',
    is_active: true,
  };
  const sy2025 = {
    id: 'sy-2025-uuid',
    year_label: '2025-2026',
    start_date: '2025-06-01',
    end_date: '2026-04-30',
    is_active: false,
  };

  // Owner's example regular teacher: Grade 7 Diamond, Math & Science, 2 students, coverage_authorized: false
  const regularTeacher = {
    faculty_record_id: 101,
    faculty_id: 'FAC-2026-0101',
    user_id: 'uid-teacher-101',
    email: 'teacher.diamond@example.test',
    first_name: 'Elena',
    last_name: 'Santos',
    role: 'Teacher',
    position: 'Subject Teacher',
    coverage_authorized: false,
  };

  const unassignedTeacher = {
    faculty_record_id: 202,
    faculty_id: 'FAC-2026-0202',
    user_id: 'uid-teacher-202',
    email: 'teacher.none@example.test',
    first_name: 'Marco',
    last_name: 'Reyes',
    role: 'Teacher',
    position: 'Subject Teacher',
    adviser_grade_level: 7, // stale profile field must NOT grant unassigned section access
    coverage_authorized: false,
  };

  const adviserTeacher = {
    faculty_record_id: 303,
    faculty_id: 'FAC-2026-0303',
    user_id: 'uid-adviser-303',
    email: 'adviser.araneta@example.test',
    first_name: 'Clara',
    last_name: 'Lim',
    role: 'Both',
    position: 'Class Adviser',
    coverage_authorized: false,
  };

  const crossComboTeacher = {
    faculty_record_id: 404,
    faculty_id: 'FAC-2026-0404',
    user_id: 'uid-cross-404',
    email: 'teacher.cross@example.test',
    first_name: 'Paolo',
    last_name: 'Cruz',
    role: 'Teacher',
    position: 'Subject Teacher',
    coverage_authorized: false,
  };

  const coverageTeacher = {
    faculty_record_id: 505,
    faculty_id: 'FAC-2026-0505',
    user_id: 'uid-coverage-505',
    email: 'teacher.coverage@example.test',
    first_name: 'Nora',
    last_name: 'Diaz',
    role: 'Teacher',
    position: 'Subject Teacher',
    coverage_authorized: true,
  };

  const adminFaculty = {
    faculty_record_id: 606,
    faculty_id: 'FAC-2026-0606',
    user_id: 'uid-admin-606',
    email: 'faculty.admin@example.test',
    first_name: 'Victor',
    last_name: 'Gomez',
    role: 'Administrator',
    position: 'Faculty Admin',
    coverage_authorized: false,
  };

  const tables = {
    sections: [
      // S.Y. 2026-2027 Active sections
      { id: 'sec-26-7d', grade_level: 7, section_name: 'Diamond', adviser_id: 999, status: 'Active', school_year_id: sy2026.id },
      { id: 'sec-26-7e', grade_level: 7, section_name: 'Emerald', adviser_id: 998, status: 'Active', school_year_id: sy2026.id },
      { id: 'sec-26-8r', grade_level: 8, section_name: 'Ruby', adviser_id: 997, status: 'Active', school_year_id: sy2026.id },
      { id: 'sec-26-11s', grade_level: 11, section_name: 'STEM A', adviser_id: 996, status: 'Active', school_year_id: sy2026.id },
      { id: 'sec-26-6a', grade_level: 6, section_name: 'Araneta', adviser_id: 303, status: 'Active', school_year_id: sy2026.id },
      { id: 'sec-26-7x', grade_level: 7, section_name: 'Archived26', adviser_id: 101, status: 'Inactive', school_year_id: sy2026.id },
      // S.Y. 2025-2026 Historical (Inactive/Archived) sections
      { id: 'sec-25-7d', grade_level: 7, section_name: 'Diamond', adviser_id: 303, status: 'Inactive', school_year_id: sy2025.id },
      { id: 'sec-25-8r', grade_level: 8, section_name: 'Ruby', adviser_id: null, status: 'Inactive', school_year_id: sy2025.id },
    ],
    schedules: [
      // Regular teacher: ONLY Grade 7 Diamond Math & Science in 2026-2027
      {
        schedule_id: 1,
        faculty_record_id: 101,
        faculty_id: 101,
        teacher: regularTeacher.email,
        grade_level: 7,
        section_id: 'sec-26-7d',
        section_name: 'Diamond',
        subject: 'Mathematics',
        day_of_week: 'MWF',
        time_start: '08:00',
        school_year_id: sy2026.id,
        school_year: sy2026.year_label,
      },
      {
        schedule_id: 2,
        faculty_record_id: 101,
        faculty_id: 101,
        teacher: regularTeacher.email,
        grade_level: 7,
        section_id: 'sec-26-7d',
        section_name: 'Diamond',
        subject: 'Science',
        day_of_week: 'TTh',
        time_start: '09:00',
        school_year_id: sy2026.id,
        school_year: sy2026.year_label,
      },
      // Conflicting SY row: school_year_id is sy2025, text label mistakenly says 2026-2027 (T24)
      {
        schedule_id: 3,
        faculty_record_id: 101,
        faculty_id: 101,
        teacher: regularTeacher.email,
        grade_level: 8,
        section_id: 'sec-26-8r',
        section_name: 'Ruby',
        subject: 'History',
        day_of_week: 'Fri',
        time_start: '13:00',
        school_year_id: sy2025.id,
        school_year: sy2026.year_label,
      },
      // Adviser teacher teaches Math in 6-Araneta (2026-2027) AND taught Math in inactive 7-Diamond (2025-2026)
      {
        schedule_id: 4,
        faculty_record_id: 303,
        faculty_id: 303,
        teacher: adviserTeacher.email,
        grade_level: 6,
        section_id: 'sec-26-6a',
        section_name: 'Araneta',
        subject: 'Mathematics',
        day_of_week: 'MWF',
        time_start: '08:00',
        school_year_id: sy2026.id,
        school_year: sy2026.year_label,
      },
      {
        schedule_id: 5,
        faculty_record_id: 303,
        faculty_id: 303,
        teacher: adviserTeacher.email,
        grade_level: 7,
        section_id: 'sec-25-7d',
        section_name: 'Diamond',
        subject: 'Mathematics',
        day_of_week: 'MWF',
        time_start: '10:00',
        school_year_id: sy2025.id,
        school_year: sy2025.year_label,
      },
      // Cross-combo teacher: Math in Diamond, Science in Ruby (T10)
      {
        schedule_id: 6,
        faculty_record_id: 404,
        faculty_id: 404,
        teacher: crossComboTeacher.email,
        grade_level: 7,
        section_id: 'sec-26-7d',
        section_name: 'Diamond',
        subject: 'Mathematics',
        day_of_week: 'MWF',
        time_start: '11:00',
        school_year_id: sy2026.id,
        school_year: sy2026.year_label,
      },
      {
        schedule_id: 7,
        faculty_record_id: 404,
        faculty_id: 404,
        teacher: crossComboTeacher.email,
        grade_level: 8,
        section_id: 'sec-26-8r',
        section_name: 'Ruby',
        subject: 'Science',
        day_of_week: 'TTh',
        time_start: '11:00',
        school_year_id: sy2026.id,
        school_year: sy2026.year_label,
      },
    ],
    students: [
      { student_record_id: 1, student_id: 'SYN-0001', lrn_id: '100000000001', first_name: 'Alpha', last_name: 'DiamondOne', grade_level: 7, section_name: 'Diamond', gender: 'Female', status: 'Active', is_archived: false },
      { student_record_id: 2, student_id: 'SYN-0002', lrn_id: '100000000002', first_name: 'Beta', last_name: 'DiamondTwo', grade_level: 7, section_name: 'Diamond', gender: 'Male', status: 'Active', is_archived: false },
      // Promoted student: was Grade 7 Diamond in 2025-2026, now Grade 8 Ruby in 2026-2027 (T07)
      { student_record_id: 3, student_id: 'SYN-0003', lrn_id: '100000000003', first_name: 'Gamma', last_name: 'RubyPromoted', grade_level: 8, section_name: 'Ruby', gender: 'Male', status: 'Active', is_archived: false },
      { student_record_id: 4, student_id: 'SYN-0004', lrn_id: '100000000004', first_name: 'Delta', last_name: 'StemEleven', grade_level: 11, section_name: 'STEM A', gender: 'Female', status: 'Active', is_archived: false },
      { student_record_id: 5, student_id: 'SYN-0005', lrn_id: '100000000005', first_name: 'Epsilon', last_name: 'AranetaSix', grade_level: 6, section_name: 'Araneta', gender: 'Female', status: 'Active', is_archived: false },
      { student_record_id: 6, student_id: 'SYN-0006', lrn_id: '100000000006', first_name: 'Zeta', last_name: 'EmeraldSeven', grade_level: 7, section_name: 'Emerald', gender: 'Male', status: 'Active', is_archived: false },
    ],
    enrollments: [
      // S.Y. 2026-2027 enrollments
      { id: 'e-26-1', student_record_id: 1, grade_level: 7, section_id: 'sec-26-7d', school_year_id: sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      { id: 'e-26-2', student_record_id: 2, grade_level: 7, section_id: 'sec-26-7d', school_year_id: sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      { id: 'e-26-3', student_record_id: 3, grade_level: 8, section_id: 'sec-26-8r', school_year_id: sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      { id: 'e-26-4', student_record_id: 4, grade_level: 11, section_id: 'sec-26-11s', school_year_id: sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      { id: 'e-26-5', student_record_id: 5, grade_level: 6, section_id: 'sec-26-6a', school_year_id: sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      { id: 'e-26-6', student_record_id: 6, grade_level: 7, section_id: 'sec-26-7e', school_year_id: sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      // S.Y. 2025-2026 historical enrollment: student 3 was in Grade 7 Diamond (sec-25-7d)
      { id: 'e-25-3', student_record_id: 3, grade_level: 7, section_id: 'sec-25-7d', school_year_id: sy2025.id, enrollment_status: 'Enrolled', created_at: '2025-06-02' },
    ],
    grades: [
      { grade_id: 1, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', quarter_grade: 90, school_year_id: sy2026.id, school_year: sy2026.year_label },
      { grade_id: 2, student_record_id: 2, subject: 'Science', quarter: '1Q', quarter_grade: 88, school_year_id: sy2026.id, school_year: sy2026.year_label },
      { grade_id: 3, student_record_id: 3, subject: 'Mathematics', quarter: '1Q', quarter_grade: 84, school_year_id: sy2026.id, school_year: sy2026.year_label },
      // Conflicting SY grade row: ID is sy2025, text says 2026-2027 (T24)
      { grade_id: 4, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', quarter_grade: 72, school_year_id: sy2025.id, school_year: sy2026.year_label },
      { grade_id: 5, student_record_id: 5, subject: 'Science', quarter: '1Q', quarter_grade: 91, school_year_id: sy2026.id, school_year: sy2026.year_label },
    ],
    attendance: [
      { attendance_id: 1, student_record_id: 1, date: '2026-08-10', status: 'Present', school_year_id: sy2026.id, school_year: sy2026.year_label },
      { attendance_id: 2, student_record_id: 2, date: '2026-08-10', status: 'Late', school_year_id: sy2026.id, school_year: sy2026.year_label },
      // Conflicting SY attendance row on same date: ID is sy2025, label mistakenly 2026-2027 (T17, T24)
      { attendance_id: 3, student_record_id: 1, date: '2026-08-10', status: 'Absent', school_year_id: sy2025.id, school_year: sy2026.year_label },
      // Unrelated student attendance
      { attendance_id: 4, student_record_id: 3, date: '2026-08-10', status: 'Excused', school_year_id: sy2026.id, school_year: sy2026.year_label },
    ],
  };

  return {
    sy2026,
    sy2025,
    regularTeacher,
    unassignedTeacher,
    adviserTeacher,
    crossComboTeacher,
    coverageTeacher,
    adminFaculty,
    tables,
  };
}

export async function runTeacherFilteringTests({ testAsync, rootDir }) {
  console.log('----------------------------------------------------');
  console.log('TEST SUITE 10: Batch T1 + T1.1 — Teacher Filtering & S.Y. Isolation (T01–T50)');
  console.log('----------------------------------------------------');

  await testAsync('T01: Regular teacher assigned to Grade 7 Diamond (Math & Science) sees exactly 2 assigned students', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);

    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
    });
    assert.equal(scope.ok, true);
    assert.equal(scope.isElevated, false);
    assert.equal(scope.hasAnyAssignment, true);

    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.students.length, 2);
    assert.deepEqual(
      res.students.map(s => s.student_record_id),
      [1, 2],
      'Must return ONLY the 2 Grade 7 Diamond students'
    );
  });

  await testAsync('T02: Students from Grade 8 Ruby and Grade 11 STEM A remain completely hidden', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    const ids = new Set(res.students.map(s => s.student_record_id));
    assert.equal(ids.has(3), false, 'Grade 8 Ruby student must be hidden');
    assert.equal(ids.has(4), false, 'Grade 11 STEM A student must be hidden');
    assert.equal(ids.has(6), false, 'Unassigned Grade 7 Emerald student must be hidden');

    const rubyStu = { student_record_id: 3, grade_level: 8, section_id: 'sec-26-8r', section_name: 'Ruby' };
    const stemStu = { student_record_id: 4, grade_level: 11, section_id: 'sec-26-11s', section_name: 'STEM A' };
    assert.equal(isStudentInAssignmentScope(scope, rubyStu), false);
    assert.equal(isStudentInAssignmentScope(scope, stemStu), false);
    assert.equal(canTeacherViewGrade({ assignmentScope: scope, student: rubyStu, subject: 'Mathematics' }), false);
    assert.equal(canTeacherViewGrade({ assignmentScope: scope, student: stemStu, subject: 'Science' }), false);
  });

  await testAsync('T03: Unassigned sections do not appear in authorized sections (not even as Read-Only)', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const secNames = getAuthorizedSectionsForFilter({ assignmentScope: scope }).map(s => s.section_name);
    assert.deepEqual(secNames, ['Diamond']);
    assert.equal(secNames.includes('Ruby'), false);
    assert.equal(secNames.includes('STEM A'), false);
    assert.equal(secNames.includes('Emerald'), false);
  });

  await testAsync('T04: Grade, section, and subject option lists contain only authorized values', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    assert.deepEqual(scope.authorizedGradeLevels, [7]);
    assert.deepEqual(
      getAuthorizedSectionsForFilter({ assignmentScope: scope, gradeFilter: '7' }).map(s => s.section_name),
      ['Diamond']
    );
    assert.deepEqual(
      getAuthorizedSubjectsForScope({
        assignmentScope: scope,
        gradeFilter: '7',
        sectionFilter: '7::Diamond',
        advisoryCatalogSubjects: ['English', 'Filipino'], // must NOT leak to non-adviser
        recordedAuthorizedSubjects: ['History'],          // must NOT leak to non-adviser
      }).sort(),
      ['Mathematics', 'Science']
    );
  });

  await testAsync('T05: Teacher with no assignments receives empty roster with zero enrollment/student queries', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.unassignedTeacher,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.ok, true);
    assert.equal(scope.hasAnyAssignment, false);
    assert.deepEqual(scope.authorizedGradeLevels, []);
    assert.deepEqual(scope.authorizedSections, []);

    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.unassignedTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students, []);

    const forbiddenQueries = mock.queryLog.filter(
      q => q.table === 'enrollments' || q.table === 'students' || q.table === 'grades' || q.table === 'attendance'
    );
    assert.equal(forbiddenQueries.length, 0, 'Empty assignment set must execute zero student/enrollment queries');
    assert.equal(NO_ASSIGNED_CLASSES_MESSAGE, 'No assigned classes found for the selected school year.');
  });

  await testAsync('T06: Teacher with assignments in 2026-2027 but none in 2025-2026 sees empty historical roster', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    // Notice regularTeacher has schedule_id=3 pointing to sy2025 with section_id=sec-26-8r (NOT a 2025 section!)
    // so regularTeacher has zero valid assignments in 2025-2026
    const scope2025 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    assert.equal(scope2025.ok, true);
    assert.equal(scope2025.hasAnyAssignment, false);
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope2025,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students, []);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'students' || q.table === 'enrollments').length,
      0
    );
  });

  await testAsync('T07: Promoted student appears in historical enrollment section rather than current profile section', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    // Student 3 profile currently says Grade 8 Ruby, but in 2025-2026 was enrolled in Grade 7 Diamond (advised/taught by adviserTeacher)
    const scope2025 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope2025,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.students.length, 1);
    assert.equal(res.students[0].student_record_id, 3);
    assert.equal(res.students[0].grade_level, 7, 'Must use historical enrollment grade_level (7), not current profile (8)');
    assert.equal(res.students[0].section_name, 'Diamond', 'Must use historical section_name (Diamond), not current profile (Ruby)');
  });

  await testAsync('T08: Section adviser can view other subjects in advisory section but cannot edit them', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
    });
    const stuAraneta = { student_record_id: 5, grade_level: 6, section_id: 'sec-26-6a', section_name: 'Araneta' };
    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuAraneta, subject: 'Mathematics' }), 'edit');
    assert.equal(canTeacherEditGrade({ assignmentScope: scope, student: stuAraneta, subject: 'Mathematics' }), true);

    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuAraneta, subject: 'Science' }), 'view_advisory');
    assert.equal(canTeacherViewGrade({ assignmentScope: scope, student: stuAraneta, subject: 'Science' }), true);
    assert.equal(canTeacherEditGrade({ assignmentScope: scope, student: stuAraneta, subject: 'Science' }), false);
  });

  await testAsync('T09: Subject teacher cannot edit or view another unscheduled subject in their section', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const stuDiamond = { student_record_id: 1, grade_level: 7, section_id: 'sec-26-7d', section_name: 'Diamond' };
    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuDiamond, subject: 'English' }), 'hidden');
    assert.equal(canTeacherViewGrade({ assignmentScope: scope, student: stuDiamond, subject: 'English' }), false);
    assert.equal(canTeacherEditGrade({ assignmentScope: scope, student: stuDiamond, subject: 'English' }), false);
  });

  await testAsync('T10: Math in Diamond and Science in Ruby do NOT grant Cartesian cross-combination privileges', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
    });
    const stuDiamond = { student_record_id: 1, grade_level: 7, section_id: 'sec-26-7d', section_name: 'Diamond' };
    const stuRuby = { student_record_id: 3, grade_level: 8, section_id: 'sec-26-8r', section_name: 'Ruby' };

    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuDiamond, subject: 'Mathematics' }), 'edit');
    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuRuby, subject: 'Science' }), 'edit');

    // Cross combinations MUST be strictly hidden
    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuDiamond, subject: 'Science' }), 'hidden');
    assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuRuby, subject: 'Mathematics' }), 'hidden');

    // Dropdown scoping must also enforce exact tuple relationships
    assert.deepEqual(
      getAuthorizedSubjectsForScope({ assignmentScope: scope, gradeFilter: '7', sectionFilter: '7::Diamond' }),
      ['Mathematics']
    );
    assert.deepEqual(
      getAuthorizedSubjectsForScope({ assignmentScope: scope, gradeFilter: '8', sectionFilter: '8::Ruby' }),
      ['Science']
    );
    assert.deepEqual(
      getAuthorizedSectionsForFilter({ assignmentScope: scope, subject: 'Science' }).map(s => s.section_name),
      ['Ruby']
    );
    assert.deepEqual(
      getAuthorizedSectionsForFilter({ assignmentScope: scope, subject: 'Mathematics' }).map(s => s.section_name),
      ['Diamond']
    );
  });

  await testAsync('T11: Explicit Coverage Authorization provides permitted elevated scope', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.ok, true);
    assert.equal(scope.isElevated, true);
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.students.length, 6, 'Coverage-authorized teacher sees all 6 active S.Y. enrolled students');
    assert.equal(
      canTeacherEditGrade({
        assignmentScope: scope,
        student: res.students.find(s => s.student_record_id === 4),
        subject: 'Physics',
      }),
      true
    );
  });

  await testAsync('T12: Authorized Administrator role retains established elevated override', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    assert.equal(hasElevatedTeacherAccess(fx.adminFaculty), true);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adminFaculty,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.ok, true);
    assert.equal(scope.isElevated, true);
    assert.equal(scope.authorizedSections.length, 5, 'Includes all 5 Active 2026-2027 sections');
  });

  await testAsync('T13: Leadership position keywords alone never grant unauthorized grade or roster access', async () => {
    const keywords = [
      'Principal / School Head',
      'Department Head',
      'Academic Coordinator',
      'School Director',
      'College Dean',
      'Grade Level Lead',
      'Coverage Lead',
    ];
    const fx = buildSyntheticSchoolFixture();
    const stuRuby = { student_record_id: 3, grade_level: 8, section_id: 'sec-26-8r', section_name: 'Ruby' };

    for (const pos of keywords) {
      const profile = {
        faculty_record_id: 777,
        faculty_id: 'FAC-KW-777',
        email: 'kw@example.test',
        role: 'Teacher',
        position: pos,
        coverage_authorized: false,
      };
      assert.equal(hasElevatedTeacherAccess(profile), false, `Position "${pos}" must NOT grant elevated access`);
      assert.equal(isLeadershipProfile(profile), false, `isLeadershipProfile must be false for "${pos}"`);

      const mock = createMockSupabase(fx.tables);
      const scope = await resolveTeacherAssignmentScope({
        supabase: mock,
        profile,
        currentSy: fx.sy2026,
      });
      assert.equal(scope.isElevated, false);
      assert.equal(scope.hasAnyAssignment, false);
      assert.equal(getTeacherGradeAccess({ assignmentScope: scope, student: stuRuby, subject: 'Science' }), 'hidden');
    }
  });

  await testAsync('T14: Assignment query failure fails closed without triggering school-wide fallback', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables, {
      errors: { schedules: { message: 'Simulated PostgREST timeout on schedules' } },
    });
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.ok, false);
    assert.ok(scope.error.includes('Simulated PostgREST timeout'));

    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, false);
    assert.deepEqual(res.students, []);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'enrollments' || q.table === 'students').length,
      0,
      'Must NEVER fall back to school-wide queries on assignment error'
    );
  });

  await testAsync('T15: Missing teacher identity fails closed and does not expose students', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    for (const badProfile of [null, undefined, {}, { role: 'Teacher' }]) {
      const scope = await resolveTeacherAssignmentScope({
        supabase: mock,
        profile: badProfile,
        currentSy: fx.sy2026,
      });
      assert.equal(scope.ok, false);
      assert.equal(scope.hasAnyAssignment, false);
      const res = await fetchScopedStudents({
        supabase: mock,
        profile: badProfile,
        currentSy: fx.sy2026,
        assignmentScope: scope,
        returnResult: true,
      });
      assert.equal(res.ok, false);
      assert.deepEqual(res.students, []);
    }
    assert.equal(mock.queryLog.length, 0, 'Missing teacher identity must issue zero DB queries');
  });

  await testAsync('T16: Missing school-year identity issues zero queries and exposes zero records', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    for (const badSy of [null, undefined, {}]) {
      const scope = await resolveTeacherAssignmentScope({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: badSy,
      });
      assert.equal(scope.ok, false);
      assert.ok(String(scope.error || '').toLowerCase().includes('school year'));

      const stuRes = await fetchScopedStudents({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: badSy,
        assignmentScope: scope,
        returnResult: true,
      });
      assert.equal(stuRes.ok, false);
      assert.deepEqual(stuRes.students, []);

      const attRes = await fetchScopedAttendance({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: badSy,
        assignmentScope: scope,
        rosterContext: stuRes.rosterContext,
        studentIds: [1, 2],
        date: '2026-08-10',
      });
      assert.equal(attRes.ok, false);
      assert.deepEqual(attRes.data, []);

      const grRes = await fetchScopedGrades({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: badSy,
        assignmentScope: scope,
        rosterContext: stuRes.rosterContext,
        studentIds: [1, 2],
        quarter: '1Q',
        subject: 'Mathematics',
      });
      assert.equal(grRes.ok, false);
      assert.deepEqual(grRes.data, []);
    }
    assert.equal(mock.queryLog.length, 0, 'Unresolved school year must issue zero DB queries');
  });

  await testAsync('T17: Attendance query applies school-year scope and verified schema fallbacks', async () => {
    const fx = buildSyntheticSchoolFixture();
    // 1. Primary path: attendance has school_year_id + school_year
    const mockPrimary = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mockPrimary,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mockPrimary,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    const res1 = await fetchScopedAttendance({
      supabase: mockPrimary,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 2],
      date: '2026-08-10',
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.data.length, 2, 'Must exclude conflicting sy-2025 row (id 3) and unrelated student row (id 4)');
    assert.deepEqual(
      res1.data.map(r => [r.student_record_id, r.status]),
      [[1, 'Present'], [2, 'Late']]
    );
    const attQuery = mockPrimary.queryLog.find(q => q.table === 'attendance');
    assert.ok(attQuery, 'Must query attendance table');
    assert.ok(attQuery.filters.some(f => f.op === 'eq' && f.col === 'date'), 'Must filter by date');
    assert.ok(attQuery.filters.some(f => f.op === 'in' && f.col === 'student_record_id'), 'Must scope to authorized student IDs');
    assert.ok(
      attQuery.filters.some(f => f.op === 'or' && f.expr.includes(`school_year_id.eq.${quotePostgrestFilterValue(fx.sy2026.id)}`)),
      'Must filter attendance by canonical quoted school_year_id'
    );

    // 2. Fallback path: attendance lacks both school_year_id and school_year -> enforce S.Y. date range
    const legacyTables = {
      ...fx.tables,
      attendance: [
        { attendance_id: 10, student_record_id: 1, date: '2026-08-10', status: 'Present' },
        { attendance_id: 11, student_record_id: 1, date: '2025-08-10', status: 'Absent' },
      ],
    };
    const mockLegacy = createMockSupabase(legacyTables, {
      missingColumns: { attendance: ['school_year_id', 'school_year'] },
    });
    const inRange = await fetchScopedAttendance({
      supabase: mockLegacy,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1],
      date: '2026-08-10',
    });
    assert.equal(inRange.ok, true);
    assert.equal(inRange.data.length, 1);
    assert.ok(inRange.compatibilityWarning, 'Must report date-range compatibility warning');

    const outOfRange = await fetchScopedAttendance({
      supabase: mockLegacy,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1],
      date: '2025-08-10',
    });
    assert.equal(outOfRange.ok, true);
    assert.deepEqual(outOfRange.data, [], 'Out-of-range date must return zero rows under date-range fallback');
  });

  await testAsync('T18: Grades & recorded-subject queries scope to authorized students, subject, and school year', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);

    const regScope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const regRoster = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: regScope,
      returnResult: true,
    });

    const gRes = await fetchScopedGrades({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: regScope,
      rosterContext: regRoster.rosterContext,
      studentIds: [1, 2],
      quarter: '1Q',
      subject: 'Mathematics',
    });
    assert.equal(gRes.ok, true);
    assert.equal(gRes.data.length, 1, 'Must return ONLY sy-2026 Math grade for student 1 (excluding conflicting sy-2025 grade_id 4 and unrelated student 3)');
    assert.equal(gRes.data[0].grade_id, 1);

    const gQuery = mock.queryLog.find(q => q.table === 'grades');
    assert.ok(gQuery.filters.some(f => f.op === 'eq' && f.col === 'quarter' && f.val === '1Q'));
    assert.ok(gQuery.filters.some(f => f.op === 'eq' && f.col === 'subject' && f.val === 'Mathematics'));
    assert.ok(gQuery.filters.some(f => f.op === 'in' && f.col === 'student_record_id'));
    assert.ok(gQuery.filters.some(f => f.op === 'or' && f.expr.includes(`school_year_id.eq.${quotePostgrestFilterValue(fx.sy2026.id)}`)));

    const advScope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
    });
    const advRoster = await fetchScopedStudents({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: advScope,
      returnResult: true,
    });

    const recRes = await fetchScopedRecordedSubjects({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: advScope,
      rosterContext: advRoster.rosterContext,
      studentIds: [5],
    });
    assert.equal(recRes.ok, true);
    assert.deepEqual(recRes.subjects, ['Science'], 'Recorded subjects must scope strictly to the passed authorized advisory student IDs');
  });

  await testAsync('T19: Duplicate teaching & advisory assignments on same section do not duplicate students', async () => {
    const fx = buildSyntheticSchoolFixture();
    // Make regularTeacher ALSO the adviser of sec-26-7d (already teaches Math AND Science there)
    const tables = {
      ...fx.tables,
      sections: fx.tables.sections.map(s => (s.id === 'sec-26-7d' ? { ...s, adviser_id: 101 } : s)),
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.authorizedSections.length, 1, 'Diamond section must be deduplicated');
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.students.length, 2, 'Students must be deduplicated across multiple schedules + advisory');
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2]);
  });

  await testAsync('T20: Class filters and search cannot reveal unrelated students', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });

    // Search for Grade 8 Ruby / Grade 11 STEM A student names & LRNs inside authorized roster
    assert.deepEqual(filterAuthorizedRoster(res.students, { search: 'RubyPromoted' }), []);
    assert.deepEqual(filterAuthorizedRoster(res.students, { search: '100000000004' }), []);
    assert.deepEqual(filterAuthorizedRoster(res.students, { gradeFilter: '11' }), []);
    assert.deepEqual(filterAuthorizedRoster(res.students, { sectionFilter: '8::Ruby' }), []);

    // Search for authorized student succeeds
    const found = filterAuthorizedRoster(res.students, { search: 'DiamondOne' });
    assert.equal(found.length, 1);
    assert.equal(found[0].student_record_id, 1);
  });

  await testAsync('T21: Delayed response from older school year cannot overwrite latest selected year', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tracker = createLatestRequestTracker();

    let resolveOlder;
    const olderGate = new Promise(r => { resolveOlder = r; });

    const mock = createMockSupabase(fx.tables, {
      async onQuery(entry) {
        // Delay ONLY the 2025-2026 sections query so 2026-2027 finishes first
        if (
          entry.table === 'sections' &&
          entry.filters.some(f => f.op === 'eq' && f.col === 'school_year_id' && f.val === fx.sy2025.id)
        ) {
          await olderGate;
        }
      },
    });

    let committedSy = null;
    let committedStudents = null;

    // Request 1: historical 2025-2026 (slow)
    const req1 = tracker.next();
    const p1 = (async () => {
      const scope = await resolveTeacherAssignmentScope({
        supabase: mock,
        profile: fx.adviserTeacher,
        currentSy: fx.sy2025,
        isHistoricalYear: true,
      });
      const res = await fetchScopedStudents({
        supabase: mock,
        profile: fx.adviserTeacher,
        currentSy: fx.sy2025,
        isHistoricalYear: true,
        assignmentScope: scope,
        returnResult: true,
      });
      if (tracker.isCurrent(req1)) {
        committedSy = fx.sy2025.year_label;
        committedStudents = res.students;
      }
    })();

    // Request 2: active 2026-2027 (fast — overtakes Request 1)
    const req2 = tracker.next();
    const p2 = (async () => {
      const scope = await resolveTeacherAssignmentScope({
        supabase: mock,
        profile: fx.adviserTeacher,
        currentSy: fx.sy2026,
        isHistoricalYear: false,
      });
      const res = await fetchScopedStudents({
        supabase: mock,
        profile: fx.adviserTeacher,
        currentSy: fx.sy2026,
        isHistoricalYear: false,
        assignmentScope: scope,
        returnResult: true,
      });
      if (tracker.isCurrent(req2)) {
        committedSy = fx.sy2026.year_label;
        committedStudents = res.students;
      }
    })();

    await p2;
    assert.equal(committedSy, '2026-2027');
    assert.deepEqual(committedStudents.map(s => s.student_record_id), [5]);

    // Now release the delayed older 2025-2026 response
    resolveOlder();
    await p1;

    assert.equal(committedSy, '2026-2027', 'Delayed older S.Y. response must NOT overwrite latest selection');
    assert.deepEqual(committedStudents.map(s => s.student_record_id), [5]);
  });

  await testAsync('T22: Historical school-year records remain read-only across all three teacher pages', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope2025 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    assert.equal(scope2025.isHistoricalYear, true);

    const clCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'ClassListPage.jsx'), 'utf8');
    const tgCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'), 'utf8');
    const taCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'), 'utf8');

    assert.ok(clCode.includes('!isHistoricalYear && canTeacherEditStudent'), 'ClassListPage must hide edit button in historical S.Y.');
    assert.ok(clCode.includes('if (isHistoricalYear)'), 'ClassListPage must block edit save in historical S.Y.');
    assert.ok(tgCode.includes('if (isHistoricalYear)') && tgCode.includes('setGradingLocked(true)'), 'TeacherGradesPage must lock grading in historical S.Y.');
    assert.ok(taCode.includes('!isHistoricalYear && authorizedStudentIds.has') && taCode.includes('disabled={saving || isHistoricalYear'), 'TeacherAttendancePage must disable editing/saving in historical S.Y.');
  });

  await testAsync('T23: Inactive historical sections remain visible when legitimately assigned, while active S.Y. excludes inactive sections', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);

    // Historical S.Y. 2025-2026: sec-25-7d has status='Inactive', adviser_id=303
    const histSecs = await fetchSySections(mock, fx.sy2025, '', { isHistoricalYear: true });
    assert.ok(histSecs.some(s => s.id === 'sec-25-7d'), 'Historical S.Y. must include inactive assigned sections');

    const histScope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    assert.ok(histScope.authorizedSectionIdSet.has('sec-25-7d'));

    // Active S.Y. 2026-2027: sec-26-7x has status='Inactive' -> excluded when !isHistoricalYear
    const actSecs = await fetchSySections(mock, fx.sy2026, '', { isHistoricalYear: false });
    assert.equal(actSecs.some(s => s.id === 'sec-26-7x'), false, 'Active S.Y. must exclude Inactive sections');
  });

  await testAsync('T24: Conflicting school-year IDs and labels never grant access to another year', async () => {
    const fx = buildSyntheticSchoolFixture();
    const conflictingRow = { school_year_id: fx.sy2025.id, school_year: fx.sy2026.year_label };
    assert.equal(
      recordMatchesSchoolYear(conflictingRow, fx.sy2026),
      false,
      'Matching text school_year label must NEVER override conflicting non-null school_year_id'
    );

    const mock = createMockSupabase(fx.tables);
    const scheds26 = await fetchTeacherSchedules(mock, fx.regularTeacher, fx.sy2026);
    assert.equal(
      scheds26.some(s => s.schedule_id === 3),
      false,
      'Schedule with sy-2025 ID and 2026-2027 label must be excluded from 2026-2027'
    );
  });

  await testAsync('T25: Large rosters exceeding pageSize are paginated completely without silent truncation', async () => {
    const sy = { id: 'sy-large', year_label: '2026-2027', is_active: true };
    const teacher = {
      faculty_record_id: 900,
      faculty_id: 'FAC-900',
      email: 'large@example.test',
      role: 'Teacher',
      coverage_authorized: false,
    };
    const totalCount = 245;
    const students = [];
    const enrollments = [];
    for (let i = 1; i <= totalCount; i++) {
      students.push({
        student_record_id: i,
        student_id: `SYN-L-${String(i).padStart(4, '0')}`,
        lrn_id: `20000000${String(i).padStart(4, '0')}`,
        first_name: `Student${i}`,
        last_name: `Roster${String(i).padStart(4, '0')}`,
        grade_level: 7,
        section_name: 'Diamond',
        status: 'Active',
        is_archived: false,
      });
      enrollments.push({
        id: `el-${i}`,
        student_record_id: i,
        grade_level: 7,
        section_id: 'sec-large-7d',
        school_year_id: sy.id,
        enrollment_status: 'Enrolled',
        created_at: '2026-06-01',
      });
    }
    const mock = createMockSupabase({
      sections: [{ id: 'sec-large-7d', grade_level: 7, section_name: 'Diamond', status: 'Active', school_year_id: sy.id }],
      schedules: [{ schedule_id: 901, faculty_record_id: 900, grade_level: 7, section_id: 'sec-large-7d', section_name: 'Diamond', subject: 'Mathematics', school_year_id: sy.id, school_year: sy.year_label }],
      students,
      enrollments,
    });

    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: teacher,
      currentSy: sy,
      pageSize: 100,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: teacher,
      currentSy: sy,
      assignmentScope: scope,
      pageSize: 100,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.truncated, false);
    assert.equal(res.students.length, totalCount, `Must fetch all ${totalCount} students across 3 paginated batches`);
    assert.equal(res.rosterContext.studentById.size, totalCount, 'Bound rosterContext must track all 245 students');

    const step1EnrPages = mock.queryLog.filter(
      q => q.table === 'enrollments' && q.filters.some(f => f.op === 'in' && f.col === 'section_id')
    );
    assert.equal(step1EnrPages.length, 3, 'Step 1 (245 candidate enrollments at pageSize=100) must issue 3 ranged pages');

    const step2EnrChunks = new Set(
      mock.queryLog
        .filter(q => q.table === 'enrollments' && q.filters.some(f => f.op === 'in' && f.col === 'student_record_id'))
        .map(q => q.filters.find(f => f.op === 'in' && f.col === 'student_record_id').vals.join(','))
    );
    assert.equal(step2EnrChunks.size, 3, 'Step 2 authoritative enrollment verification must chunk 245 candidate IDs across 3 batches');

    const stuQueries = mock.queryLog.filter(q => q.table === 'students');
    const distinctChunks = new Set(
      stuQueries.map(q => {
        const inFilter = q.filters.find(f => f.op === 'in' && f.col === 'student_record_id');
        assert.ok(inFilter && inFilter.vals.length <= 100, 'Every students .in() chunk must respect ID_CHUNK_SIZE (100)');
        return inFilter.vals.join(',');
      })
    );
    assert.equal(distinctChunks.size, 3, '245 student IDs at ID_CHUNK_SIZE=100 must execute across 3 distinct ID chunks');
  });

  await testAsync('T26: fetchScopedStudents receives a single options object with profile and assignmentScope across all three teacher pages', async () => {
    const pages = [
      path.join(rootDir, 'src', 'pages', 'teacher', 'ClassListPage.jsx'),
      path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'),
      path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'),
    ];
    for (const filePath of pages) {
      const code = fs.readFileSync(filePath, 'utf8');
      const name = path.basename(filePath);
      assert.ok(
        !code.includes('fetchScopedStudents(supabase,'),
        `${name} must NOT pass positional supabase argument to fetchScopedStudents`
      );
      const matches = [...code.matchAll(/fetchScopedStudents\s*\(\s*\{([\s\S]*?)\}\s*\)/g)];
      assert.ok(matches.length >= 1, `${name} must invoke fetchScopedStudents with a single options object`);
      for (const m of matches) {
        const body = m[1];
        assert.ok(body.includes('supabase'), `${name} fetchScopedStudents options must include supabase`);
        assert.ok(body.includes('profile'), `${name} fetchScopedStudents options must include profile`);
        assert.ok(body.includes('currentSy'), `${name} fetchScopedStudents options must include currentSy`);
        assert.ok(body.includes('assignmentScope'), `${name} fetchScopedStudents options must include assignmentScope`);
      }
    }
  });

  await testAsync('T27: Previously selected student, grade, section, and subject become inaccessible after switching S.Y. or teacher', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);

    // Teacher 1 in 2026-2027 selects Student 1, Grade 7, 7::Diamond, Mathematics
    const scope26 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const roster26 = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope26,
      returnResult: true,
    });
    const selectedStudent = roster26.students[0];
    assert.equal(isStudentAccessibleInRoster(roster26.students, selectedStudent), true);

    // Switch to historical S.Y. 2025-2026 (where regularTeacher has no assignments)
    const scope25 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    const roster25 = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope25,
      returnResult: true,
    });
    assert.equal(isStudentAccessibleInRoster(roster25.students, selectedStudent), false);
    assert.deepEqual(
      sanitizeTeacherSelection({
        assignmentScope: scope25,
        gradeFilter: '7',
        sectionFilter: '7::Diamond',
        subject: 'Mathematics',
        allowedSubjects: getAuthorizedSubjectsForScope({ assignmentScope: scope25 }),
      }),
      { gradeFilter: '', sectionFilter: '', subject: '' }
    );

    // Switch to another teacher (adviserTeacher in 2026-2027, only Grade 6 Araneta)
    const otherScope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
    });
    const otherRoster = await fetchScopedStudents({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: otherScope,
      returnResult: true,
    });
    assert.equal(isStudentAccessibleInRoster(otherRoster.students, selectedStudent), false);
    assert.deepEqual(
      sanitizeTeacherSelection({
        assignmentScope: otherScope,
        gradeFilter: '7',
        sectionFilter: '7::Diamond',
        subject: 'Science',
        allowedSubjects: ['Mathematics'],
      }),
      { gradeFilter: '', sectionFilter: '', subject: '' }
    );
  });

  console.log('----------------------------------------------------');
  console.log('TEST SUITE 11: Batch T1.1 — Pre-Acceptance Authorization Hardening (T28–T50)');
  console.log('----------------------------------------------------');

  await testAsync('T28: Blank-section schedule grants zero sections, students, and grade privileges (and conflicting/ambiguous sections fail closed)', async () => {
    const fx = buildSyntheticSchoolFixture();
    const blankTeacher = {
      faculty_record_id: 701,
      faculty_id: 'FAC-701',
      email: 'blank.sec@example.test',
      first_name: 'Lina',
      last_name: 'Tan',
      role: 'Teacher',
      coverage_authorized: false,
    };
    const tables = {
      ...fx.tables,
      sections: [
        ...fx.tables.sections,
        // Duplicate Grade 7 Emerald name to verify ambiguous legacy section-name-only rejection
        { id: 'sec-26-7e-dup', grade_level: 7, section_name: 'Emerald', adviser_id: 995, status: 'Active', school_year_id: fx.sy2026.id },
      ],
      schedules: [
        // Blank section_id AND blank section_name -> MUST NOT expand to all Grade 7 sections
        {
          schedule_id: 7011,
          faculty_record_id: 701,
          grade_level: 7,
          section_id: null,
          section_name: null,
          subject: 'Mathematics',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
        // Whitespace-only section_name -> MUST NOT expand
        {
          schedule_id: 7012,
          faculty_record_id: 701,
          grade_level: 8,
          section_id: '',
          section_name: '   ',
          subject: 'Science',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
        // Conflicting section_id pointing to nonexistent/cross-year ID with matching section_name 'Diamond' -> MUST NOT fall back to name
        {
          schedule_id: 7013,
          faculty_record_id: 701,
          grade_level: 7,
          section_id: 'sec-25-7d',
          section_name: 'Diamond',
          subject: 'Mathematics',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
        // Ambiguous section-name-only (matches 2 Grade 7 Emerald rows) -> MUST fail closed
        {
          schedule_id: 7014,
          faculty_record_id: 701,
          grade_level: 7,
          section_id: null,
          section_name: 'Emerald',
          subject: 'English',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: blankTeacher,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.ok, true);
    assert.equal(scope.hasAnyAssignment, false);
    assert.deepEqual(scope.authorizedSections, []);
    assert.deepEqual(scope.authorizedGradeLevels, []);
    assert.deepEqual(scope.taughtAssignments, []);
    assert.equal(scope.incompleteSchedules.length, 4, 'All 4 incomplete/conflicting/ambiguous schedules must be recorded');
    assert.deepEqual(
      scope.incompleteSchedules.map(x => x.reason).sort(),
      ['ambiguous_section_name', 'missing_section', 'missing_section', 'unmatched_section_id']
    );

    const stuRes = await fetchScopedStudents({
      supabase: mock,
      profile: blankTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(stuRes.ok, true);
    assert.deepEqual(stuRes.students, []);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'enrollments' || q.table === 'students').length,
      0,
      'Blank-section schedules must issue zero enrollment or student queries'
    );

    const diamondStu = { student_record_id: 1, grade_level: 7, section_id: 'sec-26-7d', section_name: 'Diamond' };
    assert.equal(isStudentInAssignmentScope(scope, diamondStu), false);
    assert.equal(getTeacherGradeAccess({ profile: blankTeacher, assignmentScope: scope, student: diamondStu, subject: 'Mathematics' }), 'hidden');
    // Direct legacy helper check: blank section_name/section_id never matches
    assert.equal(
      scheduleMatchesClassSubject({ grade_level: 7, section_id: null, section_name: null, subject: 'Mathematics' }, 7, 'Diamond', 'Mathematics', 'sec-26-7d'),
      false
    );
  });

  await testAsync('T29: Missing, null, empty, or malformed assignment scope fails closed with zero protected queries across all 4 loaders', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const validScope = buildTeacherAssignmentScope({
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      sySections: fx.tables.sections.filter(s => s.school_year_id === fx.sy2026.id && s.status === 'Active'),
      teacherSchedules: fx.tables.schedules.filter(s => s.schedule_id === 1),
    });
    const validRoster = buildAuthorizedRosterContext({
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: validScope,
      students: [{ student_record_id: 1, grade_level: 7, section_id: 'sec-26-7d', section_name: 'Diamond' }],
    });

    const malformedScopes = [
      undefined,
      null,
      {},
      { ok: true, isElevated: false },
      { ok: true, isElevated: true, authorizedSectionIds: [] },
      { ...validScope, __scopeBrand: 'FORGED' },
      { ...validScope, authorizedSectionIdSet: ['sec-26-7d'] }, // array instead of Set
    ];

    for (const badScope of malformedScopes) {
      const stuRes = await fetchScopedStudents({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: fx.sy2026,
        assignmentScope: badScope,
        returnResult: true,
      });
      assert.equal(stuRes.ok, false, 'fetchScopedStudents must fail closed on missing/malformed scope');
      assert.deepEqual(stuRes.students, []);

      const gRes = await fetchScopedGrades({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: fx.sy2026,
        assignmentScope: badScope,
        rosterContext: validRoster,
        studentIds: [1],
        quarter: '1Q',
        subject: 'Mathematics',
      });
      assert.equal(gRes.ok, false, 'fetchScopedGrades must fail closed on missing/malformed scope');
      assert.deepEqual(gRes.data, []);

      const recRes = await fetchScopedRecordedSubjects({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: fx.sy2026,
        assignmentScope: badScope,
        rosterContext: validRoster,
        studentIds: [1],
      });
      assert.equal(recRes.ok, false, 'fetchScopedRecordedSubjects must fail closed on missing/malformed scope');
      assert.deepEqual(recRes.subjects, []);

      const attRes = await fetchScopedAttendance({
        supabase: mock,
        profile: fx.regularTeacher,
        currentSy: fx.sy2026,
        assignmentScope: badScope,
        rosterContext: validRoster,
        studentIds: [1],
        date: '2026-08-10',
      });
      assert.equal(attRes.ok, false, 'fetchScopedAttendance must fail closed on missing/malformed scope');
      assert.deepEqual(attRes.data, []);
    }

    assert.equal(mock.queryLog.length, 0, 'Missing or malformed scopes must issue ZERO protected database queries');
  });

  await testAsync('T30: Cross-year and cross-teacher scope mismatch fails closed with zero protected queries in all 4 loaders', async () => {
    const fx = buildSyntheticSchoolFixture();
    const setupMock = createMockSupabase(fx.tables);

    const regScope26 = await resolveTeacherAssignmentScope({
      supabase: setupMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
    });
    const regRoster26 = await fetchScopedStudents({
      supabase: setupMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
      assignmentScope: regScope26,
      returnResult: true,
    });

    const checkMock = createMockSupabase(fx.tables);

    // Case A: Cross-year mismatch (2026 scope passed while requesting 2025)
    const crossYearCases = [
      () => fetchScopedStudents({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2025, isHistoricalYear: true, assignmentScope: regScope26, returnResult: true }),
      () => fetchScopedGrades({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2025, isHistoricalYear: true, assignmentScope: regScope26, rosterContext: regRoster26.rosterContext, studentIds: [1], quarter: '1Q', subject: 'Mathematics' }),
      () => fetchScopedRecordedSubjects({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2025, isHistoricalYear: true, assignmentScope: regScope26, rosterContext: regRoster26.rosterContext, studentIds: [1] }),
      () => fetchScopedAttendance({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2025, isHistoricalYear: true, assignmentScope: regScope26, rosterContext: regRoster26.rosterContext, studentIds: [1], date: '2025-08-10' }),
    ];

    // Case B: Cross-teacher mismatch (regularTeacher scope passed while current profile is adviserTeacher)
    const crossTeacherCases = [
      () => fetchScopedStudents({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: regScope26, returnResult: true }),
      () => fetchScopedGrades({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: regScope26, rosterContext: regRoster26.rosterContext, studentIds: [1], quarter: '1Q', subject: 'Mathematics' }),
      () => fetchScopedRecordedSubjects({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: regScope26, rosterContext: regRoster26.rosterContext, studentIds: [1] }),
      () => fetchScopedAttendance({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: regScope26, rosterContext: regRoster26.rosterContext, studentIds: [1], date: '2026-08-10' }),
    ];

    // Case C: Historical-year flag mismatch (active scope passed with isHistoricalYear: true)
    const histMismatch = await fetchScopedStudents({
      supabase: checkMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: true,
      assignmentScope: regScope26,
      returnResult: true,
    });
    assert.equal(histMismatch.ok, false);

    for (const run of [...crossYearCases, ...crossTeacherCases]) {
      const r = await run();
      assert.equal(r.ok, false, 'Cross-year / cross-teacher mismatch must fail closed');
    }
    assert.equal(checkMock.queryLog.length, 0, 'All mismatched loader calls must execute ZERO DB queries');
  });

  await testAsync('T31: Older Diamond enrollment followed by newer Ruby transfer, Dropped, or Transferred Out does not expose student to Diamond teacher', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 21, student_id: 'SYN-0021', lrn_id: '100000000021', first_name: 'Moved', last_name: 'ToRuby', grade_level: 8, section_name: 'Ruby', status: 'Active', is_archived: false },
        { student_record_id: 22, student_id: 'SYN-0022', lrn_id: '100000000022', first_name: 'Later', last_name: 'DroppedOut', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
        { student_record_id: 23, student_id: 'SYN-0023', lrn_id: '100000000023', first_name: 'Later', last_name: 'TransferredAway', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      ],
      enrollments: [
        ...fx.tables.enrollments,
        // Student 21: originally Diamond (June 1), later transferred to Ruby (July 15)
        { id: 'e-21-old', student_record_id: 21, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z' },
        { id: 'e-21-new', student_record_id: 21, grade_level: 8, section_id: 'sec-26-8r', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-07-15T08:00:00Z' },
        // Student 22: originally Diamond (June 1), later Dropped (July 10 via updated_at)
        { id: 'e-22-old', student_record_id: 22, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z' },
        { id: 'e-22-new', student_record_id: 22, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Dropped', created_at: '2026-06-01T08:00:00Z', updated_at: '2026-07-10T10:00:00Z' },
        // Student 23: originally Diamond, later mixed-case/whitespace '  transferred   out  '
        { id: 'e-23-old', student_record_id: 23, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z' },
        { id: 'e-23-new', student_record_id: 23, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: '  transferred   out  ', created_at: '2026-07-20T09:00:00Z' },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(
      res.students.map(s => s.student_record_id),
      [1, 2],
      'Transferred (21), Dropped (22), and Transferred Out (23) students must NOT be exposed to Diamond teacher'
    );
    // Verify student profiles 21, 22, 23 were never even fetched from the students table
    const fetchedStudentIds = mock.queryLog
      .filter(q => q.table === 'students')
      .flatMap(q => q.returnedRows.map(r => r.student_record_id));
    assert.equal(fetchedStudentIds.includes(21), false, 'Student 21 profile must not be fetched after transfer to Ruby');
    assert.equal(fetchedStudentIds.includes(22), false, 'Student 22 profile must not be fetched after Drop');
    assert.equal(fetchedStudentIds.includes(23), false, 'Student 23 profile must not be fetched after Transfer Out');
  });

  await testAsync('T32: Grade Overview (subject empty) requests authorized subjects only — never downloads unrelated subject grades', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      grades: [
        ...fx.tables.grades,
        // Unrelated subjects for authorized Diamond students (1 and 2)
        { grade_id: 50, student_record_id: 1, subject: 'English', quarter: '1Q', quarter_grade: 95, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 51, student_record_id: 2, subject: 'Filipino', quarter: '1Q', quarter_grade: 89, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });

    const overviewRes = await fetchScopedGrades({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 2],
      quarter: '1Q',
      subject: '',
    });
    assert.equal(overviewRes.ok, true);
    assert.deepEqual(
      overviewRes.data.map(g => g.subject).sort(),
      ['Mathematics', 'Science']
    );

    const gradeQueries = mock.queryLog.filter(q => q.table === 'grades');
    assert.equal(gradeQueries.length, 1);
    const subjIn = gradeQueries[0].filters.find(f => f.op === 'in' && f.col === 'subject');
    assert.ok(subjIn, 'Grade Overview query must include server-side .in("subject", [...]) filter');
    assert.deepEqual([...subjIn.vals].sort(), ['Mathematics', 'Science']);
    // Inspect RAW returned rows before any page-level JS filtering
    const rawReturnedSubjects = gradeQueries.flatMap(q => q.returnedRows.map(r => r.subject));
    assert.equal(rawReturnedSubjects.includes('English'), false, 'Raw query must NEVER download English grades');
    assert.equal(rawReturnedSubjects.includes('Filipino'), false, 'Raw query must NEVER download Filipino grades');
  });

  await testAsync('T33: Unauthorized explicit subject generates zero grades queries', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    const beforeCount = mock.queryLog.filter(q => q.table === 'grades').length;

    const res = await fetchScopedGrades({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 2],
      quarter: '1Q',
      subject: 'English',
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.data, []);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'grades').length,
      beforeCount,
      'Unauthorized explicit subject must issue ZERO grades queries'
    );
  });

  await testAsync('T34: Mixed adviser (6-Araneta) + subject teacher (7-Diamond Math only) receives only permitted subjects per section', async () => {
    const fx = buildSyntheticSchoolFixture();
    // adviserTeacher advises 6-Araneta (sec-26-6a) and ALSO teaches ONLY Mathematics in 7-Diamond (sec-26-7d)
    const tables = {
      ...fx.tables,
      schedules: [
        ...fx.tables.schedules,
        {
          schedule_id: 3401,
          faculty_record_id: 303,
          faculty_id: 303,
          teacher: fx.adviserTeacher.email,
          grade_level: 7,
          section_id: 'sec-26-7d',
          section_name: 'Diamond',
          subject: 'Mathematics',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
      ],
      grades: [
        // Araneta (student 5): Math, Science, English -> adviser can VIEW all
        { grade_id: 341, student_record_id: 5, subject: 'Mathematics', quarter: '1Q', quarter_grade: 91, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 342, student_record_id: 5, subject: 'Science', quarter: '1Q', quarter_grade: 88, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 343, student_record_id: 5, subject: 'English', quarter: '1Q', quarter_grade: 93, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        // Diamond (student 1): Math (permitted) vs Science & English (FORBIDDEN for adviserTeacher)
        { grade_id: 344, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', quarter_grade: 90, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 345, student_record_id: 1, subject: 'Science', quarter: '1Q', quarter_grade: 85, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 346, student_record_id: 1, subject: 'English', quarter: '1Q', quarter_grade: 92, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });

    const overviewRes = await fetchScopedGrades({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 2, 5],
      quarter: '1Q',
      subject: '',
    });
    assert.equal(overviewRes.ok, true);
    assert.deepEqual(
      overviewRes.data.map(g => g.grade_id).sort((a, b) => a - b),
      [341, 342, 343, 344],
      'Must include all 3 Araneta subjects + ONLY Diamond Mathematics'
    );

    const gradeQueries = mock.queryLog.filter(q => q.table === 'grades');
    assert.equal(gradeQueries.length, 2, 'Advisory full-subject group and Diamond taught-only group must execute as separate queries');
    const rawReturnedIds = gradeQueries.flatMap(q => q.returnedRows.map(r => r.grade_id));
    assert.equal(rawReturnedIds.includes(345), false, 'Raw query must NEVER download Diamond Science');
    assert.equal(rawReturnedIds.includes(346), false, 'Raw query must NEVER download Diamond English');

    const stuAraneta = rosterRes.students.find(s => s.student_record_id === 5);
    const stuDiamond = rosterRes.students.find(s => s.student_record_id === 1);
    assert.equal(getTeacherGradeAccess({ profile: fx.adviserTeacher, assignmentScope: scope, student: stuAraneta, subject: 'English' }), 'view_advisory');
    assert.equal(canTeacherEditGrade({ profile: fx.adviserTeacher, assignmentScope: scope, student: stuAraneta, subject: 'English' }), false);
    assert.equal(getTeacherGradeAccess({ profile: fx.adviserTeacher, assignmentScope: scope, student: stuDiamond, subject: 'Mathematics' }), 'edit');
    assert.equal(getTeacherGradeAccess({ profile: fx.adviserTeacher, assignmentScope: scope, student: stuDiamond, subject: 'Science' }), 'hidden');
  });

  await testAsync('T35: Same-name teachers with conflicting stable IDs or cross-namespace codes never inherit each others assignments', async () => {
    const teacherA = {
      faculty_record_id: 100,
      faculty_id: 'FAC-2026-0100',
      email: 'maria.santos.a@example.test',
      first_name: 'Maria',
      last_name: 'Santos',
      role: 'Teacher',
    };
    const teacherB = {
      faculty_record_id: 200,
      faculty_id: '100', // numeric code string matching teacherA's DB faculty_record_id — MUST NOT collide!
      email: 'maria.santos.b@example.test',
      first_name: 'Maria',
      last_name: 'Santos',
      role: 'Teacher',
    };

    const schedForA = {
      schedule_id: 351,
      faculty_record_id: 100,
      faculty_id: 100,
      teacher: 'maria.santos.a@example.test',
      teacher_name: 'Maria Santos',
    };
    const schedDisplayNameOnly = {
      schedule_id: 352,
      faculty_record_id: null,
      faculty_id: null,
      teacher: 'Maria Santos',
      teacher_name: 'Maria Santos',
    };
    const schedConflictingEmail = {
      schedule_id: 353,
      faculty_record_id: 100,
      faculty_id: 100,
      teacher: 'maria.santos.b@example.test', // contradicts faculty_record_id=100
      teacher_name: 'Maria Santos',
    };
    const sectionAdvisedByA = {
      id: 'sec-a',
      grade_level: 7,
      section_name: 'Diamond',
      adviser_id: 100,
    };

    assert.equal(scheduleMatchesTeacherProfile(schedForA, teacherA), true);
    assert.equal(scheduleMatchesTeacherProfile(schedForA, teacherB), false, 'Same name and numeric faculty_id code must NEVER match teacherA schedule');
    assert.equal(scheduleMatchesTeacherProfile(schedDisplayNameOnly, teacherA), false, 'Display-name-only schedule must NEVER authorize');
    assert.equal(scheduleMatchesTeacherProfile(schedDisplayNameOnly, teacherB), false);
    assert.equal(scheduleMatchesTeacherProfile(schedConflictingEmail, teacherA), false, 'Contradictory email must fail closed');
    assert.equal(scheduleMatchesTeacherProfile(schedConflictingEmail, teacherB), false, 'Contradictory faculty_record_id must fail closed');

    // Adviser namespace isolation: sections.adviser_id=100 must NOT match teacherB whose faculty_id code is '100'
    assert.equal(isAdviserForClass(teacherA, [sectionAdvisedByA], 7, 'Diamond', 'sec-a'), true);
    assert.equal(isAdviserForClass(teacherB, [sectionAdvisedByA], 7, 'Diamond', 'sec-a'), false);
    assert.equal(isFacultyAssignedInSy(teacherA, [schedForA], [sectionAdvisedByA]), true);
    assert.equal(isFacultyAssignedInSy(teacherB, [schedForA], [sectionAdvisedByA]), false);
  });

  await testAsync('T36: Partial names and missing identifiers never produce accidental schedule or adviser assignments', async () => {
    const partialProfiles = [
      null,
      undefined,
      {},
      { first_name: 'Elena', last_name: '' },
      { first_name: '', last_name: 'Santos' },
      { first_name: 'Elena', last_name: 'Santos' },
      { faculty_record_id: '', faculty_id: '', email: '' },
      { faculty_record_id: 'not-a-number', email: 'invalid-email' },
    ];
    const row = {
      schedule_id: 361,
      faculty_record_id: 101,
      faculty_id: 101,
      teacher: 'teacher.diamond@example.test',
      teacher_name: 'Elena Santos',
    };
    const emptyRow = {
      schedule_id: 362,
      faculty_record_id: null,
      faculty_id: null,
      teacher: '',
      teacher_name: '',
    };
    const sec = { id: 'sec-1', grade_level: 7, section_name: 'Diamond', adviser_id: 101 };

    for (const prof of partialProfiles) {
      assert.equal(scheduleMatchesTeacherProfile(row, prof), false);
      assert.equal(scheduleMatchesTeacherProfile(emptyRow, prof), false);
      assert.equal(isAdviserForClass(prof, [sec], 7, 'Diamond', 'sec-1'), false);
    }
  });

  await testAsync('T37: Mock column projection strictly excludes unselected fields while filtering full fixture rows', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);

    // Filter by unselected columns (grade_level, section_name) while projecting ONLY student_record_id and status
    const res = await mock
      .from('students')
      .select('student_record_id, status')
      .eq('grade_level', 7)
      .eq('section_name', 'Diamond')
      .order('student_record_id', { ascending: true });

    assert.equal(res.error, null);
    assert.equal(res.data.length, 2);
    assert.deepEqual(Object.keys(res.data[0]).sort(), ['status', 'student_record_id']);
    assert.equal('lrn_id' in res.data[0], false, 'Unselected lrn_id must NOT appear in projected row');
    assert.equal('first_name' in res.data[0], false, 'Unselected first_name must NOT appear in projected row');
    assert.equal('grade_level' in res.data[0], false, 'Filter-only column grade_level must NOT leak into projected row');
    assert.deepEqual(mock.queryLog[0].returnedRows, res.data);
  });

  await testAsync('T38: Math in Diamond + Science in Ruby — raw mock query logs prove cross-combination grades are NEVER requested or downloaded', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      grades: [
        // Permitted: Diamond Math (students 1, 2)
        { grade_id: 381, student_record_id: 1, subject: 'Mathematics', quarter: '1Q', quarter_grade: 91, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        // FORBIDDEN cross-combo: Diamond Science (student 1, 2)
        { grade_id: 382, student_record_id: 1, subject: 'Science', quarter: '1Q', quarter_grade: 87, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 383, student_record_id: 2, subject: 'Science', quarter: '1Q', quarter_grade: 84, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        // Permitted: Ruby Science (student 3)
        { grade_id: 384, student_record_id: 3, subject: 'Science', quarter: '1Q', quarter_grade: 94, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        // FORBIDDEN cross-combo: Ruby Mathematics (student 3)
        { grade_id: 385, student_record_id: 3, subject: 'Mathematics', quarter: '1Q', quarter_grade: 79, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        // FORBIDDEN unrelated subject
        { grade_id: 386, student_record_id: 3, subject: 'English', quarter: '1Q', quarter_grade: 96, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.deepEqual(rosterRes.students.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2, 3]);

    // Grade Overview (subject = '') across all 3 students
    const res = await fetchScopedGrades({
      supabase: mock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 2, 3],
      quarter: '1Q',
      subject: '',
    });
    assert.equal(res.ok, true);
    assert.deepEqual(
      res.data.map(g => g.grade_id).sort((a, b) => a - b),
      [381, 384],
      'Must return ONLY Diamond Math (381) and Ruby Science (384)'
    );

    const gradeQueries = mock.queryLog.filter(q => q.table === 'grades');
    assert.equal(gradeQueries.length, 2, 'Diamond (Math) and Ruby (Science) MUST be queried in two separate narrowed queries');

    const mathQ = gradeQueries.find(q => q.filters.some(f => f.col === 'subject' && f.val === 'Mathematics'));
    const sciQ = gradeQueries.find(q => q.filters.some(f => f.col === 'subject' && f.val === 'Science'));
    assert.ok(mathQ, 'Must have a dedicated Mathematics query');
    assert.ok(sciQ, 'Must have a dedicated Science query');

    assert.deepEqual(
      [...mathQ.filters.find(f => f.col === 'student_record_id').vals].sort((a, b) => a - b),
      [1, 2],
      'Mathematics query MUST target ONLY Diamond students [1, 2], NEVER Ruby student 3'
    );
    assert.deepEqual(
      [...sciQ.filters.find(f => f.col === 'student_record_id').vals].sort((a, b) => a - b),
      [3],
      'Science query MUST target ONLY Ruby student [3], NEVER Diamond students 1 or 2'
    );

    const allRawReturnedIds = gradeQueries.flatMap(q => q.returnedRows.map(r => r.grade_id));
    assert.equal(allRawReturnedIds.includes(382), false, 'Diamond Science (382) must NEVER be downloaded');
    assert.equal(allRawReturnedIds.includes(383), false, 'Diamond Science (383) must NEVER be downloaded');
    assert.equal(allRawReturnedIds.includes(385), false, 'Ruby Mathematics (385) must NEVER be downloaded');
    assert.equal(allRawReturnedIds.includes(386), false, 'Ruby English (386) must NEVER be downloaded');
  });

  await testAsync('T39: Valid scope + unrelated student ID cannot retrieve grades, recorded subjects, or attendance', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });

    // Inject unrelated student 3 (Ruby) alongside authorized student 1 (Diamond)
    const gMixed = await fetchScopedGrades({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 3],
      quarter: '1Q',
      subject: 'Mathematics',
    });
    assert.equal(gMixed.ok, true);
    assert.deepEqual(gMixed.data.map(g => g.student_record_id), [1]);
    const gMixedQuery = mock.queryLog.filter(q => q.table === 'grades').at(-1);
    assert.deepEqual(gMixedQuery.filters.find(f => f.col === 'student_record_id').vals, [1], 'Student 3 must be stripped BEFORE querying grades');

    const attMixed = await fetchScopedAttendance({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1, 3],
      date: '2026-08-10',
    });
    assert.equal(attMixed.ok, true);
    assert.deepEqual(attMixed.data.map(a => a.student_record_id), [1]);
    const attMixedQuery = mock.queryLog.filter(q => q.table === 'attendance').at(-1);
    assert.deepEqual(attMixedQuery.filters.find(f => f.col === 'student_record_id').vals, [1], 'Student 3 must be stripped BEFORE querying attendance');

    // Request ONLY unrelated student IDs [3, 4] -> ZERO DB queries executed
    const beforeCount = mock.queryLog.length;
    const gOnlyBad = await fetchScopedGrades({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [3, 4],
      quarter: '1Q',
      subject: 'Mathematics',
    });
    const recOnlyBad = await fetchScopedRecordedSubjects({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [3, 4],
    });
    const attOnlyBad = await fetchScopedAttendance({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [3, 4],
      date: '2026-08-10',
    });
    assert.equal(gOnlyBad.ok, true);
    assert.deepEqual(gOnlyBad.data, []);
    assert.equal(recOnlyBad.ok, true);
    assert.deepEqual(recOnlyBad.subjects, []);
    assert.equal(attOnlyBad.ok, true);
    assert.deepEqual(attOnlyBad.data, []);
    assert.equal(mock.queryLog.length, beforeCount, 'Unrelated-only student IDs must issue ZERO DB queries');
  });

  await testAsync('T40: Stale rosterContext from a previous teacher or school year is rejected with zero DB queries', async () => {
    const fx = buildSyntheticSchoolFixture();
    const setupMock = createMockSupabase(fx.tables);

    const regScope26 = await resolveTeacherAssignmentScope({ supabase: setupMock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const regRoster26 = await fetchScopedStudents({ supabase: setupMock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: regScope26, returnResult: true });

    const advScope26 = await resolveTeacherAssignmentScope({ supabase: setupMock, profile: fx.adviserTeacher, currentSy: fx.sy2026 });
    const advScope25 = await resolveTeacherAssignmentScope({ supabase: setupMock, profile: fx.adviserTeacher, currentSy: fx.sy2025, isHistoricalYear: true });
    const advRoster25 = await fetchScopedStudents({ supabase: setupMock, profile: fx.adviserTeacher, currentSy: fx.sy2025, isHistoricalYear: true, assignmentScope: advScope25, returnResult: true });

    const checkMock = createMockSupabase(fx.tables);

    // 1. Stale previous-teacher rosterContext (regularTeacher's roster passed with adviserTeacher's valid scope)
    for (const loader of [
      () => fetchScopedGrades({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope26, rosterContext: regRoster26.rosterContext, studentIds: [1], quarter: '1Q', subject: 'Mathematics' }),
      () => fetchScopedRecordedSubjects({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope26, rosterContext: regRoster26.rosterContext, studentIds: [1] }),
      () => fetchScopedAttendance({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope26, rosterContext: regRoster26.rosterContext, studentIds: [1], date: '2026-08-10' }),
    ]) {
      const r = await loader();
      assert.equal(r.ok, false, 'Previous-teacher rosterContext must be rejected');
    }

    // 2. Stale previous-school-year rosterContext (2025 roster passed with 2026 valid scope)
    for (const loader of [
      () => fetchScopedGrades({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope26, rosterContext: advRoster25.rosterContext, studentIds: [3], quarter: '1Q', subject: 'Mathematics' }),
      () => fetchScopedRecordedSubjects({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope26, rosterContext: advRoster25.rosterContext, studentIds: [3] }),
      () => fetchScopedAttendance({ supabase: checkMock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope26, rosterContext: advRoster25.rosterContext, studentIds: [3], date: '2026-08-10' }),
    ]) {
      const r = await loader();
      assert.equal(r.ok, false, 'Previous-school-year rosterContext must be rejected');
    }

    assert.equal(checkMock.queryLog.length, 0, 'Stale rosterContext must trigger ZERO DB queries');
  });

  await testAsync('T41: Scope claiming isElevated: true is rejected when current teacher lacks authorized override', async () => {
    const fx = buildSyntheticSchoolFixture();
    const setupMock = createMockSupabase(fx.tables);
    const realScope = await resolveTeacherAssignmentScope({
      supabase: setupMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const realRoster = await fetchScopedStudents({
      supabase: setupMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: realScope,
      returnResult: true,
    });

    // Tamper scope to claim elevated access for regularTeacher (who has coverage_authorized: false, role: 'Teacher')
    const tamperedScope = { ...realScope, isElevated: true };

    const checkMock = createMockSupabase(fx.tables);
    const vRes = validateTeacherAuthorizationContext({
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: tamperedScope,
    });
    assert.equal(vRes.ok, false);

    const sRes = await fetchScopedStudents({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: tamperedScope, returnResult: true });
    const gRes = await fetchScopedGrades({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: tamperedScope, rosterContext: realRoster.rosterContext, studentIds: [1], quarter: '1Q', subject: 'Mathematics' });
    const rRes = await fetchScopedRecordedSubjects({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: tamperedScope, rosterContext: realRoster.rosterContext, studentIds: [1] });
    const aRes = await fetchScopedAttendance({ supabase: checkMock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: tamperedScope, rosterContext: realRoster.rosterContext, studentIds: [1], date: '2026-08-10' });

    assert.equal(sRes.ok, false);
    assert.equal(gRes.ok, false);
    assert.equal(rRes.ok, false);
    assert.equal(aRes.ok, false);
    assert.equal(checkMock.queryLog.length, 0, 'Spoofed elevation must execute ZERO DB queries');

    assert.equal(
      getTeacherGradeAccess({
        profile: fx.regularTeacher,
        assignmentScope: tamperedScope,
        student: { student_record_id: 3, grade_level: 8, section_id: 'sec-26-8r', section_name: 'Ruby' },
        subject: 'Physics',
      }),
      'hidden'
    );
  });

  await testAsync('T42: Identical or missing enrollment timestamps with conflicting placements exclude the ambiguous student', async () => {
    // Pure helper unit verification
    const tieDiffSec = resolveAuthoritativeEnrollment([
      { id: 'u1', student_record_id: 90, grade_level: 7, section_id: 'sec-26-7d', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z' },
      { id: 'u2', student_record_id: 90, grade_level: 8, section_id: 'sec-26-8r', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z' },
    ]);
    assert.equal(tieDiffSec.ambiguous, true);
    assert.equal(tieDiffSec.authoritative, null);
    assert.equal(tieDiffSec.eligible, false);

    const missingTsConflict = resolveAuthoritativeEnrollment([
      { id: 'u3', student_record_id: 91, grade_level: 7, section_id: 'sec-26-7d', enrollment_status: 'Enrolled' },
      { id: 'u4', student_record_id: 91, grade_level: 7, section_id: 'sec-26-7d', enrollment_status: 'Dropped' },
    ]);
    assert.equal(missingTsConflict.ambiguous, true);
    assert.equal(missingTsConflict.eligible, false);

    // End-to-end through fetchScopedStudents
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 90, student_id: 'SYN-0090', lrn_id: '100000000090', first_name: 'Ambiguous', last_name: 'Placement', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      ],
      enrollments: [
        ...fx.tables.enrollments,
        { id: 'e-amb-1', student_record_id: 90, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z' },
        { id: 'e-amb-2', student_record_id: 90, grade_level: 8, section_id: 'sec-26-8r', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z' },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.ambiguousStudentCount, 1);
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2], 'Ambiguous student 90 must be excluded');
  });

  await testAsync('T43: Failure while resolving authoritative enrollment (Step 2) fails closed without falling back to Step 1 candidates', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables, {
      errorForQuery(entry) {
        if (
          entry.table === 'enrollments' &&
          entry.filters.some(f => f.op === 'in' && f.col === 'student_record_id')
        ) {
          return { message: 'Simulated DB failure on Step 2 authoritative enrollments' };
        }
        return null;
      },
    });
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, false);
    assert.ok(String(res.error || '').includes('Step 2 authoritative enrollments'));
    assert.deepEqual(res.students, [], 'Must NOT return Step 1 candidates when Step 2 fails');
    assert.equal(
      mock.queryLog.filter(q => q.table === 'students').length,
      0,
      'Must execute ZERO students queries when Step 2 authoritative enrollment resolution fails'
    );
  });

  await testAsync('T44: Teacher advising two separate grades receives section-specific and grade-specific recorded subjects', async () => {
    const fx = buildSyntheticSchoolFixture();
    // adviserTeacher (303) advises BOTH Grade 6 Araneta AND Grade 8 Loyalty
    const tables = {
      ...fx.tables,
      sections: [
        ...fx.tables.sections,
        { id: 'sec-26-8l', grade_level: 8, section_name: 'Loyalty', adviser_id: 303, status: 'Active', school_year_id: fx.sy2026.id },
      ],
      students: [
        ...fx.tables.students,
        { student_record_id: 44, student_id: 'SYN-0044', lrn_id: '100000000044', first_name: 'Eighth', last_name: 'LoyaltyStu', grade_level: 8, section_name: 'Loyalty', status: 'Active', is_archived: false },
      ],
      enrollments: [
        ...fx.tables.enrollments,
        { id: 'e-44', student_record_id: 44, grade_level: 8, section_id: 'sec-26-8l', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-02' },
      ],
      grades: [
        { grade_id: 441, student_record_id: 5, subject: 'Filipino 6', quarter: '1Q', quarter_grade: 90, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
        { grade_id: 442, student_record_id: 44, subject: 'Physics 8', quarter: '1Q', quarter_grade: 89, school_year_id: fx.sy2026.id, school_year: fx.sy2026.year_label },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
    });
    const rosterRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });

    const recRes = await fetchScopedRecordedSubjects({
      supabase: mock,
      profile: fx.adviserTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: rosterRes.students.map(s => s.student_record_id),
    });
    assert.equal(recRes.ok, true);
    assert.deepEqual(recRes.subjectsBySectionKey['6::araneta'], ['Filipino 6']);
    assert.deepEqual(recRes.subjectsBySectionKey['8::loyalty'], ['Physics 8']);
    assert.deepEqual(recRes.subjectsByGrade['6'], ['Filipino 6']);
    assert.deepEqual(recRes.subjectsByGrade['8'], ['Physics 8']);

    const grade6Subjects = getAuthorizedSubjectsForScope({
      assignmentScope: scope,
      gradeFilter: '6',
      sectionFilter: '6::Araneta',
      recordedAuthorizedSubjects: recRes.subjects,
      recordedSubjectsBySectionKey: recRes.subjectsBySectionKey,
      recordedSubjectsByGrade: recRes.subjectsByGrade,
    });
    assert.equal(grade6Subjects.includes('Filipino 6'), true);
    assert.equal(grade6Subjects.includes('Physics 8'), false, 'Grade 8 Physics must NOT leak into Grade 6 Araneta dropdown');

    const grade8Subjects = getAuthorizedSubjectsForScope({
      assignmentScope: scope,
      gradeFilter: '8',
      sectionFilter: '8::Loyalty',
      recordedAuthorizedSubjects: recRes.subjects,
      recordedSubjectsBySectionKey: recRes.subjectsBySectionKey,
      recordedSubjectsByGrade: recRes.subjectsByGrade,
    });
    assert.equal(grade8Subjects.includes('Physics 8'), true);
    assert.equal(grade8Subjects.includes('Filipino 6'), false, 'Grade 6 Filipino must NOT leak into Grade 8 Loyalty dropdown');
  });

  await testAsync('T45: Null-school-year and conflicting-identity schedules do not appear in TeacherSchedulesPage', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      schedules: [
        ...fx.tables.schedules,
        // Null S.Y. schedule -> must NOT auto-appear in 2026-2027
        {
          schedule_id: 451,
          faculty_record_id: 101,
          faculty_id: 101,
          teacher: fx.regularTeacher.email,
          grade_level: 7,
          section_id: 'sec-26-7d',
          section_name: 'Diamond',
          subject: 'NullSySubject',
          school_year_id: null,
          school_year: null,
        },
        // Same display name, different stable faculty_record_id -> must NOT appear
        {
          schedule_id: 452,
          faculty_record_id: 999,
          faculty_id: 999,
          teacher: 'other.elena@example.test',
          teacher_name: 'Elena Santos',
          grade_level: 8,
          section_id: 'sec-26-8r',
          section_name: 'Ruby',
          subject: 'OtherTeacherSubject',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
        // Display-name-only row -> must NOT appear
        {
          schedule_id: 453,
          faculty_record_id: null,
          faculty_id: null,
          teacher: 'Elena Santos',
          teacher_name: 'Elena Santos',
          grade_level: 8,
          section_id: 'sec-26-8r',
          section_name: 'Ruby',
          subject: 'NameOnlySubject',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
      ],
    };
    const mock = createMockSupabase(tables);
    const loaded = await fetchTeacherSchedules(mock, fx.regularTeacher, fx.sy2026, false, { throwOnError: true });
    const ids = loaded.map(s => s.schedule_id).sort((a, b) => a - b);
    assert.deepEqual(ids, [1, 2], 'Must exclude null-SY (451), conflicting-ID same-name (452), display-name-only (453), and conflicting-SY (3)');

    // Structural check on TeacherSchedulesPage.jsx alignment
    const tsCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherSchedulesPage.jsx'), 'utf8');
    assert.ok(tsCode.includes('fetchTeacherSchedules'), 'TeacherSchedulesPage must use shared fetchTeacherSchedules');
    assert.ok(tsCode.includes('createLatestRequestTracker'), 'TeacherSchedulesPage must guard async loads with createLatestRequestTracker');
    assert.ok(!tsCode.includes('const syMatches ='), 'TeacherSchedulesPage must not keep independent inline syMatches');
    assert.ok(!tsCode.includes('const isMySchedule ='), 'TeacherSchedulesPage must not keep independent inline isMySchedule');
    assert.ok(!tsCode.includes("'S.Y. 2025-2026'"), 'TeacherSchedulesPage must not hardcode S.Y. 2025-2026 fallback');
  });

  await testAsync('T46: Unauthorized route-state presets cannot expand Grades or Attendance authorization', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);
    const crossScope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
    });

    // Unauthorized grade + section preset (Grade 11 STEM A)
    assert.deepEqual(
      sanitizeTeacherSelection({
        assignmentScope: crossScope,
        gradeFilter: '11',
        sectionFilter: '11::STEM A',
        subject: 'Physics',
      }),
      { gradeFilter: '', sectionFilter: '', subject: '' }
    );

    // Cross-combination preset: Diamond (Math only) paired with Science (Ruby only) -> subject cleared even when allowedSubjects is omitted
    assert.deepEqual(
      sanitizeTeacherSelection({
        assignmentScope: crossScope,
        gradeFilter: '7',
        sectionFilter: '7::Diamond',
        subject: 'Science',
      }),
      { gradeFilter: '7', sectionFilter: '7::Diamond', subject: '' },
      'Cross-section subject preset (Diamond + Science) must be stripped'
    );

    // Valid authorized preset (Diamond + Mathematics) is preserved
    assert.deepEqual(
      sanitizeTeacherSelection({
        assignmentScope: crossScope,
        gradeFilter: '7',
        sectionFilter: '7::Diamond',
        subject: 'Mathematics',
      }),
      { gradeFilter: '7', sectionFilter: '7::Diamond', subject: 'Mathematics' }
    );

    // Structural check that Grades & Attendance validate presetSchoolYearId and sanitize route-state presets
    const tgCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'), 'utf8');
    const taCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'), 'utf8');
    assert.ok(tgCode.includes('presetSchoolYearId'), 'TeacherGradesPage must validate presetSchoolYearId');
    assert.ok(taCode.includes('presetSchoolYearId'), 'TeacherAttendancePage must validate presetSchoolYearId');
    assert.ok(tgCode.includes('sanitizeTeacherSelection'), 'TeacherGradesPage must sanitize route-state selections against assignmentScope');
    assert.ok(taCode.includes('sanitizeTeacherSelection'), 'TeacherAttendancePage must sanitize route-state selections against assignmentScope');
  });

  await testAsync('T47: Missing unrelated database column fails closed without triggering broader school-year compatibility fallback', async () => {
    const fx = buildSyntheticSchoolFixture();
    assert.equal(isSpecificMissingColumnError({ code: '42703', message: 'column attendance.remarks does not exist' }, ['school_year_id']), false);
    assert.equal(isSpecificMissingColumnError({ code: '42703', message: 'column attendance.school_year_id does not exist' }, ['school_year_id']), true);

    const setupMock = createMockSupabase(fx.tables);
    const scope = await resolveTeacherAssignmentScope({ supabase: setupMock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const rosterRes = await fetchScopedStudents({ supabase: setupMock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: scope, returnResult: true });

    // 1. Attendance query errors on unrelated column `remarks`
    const attMock = createMockSupabase(fx.tables, {
      errorForQuery: () => ({ code: '42703', message: 'column attendance.remarks does not exist' }),
    });
    const attRes = await fetchScopedAttendance({
      supabase: attMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1],
      date: '2026-08-10',
    });
    assert.equal(attRes.ok, false, 'Unrelated missing column on attendance must fail closed');
    assert.equal(attMock.queryLog.length, 1, 'Must NOT execute any fallback query on unrelated missing column');

    // 2. Grades query errors on unrelated column `custom_note`
    const grMock = createMockSupabase(fx.tables, {
      errorForQuery: () => ({ code: '42703', message: 'column grades.custom_note does not exist' }),
    });
    const grRes = await fetchScopedGrades({
      supabase: grMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      rosterContext: rosterRes.rosterContext,
      studentIds: [1],
      quarter: '1Q',
      subject: 'Mathematics',
    });
    assert.equal(grRes.ok, false, 'Unrelated missing column on grades must fail closed');
    assert.equal(grMock.queryLog.length, 1, 'Must NOT fall back to school_year text query on unrelated missing column');

    // 3. Schedules query errors on unrelated column `room_code`
    const schMock = createMockSupabase(fx.tables, {
      errorForQuery: () => ({ code: '42703', message: 'column schedules.room_code does not exist' }),
    });
    await assert.rejects(
      () => fetchTeacherSchedules(schMock, fx.regularTeacher, fx.sy2026, false, { throwOnError: true }),
      err => /room_code/.test(String(err?.message || ''))
    );
    assert.equal(schMock.queryLog.length, 1, 'Must NOT fall back on unrelated missing column in schedules');
  });

  await testAsync('T48: Valid explicit teaching assignment continues to work when another incomplete schedule exists', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      schedules: [
        ...fx.tables.schedules,
        // Extra incomplete blank-section Grade 8 schedule for regularTeacher
        {
          schedule_id: 4801,
          faculty_record_id: 101,
          faculty_id: 101,
          teacher: fx.regularTeacher.email,
          grade_level: 8,
          section_id: null,
          section_name: null,
          subject: 'History',
          school_year_id: fx.sy2026.id,
          school_year: fx.sy2026.year_label,
        },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    assert.equal(scope.ok, true);
    assert.equal(scope.incompleteSchedules.length, 1);
    assert.equal(scope.incompleteSchedules[0].reason, 'missing_section');
    assert.deepEqual(scope.authorizedGradeLevels, [7], 'Incomplete Grade 8 schedule must NOT add Grade 8');
    assert.deepEqual(scope.authorizedSections.map(s => s.section_name), ['Diamond']);

    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2], 'Valid Diamond assignment still returns its exact 2 students');
  });

  await testAsync('T49: Teacher without valid current identity cannot reuse a previously valid assignment scope in any loader', async () => {
    const fx = buildSyntheticSchoolFixture();
    const setupMock = createMockSupabase(fx.tables);
    const validScope = await resolveTeacherAssignmentScope({
      supabase: setupMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const validRoster = await fetchScopedStudents({
      supabase: setupMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: validScope,
      returnResult: true,
    });

    const checkMock = createMockSupabase(fx.tables);
    const badIdentities = [null, undefined, {}, { first_name: 'Elena', last_name: 'Santos' }, { role: 'Teacher' }];

    for (const badProf of badIdentities) {
      const sRes = await fetchScopedStudents({ supabase: checkMock, profile: badProf, currentSy: fx.sy2026, assignmentScope: validScope, returnResult: true });
      const gRes = await fetchScopedGrades({ supabase: checkMock, profile: badProf, currentSy: fx.sy2026, assignmentScope: validScope, rosterContext: validRoster.rosterContext, studentIds: [1], quarter: '1Q', subject: 'Mathematics' });
      const rRes = await fetchScopedRecordedSubjects({ supabase: checkMock, profile: badProf, currentSy: fx.sy2026, assignmentScope: validScope, rosterContext: validRoster.rosterContext, studentIds: [1] });
      const aRes = await fetchScopedAttendance({ supabase: checkMock, profile: badProf, currentSy: fx.sy2026, assignmentScope: validScope, rosterContext: validRoster.rosterContext, studentIds: [1], date: '2026-08-10' });

      assert.equal(sRes.ok, false);
      assert.equal(gRes.ok, false);
      assert.equal(rRes.ok, false);
      assert.equal(aRes.ok, false);
    }
    assert.equal(checkMock.queryLog.length, 0, 'Missing current teacher identity must execute ZERO DB queries even with a previously valid scope');
  });

  await testAsync('T50: Legitimate elevated teacher retains school-year-scoped access without receiving records from another school year', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      grades: [
        ...fx.tables.grades,
        // Historical 2025-2026 grade for student 3
        { grade_id: 501, student_record_id: 3, subject: 'Mathematics', quarter: '1Q', quarter_grade: 86, school_year_id: fx.sy2025.id, school_year: fx.sy2025.year_label },
      ],
      attendance: [
        ...fx.tables.attendance,
        // Historical 2025-2026 attendance for student 3
        { attendance_id: 502, student_record_id: 3, date: '2025-08-10', status: 'Present', school_year_id: fx.sy2025.id, school_year: fx.sy2025.year_label },
      ],
    };
    const mock = createMockSupabase(tables);

    // 1. Active 2026-2027 elevated scope
    const scope26 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
    });
    assert.equal(scope26.ok, true);
    assert.equal(scope26.isElevated, true);
    const roster26 = await fetchScopedStudents({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
      assignmentScope: scope26,
      returnResult: true,
    });
    assert.equal(roster26.ok, true);
    assert.equal(roster26.students.length, 6);

    const grades26 = await fetchScopedGrades({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
      assignmentScope: scope26,
      rosterContext: roster26.rosterContext,
      studentIds: roster26.students.map(s => s.student_record_id),
      quarter: '1Q',
      subject: '',
    });
    assert.equal(grades26.ok, true);
    assert.equal(grades26.data.some(g => g.grade_id === 501 || g.grade_id === 4), false, '2026-2027 grades must NEVER include 2025-2026 rows');
    assert.equal(grades26.data.every(g => g.school_year_id === fx.sy2026.id), true);

    const att26 = await fetchScopedAttendance({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
      assignmentScope: scope26,
      rosterContext: roster26.rosterContext,
      studentIds: roster26.students.map(s => s.student_record_id),
      date: '2026-08-10',
    });
    assert.equal(att26.ok, true);
    assert.equal(att26.data.some(a => a.school_year_id === fx.sy2025.id), false, '2026-2027 attendance must NEVER include conflicting 2025-2026 row');

    // 2. Historical 2025-2026 elevated scope
    const scope25 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    const roster25 = await fetchScopedStudents({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope25,
      returnResult: true,
    });
    assert.equal(roster25.ok, true);
    assert.deepEqual(roster25.students.map(s => s.student_record_id), [3], '2025-2026 elevated roster must include ONLY student 3 enrolled in 2025-2026');
    assert.equal(roster25.students[0].grade_level, 7);
    assert.equal(roster25.students[0].section_name, 'Diamond');

    const grades25 = await fetchScopedGrades({
      supabase: mock,
      profile: fx.coverageTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope25,
      rosterContext: roster25.rosterContext,
      studentIds: [3],
      quarter: '1Q',
      subject: '',
    });
    assert.equal(grades25.ok, true);
    assert.deepEqual(grades25.data.map(g => g.grade_id), [501], '2025-2026 elevated grades must return ONLY 2025-2026 grade_id 501');

    // Sanity check direct validation helper export
    const directSel = validateAuthorizedStudentSelection({
      profile: fx.coverageTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope25,
      rosterContext: roster25.rosterContext,
      studentIds: [3, 1], // 1 was NOT enrolled in 2025-2026
    });
    assert.equal(directSel.ok, true);
    assert.deepEqual(directSel.students.map(s => s.student_record_id), [3]);
  });

  console.log('----------------------------------------------------');
  console.log('TEST SUITE 10B: Batch T2.2 — Enrollment Transfer Accuracy (E01–E15)');
  console.log('----------------------------------------------------');

  await testAsync('E01: Older Diamond enrollment edited after a newer Ruby enrollment does not restore Diamond access', async () => {
    const fx = buildSyntheticSchoolFixture();
    // Exact reviewer reproduction: Record A (Diamond, created June 1, updated Sept 1) vs Record B (Ruby, created Aug 1, updated Aug 1)
    const recA = {
      id: 'enr-e01-diamond',
      student_record_id: 901,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Enrolled',
      created_at: '2026-06-01T08:00:00Z',
      updated_at: '2026-09-01T14:30:00Z',
    };
    const recB = {
      id: 'enr-e01-ruby',
      student_record_id: 901,
      grade_level: 8,
      section_id: 'sec-26-8r',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Enrolled',
      created_at: '2026-08-01T08:00:00Z',
      updated_at: '2026-08-01T08:00:00Z',
    };

    const resolved = resolveAuthoritativeEnrollment([recA, recB], {
      isHistoricalYear: false,
      schoolYearId: fx.sy2026.id,
    });
    assert.equal(resolved.ambiguous, false);
    assert.equal(resolved.eligible, true);
    assert.equal(resolved.authoritative?.id, 'enr-e01-ruby');
    assert.equal(resolved.authoritative?.section_id, 'sec-26-8r');

    // End-to-end verification through fetchScopedStudents:
    // Diamond teacher (regularTeacher) must NOT see student 901; Ruby teacher (crossComboTeacher) MUST see student 901.
    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        {
          student_record_id: 901,
          student_id: 'SYN-0901',
          lrn_id: '100000000901',
          first_name: 'Edited',
          last_name: 'OldDiamond',
          grade_level: 8,
          section_name: 'Ruby',
          status: 'Active',
          is_archived: false,
        },
      ],
      enrollments: [...fx.tables.enrollments, recA, recB],
    };

    const diamondMock = createMockSupabase(tables);
    const diamondScope = await resolveTeacherAssignmentScope({
      supabase: diamondMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const diamondRes = await fetchScopedStudents({
      supabase: diamondMock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: diamondScope,
      returnResult: true,
    });
    assert.equal(diamondRes.ok, true);
    assert.deepEqual(
      diamondRes.students.map(s => s.student_record_id),
      [1, 2],
      'Editing older Diamond enrollment must NOT restore Diamond access'
    );
    const diamondFetchedStuIds = diamondMock.queryLog
      .filter(q => q.table === 'students')
      .flatMap(q => q.returnedRows.map(r => r.student_record_id));
    assert.equal(
      diamondFetchedStuIds.includes(901),
      false,
      'Student 901 profile must never be fetched for Diamond teacher'
    );
    // Verify enrollments SELECT projection does not even rely on updated_at
    const enrSelects = diamondMock.queryLog.filter(q => q.table === 'enrollments');
    assert.ok(enrSelects.length > 0);
    for (const q of enrSelects) {
      assert.equal(
        String(q.select || '').includes('updated_at'),
        false,
        'Enrollment roster query must not depend on updated_at for placement'
      );
    }

    const rubyMock = createMockSupabase(tables);
    const rubyScope = await resolveTeacherAssignmentScope({
      supabase: rubyMock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
    });
    const rubyRes = await fetchScopedStudents({
      supabase: rubyMock,
      profile: fx.crossComboTeacher,
      currentSy: fx.sy2026,
      assignmentScope: rubyScope,
      returnResult: true,
    });
    assert.equal(rubyRes.ok, true);
    assert.equal(
      rubyRes.students.some(s => s.student_record_id === 901 && s.section_id === 'sec-26-8r'),
      true,
      'Ruby teacher must retain legitimate access to transferred student 901'
    );
  });

  await testAsync('E02: Newer authoritative placement supersedes older placement per verified lifecycle rules (never ID order)', async () => {
    // Older row intentionally carries a higher numeric ID and lexicographically larger UUID than the newer row
    const resolvedByCreated = resolveAuthoritativeEnrollment(
      [
        {
          id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
          student_record_id: 902,
          grade_level: 7,
          section_id: 'sec-26-7d',
          school_year_id: 'sy-2026-uuid',
          enrollment_status: 'Enrolled',
          created_at: '2026-06-01T08:00:00Z',
          date_enrolled: '2026-06-01',
        },
        {
          id: '00000000-0000-0000-0000-000000000001',
          student_record_id: 902,
          grade_level: 8,
          section_id: 'sec-26-8r',
          school_year_id: 'sy-2026-uuid',
          enrollment_status: 'Enrolled',
          created_at: '2026-07-20T09:00:00Z',
          date_enrolled: '2026-07-20',
        },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(resolvedByCreated.ambiguous, false);
    assert.equal(resolvedByCreated.eligible, true);
    assert.equal(resolvedByCreated.authoritative?.section_id, 'sec-26-8r');
    assert.equal(resolvedByCreated.reason, 'latest_created_at');

    // Legacy fallback: when ALL competing rows lack created_at but ALL have valid date_enrolled
    const resolvedByDate = resolveAuthoritativeEnrollment(
      [
        {
          id: 9999,
          student_record_id: 902,
          grade_level: 7,
          section_id: 'sec-26-7d',
          school_year_id: 'sy-2026-uuid',
          enrollment_status: 'Enrolled',
          date_enrolled: '2026-06-01',
          updated_at: '2026-10-01T00:00:00Z',
        },
        {
          id: 1,
          student_record_id: 902,
          grade_level: 8,
          section_id: 'sec-26-8r',
          school_year_id: 'sy-2026-uuid',
          enrollment_status: 'Enrolled',
          date_enrolled: '2026-08-15',
          updated_at: '2026-08-15T00:00:00Z',
        },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(resolvedByDate.ambiguous, false);
    assert.equal(resolvedByDate.eligible, true);
    assert.equal(resolvedByDate.authoritative?.section_id, 'sec-26-8r');
    assert.equal(resolvedByDate.reason, 'latest_date_enrolled');
  });

  await testAsync('E03: Newer authoritative Dropped enrollment prevents access through an older active enrollment', async () => {
    const fx = buildSyntheticSchoolFixture();
    const olderActive = {
      id: 'enr-e03-active',
      student_record_id: 903,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Enrolled',
      created_at: '2026-06-01T08:00:00Z',
      updated_at: '2026-10-05T08:00:00Z', // Later edit on older active row must NOT beat newer Dropped row
    };
    const newerDropped = {
      id: 'enr-e03-dropped',
      student_record_id: 903,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Dropped',
      created_at: '2026-07-15T08:00:00Z',
      updated_at: '2026-07-15T08:00:00Z',
    };

    const resolved = resolveAuthoritativeEnrollment([olderActive, newerDropped], {
      schoolYearId: fx.sy2026.id,
    });
    assert.equal(resolved.ambiguous, false);
    assert.equal(resolved.eligible, false);
    assert.equal(resolved.authoritative?.id, 'enr-e03-dropped');

    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 903, student_id: 'SYN-0903', lrn_id: '100000000903', first_name: 'Withdrawn', last_name: 'Student', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      ],
      enrollments: [...fx.tables.enrollments, olderActive, newerDropped],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const res = await fetchScopedStudents({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: scope, returnResult: true });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2]);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'students').flatMap(q => q.returnedRows).some(r => r.student_record_id === 903),
      false,
      'Dropped student 903 profile must not be fetched'
    );
  });

  await testAsync('E04: Transferred-out student is excluded despite an older assigned-section enrollment', async () => {
    const fx = buildSyntheticSchoolFixture();
    const olderDiamond = {
      id: 'enr-e04-diamond',
      student_record_id: 904,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Enrolled',
      created_at: '2026-06-01T08:00:00Z',
      updated_at: '2026-10-01T08:00:00Z',
    };
    const newerTransferredOut = {
      id: 'enr-e04-tout',
      student_record_id: 904,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Transferred Out',
      created_at: '2026-08-10T08:00:00Z',
    };

    const resolved = resolveAuthoritativeEnrollment([olderDiamond, newerTransferredOut], {
      schoolYearId: fx.sy2026.id,
    });
    assert.equal(resolved.ambiguous, false);
    assert.equal(resolved.eligible, false);
    assert.equal(resolved.authoritative?.id, 'enr-e04-tout');

    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 904, student_id: 'SYN-0904', lrn_id: '100000000904', first_name: 'Left', last_name: 'School', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      ],
      enrollments: [...fx.tables.enrollments, olderDiamond, newerTransferredOut],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const res = await fetchScopedStudents({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: scope, returnResult: true });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2]);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'students').flatMap(q => q.returnedRows).some(r => r.student_record_id === 904),
      false
    );
  });

  await testAsync('E05: Ambiguous competing enrollment records fail closed with non-PII ambiguity diagnostics', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 905, student_id: 'SYN-0905', lrn_id: '100000000905', first_name: 'SecretName', last_name: 'AmbiguousCase', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      ],
      enrollments: [
        ...fx.tables.enrollments,
        { id: 'e-905-a', student_record_id: 905, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-10T08:00:00Z', updated_at: '2026-09-01T08:00:00Z' },
        { id: 'e-905-b', student_record_id: 905, grade_level: 8, section_id: 'sec-26-8r', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-10T08:00:00Z', updated_at: '2026-06-10T08:00:00Z' },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const res = await fetchScopedStudents({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: scope, returnResult: true });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2]);
    assert.equal(res.ambiguousStudentCount, 1);
    assert.equal(res.ambiguousReasonCounts?.tied_created_at, 1);
    // Diagnostic object must never contain PII
    const diagJson = JSON.stringify(res.ambiguousReasonCounts || {});
    assert.equal(diagJson.includes('SecretName'), false);
    assert.equal(diagJson.includes('AmbiguousCase'), false);
    assert.equal(diagJson.includes('905'), false);
  });

  await testAsync('E06: Identical timestamps with conflicting sections do not silently select a placement via updated_at or ID', async () => {
    const tiedCreated = resolveAuthoritativeEnrollment(
      [
        { id: 1, student_record_id: 906, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z', updated_at: '2026-09-01T08:00:00Z' },
        { id: 99999, student_record_id: 906, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z', updated_at: '2026-06-05T08:00:00Z' },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(tiedCreated.ambiguous, true);
    assert.equal(tiedCreated.authoritative, null);
    assert.equal(tiedCreated.eligible, false);
    assert.equal(tiedCreated.reason, 'tied_created_at');

    const tiedDateOnly = resolveAuthoritativeEnrollment(
      [
        { id: '00000001-0000-0000-0000-000000000001', student_record_id: 906, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', updated_at: '2026-10-01T00:00:00Z' },
        { id: 'ffffffff-ffff-ffff-ffff-ffffffffffff', student_record_id: 906, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', date_enrolled: '2026-06-05', updated_at: '2026-06-05T00:00:00Z' },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(tiedDateOnly.ambiguous, true);
    assert.equal(tiedDateOnly.authoritative, null);
    assert.equal(tiedDateOnly.eligible, false);
    assert.equal(tiedDateOnly.reason, 'tied_date_enrolled');
  });

  await testAsync('E07: Missing chronology, mixed chronology, and contradictory placements fail closed safely', async () => {
    // 1. Missing created_at and date_enrolled (even with updated_at present!)
    const updatedOnlyConflict = resolveAuthoritativeEnrollment(
      [
        { id: 'm1', student_record_id: 907, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', updated_at: '2026-09-01T08:00:00Z' },
        { id: 'm2', student_record_id: 907, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', updated_at: '2026-08-01T08:00:00Z' },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(updatedOnlyConflict.ambiguous, true);
    assert.equal(updatedOnlyConflict.authoritative, null);
    assert.equal(updatedOnlyConflict.eligible, false);
    assert.equal(updatedOnlyConflict.reason, 'missing_chronology');

    // 2. Mixed chronology: one row has created_at, competing row lacks created_at
    const mixedChronology = resolveAuthoritativeEnrollment(
      [
        { id: 'm3', student_record_id: 907, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-01T08:00:00Z' },
        { id: 'm4', student_record_id: 907, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', date_enrolled: '2026-06-01' },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(mixedChronology.ambiguous, true);
    assert.equal(mixedChronology.authoritative, null);
    assert.equal(mixedChronology.eligible, false);
    assert.equal(mixedChronology.reason, 'incomplete_chronology');

    // 3. Contradictory chronology: newer created_at carries strictly earlier date_enrolled than competing placement
    const contradictoryChronology = resolveAuthoritativeEnrollment(
      [
        { id: 'm5', student_record_id: 907, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-07-15T08:00:00Z', date_enrolled: '2026-07-15' },
        { id: 'm6', student_record_id: 907, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-20T08:00:00Z', date_enrolled: '2026-06-01' },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(contradictoryChronology.ambiguous, true);
    assert.equal(contradictoryChronology.authoritative, null);
    assert.equal(contradictoryChronology.eligible, false);
    assert.equal(contradictoryChronology.reason, 'contradictory_chronology');
  });

  await testAsync('E08: Known enrollment status capitalization and whitespace variants behave consistently', async () => {
    assert.equal(isEnrollmentStatusEligible('  eNrOlLeD  '), true);
    assert.equal(isEnrollmentStatusEligible('  APPROVED '), true);
    assert.equal(isEnrollmentStatusEligible('Active'), true);
    assert.equal(isEnrollmentStatusEligible('  transferred   out  '), false);
    assert.equal(isEnrollmentStatusEligible('  DrOpPeD '), false);
    assert.equal(isEnrollmentStatusEligible('  WITHDRAWN '), false);
    assert.equal(isEnrollmentStatusEligible('  GrAdUaTeD  ', { isHistoricalYear: false }), false);
    assert.equal(isEnrollmentStatusEligible('  GrAdUaTeD  ', { isHistoricalYear: true }), true);

    // Equivalent duplicate rows differing only in status casing/whitespace do NOT trigger false ambiguity
    const eqRes = resolveAuthoritativeEnrollment(
      [
        { id: 'eq1', student_record_id: 908, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z' },
        { id: 'eq2', student_record_id: 908, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: '  enrolled  ', created_at: '2026-06-01T08:00:00Z' },
      ],
      { schoolYearId: 'sy-2026-uuid' }
    );
    assert.equal(eqRes.ambiguous, false);
    assert.equal(eqRes.eligible, true);
  });

  await testAsync('E09: Currently graduated student retains legitimate historical enrollment visibility without using current profile placement', async () => {
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      // Give regularTeacher a historical 2025-2026 Grade 7 Diamond schedule
      schedules: [
        ...fx.tables.schedules,
        {
          schedule_id: 9091,
          faculty_record_id: 101,
          faculty_id: 101,
          teacher_name: 'Elena Santos',
          grade_level: 7,
          section_id: 'sec-25-7d',
          section_name: 'Diamond',
          subject: 'Mathematics',
          school_year_id: fx.sy2025.id,
          school_year: fx.sy2025.year_label,
        },
      ],
      students: [
        ...fx.tables.students,
        {
          student_record_id: 909,
          student_id: 'SYN-0909',
          lrn_id: '100000000909',
          first_name: 'Alumni',
          last_name: 'GraduatedLater',
          grade_level: 12,
          section_name: 'Graduated',
          status: 'Graduated',
          is_archived: true,
        },
      ],
      enrollments: [
        ...fx.tables.enrollments,
        {
          id: 'e-909-25',
          student_record_id: 909,
          grade_level: 7,
          section_id: 'sec-25-7d',
          school_year_id: fx.sy2025.id,
          enrollment_status: 'Graduated',
          created_at: '2025-06-01T08:00:00Z',
        },
      ],
    };

    const mock = createMockSupabase(tables);
    // Historical year 2025-2026: MUST retain visibility with historical Grade 7 Diamond placement
    const scope25 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
    });
    const histRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2025,
      isHistoricalYear: true,
      assignmentScope: scope25,
      returnResult: true,
    });
    assert.equal(histRes.ok, true);
    const histStu = histRes.students.find(s => s.student_record_id === 909);
    assert.ok(histStu, 'Graduated student must remain visible in historical school year 2025-2026');
    assert.equal(histStu.grade_level, 7, 'Must preserve historical grade_level rather than current profile grade 12');
    assert.equal(histStu.section_name, 'Diamond', 'Must preserve historical section rather than current profile section');

    // Active year 2026-2027: graduated student must NOT leak into active roster
    const scope26 = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
    });
    const activeRes = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      isHistoricalYear: false,
      assignmentScope: scope26,
      returnResult: true,
    });
    assert.equal(activeRes.ok, true);
    assert.equal(activeRes.students.some(s => s.student_record_id === 909), false);
  });

  await testAsync('E10: Enrollments from another school year do not influence the selected year placement', async () => {
    const rows = [
      {
        id: 'e-sy26',
        student_record_id: 910,
        grade_level: 7,
        section_id: 'sec-26-7d',
        school_year_id: 'sy-2026-uuid',
        enrollment_status: 'Enrolled',
        created_at: '2026-06-01T08:00:00Z',
      },
      // Newer created_at row belonging to a DIFFERENT school year must be ignored when resolving sy-2026-uuid
      {
        id: 'e-sy25-late',
        student_record_id: 910,
        grade_level: 8,
        section_id: 'sec-25-8r',
        school_year_id: 'sy-2025-uuid',
        enrollment_status: 'Dropped',
        created_at: '2026-11-01T08:00:00Z',
      },
    ];
    const resolved26 = resolveAuthoritativeEnrollment(rows, {
      schoolYearId: 'sy-2026-uuid',
      isHistoricalYear: false,
    });
    assert.equal(resolved26.ambiguous, false);
    assert.equal(resolved26.eligible, true);
    assert.equal(resolved26.authoritative?.id, 'e-sy26');
    assert.equal(resolved26.authoritative?.section_id, 'sec-26-7d');

    // Without explicit schoolYearId, mixed school years fail closed rather than mixing years
    const mixedWithoutFilter = resolveAuthoritativeEnrollment(rows);
    assert.equal(mixedWithoutFilter.ambiguous, true);
    assert.equal(mixedWithoutFilter.eligible, false);
    assert.equal(mixedWithoutFilter.reason, 'mixed_school_years');
  });

  await testAsync('E11: Ordinary valid single enrollment continues to resolve correctly', async () => {
    const single = {
      id: 'e-single-1',
      student_record_id: 911,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: 'sy-2026-uuid',
      enrollment_status: 'Enrolled',
      created_at: '2026-06-02T08:00:00Z',
    };
    const res = resolveAuthoritativeEnrollment([single], {
      schoolYearId: 'sy-2026-uuid',
      isHistoricalYear: false,
    });
    assert.equal(res.ambiguous, false);
    assert.equal(res.eligible, true);
    assert.equal(res.authoritative?.id, 'e-single-1');
    assert.equal(res.reason, 'single_enrollment');

    // Legacy single row without created_at (only updated_at) still resolves cleanly when unambiguous
    const singleLegacy = {
      id: 'e-single-legacy',
      student_record_id: 911,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: 'sy-2026-uuid',
      enrollment_status: 'Enrolled',
      updated_at: '2026-06-02T08:00:00Z',
    };
    const resLegacy = resolveAuthoritativeEnrollment([singleLegacy], {
      schoolYearId: 'sy-2026-uuid',
      isHistoricalYear: false,
    });
    assert.equal(resLegacy.ambiguous, false);
    assert.equal(resLegacy.eligible, true);
    assert.equal(resLegacy.authoritative?.id, 'e-single-legacy');
  });

  await testAsync('E12: Students with unresolved placement are excluded BEFORE protected student data is requested', async () => {
    const fx = buildSyntheticSchoolFixture();
    // Section contains ONLY one student whose placement is unresolved -> ZERO students table queries may run
    const tablesOnlyAmbiguous = {
      ...fx.tables,
      students: [
        {
          student_record_id: 912,
          student_id: 'SYN-0912',
          lrn_id: '100000000912',
          first_name: 'Protected',
          last_name: 'PiiNeverFetched',
          grade_level: 7,
          section_name: 'Diamond',
          email: 'protected.912@example.test',
          guardian_contact: '09000000912',
          status: 'Active',
          is_archived: false,
        },
      ],
      enrollments: [
        { id: 'e-912-a', student_record_id: 912, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z' },
        { id: 'e-912-b', student_record_id: 912, grade_level: 8, section_id: 'sec-26-8r', school_year_id: fx.sy2026.id, enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z' },
      ],
    };

    const mock = createMockSupabase(tablesOnlyAmbiguous);
    const scope = await resolveTeacherAssignmentScope({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
    });
    const res = await fetchScopedStudents({
      supabase: mock,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scope,
      includeFullProfile: true,
      returnResult: true,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students, []);
    assert.equal(res.ambiguousStudentCount, 1);
    assert.equal(
      mock.queryLog.filter(q => q.table === 'students').length,
      0,
      'ZERO students queries may execute when every candidate student has unresolved placement'
    );

    // Mixed section (valid students 1, 2 + ambiguous student 912): students query .in() filter must NOT even request 912
    const tablesMixed = {
      ...fx.tables,
      students: [...fx.tables.students, tablesOnlyAmbiguous.students[0]],
      enrollments: [...fx.tables.enrollments, ...tablesOnlyAmbiguous.enrollments],
    };
    const mockMixed = createMockSupabase(tablesMixed);
    const scopeMixed = await resolveTeacherAssignmentScope({ supabase: mockMixed, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const resMixed = await fetchScopedStudents({
      supabase: mockMixed,
      profile: fx.regularTeacher,
      currentSy: fx.sy2026,
      assignmentScope: scopeMixed,
      returnResult: true,
    });
    assert.equal(resMixed.ok, true);
    assert.deepEqual(resMixed.students.map(s => s.student_record_id), [1, 2]);
    const studentQueries = mockMixed.queryLog.filter(q => q.table === 'students');
    assert.equal(studentQueries.length, 1);
    const requestedStuIds = studentQueries.flatMap(q =>
      q.filters.filter(f => f.op === 'in' && f.col === 'student_record_id').flatMap(f => f.vals)
    );
    assert.equal(requestedStuIds.includes(912), false, 'Ambiguous student 912 must not even be requested in students query filter');
  });

  await testAsync('E13: Authoritative re-enrollment after legitimate withdrawal grants access only to the new placement', async () => {
    const fx = buildSyntheticSchoolFixture();
    // EnrollmentPage One Section Limit allows creating a new Enrolled row in the same S.Y. after Dropped/Transferred Out
    const withdrawnDiamond = {
      id: 'e-913-dropped',
      student_record_id: 913,
      grade_level: 7,
      section_id: 'sec-26-7d',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Dropped',
      created_at: '2026-06-01T08:00:00Z',
      updated_at: '2026-10-15T08:00:00Z', // Later admin note edit on old Dropped row must not override re-enrollment
    };
    const reEnrolledRuby = {
      id: 'e-913-reenrolled',
      student_record_id: 913,
      grade_level: 8,
      section_id: 'sec-26-8r',
      school_year_id: fx.sy2026.id,
      enrollment_status: 'Enrolled',
      enrollment_type: 'Returnee',
      created_at: '2026-09-01T08:00:00Z',
    };

    const resolved = resolveAuthoritativeEnrollment([withdrawnDiamond, reEnrolledRuby], {
      schoolYearId: fx.sy2026.id,
    });
    assert.equal(resolved.ambiguous, false);
    assert.equal(resolved.eligible, true);
    assert.equal(resolved.authoritative?.id, 'e-913-reenrolled');
    assert.equal(resolved.authoritative?.section_id, 'sec-26-8r');

    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 913, student_id: 'SYN-0913', lrn_id: '100000000913', first_name: 'Returning', last_name: 'Learner', grade_level: 8, section_name: 'Ruby', status: 'Active', is_archived: false },
      ],
      enrollments: [...fx.tables.enrollments, withdrawnDiamond, reEnrolledRuby],
    };

    // Previous withdrawn section teacher (Diamond) must NOT see student 913
    const mockDiamond = createMockSupabase(tables);
    const scopeDiamond = await resolveTeacherAssignmentScope({ supabase: mockDiamond, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const resDiamond = await fetchScopedStudents({ supabase: mockDiamond, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: scopeDiamond, returnResult: true });
    assert.equal(resDiamond.students.some(s => s.student_record_id === 913), false);

    // New re-enrolled section teacher (Ruby / crossComboTeacher) MUST see student 913
    const mockRuby = createMockSupabase(tables);
    const scopeRuby = await resolveTeacherAssignmentScope({ supabase: mockRuby, profile: fx.crossComboTeacher, currentSy: fx.sy2026 });
    const resRuby = await fetchScopedStudents({ supabase: mockRuby, profile: fx.crossComboTeacher, currentSy: fx.sy2026, assignmentScope: scopeRuby, returnResult: true });
    assert.equal(resRuby.students.some(s => s.student_record_id === 913 && s.section_id === 'sec-26-8r'), true);
  });

  await testAsync('E14: Unknown or missing enrollment status does not silently expand authorization', async () => {
    const invalidStatuses = [null, undefined, '', '   ', 'Pending', 'Suspended', 'UnknownLegacy', 'On Hold'];
    for (const badStatus of invalidStatuses) {
      assert.equal(
        isEnrollmentStatusEligible(badStatus, { isHistoricalYear: false }),
        false,
        `Status ${JSON.stringify(badStatus)} must NOT be eligible in active year`
      );
      assert.equal(
        isEnrollmentStatusEligible(badStatus, { isHistoricalYear: true }),
        false,
        `Status ${JSON.stringify(badStatus)} must NOT be eligible in historical year`
      );
      const res = resolveAuthoritativeEnrollment(
        [
          {
            id: 'e-bad-status',
            student_record_id: 914,
            grade_level: 7,
            section_id: 'sec-26-7d',
            school_year_id: 'sy-2026-uuid',
            enrollment_status: badStatus,
            created_at: '2026-06-05T08:00:00Z',
          },
        ],
        { schoolYearId: 'sy-2026-uuid' }
      );
      assert.equal(res.eligible, false, `Single row with status ${JSON.stringify(badStatus)} must fail closed`);
    }

    // End-to-end check: student with missing or unknown status in Diamond must NOT appear in roster or fetch students table
    const fx = buildSyntheticSchoolFixture();
    const tables = {
      ...fx.tables,
      students: [
        ...fx.tables.students,
        { student_record_id: 914, student_id: 'SYN-0914', lrn_id: '100000000914', first_name: 'NullStatus', last_name: 'Student', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
        { student_record_id: 915, student_id: 'SYN-0915', lrn_id: '100000000915', first_name: 'UnknownStatus', last_name: 'Student', grade_level: 7, section_name: 'Diamond', status: 'Active', is_archived: false },
      ],
      enrollments: [
        ...fx.tables.enrollments,
        { id: 'e-914', student_record_id: 914, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: null, created_at: '2026-06-05T08:00:00Z' },
        { id: 'e-915', student_record_id: 915, grade_level: 7, section_id: 'sec-26-7d', school_year_id: fx.sy2026.id, enrollment_status: 'Pending', created_at: '2026-06-05T08:00:00Z' },
      ],
    };
    const mock = createMockSupabase(tables);
    const scope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const res = await fetchScopedStudents({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: scope, returnResult: true });
    assert.equal(res.ok, true);
    assert.deepEqual(res.students.map(s => s.student_record_id), [1, 2]);
    const fetchedIds = mock.queryLog.filter(q => q.table === 'students').flatMap(q => q.returnedRows.map(r => r.student_record_id));
    assert.equal(fetchedIds.includes(914), false);
    assert.equal(fetchedIds.includes(915), false);
  });

  await testAsync('E15: Existing teaching, advisory, and elevated-access rules remain unchanged', async () => {
    const fx = buildSyntheticSchoolFixture();
    const mock = createMockSupabase(fx.tables);

    // 1. Regular subject teacher: edit taught subject in Diamond, hidden elsewhere
    const regScope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026 });
    const regRoster = await fetchScopedStudents({ supabase: mock, profile: fx.regularTeacher, currentSy: fx.sy2026, assignmentScope: regScope, returnResult: true });
    assert.deepEqual(regRoster.students.map(s => s.student_record_id), [1, 2]);
    assert.equal(getTeacherGradeAccess({ profile: fx.regularTeacher, assignmentScope: regScope, student: regRoster.students[0], subject: 'Mathematics' }), 'edit');
    assert.equal(getTeacherGradeAccess({ profile: fx.regularTeacher, assignmentScope: regScope, student: regRoster.students[0], subject: 'English' }), 'hidden');

    // 2. Class adviser: edit taught subject (Mathematics) in Araneta, view-only other subjects (English) in Araneta, hidden outside Araneta
    const advScope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.adviserTeacher, currentSy: fx.sy2026 });
    const advRoster = await fetchScopedStudents({ supabase: mock, profile: fx.adviserTeacher, currentSy: fx.sy2026, assignmentScope: advScope, returnResult: true });
    assert.deepEqual(advRoster.students.map(s => s.student_record_id), [5]);
    assert.equal(getTeacherGradeAccess({ profile: fx.adviserTeacher, assignmentScope: advScope, student: advRoster.students[0], subject: 'Mathematics' }), 'edit');
    assert.equal(getTeacherGradeAccess({ profile: fx.adviserTeacher, assignmentScope: advScope, student: advRoster.students[0], subject: 'English' }), 'view_advisory');
    assert.equal(getTeacherGradeAccess({ profile: fx.adviserTeacher, assignmentScope: advScope, student: regRoster.students[0], subject: 'Mathematics' }), 'hidden');

    // 3. Elevated coverage-authorized teacher: full S.Y. active roster + edit access
    const covScope = await resolveTeacherAssignmentScope({ supabase: mock, profile: fx.coverageTeacher, currentSy: fx.sy2026 });
    const covRoster = await fetchScopedStudents({ supabase: mock, profile: fx.coverageTeacher, currentSy: fx.sy2026, assignmentScope: covScope, returnResult: true });
    assert.deepEqual(covRoster.students.map(s => s.student_record_id).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
    assert.equal(getTeacherGradeAccess({ profile: fx.coverageTeacher, assignmentScope: covScope, student: covRoster.students[0], subject: 'Physics' }), 'edit');
  });

  console.log('----------------------------------------------------');
  console.log('TEST SUITE 10C: Batch T2.2.1 — Deterministic Enrollment Resolution (E16–E20)');
  console.log('----------------------------------------------------');

  function getPermutations(items) {
    if (items.length <= 1) return [items.slice()];
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const rest = items.slice(0, i).concat(items.slice(i + 1));
      for (const sub of getPermutations(rest)) {
        out.push([items[i], ...sub]);
      }
    }
    return out;
  }

  function decisionKey(res) {
    return {
      eligible: res.eligible,
      ambiguous: res.ambiguous,
      sectionId: res.authoritative?.section_id ?? null,
      gradeLevel: res.authoritative?.grade_level ?? null,
      reason: res.reason,
    };
  }

  await testAsync('E16: All six permutations of the three-row conflicting-date_enrolled scenario produce identical authorization decisions', async () => {
    const recA = {
      id: 'enr-e16-a',
      student_record_id: 916,
      grade_level: 7,
      section_id: 'sec-26-7d', // Diamond
      school_year_id: 'sy-2026-uuid',
      enrollment_status: 'Enrolled',
      created_at: '2026-06-01T08:00:00Z',
      date_enrolled: '2026-07-01',
    };
    const recB = {
      id: 'enr-e16-b',
      student_record_id: 916,
      grade_level: 8,
      section_id: 'sec-26-8r', // Ruby
      school_year_id: 'sy-2026-uuid',
      enrollment_status: 'Enrolled',
      created_at: '2026-08-01T08:00:00Z',
      date_enrolled: '2026-06-15',
    };
    const recC = {
      id: 'enr-e16-c',
      student_record_id: 916,
      grade_level: 8,
      section_id: 'sec-26-8r', // Ruby
      school_year_id: 'sy-2026-uuid',
      enrollment_status: 'Enrolled',
      created_at: '2026-08-01T08:00:00Z',
      date_enrolled: '2026-08-01',
    };

    const perms = getPermutations([recA, recB, recC]);
    assert.equal(perms.length, 6);
    const expected = {
      eligible: false,
      ambiguous: true,
      sectionId: null,
      gradeLevel: null,
      reason: 'contradictory_chronology',
    };
    for (const perm of perms) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), expected, 'Every permutation must fail closed identically');
    }

    // Also verify variant where one equally recent candidate omits date_enrolled while another contradicts A
    const recCNoDate = { ...recC, id: 'enr-e16-c-nodate', date_enrolled: null };
    for (const perm of getPermutations([recA, recB, recCNoDate])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), expected, 'Missing date_enrolled on one top row must not mask contradiction on sibling top row');
    }

    // End-to-end check through fetchScopedStudents for both [A, B, C] and [A, C, B]: neither Diamond nor Ruby sees 916
    const fx = buildSyntheticSchoolFixture();
    for (const order of [[recA, recB, recC], [recA, recC, recB]]) {
      const tables = {
        ...fx.tables,
        students: [
          ...fx.tables.students,
          { student_record_id: 916, student_id: 'SYN-0916', lrn_id: '100000000916', first_name: 'Order', last_name: 'Invariant', grade_level: 8, section_name: 'Ruby', status: 'Active', is_archived: false },
        ],
        enrollments: [...fx.tables.enrollments, ...order],
      };
      for (const teacher of [fx.regularTeacher, fx.crossComboTeacher]) {
        const mock = createMockSupabase(tables);
        const scope = await resolveTeacherAssignmentScope({ supabase: mock, profile: teacher, currentSy: fx.sy2026 });
        const rosterRes = await fetchScopedStudents({ supabase: mock, profile: teacher, currentSy: fx.sy2026, assignmentScope: scope, returnResult: true });
        assert.equal(rosterRes.ok, true);
        assert.equal(rosterRes.students.some(s => s.student_record_id === 916), false, 'Ambiguous 916 must be excluded regardless of input order');
        assert.equal(rosterRes.ambiguousStudentCount, 1);
        assert.equal(rosterRes.ambiguousReasonCounts?.contradictory_chronology, 1);
      }
    }
  });

  await testAsync('E17: Duplicate equivalent enrollment rows remain eligible without depending on input ordering', async () => {
    // Case 1: Pure equivalent duplicate rows differing in whitespace/casing, created_at, and date_enrolled
    const dup1 = { id: 'dup-1', student_record_id: 917, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z', date_enrolled: '2026-06-01' };
    const dup2 = { id: 'dup-2', student_record_id: 917, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: '  enrolled ', created_at: '2026-06-05T08:00:00Z', date_enrolled: '2026-06-05' };
    const dup3 = { id: 'dup-3', student_record_id: 917, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'ENROLLED', created_at: '2026-06-05T08:00:00Z', date_enrolled: '2026-06-04' };

    const expectedPure = {
      eligible: true,
      ambiguous: false,
      sectionId: 'sec-26-7d',
      gradeLevel: 7,
      reason: 'equivalent_enrollments',
    };
    for (const perm of getPermutations([dup1, dup2, dup3])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), expectedPure);
    }

    // Case 2: Older Diamond row superseded by TWO equally recent Ruby rows where NEITHER contradicts Diamond's date_enrolled
    const oldDiamond = { id: 'e17-a', student_record_id: 917, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z', date_enrolled: '2026-06-01' };
    const ruby1 = { id: 'e17-b', student_record_id: 917, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-01T08:00:00Z', date_enrolled: '2026-07-15' };
    const ruby2 = { id: 'e17-c', student_record_id: 917, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-01T08:00:00Z', date_enrolled: '2026-08-01' };

    const expectedRuby = {
      eligible: true,
      ambiguous: false,
      sectionId: 'sec-26-8r',
      gradeLevel: 8,
      reason: 'latest_created_at',
    };
    for (const perm of getPermutations([oldDiamond, ruby1, ruby2])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), expectedRuby);
    }
  });

  await testAsync('E18: Conflicting equally recent enrollment rows remain safely blocked across all permutations', async () => {
    // Tied created_at across competing sections Diamond vs Ruby plus an older row (with differing updated_at & IDs)
    const older = { id: '00000001-0000-0000-0000-000000000001', student_record_id: 918, grade_level: 7, section_id: 'sec-26-7e', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z', updated_at: '2026-10-01T08:00:00Z' };
    const tieDiamond = { id: 'ffffffff-ffff-ffff-ffff-ffffffffffff', student_record_id: 918, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-01T08:00:00Z', updated_at: '2026-09-15T08:00:00Z' };
    const tieRuby = { id: '00000002-0000-0000-0000-000000000002', student_record_id: 918, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-01T08:00:00Z', updated_at: '2026-08-01T08:00:00Z' };

    const expectedTie = {
      eligible: false,
      ambiguous: true,
      sectionId: null,
      gradeLevel: null,
      reason: 'tied_created_at',
    };
    for (const perm of getPermutations([older, tieDiamond, tieRuby])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), expectedTie);
    }

    // Tied date_enrolled (all lacking created_at) across competing sections
    const dateTie1 = { id: 'dt-1', student_record_id: 918, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', date_enrolled: '2026-08-01', updated_at: '2026-09-01T00:00:00Z' };
    const dateTie2 = { id: 'dt-2', student_record_id: 918, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', date_enrolled: '2026-08-01', updated_at: '2026-08-01T00:00:00Z' };
    const dateOlder = { id: 'dt-0', student_record_id: 918, grade_level: 7, section_id: 'sec-26-7e', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', date_enrolled: '2026-06-01' };

    for (const perm of getPermutations([dateOlder, dateTie1, dateTie2])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), {
        eligible: false,
        ambiguous: true,
        sectionId: null,
        gradeLevel: null,
        reason: 'tied_date_enrolled',
      });
    }
  });

  await testAsync('E19: Reordering mixed active, transferred, and dropped records cannot change authorization', async () => {
    // Lifecycle 1: Active Diamond (June) -> Transferred to Ruby (July) -> Dropped in Ruby (August), with old Diamond later updated_at
    const s1ActiveDiamond = { id: 'm1-a', student_record_id: 919, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z', date_enrolled: '2026-06-01', updated_at: '2026-10-01T08:00:00Z' };
    const s1RubyTransfer = { id: 'm1-b', student_record_id: 919, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-07-01T08:00:00Z', date_enrolled: '2026-07-01' };
    const s1Dropped = { id: 'm1-c', student_record_id: 919, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Dropped', created_at: '2026-08-01T08:00:00Z', date_enrolled: '2026-08-01' };

    for (const perm of getPermutations([s1ActiveDiamond, s1RubyTransfer, s1Dropped])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), {
        eligible: false,
        ambiguous: false,
        sectionId: 'sec-26-8r',
        gradeLevel: 8,
        reason: 'ineligible_or_unknown_status',
      });
    }

    // Lifecycle 2: Active Diamond (June) -> Dropped (July) -> Authoritative Re-enrollment in Ruby (August)
    const s2Diamond = { id: 'm2-a', student_record_id: 920, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-01T08:00:00Z', date_enrolled: '2026-06-01', updated_at: '2026-11-01T08:00:00Z' };
    const s2Dropped = { id: 'm2-b', student_record_id: 920, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Dropped', created_at: '2026-07-01T08:00:00Z', date_enrolled: '2026-07-01', updated_at: '2026-11-02T08:00:00Z' };
    const s2ReEnrolledRuby = { id: 'm2-c', student_record_id: 920, grade_level: 8, section_id: 'sec-26-8r', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-08-01T08:00:00Z', date_enrolled: '2026-08-01' };

    for (const perm of getPermutations([s2Diamond, s2Dropped, s2ReEnrolledRuby])) {
      const res = resolveAuthoritativeEnrollment(perm, { schoolYearId: 'sy-2026-uuid' });
      assert.deepEqual(decisionKey(res), {
        eligible: true,
        ambiguous: false,
        sectionId: 'sec-26-8r',
        gradeLevel: 8,
        reason: 'latest_created_at',
      });
    }
  });

  await testAsync('E20: Existing normal single-enrollment behavior remains unchanged', async () => {
    const validEnrolled = resolveAuthoritativeEnrollment(
      [{ id: 's-1', student_record_id: 921, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Enrolled', created_at: '2026-06-05T08:00:00Z', date_enrolled: '2026-06-05' }],
      { schoolYearId: 'sy-2026-uuid', isHistoricalYear: false }
    );
    assert.deepEqual(decisionKey(validEnrolled), {
      eligible: true,
      ambiguous: false,
      sectionId: 'sec-26-7d',
      gradeLevel: 7,
      reason: 'single_enrollment',
    });

    const historicalGrad = resolveAuthoritativeEnrollment(
      [{ id: 's-2', student_record_id: 922, grade_level: 7, section_id: 'sec-25-7d', school_year_id: 'sy-2025-uuid', enrollment_status: 'Graduated', created_at: '2025-06-05T08:00:00Z', date_enrolled: '2025-06-05' }],
      { schoolYearId: 'sy-2025-uuid', isHistoricalYear: true }
    );
    assert.deepEqual(decisionKey(historicalGrad), {
      eligible: true,
      ambiguous: false,
      sectionId: 'sec-25-7d',
      gradeLevel: 7,
      reason: 'single_enrollment',
    });

    const singleDropped = resolveAuthoritativeEnrollment(
      [{ id: 's-3', student_record_id: 923, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Dropped', created_at: '2026-06-05T08:00:00Z' }],
      { schoolYearId: 'sy-2026-uuid', isHistoricalYear: false }
    );
    assert.deepEqual(decisionKey(singleDropped), {
      eligible: false,
      ambiguous: false,
      sectionId: 'sec-26-7d',
      gradeLevel: 7,
      reason: 'ineligible_or_unknown_status',
    });

    const singleUnknown = resolveAuthoritativeEnrollment(
      [{ id: 's-4', student_record_id: 924, grade_level: 7, section_id: 'sec-26-7d', school_year_id: 'sy-2026-uuid', enrollment_status: 'Pending', created_at: '2026-06-05T08:00:00Z' }],
      { schoolYearId: 'sy-2026-uuid', isHistoricalYear: false }
    );
    assert.deepEqual(decisionKey(singleUnknown), {
      eligible: false,
      ambiguous: false,
      sectionId: 'sec-26-7d',
      gradeLevel: 7,
      reason: 'ineligible_or_unknown_status',
    });
  });
}
