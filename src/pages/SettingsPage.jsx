import { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getAdminDisplayRole } from '../lib/roles';
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from '../lib/passwordPolicy';
import { fetchFeeMatrix, saveFeeMatrix, DEFAULT_FEES } from '../utils/feeMatrix';
import { cleanSectionName } from '../utils/formatters';
import { isFacultyAssignedInSy } from '../utils/teacherRoster';
import { fetchSubjectRegistry, saveSubjectRegistry } from '../utils/subjectSyRegistry';

/* ── Icons ─────────────────────────────────────────────── */
function IcoSettings() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
function IcoSchool() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="7" width="20" height="15" rx="1" />
      <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
      <line x1="12" y1="12" x2="12" y2="16" />
      <line x1="10" y1="14" x2="14" y2="14" />
    </svg>
  );
}
function IcoAcademic() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
    </svg>
  );
}
function IcoSections() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
    </svg>
  );
}
function IcoFee() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
      <path d="M6 14h.01M10 14h4" />
    </svg>
  );
}
function IcoPolicy() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
      <polyline points="10 9 9 9 8 9" />
    </svg>
  );
}
function IcoAccount() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}
function IcoSave() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </svg>
  );
}
function IcoAdd() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}
function IcoEdit() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}
function IcoTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}
function IcoCheck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
function IcoDownload() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}
function IcoClose() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
function IcoCopy() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

/* ── Tabs Configuration ───────────────────────────────────── */
const TABS = [
  { id: 'school',       label: 'School Profile',     Icon: IcoSchool    },
  { id: 'academic',     label: 'Academic & Quarters',Icon: IcoAcademic  },
  { id: 'sections',     label: 'Sections Manager',   Icon: IcoSections  },
  { id: 'fees',         label: 'Fees & Scholarships',Icon: IcoFee       },
  { id: 'policies',     label: 'Policies & Grading', Icon: IcoPolicy    },
  { id: 'account_data', label: 'Account & Data',     Icon: IcoAccount   },
];

/* ── Main Settings Page ─────────────────────────────────── */
export default function SettingsPage() {
  const { supabase, session, profile, refreshAcademicYear, selectedSchoolYear, activeSchoolYear, activeQuarter } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const [activeTab, setActiveTab] = useState('school');

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });

  return (
    <>
      <div className="top-header">
        <h1><IcoSettings /> System Settings</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            background: '#8B0000',
            color: '#FFD700',
            padding: '5px 12px',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: '600',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            boxShadow: '0 2px 6px rgba(139,0,0,0.15)',
          }}>
            <span>{currentSy?.year_label ? `S.Y. ${currentSy.year_label}` : activeSchoolYear?.year_label ? `S.Y. ${activeSchoolYear.year_label}` : 'S.Y. 2025-2026'}</span>
            {activeQuarter && (
              <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                {activeQuarter.quarter_name}
              </span>
            )}
          </div>
          <span className="date-time">{dateStr}</span>
        </div>
      </div>

      <div className="content-area">
        {/* Tab Navigation */}
        <div className="card" style={{ padding: '10px 14px', marginBottom: '20px' }}>
          <div style={styles.tabBar}>
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                style={{ ...styles.tab, ...(activeTab === id ? styles.tabActive : {}) }}
                onClick={() => setActiveTab(id)}
              >
                <Icon />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Tab Contents */}
        {activeTab === 'school'       && <SchoolProfileTab       supabase={supabase} />}
        {activeTab === 'academic'     && <AcademicYearsTab       supabase={supabase} refreshAcademicYear={refreshAcademicYear} />}
        {activeTab === 'sections'     && <SectionsManagerTab     supabase={supabase} />}
        {activeTab === 'fees'         && <FeesScholarshipsTab    supabase={supabase} />}
        {activeTab === 'policies'     && <SchoolPoliciesTab      supabase={supabase} />}
        {activeTab === 'account_data' && <AccountAndDataTab      supabase={supabase} session={session} profile={profile} />}
      </div>
    </>
  );
}

/* ══════════════════════════════════════════════════════════
   TAB 1: School Profile
   ══════════════════════════════════════════════════════════ */
