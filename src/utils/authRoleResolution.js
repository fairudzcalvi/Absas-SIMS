import { emailPattern } from './email.js';
import { isFacultyEmploymentEligible } from './teacherRoster.js';

/**
 * Shared portal role resolver used by AuthContext.jsx.
 * - Preserves student-mis Admin and Student lookup rules unchanged (no 5-role admin redesign).
 * - Applies confirmed Q7-B faculty employment eligibility (Active and Part-Time only;
 *   On Leave, Inactive, Archived, Resigned, Terminated, Retired, missing/unknown fail closed).
 */
export async function resolvePortalRoleFromSession(supabaseClient, currentSession) {
  if (!currentSession) {
    return { role: null, profile: null };
  }

  if (!currentSession?.user?.email && !currentSession?.user?.id) {
    return { role: 'unknown', profile: null };
  }

  if (!supabaseClient) {
    return { role: 'unknown', profile: null };
  }

  try {
    const authUid = currentSession.user.id || null;
    const email = currentSession.user.email ? emailPattern(currentSession.user.email) : '';

    async function findAnchoredProfile(table) {
      if (authUid) {
        const byUid = await supabaseClient
          .from(table)
          .select('*')
          .eq('user_id', authUid)
          .limit(1)
          .maybeSingle();
        if (!byUid.error && byUid.data) return byUid.data;
      }
      if (email) {
        const byEmail = await supabaseClient
          .from(table)
          .select('*')
          .ilike('email', email)
          .limit(1)
          .maybeSingle();
        if (!byEmail.error && byEmail.data) return byEmail.data;
      }
      return null;
    }

    // 1. Existing Administrator lookup (preserved unchanged from student-mis)
    const admin = await findAnchoredProfile('admins');
    if (admin) {
      return { role: 'admin', profile: admin };
    }

    // 2. Faculty (teachers) — enforce confirmed Q7-B academic employment eligibility
    const faculty = await findAnchoredProfile('faculty');
    if (faculty) {
      if (!isFacultyEmploymentEligible(faculty)) {
        return { role: 'inactive', profile: null };
      }
      return { role: 'teacher', profile: faculty };
    }

    // 3. Existing Student lookup (preserved unchanged from student-mis)
    const student = await findAnchoredProfile('students');
    if (student) {
      const stuStatus = (student.status || 'active').toLowerCase();
      if (
        student.is_archived ||
        ['archived', 'inactive', 'dropped', 'transferred', 'transferred out'].includes(stuStatus)
      ) {
        return { role: 'inactive', profile: null };
      }
      return { role: 'student', profile: student };
    }

    return { role: 'unknown', profile: null };
  } catch (err) {
    console.error('Error resolving account role:', err);
    return { role: 'unknown', profile: null };
  }
}
