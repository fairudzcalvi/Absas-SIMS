/**
 * Single source of truth reconciling portal role names between the ABSAS-SIMS
 * specification ("Step by Step ABSAS-SIMS") and the database / React code.
 *
 * Existing database role values in `admins`, `faculty`, and `students` are NOT
 * renamed, so existing accounts continue working without disruption.
 * Mirrors the additive `public.portal_roles` reference table in SQL migrations.
 */

export const PORTAL_ROLES = Object.freeze({
  ADMIN: 'admin',
  TEACHER: 'teacher',
  STUDENT: 'student',
  INACTIVE: 'inactive',
  UNKNOWN: 'unknown',
});

export const PORTAL_ROLE_MAP = Object.freeze({
  [PORTAL_ROLES.ADMIN]: Object.freeze({
    key: PORTAL_ROLES.ADMIN,
    docLabel: 'Admin / Registrar / Finance',
    dbTable: 'admins',
    subRoleColumn: 'account_type',
    subRoleValues: Object.freeze(['SuperAdmin', 'Administrator', 'Registrar', 'Finance', 'Cashier']),
    homePath: '/dashboard',
  }),
  [PORTAL_ROLES.TEACHER]: Object.freeze({
    key: PORTAL_ROLES.TEACHER,
    docLabel: 'Teacher / Adviser',
    dbTable: 'faculty',
    subRoleColumn: 'role',
    subRoleValues: Object.freeze(['Teacher', 'Adviser', 'Both', 'Administrator']),
    homePath: '/teacher',
  }),
  [PORTAL_ROLES.STUDENT]: Object.freeze({
    key: PORTAL_ROLES.STUDENT,
    docLabel: 'Student',
    dbTable: 'students',
    subRoleColumn: null,
    subRoleValues: Object.freeze([]),
    homePath: '/student',
  }),
});

export const ROLE_HOME = Object.freeze({
  [PORTAL_ROLES.ADMIN]: PORTAL_ROLE_MAP[PORTAL_ROLES.ADMIN].homePath,
  [PORTAL_ROLES.TEACHER]: PORTAL_ROLE_MAP[PORTAL_ROLES.TEACHER].homePath,
  [PORTAL_ROLES.STUDENT]: PORTAL_ROLE_MAP[PORTAL_ROLES.STUDENT].homePath,
});

/**
 * Employment statuses that block Teacher / Adviser portal login.
 * Mirrors `public.is_active_faculty()` in SQL RLS.
 */
export const BLOCKED_FACULTY_STATUSES = Object.freeze([
  'archived',
  'inactive',
  'resigned',
  'terminated',
  'retired',
  'transferred',
]);

/**
 * Student statuses that block Student portal login.
 * Mirrors `public.is_active_student()` and the specification ("Archived, dropped,
 * or transferred-out accounts are automatically blocked from logging in").
 * Note: 'graduated' remains read-only unless the project owner opts to block alumni.
 */
export const BLOCKED_STUDENT_STATUSES = Object.freeze([
  'archived',
  'inactive',
  'dropped',
  'transferred',
  'transferred out',
]);

/** Resolve a readable role label for the Admin / Registrar / Finance portal profile. */
export function getAdminDisplayRole(profile) {
  const acct = String(profile?.account_type ?? '').trim();
  return acct || PORTAL_ROLE_MAP[PORTAL_ROLES.ADMIN].docLabel;
}

/** Return the specification label for a given internal portal role key. */
export function getRoleDocLabel(roleKey) {
  return PORTAL_ROLE_MAP[roleKey]?.docLabel || 'Unknown';
}