function SchoolProfileTab({ supabase }) {
  const [form, setForm] = useState({
    school_name:    'A.B. Simpson Alliance School Inc.',
    abbreviation:   'ABSAS',
    address:        'Zamboanga City, Philippines',
    contact_number: '(062) 991-XXXX',
    email:          'absas.sims.portal@gmail.com',
    school_year:    '2025-2026',
    principal:      'Dr. Evelyn R. Santos',
    registrar:      'Maria Clara De Leon',
  });
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    async function load() {
      const { data, error } = await supabase
        .from('school_settings')
        .select('school_name, abbreviation, address, contact_number, email, school_year, principal, registrar')
        .limit(1)
        .maybeSingle();
      if (error) {
        setSaveError(error.message || 'Could not load school profile.');
      } else if (data) {
        setForm(prev => ({
          school_name:    data.school_name    ?? prev.school_name,
          abbreviation:   data.abbreviation   ?? prev.abbreviation,
          address:        data.address        ?? prev.address,
          contact_number: data.contact_number ?? prev.contact_number,
          email:          data.email          ?? prev.email,
          school_year:    data.school_year    ?? prev.school_year,
          principal:      data.principal      ?? prev.principal,
          registrar:      data.registrar      ?? prev.registrar,
        }));
      }
      setLoading(false);
    }
    load();
  }, [supabase]);

  async function handleSave(e) {
    e.preventDefault();
    setSaveError('');
    setSaved(false);
    const cleanProfile = {
      id:             1,
      school_name:    form.school_name?.trim() || '',
      abbreviation:   form.abbreviation?.trim() || '',
      address:        form.address?.trim() || '',
      contact_number: form.contact_number?.trim() || '',
      email:          form.email?.trim() || '',
      school_year:    form.school_year?.trim() || '2025-2026',
      principal:      form.principal?.trim() || '',
      registrar:      form.registrar?.trim() || '',
    };
    const { error } = await supabase.from('school_settings').upsert([cleanProfile]);
    if (error) {
      setSaveError(error.message || 'Failed to save school profile settings.');
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  if (loading) return <div className="card"><p style={{ padding: '20px' }}>Loading school profile...</p></div>;

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title"><IcoSchool /> School Information & DepEd Identification</h2>
        <button type="submit" form="school-profile-form" className="btn btn-primary">
          <IcoSave /> {saved ? 'Saved Successfully!' : 'Save Changes'}
        </button>
      </div>
      {saveError && (
        <div style={{ marginBottom: '14px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '13px', fontWeight: '600' }}>
          {saveError}
        </div>
      )}
      <form id="school-profile-form" onSubmit={handleSave}>
        <div className="form-grid">
          <div className="form-group">
            <label>School Name *</label>
            <input value={form.school_name} onChange={e => setForm(f => ({ ...f, school_name: e.target.value }))} required />
          </div>
          <div className="form-group">
            <label>Abbreviation *</label>
            <input value={form.abbreviation} onChange={e => setForm(f => ({ ...f, abbreviation: e.target.value }))} required />
          </div>
          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label>Address / Campus Location *</label>
            <input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} required />
          </div>
          <div className="form-group">
            <label>Contact Number *</label>
            <input value={form.contact_number} onChange={e => setForm(f => ({ ...f, contact_number: e.target.value }))} required />
          </div>
          <div className="form-group">
            <label>Official Email Address *</label>
            <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} required />
          </div>
          <div className="form-group">
            <label>School Principal</label>
            <input value={form.principal} onChange={e => setForm(f => ({ ...f, principal: e.target.value }))} placeholder="Full Name" />
          </div>
          <div className="form-group">
            <label>Registrar-in-Charge</label>
            <input value={form.registrar} onChange={e => setForm(f => ({ ...f, registrar: e.target.value }))} placeholder="Full Name" />
          </div>
        </div>
      </form>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   TAB 2: Academic Calendar, Quarters & SHS Strands
   ══════════════════════════════════════════════════════════ */
function AcademicYearsTab({ supabase, refreshAcademicYear }) {
  const [years, setYears] = useState([]);
  const [quarters, setQuarters] = useState([]);
  const [strands, setStrands] = useState([]);
  const [activeYear, setActiveYear] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState(null);

  // New / Edit School Year Modal
  const [syModal, setSyModal] = useState(false);
  const [editingSy, setEditingSy] = useState(null);
  const [newSyLabel, setNewSyLabel] = useState('');
  const [newSyStart, setNewSyStart] = useState('');
  const [newSyEnd, setNewSyEnd] = useState('');
  const [newSySemesters, setNewSySemesters] = useState('2'); // 1..6
  const [newSyQuarters, setNewSyQuarters] = useState('4');   // 1..8
  const [syActivateAfterSave, setSyActivateAfterSave] = useState(false);
  const [syFormError, setSyFormError] = useState('');
  const [sySaving, setSySaving] = useState(false);

  function openSyModal(sy = null) {
    setEditingSy(sy);
    setNewSyLabel(sy?.year_label ?? '');
    setNewSyStart(sy?.start_date ?? '');
    setNewSyEnd(sy?.end_date ?? '');
    setNewSySemesters(String(sy?.semester_count ?? 2));
    setNewSyQuarters(String(sy?.quarter_count ?? 4));
    setSyActivateAfterSave(false);
    setSyFormError('');
    setSyModal(true);
  }

  // Edit Academic Structure Modal (Supports fully dynamic numeric values & custom period naming)
  const [structureModal, setStructureModal] = useState(false);
  const [structureSaving, setStructureSaving] = useState(false);
  const [structureError, setStructureError] = useState('');
  const [editSemesters, setEditSemesters] = useState(2);
  const [editQuartersCount, setEditQuartersCount] = useState(4);
  const [structurePeriods, setStructurePeriods] = useState([]); // Array of { name, semester }

  // Inline Quarter/Period Edit Modal
  const [editQuarterModal, setEditQuarterModal] = useState(false);
  const [editingQuarter, setEditingQuarter] = useState(null); // { id, quarter_name, semester_name }
  const [editQuarterSaving, setEditQuarterSaving] = useState(false);
  const [editQuarterError, setEditQuarterError] = useState('');

  // Add Custom Period Modal
  const [periodModal, setPeriodModal] = useState(false);
  const [newPeriodName, setNewPeriodName] = useState('');
  const [newPeriodSemester, setNewPeriodSemester] = useState('1st Semester');
  const [customSemesterText, setCustomSemesterText] = useState('');
  const [periodSaving, setPeriodSaving] = useState(false);
  const [periodError, setPeriodError] = useState('');

  // New Strand Modal
  const [strandModal, setStrandModal] = useState(false);
  const [newStrand, setNewStrand] = useState({ strand_code: '', strand_name: '', track_type: 'Academic Track', description: '' });
  const [strandFormError, setStrandFormError] = useState('');
  const [strandSaving, setStrandSaving] = useState(false);
  const [switchingSyId, setSwitchingSyId] = useState(null);
  const [sySwitchNotice, setSySwitchNotice] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    setDbError(null);
    try {
      const { data: syData, error: syErr } = await supabase.from('school_years').select('*').order('created_at', { ascending: false });
      if (syErr) {
        setDbError(syErr.message);
      } else {
        const currentSy = (syData || []).find(y => y.is_active) || (syData && syData[0]) || null;
        setYears(syData || []);
        setActiveYear(currentSy);

        if (currentSy) {
          const { data: qData } = await supabase.from('quarters').select('*').eq('school_year_id', currentSy.id).order('quarter_number', { ascending: true });
          setQuarters(qData || []);
        }
      }

      const { data: stData } = await supabase.from('shs_strands').select('*').order('strand_code', { ascending: true });
      setStrands(stData || []);
    } catch (err) {
      setDbError(err.message);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs only when deps change
    fetchData();
  }, [fetchData]);

  async function batchUpdateStatus(table, idColumn, ids, payload) {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { error } = await supabase.from(table).update(payload).in(idColumn, chunk);
      if (error) return error;
    }
    return null;
  }

  async function handleSetActiveSY(syId, targetSyOverride = null) {
    const prevActive = years.find(sy => sy.is_active);
    const targetSy = targetSyOverride || years.find(sy => String(sy.id) === String(syId));
    if (prevActive?.id && String(prevActive.id) === String(syId)) return;

    setSwitchingSyId(syId);
    setSySwitchNotice('');

    try {
      const { error: deactErr } = await supabase.from('school_years').update({ is_active: false }).neq('id', syId);
      if (deactErr) {
        alert(`Failed to update active school year: ${deactErr.message}`);
        return;
      }
      const { error: actErr } = await supabase.from('school_years').update({ is_active: true }).eq('id', syId);
      if (actErr) {
        if (prevActive?.id) {
          await supabase.from('school_years').update({ is_active: true }).eq('id', prevActive.id);
        }
        alert(`Failed to activate school year: ${actErr.message}`);
        await fetchData();
        return;
      }

      // Transition Students & Faculty so prior-year records move to Archived until enrolled/restored in the new active S.Y.
      const [enrRes, stuRes, schedRes, secRes, facRes, subjRes] = await Promise.all([
        supabase
          .from('enrollments')
          .select('student_record_id, enrollment_status, created_at')
          .eq('school_year_id', syId)
          .order('created_at', { ascending: false }),
        supabase
          .from('students')
          .select('student_record_id, status, is_archived'),
        targetSy?.year_label
          ? supabase
              .from('schedules')
              .select('faculty_id, faculty_record_id, teacher, teacher_name')
              .or(`school_year_id.eq.${syId},school_year.eq.${targetSy.year_label}`)
          : supabase
              .from('schedules')
              .select('faculty_id, faculty_record_id, teacher, teacher_name')
              .eq('school_year_id', syId),
        supabase
          .from('sections')
          .select('adviser_id')
          .eq('school_year_id', syId),
        supabase
          .from('faculty')
          .select('faculty_record_id, faculty_id, email, first_name, last_name, employment_status, is_archived'),
        supabase
          .from('subjects')
          .select('subject_id'),
      ]);

      // Verify all reads succeeded before running bulk status transitions so a transient DB error never archives records
      const readFailures = [
        enrRes.error && `enrollments: ${enrRes.error.message}`,
        stuRes.error && `students: ${stuRes.error.message}`,
        schedRes.error && `schedules: ${schedRes.error.message}`,
        secRes.error && `sections: ${secRes.error.message}`,
        facRes.error && `faculty: ${facRes.error.message}`,
        subjRes.error && `subjects: ${subjRes.error.message}`,
      ].filter(Boolean);
      if (readFailures.length > 0) {
        console.error('[ABSAS-SIMS DB] handleSetActiveSY read failure:', readFailures);
        setSySwitchNotice(`Activated S.Y. ${targetSy?.year_label || ''}, but skipped automatic archiving because database reads failed: ${readFailures.join('; ')}`);
        await fetchData();
        if (refreshAcademicYear) await refreshAcademicYear();
        return;
      }

      const latestEnr = new Map();
      for (const e of enrRes.data ?? []) {
        if (!e.student_record_id || latestEnr.has(e.student_record_id)) continue;
        latestEnr.set(e.student_record_id, e);
      }
      const activeTargetStuIds = new Set();
      for (const [stuId, e] of latestEnr.entries()) {
        if (!['Dropped', 'Transferred Out', 'Graduated'].includes(e.enrollment_status)) {
          activeTargetStuIds.add(stuId);
        }
      }

      const preserveStudentExitStatuses = ['graduated', 'dropped', 'transferred', 'transferred out', 'inactive'];
      const stuToArchive = [];
      const stuToActivate = [];
      for (const s of stuRes.data ?? []) {
        const stLower = (s.status || 'Active').toLowerCase();
        if (preserveStudentExitStatuses.includes(stLower)) continue;
        const inTargetSy = activeTargetStuIds.has(s.student_record_id);
        if (inTargetSy) {
          if (s.is_archived || stLower === 'archived') {
            stuToActivate.push(s.student_record_id);
          }
        } else if (!s.is_archived || stLower !== 'archived') {
          stuToArchive.push(s.student_record_id);
        }
      }

      const sySchedules = schedRes.data ?? [];
      const sySections = secRes.data ?? [];
      const permanentFacExit = ['resigned', 'retired', 'terminated', 'transferred'];
      const facToArchive = [];
      const facToActivate = [];
      for (const f of facRes.data ?? []) {
        const empLower = (f.employment_status || 'Active').toLowerCase();
        if (permanentFacExit.includes(empLower)) continue;
        const assignedInTarget = isFacultyAssignedInSy(f, sySchedules, sySections);
        if (assignedInTarget) {
          if (f.is_archived || empLower === 'archived') {
            facToActivate.push(f.faculty_record_id);
          }
        } else if (!f.is_archived || empLower !== 'archived') {
          facToArchive.push(f.faculty_record_id);
        }
      }

      const transitionErrors = [];
      if (stuToArchive.length > 0) {
        const err = await batchUpdateStatus('students', 'student_record_id', stuToArchive, { is_archived: true, status: 'Archived' });
        if (err) transitionErrors.push(`Students archive: ${err.message}`);
      }
      if (stuToActivate.length > 0) {
        const err = await batchUpdateStatus('students', 'student_record_id', stuToActivate, { is_archived: false, status: 'Active' });
        if (err) transitionErrors.push(`Students restore: ${err.message}`);
      }
      if (facToArchive.length > 0) {
        const err = await batchUpdateStatus('faculty', 'faculty_record_id', facToArchive, { is_archived: true, employment_status: 'Archived' });
        if (err) transitionErrors.push(`Faculty archive: ${err.message}`);
      }
      if (facToActivate.length > 0) {
        const err = await batchUpdateStatus('faculty', 'faculty_record_id', facToActivate, { is_archived: false, employment_status: 'Active' });
        if (err) transitionErrors.push(`Faculty restore: ${err.message}`);
      }

      // Isolate Subject catalog for the new S.Y.: retain prior S.Y. subjects and initialize target S.Y. cleanly
      try {
        const allSubjIds = (subjRes?.data ?? []).map(s => String(s.subject_id)).filter(Boolean);
        const currentReg = await fetchSubjectRegistry(supabase, subjRes?.data ?? []);
        const nextReg = { ...currentReg };
        if (prevActive?.id && !Object.hasOwn(nextReg, String(prevActive.id))) {
          nextReg[String(prevActive.id)] = allSubjIds;
        }
        if (!Object.hasOwn(nextReg, String(syId))) {
          nextReg[String(syId)] = [];
        }
        await saveSubjectRegistry(supabase, nextReg);
      } catch (subjRegErr) {
        transitionErrors.push(`Subjects S.Y. setup: ${subjRegErr.message}`);
      }

      await fetchData();
      if (refreshAcademicYear) await refreshAcademicYear();

      const label = targetSy?.year_label || 'Selected School Year';
      if (transitionErrors.length > 0) {
        setSySwitchNotice(`Switched to S.Y. ${label} with warnings: ${transitionErrors.join(' | ')}`);
      } else {
        setSySwitchNotice(
          `Active School Year set to S.Y. ${label}. Moved ${stuToArchive.length} un-enrolled student(s) and ${facToArchive.length} unassigned faculty member(s) to Archived.` +
          (facToArchive.length > 0 ? ' Restore returning faculty in Faculty Records to re-enable Teacher Portal login and scheduling.' : '')
        );
      }
    } finally {
      setSwitchingSyId(null);
    }
  }

  async function handleToggleQuarter(quarterId, isCurrentActive) {
    if (!activeYear) return;
    if (!isCurrentActive) {
      const prevActiveQ = quarters.find(q => q.is_active);
      const { error: deactErr } = await supabase.from('quarters').update({ is_active: false }).eq('school_year_id', activeYear.id);
      if (deactErr) {
        alert(`Failed to update active quarter: ${deactErr.message}`);
        return;
      }
      const { error: actErr } = await supabase.from('quarters').update({ is_active: true }).eq('id', quarterId);
      if (actErr) {
        if (prevActiveQ?.id) {
          await supabase.from('quarters').update({ is_active: true }).eq('id', prevActiveQ.id);
        }
        alert(`Failed to activate quarter: ${actErr.message}`);
        fetchData();
        return;
      }
    } else {
      const { error } = await supabase.from('quarters').update({ is_active: false }).eq('id', quarterId);
      if (error) {
        alert(`Failed to update quarter: ${error.message}`);
        return;
      }
    }
    fetchData();
    if (refreshAcademicYear) refreshAcademicYear();
  }

  async function handleToggleGrading(quarterId, currentGrading) {
    const { error } = await supabase.from('quarters').update({ is_grading_open: !currentGrading }).eq('id', quarterId);
    if (error) {
      alert(`Failed to toggle grading status: ${error.message}`);
      return;
    }
    fetchData();
  }

  async function handleSaveSchoolYear(e) {
    e.preventDefault();
    const cleanLabel = newSyLabel.trim();
    if (!cleanLabel) {
      setSyFormError('Please enter a school year label (e.g. 2026-2027).');
      return;
    }
    const duplicate = years.find(
      y =>
        String(y.year_label || '').trim().toLowerCase() === cleanLabel.toLowerCase() &&
        String(y.id) !== String(editingSy?.id || '')
    );
    if (duplicate) {
      setSyFormError(`School Year "${cleanLabel}" already exists.`);
      return;
    }
    if (newSyStart && newSyEnd && newSyEnd <= newSyStart) {
      setSyFormError('End date must be later than start date.');
      return;
    }
    setSySaving(true);
    setSyFormError('');

    const numSem = Math.max(1, Math.min(6, Number(newSySemesters) || 2));
    const numQ = Math.max(1, Math.min(8, Number(newSyQuarters) || 4));
    const buildQuarterMeta = (i) => {
      let semName = 'Full Year';
      if (numSem >= 2) {
        const semIdx = Math.min(numSem, Math.ceil((i / numQ) * numSem));
        const sOrd = semIdx === 1 ? '1st' : semIdx === 2 ? '2nd' : semIdx === 3 ? '3rd' : `${semIdx}th`;
        semName = `${sOrd} Semester`;
      }
      const qOrdinal = i === 1 ? '1st' : i === 2 ? '2nd' : i === 3 ? '3rd' : `${i}th`;
      return { quarter_number: i, quarter_name: `${qOrdinal} Quarter`, semester_name: semName };
    };

    try {
      let savedSy = null;
      const baseFields = {
        year_label: cleanLabel,
        start_date: newSyStart || null,
        end_date: newSyEnd || null,
      };
      const fullFields = {
        ...baseFields,
        semester_count: numSem,
        quarter_count: numQ,
      };

      if (editingSy?.id) {
        let { data: updatedSy, error: updErr } = await supabase
          .from('school_years')
          .update(fullFields)
          .eq('id', editingSy.id)
          .select()
          .single();
        if (updErr && (updErr.message?.includes('semester_count') || updErr.message?.includes('quarter_count') || updErr.code === '42703')) {
          ({ data: updatedSy, error: updErr } = await supabase
            .from('school_years')
            .update(baseFields)
            .eq('id', editingSy.id)
            .select()
            .single());
        }
        if (updErr) throw updErr;
        savedSy = updatedSy || { ...editingSy, ...fullFields };

        // While editing an inactive S.Y. before activating, align its grading periods if counts changed or none exist
        if (!editingSy.is_active) {
          const { data: exQuarters } = await supabase
            .from('quarters')
            .select('id, quarter_number')
            .eq('school_year_id', editingSy.id)
            .order('quarter_number', { ascending: true });
          const currentQs = exQuarters ?? [];
          const countsChanged =
            currentQs.length !== numQ || Number(editingSy.semester_count ?? 2) !== numSem;

          if (currentQs.length === 0) {
            const quarterRows = Array.from({ length: numQ }, (_, idx) => ({
              school_year_id: editingSy.id,
              ...buildQuarterMeta(idx + 1),
              is_active: idx === 0,
              is_grading_open: idx < 2,
            }));
            const { error: qErr } = await supabase.from('quarters').insert(quarterRows);
            if (qErr) {
              if (/semester_name|42703|column/i.test(qErr.message || qErr.code || '')) {
                const fallbackRows = quarterRows.map(r => { const rest = { ...r }; delete rest.semester_name; return rest; });
                const { error: qFbErr } = await supabase.from('quarters').insert(fallbackRows);
                if (qFbErr) throw qFbErr;
              } else {
                throw qErr;
              }
            }
          } else if (countsChanged) {
            for (const q of currentQs.slice(numQ)) {
              const { error: delQErr } = await supabase.from('quarters').delete().eq('id', q.id);
              if (delQErr) throw delQErr;
            }
            const sharedCount = Math.min(currentQs.length, numQ);
            for (let i = 1; i <= sharedCount; i++) {
              const meta = buildQuarterMeta(i);
              const qRow = currentQs[i - 1];
              let { error: uErr } = await supabase.from('quarters').update(meta).eq('id', qRow.id);
              if (uErr && /semester_name|42703|column/i.test(uErr.message || uErr.code || '')) {
                const { quarter_number, quarter_name } = meta;
                ({ error: uErr } = await supabase.from('quarters').update({ quarter_number, quarter_name }).eq('id', qRow.id));
              }
              if (uErr) throw uErr;
            }
            if (numQ > currentQs.length) {
              const extraRows = [];
              for (let i = currentQs.length + 1; i <= numQ; i++) {
                extraRows.push({
                  school_year_id: editingSy.id,
                  ...buildQuarterMeta(i),
                  is_active: false,
                  is_grading_open: i <= 2,
                });
              }
              const { error: insErr } = await supabase.from('quarters').insert(extraRows);
              if (insErr) {
                if (/semester_name|42703|column/i.test(insErr.message || insErr.code || '')) {
                  const fbExtra = extraRows.map(r => { const rest = { ...r }; delete rest.semester_name; return rest; });
                  const { error: fbErr } = await supabase.from('quarters').insert(fbExtra);
                  if (fbErr) throw fbErr;
                } else {
                  throw insErr;
                }
              }
            }
          }
        }
      } else {
        const syPayload = { ...fullFields, is_active: years.length === 0 };
        let createdSy = null;
        const { data: insertedSy, error } = await supabase.from('school_years').insert([syPayload]).select().single();
        if (error) {
          if (error.message && (error.message.includes('semester_count') || error.message.includes('quarter_count') || error.code === '42703')) {
            const { data: baseSy, error: baseErr } = await supabase
              .from('school_years')
              .insert([{ ...baseFields, is_active: years.length === 0 }])
              .select()
              .single();
            if (baseErr) throw baseErr;
            createdSy = baseSy;
          } else {
            throw error;
          }
        } else {
          createdSy = insertedSy;
        }
        savedSy = createdSy;

        if (createdSy) {
          const quarterRows = Array.from({ length: numQ }, (_, idx) => ({
            school_year_id: createdSy.id,
            ...buildQuarterMeta(idx + 1),
            is_active: idx === 0,
            is_grading_open: idx < 2,
          }));
          const { error: qErr } = await supabase.from('quarters').insert(quarterRows);
          if (qErr) {
            if (/semester_name|42703|column/i.test(qErr.message || qErr.code || '')) {
              const fallbackRows = quarterRows.map(r => { const rest = { ...r }; delete rest.semester_name; return rest; });
              const { error: qFbErr } = await supabase.from('quarters').insert(fallbackRows);
              if (qFbErr) throw qFbErr;
            } else {
              throw qErr;
            }
          }
        }
      }

      const shouldActivate = Boolean(syActivateAfterSave && savedSy && !savedSy.is_active);
      setSyModal(false);
      setEditingSy(null);
      setNewSyLabel('');
      setNewSyStart('');
      setNewSyEnd('');
      setNewSySemesters('2');
      setNewSyQuarters('4');
      setSyActivateAfterSave(false);

      if (shouldActivate) {
        await handleSetActiveSY(savedSy.id, savedSy);
      } else {
        await fetchData();
        if (refreshAcademicYear) refreshAcademicYear();
      }
    } catch (err) {
      setSyFormError(err.message || 'Failed to save school year');
    } finally {
      setSySaving(false);
    }
  }

  function openStructureModal() {
    if (!activeYear) return;
    setStructureError('');
    const sCount = activeYear.semester_count != null ? activeYear.semester_count : 2;
    const qCount = activeYear.quarter_count != null ? activeYear.quarter_count : (quarters.length || 4);
    setEditSemesters(sCount);
    setEditQuartersCount(qCount);

    // Populate current period items with custom names and semesters
    if (quarters.length > 0) {
      setStructurePeriods(quarters.map(q => ({
        id: q.id,
        quarter_number: q.quarter_number,
        quarter_name: q.quarter_name,
        semester_name: q.semester_name || (q.quarter_number <= 2 ? '1st Semester' : '2nd Semester'),
      })));
    } else {
      const generated = [];
      for (let i = 1; i <= qCount; i++) {
        const qOrdinal = i === 1 ? '1st' : i === 2 ? '2nd' : i === 3 ? '3rd' : `${i}th`;
        generated.push({
          quarter_number: i,
          quarter_name: `${qOrdinal} Quarter`,
          semester_name: (sCount === 2 && i > 2) ? '2nd Semester' : '1st Semester',
        });
      }
      setStructurePeriods(generated);
    }
    setStructureModal(true);
  }

  // Adjust structurePeriods dynamically when count changes
  function handleQuartersCountChange(newCount) {
    if (newCount === '') {
      setEditQuartersCount('');
      return;
    }
    const count = Math.max(1, Math.min(8, Number(newCount) || 1));
    setEditQuartersCount(count);
    setStructurePeriods(prev => {
      const updated = [...prev];
      if (count > updated.length) {
        const semCount = Math.max(1, Number(editSemesters) || 1);
        for (let i = updated.length + 1; i <= count; i++) {
          const qOrdinal = i === 1 ? '1st' : i === 2 ? '2nd' : i === 3 ? '3rd' : `${i}th`;
          let sName = 'Full Year';
          if (semCount >= 2) {
            const semIdx = Math.min(semCount, Math.ceil((i / count) * semCount));
            const sOrd = semIdx === 1 ? '1st' : semIdx === 2 ? '2nd' : semIdx === 3 ? '3rd' : `${semIdx}th`;
            sName = `${sOrd} Semester`;
          }
          updated.push({
            quarter_number: i,
            quarter_name: `${qOrdinal} Quarter`,
            semester_name: sName,
          });
        }
      } else if (count < updated.length) {
        return updated.slice(0, count);
      }
      return updated;
    });
  }

  async function handleSaveStructure(e) {
    e.preventDefault();
    if (!activeYear) return;
    setStructureSaving(true);
    setStructureError('');

    try {
      const targetQ = Math.max(1, Math.min(8, Number(editQuartersCount) || structurePeriods.length || 1));
      const targetSem = Math.max(1, Math.min(6, Number(editSemesters) || 1));
      const periodsToSave = structurePeriods.slice(0, targetQ);

      // 1. Delete surplus quarters by ID BEFORE renumbering so unique(school_year_id, quarter_number) never collides or deletes renamed rows
      const keptIds = new Set(periodsToSave.map(p => p.id).filter(Boolean));
      const surplus = quarters.filter(q => !keptIds.has(q.id));
      for (const s of surplus) {
        const { error: delErr } = await supabase.from('quarters').delete().eq('id', s.id);
        if (delErr) throw delErr;
      }

      // 2. Update school_years table
      const syUpdate = {
        semester_count: targetSem,
        quarter_count: targetQ,
      };
      let { error: syErr } = await supabase.from('school_years').update(syUpdate).eq('id', activeYear.id);
      if (syErr && /(semester_count|quarter_count)/i.test(syErr.message || '')) {
        const fbSy = {};
        if (!/semester_count/i.test(syErr.message || '')) fbSy.semester_count = targetSem;
        if (!/quarter_count/i.test(syErr.message || '')) fbSy.quarter_count = targetQ;
        if (Object.keys(fbSy).length > 0) {
          ({ error: syErr } = await supabase.from('school_years').update(fbSy).eq('id', activeYear.id));
        } else {
          syErr = null;
        }
      }
      if (syErr) throw syErr;

      // 3. Stage kept rows onto temporary negative quarter_number slots first so renumbering never collides with unique_sy_quarter
      const keptRows = periodsToSave.filter(p => Boolean(p.id));
      for (let kIdx = 0; kIdx < keptRows.length; kIdx++) {
        const { error: tmpErr } = await supabase
          .from('quarters')
          .update({ quarter_number: -(kIdx + 100) })
          .eq('id', keptRows[kIdx].id);
        if (tmpErr) throw tmpErr;
      }

      // 4. Upsert each kept/new period with user's customized name and semester track
      const hadActiveKept = periodsToSave.some(p => p.id && quarters.find(q => q.id === p.id)?.is_active);
      for (let idx = 0; idx < periodsToSave.length; idx++) {
        const p = periodsToSave[idx];
        const qNum = idx + 1;
        const row = {
          school_year_id: activeYear.id,
          quarter_number: qNum,
          quarter_name: p.quarter_name || `${qNum}th Quarter`,
          semester_name: p.semester_name || '1st Semester',
        };

        if (p.id) {
          const updateRow = (!hadActiveKept && qNum === 1) ? { ...row, is_active: true } : row;
          let { error: updErr } = await supabase.from('quarters').update(updateRow).eq('id', p.id);
          if (updErr && /semester_name|42703/i.test(updErr.message || updErr.code || '')) {
            const baseRow = { ...updateRow }; delete baseRow.semester_name;
            ({ error: updErr } = await supabase.from('quarters').update(baseRow).eq('id', p.id));
          }
          if (updErr) throw updErr;
        } else {
          const insPayload = {
            ...row,
            is_active: !hadActiveKept && qNum === 1,
            is_grading_open: qNum <= 2,
          };
          let { error: insErr } = await supabase.from('quarters').insert([insPayload]);
          if (insErr && /semester_name|is_grading_open|42703/i.test(insErr.message || insErr.code || '')) {
            const baseRow = {
              school_year_id: activeYear.id,
              quarter_number: qNum,
              quarter_name: row.quarter_name,
              is_active: !hadActiveKept && qNum === 1,
            };
            ({ error: insErr } = await supabase.from('quarters').insert([baseRow]));
          }
          if (insErr) throw insErr;
        }
      }

      setStructureModal(false);
      fetchData();
      if (refreshAcademicYear) refreshAcademicYear();
    } catch (err) {
      setStructureError(err.message || 'Failed to update academic structure');
    } finally {
      setStructureSaving(false);
    }
  }

  function openEditQuarterModal(q) {
    setEditQuarterError('');
    setEditingQuarter({
      id: q.id,
      quarter_name: q.quarter_name,
      semester_name: q.semester_name || '1st Semester',
    });
    setEditQuarterModal(true);
  }

  async function handleSaveQuarterEdit(e) {
    e.preventDefault();
    if (!editingQuarter) return;
    setEditQuarterSaving(true);
    setEditQuarterError('');

    try {
      const updateData = {
        quarter_name: editingQuarter.quarter_name.trim(),
        semester_name: editingQuarter.semester_name,
      };

      const { error } = await supabase
        .from('quarters')
        .update(updateData)
        .eq('id', editingQuarter.id);

      if (error && (error.message.includes('semester_name') || error.code === '42703')) {
        await supabase
          .from('quarters')
          .update({ quarter_name: editingQuarter.quarter_name.trim() })
          .eq('id', editingQuarter.id);
      } else if (error) {
        throw error;
      }

      setEditQuarterModal(false);
      setEditingQuarter(null);
      fetchData();
      if (refreshAcademicYear) refreshAcademicYear();
    } catch (err) {
      setEditQuarterError(err.message || 'Failed to update period');
    } finally {
      setEditQuarterSaving(false);
    }
  }

  async function handleAddCustomPeriod(e) {
    e.preventDefault();
    if (!activeYear || !newPeriodName.trim()) return;
    setPeriodSaving(true);
    setPeriodError('');

    try {
      const semToUse = newPeriodSemester === '__custom__'
        ? (customSemesterText.trim() || 'Custom Semester')
        : newPeriodSemester;

      const nextNum = quarters.length ? Math.max(...quarters.map(q => q.quarter_number)) + 1 : 1;
      const row = {
        school_year_id: activeYear.id,
        quarter_number: nextNum,
        quarter_name: newPeriodName.trim(),
        semester_name: semToUse,
        is_active: false,
        is_grading_open: true,
      };

      let { error } = await supabase.from('quarters').insert([row]);
      if (error && (error.message.includes('semester_name') || error.code === '42703')) {
        const fallback = { ...row }; delete fallback.semester_name;
        ({ error } = await supabase.from('quarters').insert([fallback]));
      }
      if (error) {
        throw error;
      }

      // Update school year quarter_count
      const { error: qcErr } = await supabase.from('school_years').update({ quarter_count: quarters.length + 1 }).eq('id', activeYear.id);
      if (qcErr && !/quarter_count|42703/i.test(qcErr.message || qcErr.code || '')) throw qcErr;

      setPeriodModal(false);
      setNewPeriodName('');
      setCustomSemesterText('');
      fetchData();
      if (refreshAcademicYear) refreshAcademicYear();
    } catch (err) {
      setPeriodError(err.message || 'Failed to add period');
    } finally {
      setPeriodSaving(false);
    }
  }

  async function handleDeleteQuarter(qId, qName) {
    if (!window.confirm(`Are you sure you want to remove ${qName}? Any grading rules tied to this period will be unlinked.`)) return;
    try {
      const targetQ = quarters.find(q => q.id === qId);
      const { error: delErr } = await supabase.from('quarters').delete().eq('id', qId);
      if (delErr) throw delErr;

      const remaining = quarters.filter(q => q.id !== qId);
      if (targetQ?.is_active && remaining.length > 0) {
        const { error: actErr } = await supabase.from('quarters').update({ is_active: true }).eq('id', remaining[0].id);
        if (actErr) throw actErr;
      }
      if (activeYear) {
        const { error: qcErr } = await supabase.from('school_years').update({ quarter_count: Math.max(1, remaining.length) }).eq('id', activeYear.id);
        if (qcErr && !/quarter_count|42703/i.test(qcErr.message || qcErr.code || '')) throw qcErr;
      }
      fetchData();
      if (refreshAcademicYear) refreshAcademicYear();
    } catch (err) {
      alert('Error removing quarter: ' + err.message);
    }
  }

  async function handleAddStrand(e) {
    e.preventDefault();
    if (!newStrand.strand_code || !newStrand.strand_name) return;
    setStrandSaving(true);
    setStrandFormError('');

    try {
      const { error } = await supabase.from('shs_strands').insert([newStrand]);
      if (error) {
        setStrandFormError(error.message);
        setStrandSaving(false);
        return;
      }
      setStrandModal(false);
      setNewStrand({ strand_code: '', strand_name: '', track_type: 'Academic Track', description: '' });
      fetchData();
    } catch (err) {
      setStrandFormError(err.message);
    } finally {
      setStrandSaving(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Database Error Banner if SQL migration has not been run */}
      {dbError && (
        <div style={{ background: '#fff3cd', border: '1px solid #ffeeba', color: '#856404', padding: '14px 18px', borderRadius: '10px' }}>
          <strong>Notice:</strong> {dbError}
          <div style={{ marginTop: '6px', fontSize: '13px' }}>
            If the <code>school_years</code> table does not exist yet, please run the SQL script in <code>supabase_complete_migration.sql</code> inside your <strong>Supabase SQL Editor</strong>.
          </div>
        </div>
      )}

      {/* School Years & Quarters Card */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title"><IcoAcademic /> Academic Calendar & Active School Year</h2>
            <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
              Switch active school years and control quarterly grade encoding windows.
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => openSyModal(null)}>
            <IcoAdd /> Add New School Year
          </button>
        </div>

        {sySwitchNotice && (
          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', padding: '10px 14px', borderRadius: '8px', margin: '12px 0 4px 0', fontSize: '13px', fontWeight: '500' }}>
            {sySwitchNotice}
          </div>
        )}

        {loading ? (
          <p style={{ padding: '20px' }}>Loading academic calendar...</p>
        ) : years.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', background: '#fcfcfc', border: '1px dashed #ccc', borderRadius: '10px', margin: '15px 0' }}>
            <p style={{ color: '#666', marginBottom: '12px', fontSize: '14px' }}>
              No school years found in database.
            </p>
            <button className="btn btn-primary btn-sm" onClick={() => openSyModal(null)}>
              <IcoAdd /> Create First School Year
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px', padding: '16px 0' }}>
            {years.map(sy => (
              <div
                key={sy.id}
                style={{
                  border: sy.is_active ? '2px solid #8B0000' : '1px solid #ddd',
                  borderRadius: '10px',
                  padding: '16px',
                  background: sy.is_active ? '#fff9f9' : '#fff',
                  boxShadow: sy.is_active ? '0 4px 12px rgba(139,0,0,0.08)' : 'none',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                  <h3 style={{ margin: 0, fontSize: '17px', color: '#8B0000', fontWeight: '700' }}>{sy.year_label}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => openSyModal(sy)}
                      title={`Edit details for S.Y. ${sy.year_label}`}
                    >
                      <IcoEdit /> Edit
                    </button>
                    {sy.is_active ? (
                      <span style={styles.badgeActive}><IcoCheck /> ACTIVE S.Y.</span>
                    ) : (
                      <button
                        className="btn btn-secondary btn-sm"
                        disabled={Boolean(switchingSyId)}
                        onClick={() => handleSetActiveSY(sy.id)}
                      >
                        {switchingSyId === sy.id ? 'Activating...' : 'Set as Active'}
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ fontSize: '13px', color: '#555', lineHeight: '1.6' }}>
                  <div><strong>Start Date:</strong> {sy.start_date || 'Not set'}</div>
                  <div><strong>End Date:</strong> {sy.end_date || 'Not set'}</div>
                  <div style={{ marginTop: '8px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{
                      background: '#f0f4f8',
                      color: '#334155',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: '600',
                    }}>
                      {sy.semester_count != null ? sy.semester_count : 2} Semesters
                    </span>
                    <span style={{
                      background: '#fef3c7',
                      color: '#92400e',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: '600',
                    }}>
                      {sy.quarter_count != null ? sy.quarter_count : 4} Quarters
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Quarters for the active school year */}
        {activeYear && (
          <div style={{ marginTop: '20px', borderTop: '1px solid #eee', paddingTop: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ fontSize: '16px', color: '#8B0000', margin: 0, fontWeight: '700' }}>
                  Academic Structure & Periods for S.Y. {activeYear.year_label}
                </h3>
                <div style={{ fontSize: '13px', color: '#666', marginTop: '3px' }}>
                  System Configuration: <strong>{activeYear.semester_count != null ? activeYear.semester_count : 2} Semester{activeYear.semester_count === 1 ? '' : 's'}</strong> &bull; <strong>{quarters.length} Grading Period{quarters.length === 1 ? '' : 's'}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={openStructureModal}
                >
                  <IcoEdit /> Configure Semesters & Quarters
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => { setPeriodError(''); setPeriodModal(true); }}
                >
                  <IcoAdd /> Add Period
                </button>
              </div>
            </div>

            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Quarter / Period Name</th>
                    <th>Semester Track</th>
                    <th>Current Status</th>
                    <th>Teacher Grade Encoding</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {quarters.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="empty-message">No quarters/periods found. Click "Configure Semesters & Quarters" or "Add Period" to create them.</td>
                    </tr>
                  ) : (
                    quarters.map(q => {
                      const semTag = q.semester_name || (
                        q.quarter_number <= 2 ? '1st Semester' : '2nd Semester'
                      );
                      return (
                        <tr key={q.id}>
                          <td style={{ fontWeight: '600' }}>{q.quarter_name}</td>
                          <td>
                            <span style={{
                              display: 'inline-block',
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '12px',
                              fontWeight: '600',
                              background: semTag.includes('1st') ? '#e8f0fe' : '#fef7e0',
                              color: semTag.includes('1st') ? '#1a73e8' : '#b06000',
                            }}>
                              {semTag}
                            </span>
                          </td>
                          <td>
                            {q.is_active ? (
                              <span style={styles.badgeActive}>● Currently Active Quarter</span>
                            ) : (
                              <span style={styles.badgeInactive}>Inactive</span>
                            )}
                          </td>
                          <td>
                            {q.is_grading_open ? (
                              <span style={{ color: '#28a745', fontWeight: '600' }}>Open (Encoding Allowed)</span>
                            ) : (
                              <span style={{ color: '#dc3545', fontWeight: '600' }}>Closed / Locked</span>
                            )}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                title="Edit period name or semester track"
                                onClick={() => openEditQuarterModal(q)}
                              >
                                <IcoEdit /> Edit
                              </button>
                              <button
                                className={`btn btn-sm ${q.is_active ? 'btn-secondary' : 'btn-primary'}`}
                                onClick={() => handleToggleQuarter(q.id, q.is_active)}
                              >
                                {q.is_active ? 'Deactivate' : 'Set as Current'}
                              </button>
                              <button
                                className={`btn btn-sm ${q.is_grading_open ? 'btn-danger' : 'btn-secondary'}`}
                                onClick={() => handleToggleGrading(q.id, q.is_grading_open)}
                              >
                                {q.is_grading_open ? 'Lock Grades' : 'Open Grading'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ background: '#f8d7da', color: '#721c24', padding: '6px 8px' }}
                                title="Remove this period"
                                onClick={() => handleDeleteQuarter(q.id, q.quarter_name)}
                              >
                                <IcoTrash />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Senior High School (SHS) Strands Card */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title"><IcoAcademic /> Senior High School (SHS) Strands & Tracks</h2>
            <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
              Define specialized programs when Senior High School (Grades 11 & 12) is established.
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => { setStrandFormError(''); setStrandModal(true); }}>
            <IcoAdd /> Add SHS Strand
          </button>
        </div>
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Strand / Track Name</th>
                <th>Track Type</th>
                <th>Description</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {strands.length === 0 ? (
                <tr>
                  <td colSpan="5" className="empty-message">No SHS strands defined yet.</td>
                </tr>
              ) : (
                strands.map(st => (
                  <tr key={st.id}>
                    <td style={{ fontWeight: '700', color: '#8B0000' }}>{st.strand_code}</td>
                    <td style={{ fontWeight: '600' }}>{st.strand_name}</td>
                    <td><span style={styles.badgeNeutral}>{st.track_type}</span></td>
                    <td style={{ fontSize: '13px', color: '#666' }}>{st.description || '—'}</td>
                    <td>
                      <span style={st.status === 'Active' ? styles.badgeActive : styles.badgeInactive}>
                        {st.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Add / Edit School Year */}
      {syModal && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingSy ? (
                  <><IcoEdit /> Edit School Year ({editingSy.year_label})</>
                ) : (
                  <><IcoAdd /> New School Year</>
                )}
              </h3>
              <button className="modal-close" onClick={() => { setSyModal(false); setEditingSy(null); }}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveSchoolYear}>
              <div className="modal-body">
                {syFormError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {syFormError}
                  </div>
                )}
                <div className="form-group">
                  <label>School Year Label *</label>
                  <input value={newSyLabel} onChange={e => setNewSyLabel(e.target.value)} placeholder="e.g. 2026-2027" required />
                </div>
                <div className="form-grid">
                  <div className="form-group">
                    <label>Start Date</label>
                    <input type="date" value={newSyStart} onChange={e => setNewSyStart(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>End Date</label>
                    <input type="date" value={newSyEnd} onChange={e => setNewSyEnd(e.target.value)} />
                  </div>
                </div>

                <div style={{ background: '#fdfbf7', border: '1px solid #eedcbf', borderRadius: '8px', padding: '14px', marginTop: '8px' }}>
                  <h4 style={{ margin: '0 0 10px 0', fontSize: '14px', color: '#8B0000', fontWeight: '600' }}>
                    Academic Structure Setup
                  </h4>
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Number of Semesters</label>
                      <input
                        type="number"
                        min="1"
                        max="6"
                        className="filter-select"
                        style={{ width: '100%' }}
                        value={newSySemesters}
                        onChange={e => setNewSySemesters(e.target.value)}
                        onBlur={() => setNewSySemesters(v => String(Math.max(1, Math.min(6, Number(v) || 2))))}
                        required
                      />
                      <small style={{ color: '#666', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                        e.g. 2 for Standard Semestral (1st &amp; 2nd), 1 for Full Year, 3 for Trimesters
                      </small>
                    </div>

                    <div className="form-group">
                      <label>Number of Quarters / Periods</label>
                      <input
                        type="number"
                        min="1"
                        max="8"
                        className="filter-select"
                        style={{ width: '100%' }}
                        value={newSyQuarters}
                        onChange={e => setNewSyQuarters(e.target.value)}
                        onBlur={() => setNewSyQuarters(v => String(Math.max(1, Math.min(8, Number(v) || 4))))}
                        required
                      />
                      <small style={{ color: '#666', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                        Total grading periods to generate (e.g. 4 for standard Q1-Q4, 2 for Sem 1 &amp; 2)
                      </small>
                    </div>
                  </div>
                  {editingSy?.is_active && (
                    <small style={{ color: '#873800', fontSize: '11.5px', display: 'block', marginTop: '4px' }}>
                      Tip: Custom quarter names and open grading windows for the active S.Y. are managed under Grading Periods below.
                    </small>
                  )}
                </div>

                {!editingSy?.is_active && (years.length > 0 || editingSy) && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '14px', fontSize: '13px', fontWeight: '600', color: '#8B0000', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={syActivateAfterSave}
                      onChange={e => setSyActivateAfterSave(e.target.checked)}
                    />
                    Set as Active School Year immediately after saving
                  </label>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => { setSyModal(false); setEditingSy(null); }}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={sySaving}>
                  <IcoSave />{' '}
                  {sySaving
                    ? 'Saving...'
                    : editingSy
                      ? (syActivateAfterSave ? 'Save & Activate S.Y.' : 'Save Changes')
                      : (syActivateAfterSave ? 'Create & Activate S.Y.' : 'Create S.Y.')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Configure Academic Structure (Semesters & Quarters) */}
      {structureModal && activeYear && (
        <div className="modal active">
          <div className="modal-content" style={{ maxWidth: '680px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoEdit /> Dynamic Academic Structure (S.Y. {activeYear.year_label})</h3>
              <button className="modal-close" onClick={() => setStructureModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveStructure}>
              <div className="modal-body">
                {structureError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {structureError}
                  </div>
                )}
                <p style={{ fontSize: '13px', color: '#555', marginBottom: '16px' }}>
                  Dynamically adjust the number of semesters and grading periods for this school year. You can customize the name and semester track for every individual period below.
                </p>

                <div className="form-grid" style={{ marginBottom: '16px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>Number of Semesters *</label>
                    <input
                      type="number"
                      min="1"
                      max="6"
                      className="filter-select"
                      style={{ width: '100%' }}
                      value={editSemesters}
                      onChange={e => setEditSemesters(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
                      required
                    />
                    <small style={{ color: '#666', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                      e.g. 2 for Semestral, 1 for Full Year, 3 for Trimesters
                    </small>
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>Number of Grading Periods *</label>
                    <input
                      type="number"
                      min="1"
                      max="8"
                      className="filter-select"
                      style={{ width: '100%' }}
                      value={editQuartersCount}
                      onChange={e => handleQuartersCountChange(e.target.value)}
                      required
                    />
                    <small style={{ color: '#666', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                      Total number of grading periods (1 to 8)
                    </small>
                  </div>
                </div>

                {/* Dynamic Period Customizer List */}
                <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '14px', marginTop: '12px' }}>
                  <h4 style={{ margin: '0 0 10px 0', fontSize: '13px', color: '#8B0000', fontWeight: '700' }}>
                    Period Names & Semester Associations
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '260px', overflowY: 'auto' }}>
                    {structurePeriods.map((p, idx) => (
                      <div key={idx} style={{ display: 'grid', gridTemplateColumns: '80px 1fr 1fr', gap: '8px', alignItems: 'center' }}>
                        <span style={{ fontSize: '12px', fontWeight: '600', color: '#555' }}>
                          Period {idx + 1}:
                        </span>
                        <input
                          type="text"
                          className="search-input"
                          style={{ padding: '6px 10px', fontSize: '13px' }}
                          placeholder="e.g. 1st Quarter, Midterm"
                          value={p.quarter_name}
                          onChange={e => {
                            const val = e.target.value;
                            setStructurePeriods(curr => {
                              const copy = [...curr];
                              copy[idx] = { ...copy[idx], quarter_name: val };
                              return copy;
                            });
                          }}
                          required
                        />
                        <input
                          type="text"
                          className="search-input"
                          style={{ padding: '6px 10px', fontSize: '13px' }}
                          placeholder="Semester (e.g. 1st Semester)"
                          value={p.semester_name}
                          onChange={e => {
                            const val = e.target.value;
                            setStructurePeriods(curr => {
                              const copy = [...curr];
                              copy[idx] = { ...copy[idx], semester_name: val };
                              return copy;
                            });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setStructureModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={structureSaving}>
                  <IcoSave /> {structureSaving ? 'Saving...' : 'Save Structure'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Single Period Inline */}
      {editQuarterModal && editingQuarter && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title"><IcoEdit /> Edit Period</h3>
              <button className="modal-close" onClick={() => setEditQuarterModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveQuarterEdit}>
              <div className="modal-body">
                {editQuarterError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {editQuarterError}
                  </div>
                )}
                <div className="form-group">
                  <label>Quarter / Period Display Name *</label>
                  <input
                    value={editingQuarter.quarter_name}
                    onChange={e => setEditingQuarter(eq => ({ ...eq, quarter_name: e.target.value }))}
                    placeholder="e.g. 1st Quarter, Midterm Assessment, Finals"
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Semester Track</label>
                  <input
                    value={editingQuarter.semester_name}
                    onChange={e => setEditingQuarter(eq => ({ ...eq, semester_name: e.target.value }))}
                    placeholder="e.g. 1st Semester, 2nd Semester, Summer Term"
                    required
                  />
                  <small style={{ color: '#666', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                    Type any custom semester or academic period name (e.g. 1st Semester, Summer Term, Trimester 2).
                  </small>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setEditQuarterModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={editQuarterSaving}>
                  <IcoSave /> {editQuarterSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Custom Period */}
      {periodModal && activeYear && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title"><IcoAdd /> Add Period (S.Y. {activeYear.year_label})</h3>
              <button className="modal-close" onClick={() => setPeriodModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleAddCustomPeriod}>
              <div className="modal-body">
                {periodError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {periodError}
                  </div>
                )}
                <div className="form-group">
                  <label>Quarter / Period Name *</label>
                  <input
                    value={newPeriodName}
                    onChange={e => setNewPeriodName(e.target.value)}
                    placeholder="e.g. 5th Quarter, Summer Term, Remedial Period"
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Semester Track</label>
                  <select
                    className="filter-select"
                    style={{ width: '100%' }}
                    value={newPeriodSemester}
                    onChange={e => setNewPeriodSemester(e.target.value)}
                  >
                    <option value="1st Semester">1st Semester</option>
                    <option value="2nd Semester">2nd Semester</option>
                    <option value="Summer / Special Term">Summer / Special Term</option>
                    <option value="Full Year">Full Year</option>
                    <option value="__custom__">+ Enter Custom Semester Name...</option>
                  </select>
                </div>
                {newPeriodSemester === '__custom__' && (
                  <div className="form-group">
                    <label>Custom Semester Label *</label>
                    <input
                      value={customSemesterText}
                      onChange={e => setCustomSemesterText(e.target.value)}
                      placeholder="e.g. 3rd Trimester, Mid-Year Term"
                      required
                    />
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setPeriodModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={periodSaving}>
                  <IcoSave /> {periodSaving ? 'Saving...' : 'Add Period'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Strand */}
      {strandModal && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title"><IcoAdd /> Add Senior High Strand</h3>
              <button className="modal-close" onClick={() => setStrandModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleAddStrand}>
              <div className="modal-body">
                {strandFormError && (
                  <div style={{ color: '#dc3545', background: '#f8d7da', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                    {strandFormError}
                  </div>
                )}
                <div className="form-group">
                  <label>Strand Code *</label>
                  <input value={newStrand.strand_code} onChange={e => setNewStrand(s => ({ ...s, strand_code: e.target.value.toUpperCase() }))} placeholder="e.g. STEM, ABM, HUMSS" required />
                </div>
                <div className="form-group">
                  <label>Complete Strand Name *</label>
                  <input value={newStrand.strand_name} onChange={e => setNewStrand(s => ({ ...s, strand_name: e.target.value }))} placeholder="e.g. Science, Technology, Engineering, and Mathematics" required />
                </div>
                <div className="form-group">
                  <label>Track Type</label>
                  <select value={newStrand.track_type} onChange={e => setNewStrand(s => ({ ...s, track_type: e.target.value }))}>
                    <option value="Academic Track">Academic Track</option>
                    <option value="TVL Track">TVL Track (Technical-Vocational-Livelihood)</option>
                    <option value="Sports Track">Sports Track</option>
                    <option value="Arts and Design Track">Arts and Design Track</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Description / Specialization</label>
                  <textarea value={newStrand.description} onChange={e => setNewStrand(s => ({ ...s, description: e.target.value }))} rows="3" placeholder="Brief details about curriculum focus..."></textarea>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setStrandModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={strandSaving}>
                  <IcoSave /> {strandSaving ? 'Saving...' : 'Save Strand'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   TAB 3: Sections Management (Multiple per Grade Level)
   ══════════════════════════════════════════════════════════ */
function SectionsManagerTab({ supabase }) {
  const { selectedSchoolYear, activeSchoolYear, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;

  const [sections, setSections] = useState([]);
  const [faculty, setFaculty] = useState([]);
  const [strands, setStrands] = useState([]);
  const [filterGrade, setFilterGrade] = useState('all');
  const [loading, setLoading] = useState(true);
  const [cloning, setCloning] = useState(false);
  const [cloneMsg, setCloneMsg] = useState('');

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editSection, setEditSection] = useState(null);
  const [modalError, setModalError] = useState('');
  const [form, setForm] = useState({
    grade_level: 7,
    section_name: '',
    strand_id: '',
    adviser_id: '',
    room_number: '',
    max_capacity: 45,
    status: 'Active',
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    let facList = [];
    try {
      const { data: fac } = await supabase
        .from('faculty')
        .select('faculty_record_id, faculty_id, first_name, last_name, employment_status, is_archived')
        .order('last_name', { ascending: true });
      facList = fac || [];
      setFaculty(facList);
    } catch {
      setFaculty([]);
    }

    let strList = [];
    try {
      const { data: str } = await supabase.from('shs_strands').select('*').order('strand_code', { ascending: true });
      strList = str || [];
      setStrands(strList);
    } catch {
      setStrands([]);
    }

    // Sections fetch strictly isolated to currentSy
    let rawSections = [];
    if (currentSy?.id) {
      const { data, error } = await supabase
        .from('sections')
        .select('*')
        .eq('school_year_id', currentSy.id)
        .order('grade_level', { ascending: true });
      if (!error && data) {
        rawSections = data;
      }
    } else {
      // Fallback only if no school year exists in system at all
      const { data, error } = await supabase
        .from('sections')
        .select('*')
        .is('school_year_id', null)
        .order('grade_level', { ascending: true });
      if (!error && data) {
        rawSections = data;
      }
    }

    // Map relationships in JS, clean redundant grade prefixes, and deduplicate
    const cleaned = (rawSections || []).map(sec => {
      const adviser = facList.find(f => 
        f.faculty_record_id === sec.adviser_id || 
        f.faculty_id === sec.adviser_id ||
        String(f.faculty_record_id) === String(sec.adviser_id)
      );
      const strand = strList.find(st => st.id === sec.strand_id);
      const cleanName = cleanSectionName(sec.section_name, sec.grade_level);
      return {
        ...sec,
        section_name: cleanName,
        faculty: adviser ? { first_name: adviser.first_name, last_name: adviser.last_name } : null,
        shs_strands: strand ? { strand_code: strand.strand_code } : null,
      };
    });

    // Deduplicate: prevent duplicate sections for the same grade level
    const seen = new Set();
    const uniqueSections = [];
    for (const sec of cleaned) {
      const key = `${sec.grade_level}___${(sec.section_name || '').toLowerCase().trim()}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueSections.push(sec);
      }
    }

    setSections(uniqueSections);
    setLoading(false);
  }, [supabase, currentSy]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs only when deps change
    fetchData();
  }, [fetchData]);

  async function handleCopyFromPreviousSy() {
    if (!currentSy?.id) return;
    if (isHistoricalYear) {
      alert(`Cannot modify sections while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    setCloning(true);
    setCloneMsg('');
    try {
      const { data: allSys } = await supabase
        .from('school_years')
        .select('id, year_label, start_date, created_at')
        .neq('id', currentSy.id)
        .order('year_label', { ascending: false });

      const currentLabel = currentSy.year_label || '';
      const prevSy = (allSys || []).find(sy => (sy.year_label || '') < currentLabel);
      if (!prevSy) {
        setCloneMsg('No previous school year found to copy sections from.');
        setCloning(false);
        return;
      }

      const { data: sourceSections, error: srcErr } = await supabase
        .from('sections')
        .select('*')
        .eq('school_year_id', prevSy.id)
        .eq('status', 'Active')
        .order('grade_level', { ascending: true });

      if (srcErr || !sourceSections || sourceSections.length === 0) {
        setCloneMsg(`No active sections found in S.Y. ${prevSy.year_label} to copy.`);
        setCloning(false);
        return;
      }

      const existingKeys = new Set(
        sections.map(s => `${s.grade_level}::${cleanSectionName(s.section_name, s.grade_level).toLowerCase().trim()}`)
      );
      const seenNames = new Set(existingKeys);
      const toClone = [];
      for (const sec of sourceSections) {
        const cleanName = cleanSectionName(sec.section_name, sec.grade_level);
        const key = `${sec.grade_level}::${cleanName.toLowerCase().trim()}`;
        if (!seenNames.has(key)) {
          seenNames.add(key);
          toClone.push({
            grade_level: sec.grade_level,
            section_name: cleanName,
            strand_id: sec.strand_id || null,
            room_number: sec.room_number || null,
            max_capacity: sec.max_capacity || 45,
            status: 'Active',
            school_year_id: currentSy.id,
          });
        }
      }

      if (toClone.length > 0) {
        let { error: insErr } = await supabase.from('sections').insert(toClone);
        if (insErr && /strand_id|42703|column/i.test(insErr.message || insErr.code || '')) {
          const fallback = toClone.map(r => { const rest = { ...r }; delete rest.strand_id; return rest; });
          ({ error: insErr } = await supabase.from('sections').insert(fallback));
        }
        if (insErr) throw insErr;
      } else {
        setCloneMsg(`All active sections from S.Y. ${prevSy.year_label} already exist in ${currentSy.year_label}.`);
      }

      setCloning(false);
      fetchData();
    } catch (err) {
      setCloneMsg('Failed to copy sections: ' + err.message);
      setCloning(false);
    }
  }

  function openAddModal() {
    if (isHistoricalYear) {
      alert(`Cannot add sections while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    setEditSection(null);
    setModalError('');
    setForm({
      grade_level: 7,
      section_name: '',
      strand_id: '',
      adviser_id: '',
      room_number: '',
      max_capacity: 45,
      status: 'Active',
    });
    setModalOpen(true);
  }

  function openEditModal(sec) {
    if (isHistoricalYear) {
      alert(`Cannot edit sections while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    const matchedAdviser = sec.adviser_id
      ? faculty.find(f => String(f.faculty_record_id) === String(sec.adviser_id) || String(f.faculty_id) === String(sec.adviser_id))
      : null;
    setEditSection(sec);
    setModalError('');
    setForm({
      grade_level: sec.grade_level,
      section_name: cleanSectionName(sec.section_name, sec.grade_level),
      strand_id: sec.strand_id || '',
      adviser_id: matchedAdviser ? String(matchedAdviser.faculty_record_id) : '',
      room_number: sec.room_number || '',
      max_capacity: sec.max_capacity || 45,
      status: sec.status || 'Active',
    });
    setModalOpen(true);
  }

  async function handleSaveSection(e) {
    e.preventDefault();
    if (isHistoricalYear) {
      setModalError(`Cannot modify sections while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    setModalError('');
    const cleanName = cleanSectionName(form.section_name, form.grade_level);
    if (!cleanName) {
      setModalError('Section name is required.');
      return;
    }

    // Validation: prevent duplicate section names within the same grade level
    const duplicateExists = sections.some(sec =>
      (!editSection || sec.id !== editSection.id) &&
      Number(sec.grade_level) === Number(form.grade_level) &&
      cleanSectionName(sec.section_name, sec.grade_level).toLowerCase().trim() === cleanName.toLowerCase().trim()
    );

    if (duplicateExists) {
      setModalError(`A section named "${cleanName}" already exists for Grade ${form.grade_level}. Grade level sections cannot be duplicated.`);
      return;
    }

    const payload = {
      grade_level: Number(form.grade_level),
      section_name: cleanName,
      strand_id: form.grade_level >= 11 && form.strand_id ? form.strand_id : null,
      adviser_id: form.adviser_id ? Number(form.adviser_id) : null,
      room_number: form.room_number || null,
      max_capacity: Number(form.max_capacity) || 45,
      status: form.status,
      school_year_id: currentSy?.id || null,
    };

    const runSave = async (obj) => editSection
      ? await supabase.from('sections').update(obj).eq('id', editSection.id)
      : await supabase.from('sections').insert([obj]);

    let { error } = await runSave(payload);
    if (error && /strand_id|school_year_id|42703|column|schema cache/i.test(error.message || error.code || '')) {
      const fallback = { ...payload };
      if (/strand_id/i.test(error.message || '')) delete fallback.strand_id;
      if (/school_year_id/i.test(error.message || '')) delete fallback.school_year_id;
      ({ error } = await runSave(fallback));
    }

    if (error) {
      setModalError(error.message || 'Failed to save section.');
      return;
    }

    // Cascade renamed/re-graded section to students, enrollments & schedules referencing this section
    if (editSection) {
      const oldCleanName = cleanSectionName(editSection.section_name, editSection.grade_level);
      const oldGrade = Number(editSection.grade_level);
      const newGrade = Number(form.grade_level);
      const renamed = oldCleanName.toLowerCase().trim() !== cleanName.toLowerCase().trim() ||
        oldGrade !== newGrade;
      if (renamed) {
        const { error: stuErr1 } = await supabase
          .from('students')
          .update({ section_name: cleanName, grade_level: newGrade })
          .eq('current_section_id', editSection.id);
        if (stuErr1) console.error('Error cascading section rename to students:', stuErr1);

        // Also update active students referencing the old name without current_section_id
        await supabase
          .from('students')
          .update({ section_name: cleanName, grade_level: newGrade, current_section_id: editSection.id })
          .is('current_section_id', null)
          .eq('grade_level', oldGrade)
          .ilike('section_name', oldCleanName);

        if (oldGrade !== newGrade) {
          let enrUpd = supabase
            .from('enrollments')
            .update({ grade_level: newGrade })
            .eq('section_id', editSection.id);
          if (currentSy?.id) enrUpd = enrUpd.eq('school_year_id', currentSy.id);
          const { error: enrErr } = await enrUpd;
          if (enrErr) console.error('Error cascading section grade change to enrollments:', enrErr);
        }

        let schUpd = supabase
          .from('schedules')
          .update({ section_name: cleanName, grade_level: newGrade })
          .eq('section_id', editSection.id);
        if (currentSy?.id) schUpd = schUpd.eq('school_year_id', currentSy.id);
        const { error: schErr } = await schUpd;
        if (schErr) console.error('Error cascading section rename to schedules:', schErr);
      }
    }

    setModalOpen(false);
    fetchData();
  }

  async function handleDeleteSection(id) {
    if (isHistoricalYear) {
      alert(`Cannot delete sections while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    const [{ data: enrDeps, error: enrErr }, { data: stuDeps, error: stuErr }, { data: schDeps, error: schErr }] = await Promise.all([
      supabase.from('enrollments').select('id').eq('section_id', id).limit(1),
      supabase.from('students').select('student_record_id').eq('current_section_id', id).limit(1),
      supabase.from('schedules').select('schedule_id').eq('section_id', id).limit(1),
    ]);
    if (enrErr || stuErr || schErr) {
      alert(`Could not verify section dependencies: ${(enrErr || stuErr || schErr).message}`);
      return;
    }
    if ((enrDeps && enrDeps.length > 0) || (stuDeps && stuDeps.length > 0) || (schDeps && schDeps.length > 0)) {
      alert('Cannot delete this section because students, enrollments, or schedules are still linked to it. Reassign them or mark the section Inactive instead.');
      return;
    }
    if (window.confirm('Are you sure you want to delete this section?')) {
      const { error } = await supabase.from('sections').delete().eq('id', id);
      if (error) {
        alert(`Failed to delete section: ${error.message}`);
        return;
      }
      fetchData();
    }
  }

  const filteredSections = sections.filter(sec => {
    if (filterGrade !== 'all' && Number(sec.grade_level) !== Number(filterGrade)) return false;
    return true;
  });

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <IcoSections /> Class Sections {currentSy?.year_label ? `(S.Y. ${currentSy.year_label})` : ''}
          </h2>
          <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
            Configure sections per grade, assign room numbers, and designate class advisers for the selected school year.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {sections.length === 0 && !isHistoricalYear && (
            <button
              className="btn btn-secondary"
              onClick={handleCopyFromPreviousSy}
              disabled={cloning}
              title="Copy section names and grades from previous school year"
            >
              <IcoCopy /> {cloning ? 'Copying...' : 'Copy Sections from Previous S.Y.'}
            </button>
          )}
          {!isHistoricalYear && (
            <button className="btn btn-primary" onClick={openAddModal}>
              <IcoAdd /> Add New Section
            </button>
          )}
        </div>
      </div>

      {cloneMsg && (
        <div style={{
          padding: '10px 14px',
          margin: '0 0 16px 0',
          background: '#fef3c7',
          color: '#92400e',
          borderRadius: '6px',
          fontSize: '13px',
          border: '1px solid #fde68a'
        }}>
          {cloneMsg}
        </div>
      )}

      {/* Grade Level Filter */}
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '16px' }}>
        <label style={{ fontSize: '13px', fontWeight: '600', color: '#8B0000' }}>Filter by Grade:</label>
        <select
          className="filter-select"
          value={filterGrade}
          onChange={e => setFilterGrade(e.target.value)}
          style={{ maxWidth: '200px' }}
        >
          <option value="all">All Grade Levels (1–12)</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map(g => (
            <option key={g} value={g}>{g >= 11 ? `Grade ${g} (Senior High)` : `Grade ${g}`}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <p style={{ padding: '20px' }}>Loading sections...</p>
      ) : (
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Grade Level</th>
                <th>Section Name</th>
                <th>SHS Strand</th>
                <th>Designated Adviser</th>
                <th>Room #</th>
                <th>Capacity</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredSections.length === 0 ? (
                <tr>
                  <td colSpan="8" className="empty-message" style={{ padding: '36px 20px', textAlign: 'center' }}>
                    {sections.length === 0 ? (
                      <div>
                        <div style={{ color: '#666', marginBottom: '12px' }}>
                          No class sections exist for S.Y. {currentSy?.year_label || 'this school year'}.
                        </div>
                        {!isHistoricalYear && (
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={handleCopyFromPreviousSy}
                            disabled={cloning}
                            style={{ margin: '0 auto' }}
                          >
                            <IcoCopy /> {cloning ? 'Copying...' : 'Copy Sections from Previous School Year'}
                          </button>
                        )}
                      </div>
                    ) : (
                      'No sections found for this grade level filter.'
                    )}
                  </td>
                </tr>
              ) : (
                filteredSections.map(sec => (
                  <tr key={sec.id}>
                    <td style={{ fontWeight: '700', color: '#8B0000' }}>
                      {sec.grade_level >= 11 ? `Grade ${sec.grade_level} (SHS)` : `Grade ${sec.grade_level}`}
                    </td>
                    <td style={{ fontWeight: '600' }}>{cleanSectionName(sec.section_name, sec.grade_level)}</td>
                    <td>
                      {sec.shs_strands?.strand_code ? (
                        <span style={styles.badgeNeutral}>{sec.shs_strands.strand_code}</span>
                      ) : (
                        <span style={{ color: '#aaa' }}>—</span>
                      )}
                    </td>
                    <td>
                      {sec.faculty ? (
                        `${sec.faculty.first_name} ${sec.faculty.last_name}`
                      ) : (
                        <span style={{ color: '#888', fontStyle: 'italic' }}>Unassigned</span>
                      )}
                    </td>
                    <td>{sec.room_number || '—'}</td>
                    <td>{sec.max_capacity} students</td>
                    <td>
                      <span style={sec.status === 'Active' ? styles.badgeActive : styles.badgeInactive}>
                        {sec.status}
                      </span>
                    </td>
                    <td>
                      {!isHistoricalYear ? (
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button className="btn btn-secondary btn-sm" onClick={() => openEditModal(sec)}><IcoEdit /></button>
                          <button className="btn btn-danger btn-sm" onClick={() => handleDeleteSection(sec.id)}><IcoTrash /></button>
                        </div>
                      ) : (
                        <span style={{ fontSize: '12px', color: '#888' }}>Read-Only</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal: Add/Edit Section */}
      {modalOpen && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title">{editSection ? 'Edit Section' : 'Create New Section'}</h3>
              <button className="modal-close" onClick={() => setModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveSection}>
              <div className="modal-body">
                {modalError && (
                  <div style={{
                    padding: '10px 14px',
                    background: '#f8d7da',
                    color: '#721c24',
                    border: '1px solid #f5c6cb',
                    borderRadius: '6px',
                    marginBottom: '16px',
                    fontSize: '13px',
                    fontWeight: '500'
                  }}>
                    {modalError}
                  </div>
                )}
                <div className="form-grid">
                  <div className="form-group">
                    <label>Grade Level *</label>
                    <select
                      value={form.grade_level}
                      onChange={e => setForm(f => ({ ...f, grade_level: Number(e.target.value) }))}
                      required
                    >
                      {Array.from({ length: 12 }, (_, i) => i + 1).map(g => (
                        <option key={g} value={g}>{g >= 11 ? `Grade ${g} (Senior High)` : `Grade ${g}`}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Section Name *</label>
                    <input
                      value={form.section_name}
                      onChange={e => setForm(f => ({ ...f, section_name: e.target.value }))}
                      placeholder="e.g. Diamond, Emerald, STEM-A"
                      required
                    />
                  </div>
                </div>

                {form.grade_level >= 11 && (
                  <div className="form-group">
                    <label>SHS Strand (Required for Senior High)</label>
                    <select
                      value={form.strand_id}
                      onChange={e => setForm(f => ({ ...f, strand_id: e.target.value }))}
                    >
                      <option value="">Select SHS Strand...</option>
                      {strands.map(st => (
                        <option key={st.id} value={st.id}>{st.strand_code} - {st.strand_name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="form-group">
                  <label>Section Adviser</label>
                  <select
                    value={form.adviser_id}
                    onChange={e => setForm(f => ({ ...f, adviser_id: e.target.value }))}
                  >
                    <option value="">Unassigned</option>
                    {faculty
                      .filter(fac =>
                        (!fac.is_archived && !['archived', 'inactive', 'resigned', 'terminated', 'retired', 'transferred'].includes((fac.employment_status || 'active').toLowerCase())) ||
                        String(fac.faculty_record_id) === String(form.adviser_id)
                      )
                      .map(fac => (
                        <option key={fac.faculty_record_id} value={fac.faculty_record_id}>
                          {fac.last_name}, {fac.first_name} ({fac.faculty_id || 'ID'})
                        </option>
                      ))}
                  </select>
                </div>

                <div className="form-grid">
                  <div className="form-group">
                    <label>Room Number</label>
                    <input
                      value={form.room_number}
                      onChange={e => setForm(f => ({ ...f, room_number: e.target.value }))}
                      placeholder="e.g. Room 204, Science Lab"
                    />
                  </div>
                  <div className="form-group">
                    <label>Max Student Capacity</label>
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={form.max_capacity}
                      onChange={e => setForm(f => ({ ...f, max_capacity: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>Status</label>
                  <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                    <option value="Archived">Archived</option>
                  </select>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary"><IcoSave /> Save Section</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   TAB 4: Fee Structure & Scholarships Matrix
   ══════════════════════════════════════════════════════════ */
function FeesScholarshipsTab({ supabase }) {
  const [fees, setFees] = useState(DEFAULT_FEES);
  const [scholarships, setScholarships] = useState([]);
  const [feeSaved, setFeeSaved] = useState(false);
  const [feeSaving, setFeeSaving] = useState(false);
  const [feeError, setFeeError] = useState('');
  const [schModal, setSchModal] = useState(false);
  const [schError, setSchError] = useState('');
  const [editSch, setEditSch] = useState(null);
  const [schForm, setSchForm] = useState({
    name: '',
    code: '',
    discount_type: 'percentage',
    discount_value: 100,
    description: '',
    is_active: true,
  });

  const [showArchived, setShowArchived] = useState(false);

  // Load persistent fee matrix
  useEffect(() => {
    let ignore = false;
    async function loadFees() {
      const data = await fetchFeeMatrix(supabase);
      if (!ignore && data) setFees(data);
    }
    loadFees();
    return () => { ignore = true; };
  }, [supabase]);

  const fetchScholarships = useCallback(async () => {
    const { data } = await supabase.from('scholarships').select('*').order('name', { ascending: true });
    setScholarships(data || []);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs only when deps change
    fetchScholarships();
  }, [fetchScholarships]);

  const [deptFilter, setDeptFilter] = useState('ALL');

  function updateFeeByGrade(gradeLevel, field, val) {
    setFees(prev => prev.map(f => Number(f.grade_level) === Number(gradeLevel) ? { ...f, [field]: Number(val) } : f));
  }

  async function handleSaveFees() {
    setFeeSaving(true);
    setFeeSaved(false);
    setFeeError('');
    try {
      await saveFeeMatrix(supabase, fees);
      setFeeSaved(true);
      setTimeout(() => setFeeSaved(false), 3500);
    } catch (err) {
      console.error('Error saving fee matrix:', err);
      setFeeError(err?.message || 'Failed to save fee matrix changes.');
    } finally {
      setFeeSaving(false);
    }
  }

  function openAddScholarship() {
    setEditSch(null);
    setSchError('');
    setSchForm({
      name: '',
      code: '',
      discount_type: 'percentage',
      discount_value: 100,
      description: '',
      is_active: true,
    });
    setSchModal(true);
  }

  async function handleSaveScholarship(e) {
    e.preventDefault();
    setSchError('');
    if (!schForm.name.trim() || !schForm.code.trim()) {
      setSchError('Scholarship name and code are required.');
      return;
    }
    const val = Number(schForm.discount_value);
    if (Number.isNaN(val) || val < 0) {
      setSchError('Discount value cannot be negative.');
      return;
    }
    if (schForm.discount_type === 'percentage' && val > 100) {
      setSchError('Percentage waiver cannot exceed 100%.');
      return;
    }
    const payload = {
      name: schForm.name.trim(),
      code: schForm.code.trim().toUpperCase(),
      discount_type: schForm.discount_type,
      discount_value: val,
      description: schForm.description,
      is_active: schForm.is_active,
    };

    const { error } = editSch
      ? await supabase.from('scholarships').update(payload).eq('id', editSch.id)
      : await supabase.from('scholarships').insert([payload]);

    if (error) {
      setSchError(error.message || 'Failed to save scholarship.');
      return;
    }
    setSchModal(false);
    fetchScholarships();
  }

  async function handleArchiveScholarship(id) {
    if (window.confirm('Archive this scholarship? It will no longer appear in new enrollments, but existing records will be preserved.')) {
      const { error } = await supabase.from('scholarships').update({ is_active: false, is_archived: true }).eq('id', id);
      if (error) {
        alert(`Failed to archive scholarship: ${error.message}`);
        return;
      }
      fetchScholarships();
    }
  }

  async function handleRestoreScholarship(id) {
    const { error } = await supabase.from('scholarships').update({ is_active: true, is_archived: false }).eq('id', id);
    if (error) {
      alert(`Failed to restore scholarship: ${error.message}`);
      return;
    }
    fetchScholarships();
  }

  const displayedFees = fees.filter(row => deptFilter === 'ALL' || row.department === deptFilter);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Fee Structure */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h2 className="card-title"><IcoFee /> Tuition & Miscellaneous Fee Matrix (Grades 1–12)</h2>
            <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
              Configure specific tuition and miscellaneous fee assessments for every individual grade level.
            </p>
          </div>
          <button className="btn btn-primary" onClick={handleSaveFees} disabled={feeSaving}>
            <IcoSave /> {feeSaving ? 'Saving...' : feeSaved ? 'Saved Successfully!' : 'Save Fee Changes'}
          </button>
        </div>

        {feeError && (
          <div style={{ margin: '0 16px 12px', padding: '10px 14px', background: '#f8d7da', color: '#721c24', border: '1px solid #f5c6cb', borderRadius: '6px', fontSize: '13px' }}>
            <strong>Save Failed:</strong> {feeError}
          </div>
        )}

        {/* Department Filter Tabs */}
        <div style={{ display: 'flex', gap: '8px', padding: '0 16px 12px', flexWrap: 'wrap' }}>
          {[
            { id: 'ALL', label: 'All Grades (1–12)' },
            { id: 'Elementary', label: 'Elementary (Grades 1–6)' },
            { id: 'Junior High', label: 'Junior High (Grades 7–10)' },
            { id: 'Senior High', label: 'Senior High (Grades 11–12)' },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`btn btn-sm ${deptFilter === tab.id ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setDeptFilter(tab.id)}
              style={{
                fontSize: '12px',
                padding: '5px 12px',
                borderRadius: '20px',
                ...(deptFilter === tab.id ? { background: '#8B0000', borderColor: '#8B0000', color: '#fff' } : {}),
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Academic Level</th>
                <th style={{ width: '220px' }}>Tuition Fee (₱)</th>
                <th style={{ width: '220px' }}>Miscellaneous (₱)</th>
                <th style={{ width: '180px' }}>Total Assessment (₱)</th>
              </tr>
            </thead>
            <tbody>
              {displayedFees.map(row => (
                <tr key={row.grade_level}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontWeight: '700', fontSize: '15px' }}>{row.level}</span>
                      <span style={{
                        fontSize: '11px',
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontWeight: '600',
                        background: row.department === 'Elementary' ? '#e8f0fe' : row.department === 'Junior High' ? '#fef3c7' : '#fce8e6',
                        color: row.department === 'Elementary' ? '#1a73e8' : row.department === 'Junior High' ? '#b45309' : '#8B0000',
                      }}>
                        {row.department}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ color: '#888', fontWeight: 'bold' }}>₱</span>
                      <input
                        style={styles.tableInput}
                        type="number"
                        min="0"
                        step="100"
                        value={row.tuition}
                        onChange={e => updateFeeByGrade(row.grade_level, 'tuition', e.target.value)}
                      />
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ color: '#888', fontWeight: 'bold' }}>₱</span>
                      <input
                        style={styles.tableInput}
                        type="number"
                        min="0"
                        step="100"
                        value={row.miscellaneous}
                        onChange={e => updateFeeByGrade(row.grade_level, 'miscellaneous', e.target.value)}
                      />
                    </div>
                  </td>
                  <td style={{ fontWeight: '700', fontSize: '15px', color: '#8B0000' }}>
                    ₱{(Number(row.tuition || 0) + Number(row.miscellaneous || 0)).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Active Scholarships */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title"><IcoFee /> Scholarships, Grants & Discount Programs</h2>
            <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
              Define ESC vouchers, academic honors, and sibling discounts for automatic financial deduction.
            </p>
          </div>
          <button className="btn btn-primary" onClick={openAddScholarship}>
            <IcoAdd /> Add Scholarship Grant
          </button>
        </div>
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Scholarship Name</th>
                <th>Discount Type</th>
                <th>Discount Value</th>
                <th>Description</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {scholarships.filter(s => !s.is_archived).length === 0 ? (
                <tr><td colSpan={7} className="empty-message">No active scholarships. Add one above.</td></tr>
              ) : scholarships.filter(s => !s.is_archived).map(sch => (
                <tr key={sch.id}>
                  <td style={{ fontWeight: '700', color: '#8B0000' }}>{sch.code}</td>
                  <td style={{ fontWeight: '600' }}>{sch.name}</td>
                  <td>
                    <span style={styles.badgeNeutral}>
                      {sch.discount_type === 'percentage' ? 'Percentage Waiver' : 'Fixed Amount Subsidized'}
                    </span>
                  </td>
                  <td style={{ fontWeight: '700', color: '#28a745' }}>
                    {sch.discount_type === 'percentage' ? `${sch.discount_value}% OFF` : `₱${Number(sch.discount_value).toLocaleString()} Deduction`}
                  </td>
                  <td style={{ fontSize: '13px', color: '#666' }}>{sch.description || '—'}</td>
                  <td>
                    <span style={sch.is_active ? styles.badgeActive : styles.badgeInactive}>
                      {sch.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        className="btn btn-secondary btn-sm"
                        title="Edit"
                        onClick={() => {
                          setEditSch(sch);
                          setSchForm({
                            name: sch.name,
                            code: sch.code,
                            discount_type: sch.discount_type,
                            discount_value: sch.discount_value,
                            description: sch.description || '',
                            is_active: sch.is_active,
                          });
                          setSchModal(true);
                        }}
                      >
                        <IcoEdit />
                      </button>
                      <button
                        className="btn btn-sm"
                        style={{ background: '#856404', color: '#fff', border: 'none', borderRadius: '6px', padding: '5px 10px', cursor: 'pointer' }}
                        title="Archive"
                        onClick={() => handleArchiveScholarship(sch.id)}
                      >
                        Archive
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Archived scholarships collapsible */}
        {scholarships.filter(s => s.is_archived).length > 0 && (
          <div style={{ padding: '12px 16px', borderTop: '1px solid #f2dede' }}>
            <button
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '13px' }}
              onClick={() => setShowArchived(p => !p)}
            >
              {showArchived ? 'Hide' : 'Show'} Archived ({scholarships.filter(s => s.is_archived).length})
            </button>
            {showArchived && (
              <div className="table-container" style={{ marginTop: '12px' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Scholarship Name</th>
                      <th>Discount Value</th>
                      <th>Description</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scholarships.filter(s => s.is_archived).map(sch => (
                      <tr key={sch.id} style={{ opacity: 0.6 }}>
                        <td style={{ fontWeight: '700', color: '#999' }}>{sch.code}</td>
                        <td style={{ fontWeight: '600', textDecoration: 'line-through', color: '#999' }}>{sch.name}</td>
                        <td style={{ color: '#999' }}>
                          {sch.discount_type === 'percentage' ? `${sch.discount_value}% OFF` : `₱${Number(sch.discount_value).toLocaleString()}`}
                        </td>
                        <td style={{ fontSize: '13px', color: '#999' }}>{sch.description || '—'}</td>
                        <td>
                          <button
                            className="btn btn-sm"
                            style={{ background: '#28a745', color: '#fff', border: 'none', borderRadius: '6px', padding: '5px 10px', cursor: 'pointer' }}
                            title="Restore"
                            onClick={() => handleRestoreScholarship(sch.id)}
                          >
                            Restore
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal: Add / Edit Scholarship */}
      {schModal && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title">{editSch ? 'Edit Scholarship' : 'Add Scholarship Grant'}</h3>
              <button className="modal-close" onClick={() => setSchModal(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSaveScholarship}>
              <div className="modal-body">
                {schError && (
                  <div style={{ padding: '10px 14px', background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca', borderRadius: '6px', marginBottom: '12px', fontSize: '13px' }}>
                    {schError}
                  </div>
                )}
                <div className="form-grid">
                  <div className="form-group">
                    <label>Scholarship Name *</label>
                    <input
                      value={schForm.name}
                      onChange={e => setSchForm(s => ({ ...s, name: e.target.value }))}
                      placeholder="e.g. ESC Voucher Program, Academic Top 1"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Code Identifier *</label>
                    <input
                      value={schForm.code}
                      onChange={e => setSchForm(s => ({ ...s, code: e.target.value.toUpperCase() }))}
                      placeholder="e.g. ESC-GRANT, ACAD-100"
                      required
                    />
                  </div>
                </div>

                <div className="form-grid">
                  <div className="form-group">
                    <label>Discount Type</label>
                    <select
                      value={schForm.discount_type}
                      onChange={e => setSchForm(s => ({ ...s, discount_type: e.target.value }))}
                    >
                      <option value="percentage">Percentage (%) Waiver</option>
                      <option value="fixed_amount">Fixed Amount (₱) Subsidy</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Discount Value ({schForm.discount_type === 'percentage' ? '%' : '₱'}) *</label>
                    <input
                      type="number"
                      step="0.01"
                      value={schForm.discount_value}
                      onChange={e => setSchForm(s => ({ ...s, discount_value: e.target.value }))}
                      required
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>Description & Eligibility</label>
                  <textarea
                    rows="3"
                    value={schForm.description}
                    onChange={e => setSchForm(s => ({ ...s, description: e.target.value }))}
                    placeholder="Eligibility criteria and requirements..."
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setSchModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary"><IcoSave /> Save Scholarship</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   TAB 5: School Policies & DepEd Grading Standards
   ══════════════════════════════════════════════════════════ */
function SchoolPoliciesTab({ supabase }) {
  const { refreshAcademicInfo } = useAuth();
  const [policies, setPolicies] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [policyError, setPolicyError] = useState('');
  const [form, setForm] = useState({
    policy_name: '',
    category: 'Academic',
    written_work_pct: 30,
    performance_task_pct: 50,
    quarterly_exam_pct: 20,
    passing_grade: 75,
    attendance_warning_threshold: 10,
    description: '',
    document_url: '',
  });

  const fetchPolicies = useCallback(async () => {
    const { data, error } = await supabase.from('school_policies').select('*').order('created_at', { ascending: false });
    if (error) {
      console.error('[ABSAS-SIMS DB] SettingsPage.fetchPolicies:', error);
      setPolicyError(`Unable to load school policies: ${error.message}`);
      return;
    }
    // Hide internal JSON registry storage rows from the editable Policies list
    const internalPolicyNames = new Set([
      'Tuition & Miscellaneous Fee Matrix',
      'Student Financial Assistance Registry',
      'Student Additional Fees Registry',
      'School Year Subject Assignments',
    ]);
    const visible = (data || []).filter(p => !internalPolicyNames.has(p.policy_name));
    setPolicies(visible);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guarded; runs only when deps change
    fetchPolicies();
  }, [fetchPolicies]);

  async function handleAddPolicy(e) {
    e.preventDefault();
    setPolicyError('');
    if (!form.policy_name.trim()) {
      setPolicyError('Policy name is required.');
      return;
    }
    const weightSum = Number(form.written_work_pct || 0) + Number(form.performance_task_pct || 0) + Number(form.quarterly_exam_pct || 0);
    if (form.category === 'Academic' && Math.abs(weightSum - 100) > 0.01) {
      setPolicyError(`DepEd Grading Weights must total 100% (currently ${weightSum}%).`);
      return;
    }
    const { error } = await supabase.from('school_policies').insert([form]);
    if (error) {
      setPolicyError(error.message || 'Failed to save policy.');
      return;
    }
    setModalOpen(false);
    setForm({
      policy_name: '',
      category: 'Academic',
      written_work_pct: 30,
      performance_task_pct: 50,
      quarterly_exam_pct: 20,
      passing_grade: 75,
      attendance_warning_threshold: 10,
      description: '',
      document_url: '',
    });
    fetchPolicies();
    if (refreshAcademicInfo) refreshAcademicInfo();
  }

  async function handleDeletePolicy(id) {
    if (window.confirm('Delete this policy configuration?')) {
      const { error } = await supabase.from('school_policies').delete().eq('id', id);
      if (error) {
        alert(`Failed to delete policy: ${error.message}`);
        return;
      }
      fetchPolicies();
      if (refreshAcademicInfo) refreshAcademicInfo();
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title"><IcoPolicy /> School Policies & DepEd Grading Formulas</h2>
            <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
              Configure component weights (DepEd Order No. 8, s. 2015), passing marks, and attendance rules.
            </p>
          </div>
          <button className="btn btn-primary" onClick={() => { setPolicyError(''); setModalOpen(true); }}>
            <IcoAdd /> Add Policy Rule
          </button>
        </div>
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Policy Name</th>
                <th>Category</th>
                <th>Grading Weight Distribution</th>
                <th>Passing Grade</th>
                <th>Absence Warning</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {policies.map(p => (
                <tr key={p.id}>
                  <td style={{ fontWeight: '600' }}>
                    {p.policy_name}
                    {p.description && <div style={{ fontSize: '12px', color: '#777' }}>{p.description}</div>}
                  </td>
                  <td><span style={styles.badgeNeutral}>{p.category}</span></td>
                  <td>
                    <div style={{ fontSize: '13px', display: 'flex', gap: '8px' }}>
                      <span style={{ color: '#0056b3', fontWeight: '600' }}>Written: {p.written_work_pct}%</span>
                      <span style={{ color: '#28a745', fontWeight: '600' }}>Perf: {p.performance_task_pct}%</span>
                      <span style={{ color: '#8B0000', fontWeight: '600' }}>Exam: {p.quarterly_exam_pct}%</span>
                    </div>
                  </td>
                  <td style={{ fontWeight: '700', color: '#8B0000' }}>{p.passing_grade} / 100</td>
                  <td>{p.attendance_warning_threshold} days</td>
                  <td>
                    <button className="btn btn-danger btn-sm" onClick={() => handleDeletePolicy(p.id)}><IcoTrash /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Add Policy */}
      {modalOpen && (
        <div className="modal active">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="modal-title"><IcoAdd /> Add School Policy / Grading Formula</h3>
              <button className="modal-close" onClick={() => setModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleAddPolicy}>
              <div className="modal-body">
                {policyError && (
                  <div style={{ color: '#991b1b', background: '#fef2f2', border: '1px solid #fecaca', padding: '10px 12px', borderRadius: '6px', marginBottom: '12px', fontSize: '13px', fontWeight: '600' }}>
                    {policyError}
                  </div>
                )}
                <div className="form-grid">
                  <div className="form-group">
                    <label>Policy Name *</label>
                    <input
                      value={form.policy_name}
                      onChange={e => setForm(p => ({ ...p, policy_name: e.target.value }))}
                      placeholder="e.g. DepEd JHS Core Subjects Standard"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Category</label>
                    <select value={form.category} onChange={e => setForm(p => ({ ...p, category: e.target.value }))}>
                      <option value="Academic">Academic</option>
                      <option value="Attendance">Attendance</option>
                      <option value="Discipline">Discipline</option>
                      <option value="Financial">Financial</option>
                      <option value="General">General</option>
                    </select>
                  </div>
                </div>

                <div style={{ background: '#f9f9f9', padding: '14px', borderRadius: '8px', marginBottom: '16px' }}>
                  <label style={{ fontWeight: '600', color: '#8B0000', marginBottom: '10px', display: 'block' }}>
                    DepEd Grading Percentage Weights (Must total 100%)
                  </label>
                  <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                    <div className="form-group">
                      <label>Written Work %</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={form.written_work_pct}
                        onChange={e => setForm(p => ({ ...p, written_work_pct: Number(e.target.value) }))}
                      />
                    </div>
                    <div className="form-group">
                      <label>Performance Tasks %</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={form.performance_task_pct}
                        onChange={e => setForm(p => ({ ...p, performance_task_pct: Number(e.target.value) }))}
                      />
                    </div>
                    <div className="form-group">
                      <label>Quarterly Exam %</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={form.quarterly_exam_pct}
                        onChange={e => setForm(p => ({ ...p, quarterly_exam_pct: Number(e.target.value) }))}
                      />
                    </div>
                  </div>
                </div>

                <div className="form-grid">
                  <div className="form-group">
                    <label>Minimum Passing Grade Threshold</label>
                    <input
                      type="number"
                      step="0.1"
                      value={form.passing_grade}
                      onChange={e => setForm(p => ({ ...p, passing_grade: Number(e.target.value) }))}
                    />
                  </div>
                  <div className="form-group">
                    <label>Attendance Warning (Consecutive Absences)</label>
                    <input
                      type="number"
                      value={form.attendance_warning_threshold}
                      onChange={e => setForm(p => ({ ...p, attendance_warning_threshold: Number(e.target.value) }))}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>Policy Description</label>
                  <textarea
                    rows="3"
                    value={form.description}
                    onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
                    placeholder="Reference DepEd memo or school resolution..."
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary"><IcoSave /> Save Policy</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   TAB 6: Admin Account & Data Management
   ══════════════════════════════════════════════════════════ */
function AccountAndDataTab({ supabase, session, profile }) {
  const [pwForm, setPwForm] = useState({ newPw: '', confirm: '' });
  const [pwStatus, setPwStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  async function handleChangePassword(e) {
    e.preventDefault();
    if (pwForm.newPw !== pwForm.confirm) { setPwStatus('error:Passwords do not match.'); return; }
    if (!pwForm.newPw || pwForm.newPw.trim().length < MIN_PASSWORD_LENGTH || pwForm.newPw !== pwForm.newPw.trim()) {
      setPwStatus(`error:${PASSWORD_LENGTH_ERROR}`);
      return;
    }
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: pwForm.newPw });
    setSaving(false);
    if (error) { setPwStatus(`error:${error.message}`); }
    else        { setPwStatus('success:Password updated successfully.'); setPwForm({ newPw: '', confirm: '' }); }
  }

  async function exportTable(table, filename) {
    setExporting(true);
    const { data, error } = await supabase.from(table).select('*');
    if (error) {
      alert(`Export failed for ${table}: ${error.message}`);
      setExporting(false);
      return;
    }
    if (data && data.length > 0) {
      const headers = Object.keys(data[0]);
      const rows    = data.map(r => headers.map(h => `"${(r[h] ?? '').toString().replace(/"/g, '""')}"`).join(','));
      const csv     = [headers.join(','), ...rows].join('\n');
      const blob    = new Blob([csv], { type: 'text/csv' });
      const url     = URL.createObjectURL(blob);
      const a       = document.createElement('a'); a.href = url; a.download = `${filename}.csv`; a.click();
      URL.revokeObjectURL(url);
    } else {
      alert('No data found in table: ' + table);
    }
    setExporting(false);
  }

  const EXPORT_MODULES = [
    { label: 'Export Students (Masterlist)', table: 'students',         file: 'students_masterlist' },
    { label: 'Export Faculty & Staff',       table: 'faculty',          file: 'faculty_records' },
    { label: 'Export Sections',              table: 'sections',         file: 'class_sections' },
    { label: 'Export Scholarships',          table: 'scholarships',     file: 'scholarships_list' },
    { label: 'Export Finances & Billing',    table: 'student_finances', file: 'student_finances' },
    { label: 'Export Official Receipts',     table: 'payments',         file: 'payment_receipts' },
  ];

  const statusType = pwStatus.startsWith('success') ? 'success' : pwStatus.startsWith('error') ? 'error' : '';
  const statusMsg  = pwStatus.split(':').slice(1).join(':');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Account Info */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title"><IcoAccount /> Admin Account Security</h2>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px', fontSize: '14px', padding: '12px 0' }}>
          <div><span style={{ color: '#8B0000', fontWeight: '600' }}>Email Address: </span>{session?.user?.email ?? 'admin@absas.edu'}</div>
          <div><span style={{ color: '#8B0000', fontWeight: '600' }}>System Role: </span>{getAdminDisplayRole(profile)}</div>
          <div><span style={{ color: '#8B0000', fontWeight: '600' }}>User ID: </span><span style={{ fontFamily: 'monospace', fontSize: '12px' }}>{session?.user?.id || '—'}</span></div>
          <div><span style={{ color: '#8B0000', fontWeight: '600' }}>Database Status: </span><span style={styles.badgeActive}>Connected to Supabase</span></div>
        </div>

        <form onSubmit={handleChangePassword} style={{ marginTop: '16px', borderTop: '1px solid #eee', paddingTop: '16px' }}>
          <h3 style={{ fontSize: '15px', color: '#8B0000', marginBottom: '12px' }}>Update Password</h3>
          {statusMsg && (
            <p style={{ color: statusType === 'success' ? '#28a745' : '#dc3545', marginBottom: '12px', fontSize: '14px' }}>
              {statusMsg}
            </p>
          )}
          <div className="form-grid">
            <div className="form-group">
              <label>New Password</label>
              <input type="password" value={pwForm.newPw} onChange={e => setPwForm(f => ({ ...f, newPw: e.target.value }))} minLength={MIN_PASSWORD_LENGTH} placeholder={`Min. ${MIN_PASSWORD_LENGTH} characters`} />
            </div>
            <div className="form-group">
              <label>Confirm Password</label>
              <input type="password" value={pwForm.confirm} onChange={e => setPwForm(f => ({ ...f, confirm: e.target.value }))} placeholder="Repeat new password" />
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <IcoSave /> {saving ? 'Updating...' : 'Update Admin Password'}
          </button>
        </form>
      </div>

      {/* CSV Export & Archiving Tools */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title"><IcoDownload /> Data Exports & Archiving</h2>
            <p style={{ fontSize: '13px', color: '#666', marginTop: '4px' }}>
              Download full system records as CSV spreadsheets for DepEd reporting or offline backups.
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', padding: '10px 0' }}>
          {EXPORT_MODULES.map(({ label, table, file }) => (
            <button key={table} className="btn btn-secondary" onClick={() => exportTable(table, file)} disabled={exporting}>
              <IcoDownload /> {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Inline Styles ── */
const styles = {
  tabBar: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
  },
  tab: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '12px 18px',
    border: '1px solid #e0e0e0',
    borderRadius: '10px',
    background: '#f9f9f9',
    color: '#555',
    fontWeight: '600',
    fontSize: '13px',
    cursor: 'pointer',
    transition: 'all 0.2s ease',
    flex: 1,
    minWidth: '150px',
    justifyContent: 'center',
  },
  tabActive: {
    background: '#8B0000',
    color: '#FFD700',
    border: '1px solid #8B0000',
    boxShadow: '0 4px 10px rgba(139,0,0,0.2)',
  },
  tableInput: {
    padding: '6px 10px',
    border: '1px solid #ddd',
    borderRadius: '6px',
    fontSize: '14px',
    fontFamily: 'inherit',
    width: '100%',
  },
  badgeActive: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    background: '#e6f4ea',
    color: '#137333',
    padding: '4px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeInactive: {
    display: 'inline-block',
    background: '#f1f3f4',
    color: '#5f6368',
    padding: '4px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '500',
  },
  badgeNeutral: {
    display: 'inline-block',
    background: '#e8f0fe',
    color: '#1a73e8',
    padding: '4px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
};
