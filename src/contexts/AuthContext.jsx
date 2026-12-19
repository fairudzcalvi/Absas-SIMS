import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  supabase,
  isSupabaseConfigured,
  supabaseConfigError,
  logDbError,
} from '../lib/supabaseClient';
import {
  PORTAL_ROLES,
  BLOCKED_FACULTY_STATUSES,
  BLOCKED_STUDENT_STATUSES,
} from '../lib/roles';
import { emailPattern } from '../utils/email';

const INTERNAL_POLICY_NAMES = new Set([
  'Tuition & Miscellaneous Fee Matrix',
  'Student Financial Assistance Registry',
  'Student Additional Fees Registry',
  'School Year Subject Assignments',
]);

/* eslint-disable react-refresh/only-export-components */
export const AuthContext = createContext(null);

function hasRecoveryUrlParams() {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  return hash.includes('type=recovery') || new URLSearchParams(search).get('type') === 'recovery';
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined); // undefined = loading
  const [role, setRole]       = useState(null);       // null = not resolved yet, 'admin' | 'teacher' | 'student' | 'unknown'
  const [profile, setProfile] = useState(null);        // the matching admins/faculty/students row
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(hasRecoveryUrlParams);
  const [schoolYears, setSchoolYears]                   = useState([]);
  const [activeSchoolYear, setActiveSchoolYear]         = useState(null);
  const [selectedSchoolYear, setSelectedSchoolYear]     = useState(null);
  const [activeQuarter, setActiveQuarter]               = useState(null);
  const [selectedQuarter, setSelectedQuarter]           = useState(null);
  const [availableQuarters, setAvailableQuarters]       = useState([]);
  const [activePolicy, setActivePolicy]                 = useState(null);
  const [academicPolicies, setAcademicPolicies]         = useState([]);
  const [dbError, setDbError]                           = useState(supabaseConfigError);
  const prevActiveIdRef = useRef(null);

  async function fetchAcademicInfo() {
    if (!supabase) return;
    try {
      // 1. Fetch all school years
      const { data: allYears, error: syErr } = await supabase
        .from('school_years')
        .select('*')
        .order('created_at', { ascending: false });
      if (syErr) logDbError('AuthContext.fetchAcademicInfo(school_years)', syErr);

      const yearsList = allYears || [];
      setSchoolYears(yearsList);

      const activeSy = yearsList.find(y => y.is_active) || yearsList[0] || null;
      const prevActiveId = prevActiveIdRef.current;
      prevActiveIdRef.current = activeSy?.id || null;
      setActiveSchoolYear(activeSy);

      // Default selectedSchoolYear to active; switch automatically if the user was viewing the active S.Y. and a new S.Y. became active
      setSelectedSchoolYear(prev => {
        if (!prev) return activeSy;
        const stillExists = yearsList.find(y => y.id === prev.id);
        if (!stillExists) return activeSy;
        if (prevActiveId && String(prev.id) === String(prevActiveId) && activeSy && String(activeSy.id) !== String(prev.id)) {
          return activeSy;
        }
        return stillExists;
      });

      // 2. Fetch active quarter for the active school year
      if (activeSy) {
        const { data: qData, error: qErr } = await supabase
          .from('quarters')
          .select('*')
          .eq('school_year_id', activeSy.id)
          .eq('is_active', true)
          .order('quarter_number', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (qErr) logDbError('AuthContext.fetchAcademicInfo(quarters)', qErr);
        setActiveQuarter(qData || null);
      } else {
        // Fallback to school_settings if school_years table has no active record
        const { data: settings, error: setErr } = await supabase
          .from('school_settings')
          .select('school_year')
          .limit(1)
          .maybeSingle();
        if (setErr) logDbError('AuthContext.fetchAcademicInfo(school_settings)', setErr);
        if (settings?.school_year) {
          const fallback = { year_label: settings.school_year, is_active: true };
          setActiveSchoolYear(fallback);
          setSelectedSchoolYear(prev => prev || fallback);
        }
      }

      // 3. Fetch active Academic grading policies (exclude internal JSON registries stored in school_policies)
      const { data: polRows, error: polErr } = await supabase
        .from('school_policies')
        .select('*')
        .eq('is_active', true)
        .eq('category', 'Academic')
        .order('created_at', { ascending: false });
      if (polErr) logDbError('AuthContext.fetchAcademicInfo(school_policies)', polErr);

      const polList = (polRows || []).filter(p => !INTERNAL_POLICY_NAMES.has(p.policy_name));
      setAcademicPolicies(polList);
      const defaultStandard = polList.find(p =>
        /standard|jhs|elementary|deped order/i.test(p.policy_name || '') &&
        !/stem|shs|senior high/i.test(p.policy_name || '')
      ) || polList[0] || null;

      setActivePolicy(defaultStandard || {
        policy_name: 'DepEd Standard Policy',
        written_work_pct: 30,
        performance_task_pct: 50,
        quarterly_exam_pct: 20,
        passing_grade: 75,
        attendance_warning_threshold: 10,
      });
    } catch (err) {
      logDbError('AuthContext.fetchAcademicInfo', err);
    }
  }

  // Fetch quarters whenever selectedSchoolYear changes
  useEffect(() => {
    async function loadSelectedSyQuarters() {
      if (!supabase || !selectedSchoolYear?.id) {
        setAvailableQuarters([]);
        setSelectedQuarter(null);
        return;
      }
      try {
        const { data: qData, error: qErr } = await supabase
          .from('quarters')
          .select('*')
          .eq('school_year_id', selectedSchoolYear.id)
          .order('quarter_number', { ascending: true });
        if (qErr) logDbError('AuthContext.loadSelectedSyQuarters', qErr);

        const qList = qData || [];
        setAvailableQuarters(qList);
        const activeQ = qList.find(q => q.is_active) || qList[0] || null;
        setSelectedQuarter(activeQ);
      } catch (err) {
        logDbError('AuthContext.loadSelectedSyQuarters', err);
      }
    }
    loadSelectedSyQuarters();
  }, [selectedSchoolYear]);

  async function resolveRole(currentSession) {
    if (!supabase) return;
    if (!currentSession) {
      setRole(null);
      setProfile(null);
      setDbError('');
      return;
    }

    if (!currentSession?.user?.email && !currentSession?.user?.id) {
      setRole('unknown');
      setProfile(null);
      return;
    }

    try {
      setDbError('');
      // Anchor lookup on auth user_id first, with case-insensitive email fallback for legacy linked records
      const authUid = currentSession.user.id || null;
      const email = currentSession.user.email ? emailPattern(currentSession.user.email) : '';
      let lookupError = null;

      async function findAnchoredProfile(table) {
        if (authUid) {
          const byUid = await supabase
            .from(table)
            .select('*')
            .eq('user_id', authUid)
            .limit(1)
            .maybeSingle();
          if (byUid.error) {
            logDbError(`AuthContext.resolveRole(${table}.user_id)`, byUid.error);
            if (!lookupError) lookupError = byUid.error;
          } else if (byUid.data) {
            return byUid.data;
          }
        }
        if (email) {
          const byEmail = await supabase
            .from(table)
            .select('*')
            .ilike('email', email)
            .limit(1)
            .maybeSingle();
          if (byEmail.error) {
            logDbError(`AuthContext.resolveRole(${table}.email)`, byEmail.error);
            if (!lookupError) lookupError = byEmail.error;
          } else if (byEmail.data) {
            return byEmail.data;
          }
        }
        return null;
      }

      // Check admins first
      const admin = await findAnchoredProfile('admins');

      if (admin) {
        setRole(PORTAL_ROLES.ADMIN);
        setProfile(admin);
        return;
      }

      // Then check faculty (teachers)
      const faculty = await findAnchoredProfile('faculty');

      if (faculty) {
        const empStatus = (faculty.employment_status || 'active').toLowerCase();
        if (faculty.is_archived || BLOCKED_FACULTY_STATUSES.includes(empStatus)) {
          setRole(PORTAL_ROLES.INACTIVE);
          setProfile(null);
          return;
        }
        setRole(PORTAL_ROLES.TEACHER);
        setProfile(faculty);
        return;
      }

      // Then check students
      const student = await findAnchoredProfile('students');

      if (student) {
        const stuStatus = (student.status || 'active').toLowerCase();
        if (student.is_archived || BLOCKED_STUDENT_STATUSES.includes(stuStatus)) {
          setRole(PORTAL_ROLES.INACTIVE);
          setProfile(null);
          return;
        }
        setRole(PORTAL_ROLES.STUDENT);
        setProfile(student);
        return;
      }

      // Logged in but not found in any table (surface real DB error if one occurred)
      if (lookupError) {
        setDbError(`Database error verifying portal account (${lookupError.code || 'DB_ERROR'}): ${lookupError.message}`);
      }
      setRole(PORTAL_ROLES.UNKNOWN);
      setProfile(null);
    } catch (err) {
      logDbError('AuthContext.resolveRole', err);
      setDbError(err?.message || 'Unable to verify account role from database.');
      setRole(PORTAL_ROLES.UNKNOWN);
      setProfile(null);
    }
  }

  useEffect(() => {
    if (!supabase) {
      return;
    }

    supabase.auth.getSession()
      .then(({ data: { session }, error }) => {
        if (error) {
          logDbError('AuthContext.getSession', error);
          setDbError(error.message || 'Unable to restore login session.');
        }
        setSession(session ?? null);
        resolveRole(session ?? null);
        if (session) {
          fetchAcademicInfo();
        }
      })
      .catch(err => {
        logDbError('AuthContext.getSession(catch)', err);
        setDbError(err?.message || 'Unable to connect to authentication service.');
        setSession(null);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
      }
      setSession(session);
      resolveRole(session);
      if (session) {
        fetchAcademicInfo();
      } else {
        setSchoolYears([]);
        setActiveSchoolYear(null);
        setSelectedSchoolYear(null);
        setActiveQuarter(null);
        setSelectedQuarter(null);
        setAvailableQuarters([]);
        setAcademicPolicies([]);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  async function logout() {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) logDbError('AuthContext.logout', error);
    }
    setIsPasswordRecovery(false);
    setRole(null);
    setProfile(null);
    setDbError('');
  }

  if (!isSupabaseConfigured) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#8B0000',
        padding: '24px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}>
        <div style={{
          backgroundColor: '#fff',
          borderRadius: '12px',
          padding: '32px',
          maxWidth: '560px',
          width: '100%',
          boxShadow: '0 8px 32px rgba(0,0,0,0.25)',
          color: '#1e293b',
        }}>
          <h1 style={{ margin: '0 0 10px 0', fontSize: '20px', color: '#8B0000' }}>
            Database Connection Not Configured
          </h1>
          <p style={{ margin: '0 0 14px 0', fontSize: '14px', lineHeight: 1.6 }}>
            {supabaseConfigError}
          </p>
          <div style={{
            backgroundColor: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            padding: '12px 14px',
            fontSize: '13px',
            fontFamily: 'monospace',
            lineHeight: 1.7,
          }}>
            <div>VITE_SUPABASE_URL=https://&lt;your-project-ref&gt;.supabase.co</div>
            <div>VITE_SUPABASE_ANON_KEY=&lt;your-publishable-or-anon-key&gt;</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{
      session,
      supabase,
      isSupabaseConfigured,
      dbError,
      role,
      profile,
      isPasswordRecovery,
      clearPasswordRecovery: () => setIsPasswordRecovery(false),
      schoolYears,
      activeSchoolYear,
      selectedSchoolYear,
      setSelectedSchoolYear,
      activeQuarter,
      selectedQuarter,
      setSelectedQuarter,
      availableQuarters,
      isHistoricalYear: Boolean(selectedSchoolYear && !selectedSchoolYear.is_active),
      activePolicy,
      academicPolicies,
      refreshAcademicInfo: fetchAcademicInfo,
      refreshAcademicYear: fetchAcademicInfo,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}