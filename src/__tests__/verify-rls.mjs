// Verification script for Role-Based Row-Level Security (RLS) policies and
// unauthenticated REST API boundaries.
//
// Usage: node src/__tests__/verify-rls.mjs
// Optional authenticated role smoke test:
//   TEST_ADMIN_EMAIL=... TEST_ADMIN_PASSWORD=... node src/__tests__/verify-rls.mjs
//   (also supports TEST_TEACHER_EMAIL/PASSWORD and TEST_STUDENT_EMAIL/PASSWORD)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function loadEnv() {
  const env = { ...process.env };
  const p = path.join(root, '.env');
  if (fs.existsSync(p)) {
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

const ALL_TABLES = [
  'admins', 'faculty', 'students', 'enrollments', 'student_finances',
  'payments', 'grades', 'attendance', 'transcripts',
  'school_years', 'quarters', 'shs_strands', 'sections', 'curriculums',
  'subjects', 'schedules', 'scholarships', 'school_policies', 'school_settings',
];

const PII_TABLES = [
  'admins', 'faculty', 'students', 'enrollments',
  'student_finances', 'payments', 'grades', 'attendance', 'transcripts',
];

let passed = 0;
let failed = 0;

function check(label, fn) {
  try {
    fn();
    passed++;
    console.log(`[PASS] ${label}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${label}`);
    console.error(`       ${err.message}`);
  }
}

async function checkAsync(label, fn) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${label}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${label}`);
    console.error(`       ${err.message}`);
  }
}

console.log('----------------------------------------------------');
console.log('RUNNING RLS & SQL SECURITY VERIFICATION SUITE');
console.log('----------------------------------------------------');

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '');
}

// 1. Static SQL audit for migration & patch files
const patchGradesPath = path.join(root, 'supabase_patch_grades_school_settings.sql');
if (fs.existsSync(patchGradesPath)) {
  const sql = stripSqlComments(fs.readFileSync(patchGradesPath, 'utf8'));
  check('supabase_patch_grades_school_settings.sql: contains zero permissive USING (true) / WITH CHECK (true) clauses', () => {
    assert.ok(!/USING\s*\(\s*true\s*\)/i.test(sql), 'Found permissive USING (true)');
    assert.ok(!/WITH\s+CHECK\s*\(\s*true\s*\)/i.test(sql), 'Found permissive WITH CHECK (true)');
  });
}

for (const fileName of ['supabase_complete_migration.sql', 'supabase_patch_revisions.sql']) {
  const filePath = path.join(root, fileName);
  const rawSql = fs.readFileSync(filePath, 'utf8');
  const sql = stripSqlComments(rawSql);

  check(`${fileName}: contains zero permissive USING (true) / WITH CHECK (true) clauses`, () => {
    assert.ok(!/USING\s*\(\s*true\s*\)/i.test(sql), 'Found permissive USING (true)');
    assert.ok(!/WITH\s+CHECK\s*\(\s*true\s*\)/i.test(sql), 'Found permissive WITH CHECK (true)');
  });

  check(`${fileName}: does not grant table ALL privileges to anon`, () => {
    assert.ok(!/GRANT\s+ALL\s+ON\s+[^\n]*\bTO\b[^\n]*\banon\b/i.test(sql), 'Found GRANT ALL ... TO anon');
  });

  check(`${fileName}: defines SECURITY DEFINER role helpers and resolve_login_email RPC`, () => {
    for (const fn of [
      'current_user_email',
      'is_admin',
      'is_active_faculty',
      'is_active_student',
      'is_own_student_record',
      'resolve_login_email',
    ]) {
      assert.ok(sql.includes(`FUNCTION public.${fn}`), `Missing function public.${fn}`);
    }
    assert.ok(sql.includes('SECURITY DEFINER'), 'Helper functions must use SECURITY DEFINER');
    assert.ok(sql.includes('SET search_path = public'), 'Helper functions must pin search_path');
  });

  check(`${fileName}: configures RLS across all 19 schema tables`, () => {
    for (const tbl of ALL_TABLES) {
      assert.ok(sql.includes(`'${tbl}'`) || sql.includes(`public.${tbl}`), `Table ${tbl} missing from RLS configuration`);
    }
    for (const policyName of [
      'admins_admin_all',
      'faculty_admin_all',
      'faculty_self_select',
      'students_admin_all',
      'students_faculty_select',
      'students_faculty_update',
      'students_self_select',
      'student_finances_admin_all',
      'student_finances_student_select_own',
      'payments_admin_all',
      'payments_student_select_own',
      'grades_faculty_all',
      'attendance_faculty_all',
    ]) {
      assert.ok(sql.includes(policyName), `Missing policy ${policyName}`);
    }
  });
}

// 2. Frontend username lookup check
check('LoginPage routes username login & password reset through resolve_login_email RPC', () => {
  const loginCode = fs.readFileSync(path.join(root, 'src', 'pages', 'LoginPage.jsx'), 'utf8');
  assert.ok(loginCode.includes("rpc('resolve_login_email'"), 'LoginPage must call resolve_login_email RPC');
});

// 3. Live Supabase PostgREST verification using anon key
const env = loadEnv();
const URL_ = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_ANON_KEY;

if (URL_ && KEY) {
  const anonHeaders = { apikey: KEY, Authorization: `Bearer ${KEY}` };

  await checkAsync('Live DB: anon SELECT returns 0 rows across all 19 tables (strict RLS applied)', async () => {
    const exposed = [];
    for (const tbl of ALL_TABLES) {
      const res = await fetch(`${URL_}/rest/v1/${tbl}?select=*&limit=1`, { headers: anonHeaders });
      if (res.status === 401 || res.status === 403) continue;
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
          exposed.push(`${tbl} (${rows.length}+ rows readable by anon)`);
        }
      }
    }
    if (exposed.length > 0) {
      throw new Error(
        `Live Supabase still allows anon reads on: ${exposed.join(', ')}. ` +
        'Run supabase_patch_revisions.sql in the Supabase SQL Editor to apply role-based RLS.'
      );
    }
  });

  await checkAsync('Live DB: anon INSERT on students is rejected by PostgreSQL RLS/grants', async () => {
    const res = await fetch(`${URL_}/rest/v1/students`, {
      method: 'POST',
      headers: { ...anonHeaders, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ first_name: 'RLS_PROBE', last_name: 'BLOCKED' }),
    });
    assert.ok(
      res.status === 401 || res.status === 403,
      `Expected HTTP 401/403 on anon INSERT, got HTTP ${res.status}. Run supabase_patch_revisions.sql in Supabase SQL Editor.`
    );
  });

  await checkAsync('Live DB: resolve_login_email RPC is deployed and returns safely for non-existent user', async () => {
    const res = await fetch(`${URL_}/rest/v1/rpc/resolve_login_email`, {
      method: 'POST',
      headers: { ...anonHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_identifier: '__rls_nonexistent_probe__' }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`RPC check returned HTTP ${res.status}: ${txt}. Run supabase_patch_revisions.sql in Supabase SQL Editor.`);
    }
    const val = await res.json();
    assert.equal(val, null, 'Unknown identifier must return null');
  });

  // Optional authenticated role smoke checks if env credentials are provided
  async function signInTestUser(roleEmail, rolePassword) {
    const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: roleEmail, password: rolePassword }),
    });
    if (!res.ok) throw new Error(`Auth failed for ${roleEmail} (${res.status})`);
    const data = await res.json();
    return { apikey: KEY, Authorization: `Bearer ${data.access_token}` };
  }

  if (env.TEST_TEACHER_EMAIL && env.TEST_TEACHER_PASSWORD) {
    await checkAsync('Live DB (Teacher role): blocked from payments & student_finances', async () => {
      const tHeaders = await signInTestUser(env.TEST_TEACHER_EMAIL, env.TEST_TEACHER_PASSWORD);
      for (const tbl of ['payments', 'student_finances', 'admins']) {
        const res = await fetch(`${URL_}/rest/v1/${tbl}?select=*&limit=1`, { headers: tHeaders });
        if (res.ok) {
          const rows = await res.json();
          assert.equal(rows.length, 0, `Teacher should see 0 rows in ${tbl}`);
        }
      }
    });
  }

  if (env.TEST_STUDENT_EMAIL && env.TEST_STUDENT_PASSWORD) {
    await checkAsync('Live DB (Student role): restricted to own student record and blocked from faculty/admins', async () => {
      const sHeaders = await signInTestUser(env.TEST_STUDENT_EMAIL, env.TEST_STUDENT_PASSWORD);
      const stuRes = await fetch(`${URL_}/rest/v1/students?select=student_record_id,email&limit=5`, { headers: sHeaders });
      const stuRows = await stuRes.json();
      assert.ok(stuRows.length <= 1, `Student should see at most 1 row in students, saw ${stuRows.length}`);
      for (const tbl of ['admins', 'faculty']) {
        const res = await fetch(`${URL_}/rest/v1/${tbl}?select=*&limit=1`, { headers: sHeaders });
        if (res.ok) {
          const rows = await res.json();
          assert.equal(rows.length, 0, `Student should see 0 rows in ${tbl}`);
        }
      }
    });
  }

  // Informational note on PII tables
  console.log(`Live Supabase endpoint checked (${PII_TABLES.length} PII tables + 10 config tables).`);
} else {
  console.log('Skipping live Supabase RLS probes (.env missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).');
}

console.log('----------------------------------------------------');
console.log(`RLS CHECKS PASSED: ${passed}, FAILED: ${failed}`);
console.log('----------------------------------------------------');
process.exit(failed ? 1 : 0);
