import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { resolveAcademicYearSelection } from '../utils/academicYearSelection';
import { resolvePortalRoleFromSession } from '../utils/authRoleResolution';
import { logDbError } from '../lib/supabaseClient';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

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
  const [academicInfoLoading, setAcademicInfoLoading]   = useState(true);
  const [academicInfoError, setAcademicInfoError]       = useState('');
  const [hasActiveSchoolYear, setHasActiveSchoolYear]   = useState(true);
  const prevActiveIdRef = useRef(null);
  const academicReqRef  = useRef(0);
  const selectedYearRef = useRef(null);
  useEffect(() => { selectedYearRef.current = selectedSchoolYear; }, [selectedSchoolYear]);

  async function fetchAcademicInfo() {
    const reqId = ++academicReqRef.current;
    setAcademicInfoLoading(true);
    try {
      // 1. Fetch all school years
      const { data: allYears, error: syErr } = await supabase
        .from('school_years')
        .select('*')
        .order('created_at', { ascending: false });
      if (reqId !== academicReqRef.current) return;
      if (syErr) {
        logDbError('AuthContext.fetchAcademicInfo(school_years)', syErr);
        setAcademicInfoError(syErr.message || 'Unable to load school years.');
        return;
      }

      const yearsList = allYears || [];
      setSchoolYears(yearsList);

      const prevActiveId = prevActiveIdRef.current;
      const selection = resolveAcademicYearSelection({
        yearsList,
        prevSelected: selectedYearRef.current,
        prevActiveId,
      });
      const activeSy = selection.activeYear;
      prevActiveIdRef.current = selection.trueActiveYear?.id || null;
      setHasActiveSchoolYear(selection.hasActiveSchoolYear);
      setActiveSchoolYear(activeSy);
      setSelectedSchoolYear(selection.selected);

      // 2. Fetch active quarter for the active school year
      if (activeSy) {
        const { data: qData } = await supabase
          .from('quarters')
          .select('*')
          .eq('school_year_id', activeSy.id)
          .eq('is_active', true)
          .order('quarter_number', { ascending: true })
          .limit(1)
          .maybeSingle();
        setActiveQuarter(qData || null);
      } else {
        // Fallback to school_settings if school_years table has no active record
        const { data: settings } = await supabase
          .from('school_settings')
          .select('school_year')
          .limit(1)
          .maybeSingle();
        if (settings?.school_year) {
          const fallback = { year_label: settings.school_year, is_active: true };
          setActiveSchoolYear(fallback);
          setSelectedSchoolYear(prev => prev || fallback);
        }
      }

      // 3. Fetch active Academic grading policies (exclude Financial fee-matrix JSON and non-academic entries)
      const { data: polRows } = await supabase
        .from('school_policies')
        .select('*')
        .eq('is_active', true)
        .eq('category', 'Academic')
        .order('created_at', { ascending: false });

      const polList = polRows || [];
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
      setAcademicInfoError('');
    } catch (err) {
      if (reqId !== academicReqRef.current) return;
      logDbError('AuthContext.fetchAcademicInfo', err);
      setAcademicInfoError(err?.message || 'Unable to load school year configuration.');
    } finally {
      if (reqId === academicReqRef.current) {
        setAcademicInfoLoading(false);
      }
    }
  }

  // Fetch quarters whenever selectedSchoolYear changes
  useEffect(() => {
    async function loadSelectedSyQuarters() {
      if (!selectedSchoolYear?.id) {
        setAvailableQuarters([]);
        setSelectedQuarter(null);
        return;
      }
      try {
        const { data: qData } = await supabase
          .from('quarters')
          .select('*')
          .eq('school_year_id', selectedSchoolYear.id)
          .order('quarter_number', { ascending: true });

        const qList = qData || [];
        setAvailableQuarters(qList);
        const activeQ = qList.find(q => q.is_active) || qList[0] || null;
        setSelectedQuarter(activeQ);
      } catch (err) {
        console.error('Error loading quarters for selected school year:', err);
      }
    }
    loadSelectedSyQuarters();
  }, [selectedSchoolYear]);

  async function resolveRole(currentSession) {
    const resolved = await resolvePortalRoleFromSession(supabase, currentSession);
    setRole(resolved.role);
    setProfile(resolved.profile);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      resolveRole(session);
      if (session) {
        fetchAcademicInfo();
      } else {
        academicReqRef.current += 1;
        setAcademicInfoLoading(false);
        setAcademicInfoError('');
      }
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
        academicReqRef.current += 1;
        setAcademicInfoLoading(false);
        setAcademicInfoError('');
        setSchoolYears([]);
        setActiveSchoolYear(null);
        setSelectedSchoolYear(null);
        setHasActiveSchoolYear(true);
        setActiveQuarter(null);
        setSelectedQuarter(null);
        setAvailableQuarters([]);
        setAcademicPolicies([]);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  async function logout() {
    await supabase.auth.signOut();
    setIsPasswordRecovery(false);
    setRole(null);
    setProfile(null);
  }

  return (
    <AuthContext.Provider value={{
      session,
      supabase,
      role,
      profile,
      isPasswordRecovery,
      clearPasswordRecovery: () => setIsPasswordRecovery(false),
      schoolYears,
      activeSchoolYear,
      hasActiveSchoolYear,
      selectedSchoolYear,
      setSelectedSchoolYear,
      activeQuarter,
      selectedQuarter,
      setSelectedQuarter,
      availableQuarters,
      isHistoricalYear: Boolean(selectedSchoolYear && !selectedSchoolYear.is_active),
      activePolicy,
      academicPolicies,
      academicInfoLoading,
      academicInfoError,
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