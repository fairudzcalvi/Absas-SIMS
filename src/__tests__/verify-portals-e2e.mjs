// Repeatable 3-role & cross-role E2E verification script for ABSAS-SIMS.
// Tests Admin, Teacher, and Student portals against the shared Supabase database:
//   - Login works for each role & role resolves from admins / faculty / students
//   - Each role reads its permitted tables
//   - Authorized writes succeed (and are immediately cleaned up)
//   - Unauthorized reads & writes are strictly blocked by PostgreSQL RLS
//   - Cross-role propagation: Admin writes a tagged policy/setting check ->
//     Teacher & Student immediately read it -> Admin cleans it up
//
// Usage:
//   npm run test:e2e
//   (Reads VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and TEST_*_EMAIL/PASSWORD from .env or environment)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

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

const env = loadEnv();
const SUPABASE_URL = (env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = (env.VITE_SUPABASE_ANON_KEY || '').trim();

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('[BLOCKED] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in .env or environment.');
  console.error('Copy .env.example to .env and populate the Supabase URL, anon key, and TEST_* credentials.');
  process.exit(2);
}

function makeClient() {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

let passed = 0;
let failed = 0;
let skipped = 0;
const summaryRows = [];

async function runCheck(feature, role, fn) {
  try {
    await fn();
    passed++;
    summaryRows.push({ feature, role, status: 'PASS' });
    console.log(`[PASS] (${role}) ${feature}`);
  } catch (err) {
    failed++;
    summaryRows.push({ feature, role, status: `FAIL: ${err.message}` });
    console.error(`[FAIL] (${role}) ${feature}`);
    console.error(`       ${err.message}`);
  }
}

function recordSkip(feature, role, reason) {
  skipped++;
  summaryRows.push({ feature, role, status: `SKIP (${reason})` });
  console.log(`[SKIP] (${role}) ${feature} — ${reason}`);
}

console.log('------------------------------------------------------------');
console.log('ABSAS-SIMS 3-ROLE & CROSS-ROLE DATABASE VERIFICATION');
console.log(`Target Supabase Host: ${new URL(SUPABASE_URL).host}`);
console.log('------------------------------------------------------------');

// 0. Unauthenticated boundary check
const anonClient = makeClient();
await runCheck('Unauthenticated read blocked (0 rows on students)', 'Anon', async () => {
  const { data, error } = await anonClient.from('students').select('student_record_id').limit(1);
  if (!error) {
    assert.equal((data ?? []).length, 0, 'Anon must see 0 rows in students');
  }
});

await runCheck('Unauthenticated write blocked on students', 'Anon', async () => {
  const { error } = await anonClient.from('students').insert([{ first_name: 'E2E_BLOCK', last_name: 'ANON' }]);
  assert.ok(error, 'Anon INSERT into students must be rejected');
});

await runCheck('resolve_login_email RPC reachable and returns null for unknown ID', 'Anon', async () => {
  const { data, error } = await anonClient.rpc('resolve_login_email', { p_identifier: '__e2e_unknown__' });
  assert.ok(!error, `RPC failed: ${error?.message}`);
  assert.equal(data, null);
});

const roleCreds = {
  admin: { email: env.TEST_ADMIN_EMAIL, password: env.TEST_ADMIN_PASSWORD },
  teacher: { email: env.TEST_TEACHER_EMAIL, password: env.TEST_TEACHER_PASSWORD },
  student: { email: env.TEST_STUDENT_EMAIL, password: env.TEST_STUDENT_PASSWORD },
};

const clients = {};
const profiles = {};

async function signInRole(roleName) {
  const { email, password } = roleCreds[roleName];
  if (!email || !password) return null;
  const c = makeClient();
  const { data, error } = await c.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(`signInWithPassword failed for ${roleName}: ${error.message}`);
  clients[roleName] = c;
  return { client: c, user: data.user };
}

// 1. Admin Portal Checks
if (roleCreds.admin.email && roleCreds.admin.password) {
  await runCheck('Login & resolve admin profile', 'Admin', async () => {
    const { client, user } = await signInRole('admin');
    const { data, error } = await client
      .from('admins')
      .select('*')
      .or(`user_id.eq.${user.id},email.ilike.${user.email}`)
      .limit(1)
      .maybeSingle();
    assert.ok(!error, error?.message);
    assert.ok(data, 'Signed-in admin account has no matching row in public.admins');
    profiles.admin = data;
  });

  if (clients.admin) {
    await runCheck('Read shared core tables (school_years, students, faculty, schedules, finances)', 'Admin', async () => {
      for (const tbl of ['school_years', 'students', 'faculty', 'schedules', 'student_finances', 'payments']) {
        const { error } = await clients.admin.from(tbl).select('*', { count: 'exact', head: true });
        assert.ok(!error, `Admin failed reading ${tbl}: ${error?.message}`);
      }
    });

    await runCheck('Write & cleanup temporary school_policy row', 'Admin', async () => {
      const marker = `__E2E_VERIFY_${Date.now()}`;
      const { data: inserted, error: insErr } = await clients.admin
        .from('school_policies')
        .insert([{ policy_name: marker, category: 'General', description: 'E2E write verification', is_active: true }])
        .select('id, policy_name')
        .single();
      assert.ok(!insErr, `Admin INSERT failed: ${insErr?.message}`);
      assert.equal(inserted.policy_name, marker);
      const { error: delErr } = await clients.admin.from('school_policies').delete().eq('id', inserted.id);
      assert.ok(!delErr, `Admin cleanup DELETE failed: ${delErr?.message}`);
    });
  }
} else {
  recordSkip('Admin login, read, and write checks', 'Admin', 'Set TEST_ADMIN_EMAIL & TEST_ADMIN_PASSWORD');
}

// 2. Teacher Portal Checks
if (roleCreds.teacher.email && roleCreds.teacher.password) {
  await runCheck('Login & resolve active faculty profile', 'Teacher', async () => {
    const { client, user } = await signInRole('teacher');
    const { data, error } = await client
      .from('faculty')
      .select('*')
      .or(`user_id.eq.${user.id},email.ilike.${user.email}`)
      .limit(1)
      .maybeSingle();
    assert.ok(!error, error?.message);
    assert.ok(data, 'Signed-in teacher account has no matching row in public.faculty');
    profiles.teacher = data;
  });

  if (clients.teacher) {
    await runCheck('Read schedules, sections, enrollments, students, grades, attendance', 'Teacher', async () => {
      for (const tbl of ['school_years', 'schedules', 'sections', 'enrollments', 'students', 'grades', 'attendance']) {
        const { error } = await clients.teacher.from(tbl).select('*', { count: 'exact', head: true });
        assert.ok(!error, `Teacher failed reading ${tbl}: ${error?.message}`);
      }
    });

    await runCheck('Unauthorized read blocked (admins, student_finances, payments, financial PII registries)', 'Teacher', async () => {
      for (const tbl of ['admins', 'student_finances', 'payments']) {
        const { data, error } = await clients.teacher.from(tbl).select('*').limit(1);
        if (!error) {
          assert.equal((data ?? []).length, 0, `Teacher must see 0 rows in ${tbl}`);
        }
      }
      const { data: piiRows } = await clients.teacher
        .from('school_policies')
        .select('policy_name')
        .in('policy_name', ['Student Financial Assistance Registry', 'Student Additional Fees Registry']);
      assert.equal((piiRows ?? []).length, 0, 'Teacher must not read cross-student financial registries in school_policies');
    });

    await runCheck('Unauthorized write blocked (school_years INSERT rejected)', 'Teacher', async () => {
      const { error } = await clients.teacher
        .from('school_years')
        .insert([{ year_label: `__E2E_BLOCK_${Date.now()}`, is_active: false }]);
      assert.ok(error, 'Teacher INSERT into school_years must be blocked by RLS');
    });
  }
} else {
  recordSkip('Teacher login, read, and RLS boundary checks', 'Teacher', 'Set TEST_TEACHER_EMAIL & TEST_TEACHER_PASSWORD');
}

// 3. Student Portal Checks
if (roleCreds.student.email && roleCreds.student.password) {
  await runCheck('Login & resolve active student profile', 'Student', async () => {
    const { client, user } = await signInRole('student');
    const { data, error } = await client
      .from('students')
      .select('*')
      .or(`user_id.eq.${user.id},email.ilike.${user.email}`)
      .limit(2);
    assert.ok(!error, error?.message);
    assert.equal((data ?? []).length, 1, `Student must see exactly 1 own row in students, saw ${(data ?? []).length}`);
    profiles.student = data[0];
  });

  if (clients.student) {
    await runCheck('Read own enrollments, schedules, attendance, grades, finances, payments, own fees RPC', 'Student', async () => {
      for (const tbl of ['school_years', 'enrollments', 'schedules', 'attendance', 'grades', 'student_finances', 'payments', 'transcripts']) {
        const { error } = await clients.student.from(tbl).select('*', { count: 'exact', head: true });
        assert.ok(!error, `Student failed reading ${tbl}: ${error?.message}`);
      }
      const { error: rpcErr } = await clients.student.rpc('get_my_additional_fees');
      assert.ok(!rpcErr, `get_my_additional_fees RPC failed: ${rpcErr?.message}`);
    });

    await runCheck('Unauthorized read blocked (admins, faculty, financial PII registries)', 'Student', async () => {
      for (const tbl of ['admins', 'faculty']) {
        const { data, error } = await clients.student.from(tbl).select('*').limit(1);
        if (!error) {
          assert.equal((data ?? []).length, 0, `Student must see 0 rows in ${tbl}`);
        }
      }
      const { data: piiRows } = await clients.student
        .from('school_policies')
        .select('policy_name')
        .in('policy_name', ['Student Financial Assistance Registry', 'Student Additional Fees Registry']);
      assert.equal((piiRows ?? []).length, 0, 'Student must not read cross-student financial registries in school_policies');
    });

    await runCheck('Unauthorized writes blocked (grades, attendance, payments, students UPDATE)', 'Student', async () => {
      const { error: gErr } = await clients.student
        .from('grades')
        .insert([{ student_record_id: profiles.student.student_record_id, subject: '__E2E_BLOCK__', quarter: '1Q', school_year: '2025-2026' }]);
      assert.ok(gErr, 'Student INSERT into grades must be blocked');

      const { error: aErr } = await clients.student
        .from('attendance')
        .insert([{ student_record_id: profiles.student.student_record_id, date: '2099-01-01', status: 'Present' }]);
      assert.ok(aErr, 'Student INSERT into attendance must be blocked');

      const { error: pErr } = await clients.student
        .from('payments')
        .insert([{ student_record_id: profiles.student.student_record_id, amount: 1 }]);
      assert.ok(pErr, 'Student INSERT into payments must be blocked');
    });
  }
} else {
  recordSkip('Student login, read, and RLS boundary checks', 'Student', 'Set TEST_STUDENT_EMAIL & TEST_STUDENT_PASSWORD');
}

// 4. Cross-Role Propagation Check (Admin write -> Teacher & Student immediate read -> Cleanup)
if (clients.admin && (clients.teacher || clients.student)) {
  await runCheck('Cross-role propagation: Admin write reflected immediately in Teacher & Student portals', 'Cross-Role', async () => {
    const marker = `__E2E_SYNC_${Date.now()}`;
    const { data: created, error: insErr } = await clients.admin
      .from('school_policies')
      .insert([{ policy_name: marker, category: 'General', description: 'Cross-role sync test', is_active: true }])
      .select('id, policy_name')
      .single();
    assert.ok(!insErr, `Admin create failed: ${insErr?.message}`);

    try {
      if (clients.teacher) {
        const { data: tSeen, error: tErr } = await clients.teacher
          .from('school_policies')
          .select('id, policy_name')
          .eq('policy_name', marker)
          .maybeSingle();
        assert.ok(!tErr, `Teacher read failed: ${tErr?.message}`);
        assert.equal(tSeen?.policy_name, marker, 'Teacher did not see Admin write in shared DB');
      }
      if (clients.student) {
        const { data: sSeen, error: sErr } = await clients.student
          .from('school_policies')
          .select('id, policy_name')
          .eq('policy_name', marker)
          .maybeSingle();
        assert.ok(!sErr, `Student read failed: ${sErr?.message}`);
        assert.equal(sSeen?.policy_name, marker, 'Student did not see Admin write in shared DB');
      }
    } finally {
      await clients.admin.from('school_policies').delete().eq('id', created.id);
    }
  });
} else {
  recordSkip('Cross-role propagation (Admin -> Teacher & Student)', 'Cross-Role', 'Requires Admin + Teacher/Student credentials');
}

// Sign out cleanly
for (const c of Object.values(clients)) {
  await c.auth.signOut().catch(() => {});
}

console.log('\n------------------------------------------------------------');
console.log(`E2E SUMMARY: PASSED=${passed}, FAILED=${failed}, SKIPPED=${skipped}`);
console.log('------------------------------------------------------------');
process.exit(failed > 0 ? 1 : 0);
