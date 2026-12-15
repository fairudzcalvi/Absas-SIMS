import { useEffect, useState, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { cleanSectionName, formatGradeSection } from '../utils/formatters';
import {
  WEEKDAYS,
  NON_EXCLUSIVE_ROOMS,
  toMinutes,
  parseScheduleDays,
  scheduleIncludesDay,
  serializeScheduleDays,
  formatDaysShort,
  formatTime12h,
  buildDynamicRoomOptions,
} from '../utils/scheduleDays';
import { fetchSubjectRegistry, filterSubjectsForSy } from '../utils/subjectSyRegistry';

/* ── Icons (Strictly Zero Emojis) ────────────────────────── */
function IcoCalendar({ size = 26 }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}
function IcoClock() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}
function IcoTeachers() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
function IcoAlertUser() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="19" y1="8" x2="19" y2="14" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  );
}
function IcoList() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="8" y1="6" x2="21" y2="6" />
      <line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" />
      <line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  );
}
function IcoGrid() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}
function IcoExport() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}
function IcoAdd() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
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
function IcoClose() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

/* ── Constants & Helpers ─────────────────────────────────── */
const GRADE_OPTIONS = [
  { value: 1,  label: 'Grade 1'  },
  { value: 2,  label: 'Grade 2'  },
  { value: 3,  label: 'Grade 3'  },
  { value: 4,  label: 'Grade 4'  },
  { value: 5,  label: 'Grade 5'  },
  { value: 6,  label: 'Grade 6'  },
  { value: 7,  label: 'Grade 7'  },
  { value: 8,  label: 'Grade 8'  },
  { value: 9,  label: 'Grade 9'  },
  { value: 10, label: 'Grade 10' },
  { value: 11, label: 'Grade 11 (SHS)' },
  { value: 12, label: 'Grade 12 (SHS)' },
];

const DAYS = WEEKDAYS;
const INACTIVE_FACULTY_STATUSES = ['archived', 'inactive', 'resigned', 'terminated', 'retired', 'transferred'];

const EMPTY_FORM = {
  subject:      '',
  teacherKey:   '',
  day_of_week:  'Monday, Wednesday, Friday',
  grade_level:  '',
  section_name: '',
  time_start:   '',
  time_end:     '',
  room:         '',
  school_year:  '2025-2026',
};

function isFacultyInactive(fac) {
  if (!fac) return false;
  return Boolean(fac.is_archived) || INACTIVE_FACULTY_STATUSES.includes(String(fac.employment_status || 'active').toLowerCase().trim());
}

/** Unique stable selector value for a faculty record. */
function getTeacherKey(fac) {
  if (!fac) return '';
  if (fac.faculty_record_id != null) return `id:${fac.faculty_record_id}`;
  return (fac.email || fac.faculty_id || '').toLowerCase().trim();
}

/** Normalize DB "8:00:00" or "08:00" -> "08:00" for <input type="time">. */
function toInputTime(timeStr) {
  if (!timeStr) return '';
  const parts = String(timeStr).trim().split(':');
  if (parts.length < 2) return '';
  const h = String(parts[0]).padStart(2, '0');
  const m = String(parts[1]).padStart(2, '0');
  return `${h}:${m}`;
}

/** Match a schedule row against a faculty record across legacy and migrated identifier columns. */
function scheduleMatchesTeacher(s, teacher) {
  if (!s || !teacher) return false;
  const email = (teacher.email || '').toLowerCase().trim();
  const facCode = (teacher.faculty_id || '').toLowerCase().trim();
  const facRecId = teacher.faculty_record_id != null ? String(teacher.faculty_record_id).trim() : '';
  const fullName = `${teacher.first_name || ''} ${teacher.last_name || ''}`.toLowerCase().trim();

  const sTeacher = String(s.teacher || '').toLowerCase().trim();
  const sFacId = String(s.faculty_id ?? '').toLowerCase().trim();
  const sFacRecId = s.faculty_record_id != null ? String(s.faculty_record_id).trim() : '';
  const sTeacherName = String(s.teacher_name || '').toLowerCase().trim();

  return (
    (email && (sTeacher === email || sTeacherName === email)) ||
    (facCode && (sFacId === facCode || sTeacher === facCode)) ||
    (facRecId && (sFacRecId === facRecId || sFacId === facRecId)) ||
    (fullName && (sTeacherName === fullName || sTeacher === fullName))
  );
}

/** Strict School Year isolation helper: prefers school_year_id UUID whenever present. */
function scheduleInSchoolYear(s, currentSy, isHistoricalYear) {
  if (!currentSy) return true;
  if (s.school_year_id && currentSy.id) {
    return String(s.school_year_id) === String(currentSy.id);
  }
  if (s.school_year && currentSy.year_label) {
    return String(s.school_year).trim() === String(currentSy.year_label).trim();
  }
  return !isHistoricalYear;
}

/* ── Main Page ───────────────────────────────────────────── */
export default function SchedulesPage() {
  const { supabase, selectedSchoolYear, activeSchoolYear, activeQuarter, selectedQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const [searchParams, setSearchParams] = useSearchParams();
  const teacherParam = (searchParams.get('teacher') || '').trim();

  const [teachers, setTeachers]       = useState([]);
  const [allSchedules, setAllSchedules] = useState([]);
  const [allSubjects, setAllSubjects] = useState([]);
  const [allSections, setAllSections] = useState([]);
  const [activeSy, setActiveSy]       = useState(null);
  const [loading, setLoading]         = useState(true);
  const [dbNotice, setDbNotice]       = useState('');

  // View & Filter State (matches FacultyPage layout; tracks ?teacher= query param without sync-effect warnings)
  const [viewTabOverride, setViewTabOverride]             = useState(null);
  const [teacherFilterOverride, setTeacherFilterOverride] = useState(null);
  const [gradeFilter, setGradeFilter]     = useState('');
  const [dayFilter, setDayFilter]         = useState('');
  const [search, setSearch]               = useState('');

  // Modal State
  const [modalOpen, setModalOpen]         = useState(false);
  const [editItem, setEditItem]           = useState(null);
  const [form, setForm]                   = useState(EMPTY_FORM);
  const [customSubjectMode, setCustomSubjectMode] = useState(false);
  const [customRoomMode, setCustomRoomMode]       = useState(false);
  const [saving, setSaving]               = useState(false);
  const [formError, setFormError]         = useState('');
  const [deleteTarget, setDeleteTarget]   = useState(null);

  /* Resolve teacher parameter (email, faculty_id, or id:<record_id>) to a faculty record */
  const findTeacherByToken = useCallback((token, list = teachers) => {
    if (!token) return null;
    const norm = String(token).toLowerCase().trim();
    return list.find(t =>
      getTeacherKey(t).toLowerCase() === norm ||
      (t.email && t.email.toLowerCase().trim() === norm) ||
      (t.faculty_id && t.faculty_id.toLowerCase().trim() === norm) ||
      (t.faculty_record_id != null && String(t.faculty_record_id) === token)
    ) || null;
  }, [teachers]);

  /* Query teachers, schedules, subjects, sections, and active S.Y. without synchronous setState */
  const querySchedulesBundle = useCallback(async () => {
    const [facRes, schedRes, secRes, syRes] = await Promise.all([
      supabase.from('faculty').select('*').order('last_name', { ascending: true }),
      supabase.from('schedules').select('*').order('time_start', { ascending: true }),
      (() => {
        let q = supabase
          .from('sections')
          .select('id, section_name, grade_level, room_number, status')
          .eq('status', 'Active')
          .order('grade_level', { ascending: true });
        if (currentSy?.id) q = q.eq('school_year_id', currentSy.id);
        return q;
      })(),
      supabase.from('school_years').select('*').eq('is_active', true).limit(1).maybeSingle(),
    ]);

    if (facRes.error) throw facRes.error;
    if (schedRes.error) throw schedRes.error;
    if (secRes.error) console.error('Error loading sections:', secRes.error);

    const { data: subjs, error: subjErr } = await supabase
      .from('subjects')
      .select('subject_id, subject_name, subject_code, grade_level')
      .order('subject_name', { ascending: true });
    if (subjErr) console.error('Error loading subjects catalog:', subjErr);
    const subReg = await fetchSubjectRegistry(supabase, subjs ?? []);
    const sySubjs = filterSubjectsForSy(subjs ?? [], subReg, currentSy);

    return {
      teachers: facRes.data ?? [],
      schedules: schedRes.data ?? [],
      sections: secRes.data ?? [],
      subjects: sySubjs,
      activeSy: syRes.data ?? null,
    };
  }, [supabase, currentSy]);

  const applyBundle = useCallback((bundle) => {
    setTeachers(bundle.teachers);
    setAllSchedules(bundle.schedules);
    setAllSections(bundle.sections);
    setAllSubjects(bundle.subjects);
    if (bundle.activeSy) setActiveSy(bundle.activeSy);
  }, []);

  const fetchAllData = useCallback(async () => {
    setLoading(true);
    setDbNotice('');
    try {
      const bundle = await querySchedulesBundle();
      applyBundle(bundle);
    } catch (err) {
      setDbNotice(err.message || 'Could not load schedules data.');
    } finally {
      setLoading(false);
    }
  }, [querySchedulesBundle, applyBundle]);

  useEffect(() => {
    let ignore = false;
    querySchedulesBundle()
      .then(bundle => {
        if (!ignore) {
          applyBundle(bundle);
          setDbNotice('');
          setLoading(false);
        }
      })
      .catch(err => {
        if (!ignore) {
          setDbNotice(err.message || 'Could not load schedules data.');
          setLoading(false);
        }
      });
    return () => { ignore = true; };
  }, [querySchedulesBundle, applyBundle]);

  /* Effective filter & view tab derived cleanly from URL param + user overrides */
  const matchedUrlTeacher = useMemo(
    () => (teacherParam ? findTeacherByToken(teacherParam, teachers) : null),
    [teacherParam, teachers, findTeacherByToken]
  );
  const teacherFilter = teacherFilterOverride !== null
    ? teacherFilterOverride
    : (matchedUrlTeacher ? getTeacherKey(matchedUrlTeacher) : '');
  const viewTab = viewTabOverride !== null
    ? viewTabOverride
    : (matchedUrlTeacher ? 'timetable' : 'list');

  const setViewTab = (tab) => setViewTabOverride(tab);

  /* Resolve teacher info for any schedule row */
  const resolveTeacher = useCallback((scheduleRow) => {
    const matched = scheduleRow ? teachers.find(t => scheduleMatchesTeacher(scheduleRow, t)) : null;
    if (matched) {
      return {
        record: matched,
        key: getTeacherKey(matched),
        fullName: `${matched.first_name || ''} ${matched.last_name || ''}`.trim(),
        facultyId: matched.faculty_id || '',
        position: matched.position || '',
        department: matched.department || '',
        email: matched.email || scheduleRow.teacher || '',
        isArchived: isFacultyInactive(matched),
      };
    }
    return {
      record: null,
      key: '',
      fullName: scheduleRow.teacher_name || scheduleRow.teacher || 'Unassigned Teacher',
      facultyId: '',
      position: '',
      department: '',
      email: scheduleRow.teacher || '',
      isArchived: false,
    };
  }, [teachers]);

  /* All schedules scoped to the active/selected School Year */
  const sySchedules = useMemo(() => {
    return allSchedules
      .filter(s => scheduleInSchoolYear(s, currentSy, isHistoricalYear))
      .sort((a, b) => {
        const diff = (toMinutes(a.time_start) ?? 0) - (toMinutes(b.time_start) ?? 0);
        if (diff !== 0) return diff;
        return String(a.subject || '').localeCompare(String(b.subject || ''));
      });
  }, [allSchedules, currentSy, isHistoricalYear]);

  /* Dynamic Room Options derived from active S.Y. Class Sections & Schedules (with live occupancy status) */
  const selectedSectionObj = useMemo(() => {
    if (!form.section_name) return null;
    const normSec = cleanSectionName(form.section_name, form.grade_level).toLowerCase().trim();
    return allSections.find(s =>
      (!form.grade_level || Number(s.grade_level) === Number(form.grade_level)) &&
      cleanSectionName(s.section_name, s.grade_level).toLowerCase().trim() === normSec
    ) || null;
  }, [allSections, form.grade_level, form.section_name]);

  const availableRooms = useMemo(() => {
    return buildDynamicRoomOptions({
      sections: allSections,
      schedules: sySchedules,
      dayOfWeek: form.day_of_week,
      timeStart: form.time_start,
      timeEnd: form.time_end,
      excludeScheduleId: editItem?.schedule_id ?? null,
      selectedSectionRoom: selectedSectionObj?.room_number || '',
    });
  }, [allSections, sySchedules, form.day_of_week, form.time_start, form.time_end, editItem?.schedule_id, selectedSectionObj?.room_number]);

  /* Teachers eligible to show in selectors & unassigned list */
  const selectableTeachers = useMemo(() => {
    return teachers.filter(t =>
      isHistoricalYear ||
      !isFacultyInactive(t) ||
      getTeacherKey(t) === teacherFilter ||
      sySchedules.some(s => scheduleMatchesTeacher(s, t))
    );
  }, [teachers, isHistoricalYear, teacherFilter, sySchedules]);

  /* Active teaching staff (excludes non-teaching admins unless they hold a schedule) with load stats */
  const teacherLoadMap = useMemo(() => {
    const map = new Map();
    for (const t of teachers) {
      const matchedScheds = sySchedules.filter(s => scheduleMatchesTeacher(s, t));
      const sessions = matchedScheds.reduce((sum, s) => sum + Math.max(1, parseScheduleDays(s.day_of_week).length), 0);
      map.set(getTeacherKey(t), { count: matchedScheds.length, sessions });
    }
    return map;
  }, [teachers, sySchedules]);

  const scheduledTeachersCount = useMemo(() => {
    return Array.from(teacherLoadMap.values()).filter(v => v.count > 0).length;
  }, [teacherLoadMap]);

  const unscheduledTeachers = useMemo(() => {
    return teachers.filter(t => {
      if (isFacultyInactive(t)) return false;
      const pos = String(t.position || '').toLowerCase();
      const role = String(t.role || '').toLowerCase();
      const isPureAdminStaff =
        role === 'administrator' &&
        (pos.includes('principal') || pos.includes('registrar') || pos.includes('finance') || pos.includes('cashier') || pos.includes('guidance'));
      if (isPureAdminStaff) return false;
      const load = teacherLoadMap.get(getTeacherKey(t));
      const hasNoLoad = !load || load.count === 0;
      if (!hasNoLoad) return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const full = `${t.first_name || ''} ${t.last_name || ''}`.toLowerCase();
        return (
          full.includes(q) ||
          (t.faculty_id || '').toLowerCase().includes(q) ||
          (t.department || '').toLowerCase().includes(q) ||
          (t.subjects_taught || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [teachers, teacherLoadMap, search]);

  /* Filtered Schedules across Teacher, Grade Level, Day of Week, and Search */
  const filteredSchedules = useMemo(() => {
    return sySchedules.filter(s => {
      if (teacherFilter) {
        const targetTeacher = findTeacherByToken(teacherFilter);
        if (targetTeacher) {
          if (!scheduleMatchesTeacher(s, targetTeacher)) return false;
        } else {
          return false;
        }
      }
      if (gradeFilter && Number(s.grade_level) !== Number(gradeFilter)) {
        return false;
      }
      if (dayFilter && !scheduleIncludesDay(s.day_of_week, dayFilter)) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const tInfo = resolveTeacher(s);
        const secLabel = formatGradeSection(s.grade_level, s.section_name).toLowerCase();
        const hay = `${s.subject || ''} ${tInfo.fullName} ${tInfo.facultyId} ${tInfo.email} ${secLabel} ${s.room || ''} ${s.day_of_week || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sySchedules, teacherFilter, gradeFilter, dayFilter, search, findTeacherByToken, resolveTeacher]);

  const weeklySessionCount = useMemo(() => {
    return filteredSchedules.reduce((sum, s) => {
      const days = parseScheduleDays(s.day_of_week);
      if (dayFilter) return sum + (days.includes(dayFilter) ? 1 : 0);
      return sum + Math.max(1, days.length);
    }, 0);
  }, [filteredSchedules, dayFilter]);

  /* Group filtered schedules by Monday..Friday for Daily Timetable view */
  const timetableDays = useMemo(() => (dayFilter ? [dayFilter] : DAYS), [dayFilter]);
  const byDay = useMemo(() => {
    return DAYS.reduce((acc, d) => {
      acc[d] = filteredSchedules
        .filter(s => scheduleIncludesDay(s.day_of_week, d))
        .sort((a, b) => (toMinutes(a.time_start) ?? 0) - (toMinutes(b.time_start) ?? 0));
      return acc;
    }, {});
  }, [filteredSchedules]);

  const selectedTeacherObj = useMemo(
    () => (teacherFilter ? findTeacherByToken(teacherFilter) : null),
    [teacherFilter, findTeacherByToken]
  );

  function handleTeacherFilterChange(val) {
    setTeacherFilterOverride(val);
    if (teacherParam) {
      const next = new URLSearchParams(searchParams);
      next.delete('teacher');
      setSearchParams(next, { replace: true });
    }
  }

  function handleInspectTeacherTimetable(teacherObj) {
    if (!teacherObj) return;
    setTeacherFilterOverride(getTeacherKey(teacherObj));
    setViewTabOverride('timetable');
  }

  function clearFilters() {
    handleTeacherFilterChange('');
    setGradeFilter('');
    setDayFilter('');
    setSearch('');
  }

  /* Open Modals */
  function openAdd(preselectedTeacher = null) {
    if (isHistoricalYear) {
      alert(`Cannot add schedules while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    const defaultTeacherKey = preselectedTeacher
      ? getTeacherKey(preselectedTeacher)
      : (teacherFilter || '');
    setEditItem(null);
    setForm({
      ...EMPTY_FORM,
      teacherKey: defaultTeacherKey,
      grade_level: gradeFilter || '',
      school_year: currentSy?.year_label || activeSy?.year_label || '2025-2026',
    });
    setCustomSubjectMode(false);
    setCustomRoomMode(false);
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(item) {
    if (isHistoricalYear) {
      alert(`Cannot edit schedules while viewing archived S.Y. ${currentSy?.year_label}.`);
      return;
    }
    const matchedTeacher = teachers.find(t => scheduleMatchesTeacher(item, t));
    setEditItem(item);
    setForm({
      subject:      item.subject ?? '',
      teacherKey:   matchedTeacher ? getTeacherKey(matchedTeacher) : '',
      day_of_week:  serializeScheduleDays(item.day_of_week) || item.day_of_week || 'Monday',
      grade_level:  item.grade_level ? String(item.grade_level) : '',
      section_name: item.section_name ? cleanSectionName(item.section_name, item.grade_level) : '',
      time_start:   toInputTime(item.time_start),
      time_end:     toInputTime(item.time_end),
      room:         item.room ?? '',
      school_year:  currentSy?.year_label || item.school_year || activeSy?.year_label || '2025-2026',
    });
    const existsInCatalog = allSubjects.some(
      s => s.subject_name.toLowerCase() === String(item.subject || '').toLowerCase()
    );
    setCustomSubjectMode(!existsInCatalog && Boolean(item.subject));
    const roomTrimmed = String(item.room || '').trim().toLowerCase();
    const existsInRoomCatalog =
      !roomTrimmed ||
      allSections.some(s => String(s.room_number || '').trim().toLowerCase() === roomTrimmed) ||
      sySchedules.some(s => String(s.room || '').trim().toLowerCase() === roomTrimmed);
    setCustomRoomMode(!existsInRoomCatalog);
    setFormError('');
    setModalOpen(true);
  }

  /* Save Schedule with Conflict Detection */
  async function handleSave(e) {
    e.preventDefault();
    if (isHistoricalYear) {
      setFormError(`Cannot modify schedules for archived S.Y. ${currentSy?.year_label}.`);
      return;
    }

    const teacherObj = findTeacherByToken(form.teacherKey);
    if (!teacherObj) {
      setFormError('Please select a teacher for this schedule.');
      return;
    }

    const normalizedDays = serializeScheduleDays(form.day_of_week);
    const normStart = toInputTime(form.time_start);
    const normEnd = toInputTime(form.time_end);
    const startMin = toMinutes(normStart);
    const endMin = toMinutes(normEnd);

    if (!form.subject.trim() || !normalizedDays || startMin === null || endMin === null) {
      setFormError('Teacher, subject, at least one weekday, start time, and end time are required.');
      return;
    }
    if (endMin <= startMin) {
      setFormError('End time must be later than start time.');
      return;
    }
    if (form.section_name && !form.grade_level) {
      setFormError('Please select a Grade Level when assigning a specific section.');
      return;
    }

    setSaving(true);
    setFormError('');

    const teacherEmail = (teacherObj.email || '').toLowerCase().trim() || teacherObj.faculty_id || '';
    const facRecId = teacherObj.faculty_record_id != null ? Number(teacherObj.faculty_record_id) : null;
    const teacherName = `${teacherObj.first_name || ''} ${teacherObj.last_name || ''}`.trim();

    const cleanedSection = form.section_name
      ? cleanSectionName(form.section_name, form.grade_level)
      : '';

    const selectedSec = allSections.find(s =>
      cleanSectionName(s.section_name, s.grade_level).toLowerCase().trim() === cleanedSection.toLowerCase().trim() &&
      (!form.grade_level || Number(s.grade_level) === Number(form.grade_level))
    );
    const sameExistingSec = Boolean(
      editItem &&
      cleanedSection &&
      Number(editItem.grade_level) === Number(form.grade_level) &&
      cleanSectionName(editItem.section_name, editItem.grade_level).toLowerCase().trim() === cleanedSection.toLowerCase().trim()
    );
    const secId = selectedSec?.id ?? (sameExistingSec ? (editItem.section_id || null) : null);
    const syId = currentSy?.id || activeSy?.id || null;

    // Fetch fresh schedules for reliable conflict detection across Teacher, Section, and Room
    const { data: allExisting, error: existingErr } = await supabase.from('schedules').select('*');
    if (existingErr) {
      setFormError(existingErr.message || 'Could not verify schedule conflicts.');
      setSaving(false);
      return;
    }

    const newDays = parseScheduleDays(normalizedDays);
    const normNewSec = cleanedSection.toLowerCase().trim();
    const rawRoomNorm = (form.room || '').trim().toLowerCase();
    const newRoomNorm = NON_EXCLUSIVE_ROOMS.has(rawRoomNorm) ? '' : rawRoomNorm;

    const conflict = (allExisting ?? []).find(s => {
      if (editItem && String(s.schedule_id) === String(editItem.schedule_id)) return false;

      if (!scheduleInSchoolYear(s, currentSy || activeSy, isHistoricalYear)) return false;

      const sDays = parseScheduleDays(s.day_of_week);
      const overlapDays = newDays.filter(d => sDays.includes(d));
      if (overlapDays.length === 0) return false;

      const sStartMin = toMinutes(s.time_start);
      const sEndMin = toMinutes(s.time_end);
      if (sStartMin === null || sEndMin === null) return false;
      if (!(startMin < sEndMin && sStartMin < endMin)) return false;

      const sameTeacher = scheduleMatchesTeacher(s, teacherObj);
      const sameSection =
        Boolean(form.grade_level && normNewSec) && (
          (secId && s.section_id && String(s.section_id) === String(secId)) ||
          (
            Number(s.grade_level) === Number(form.grade_level) &&
            cleanSectionName(s.section_name, s.grade_level).toLowerCase().trim() === normNewSec
          )
        );
      const sRoomNorm = String(s.room || '').trim().toLowerCase();
      const sameRoom = Boolean(newRoomNorm) && !NON_EXCLUSIVE_ROOMS.has(sRoomNorm) && sRoomNorm === newRoomNorm;

      return sameTeacher || sameSection || sameRoom;
    });

    if (conflict) {
      const sDays = parseScheduleDays(conflict.day_of_week);
      const overlapDays = newDays.filter(d => sDays.includes(d)).join(', ');
      const timeRange = `${formatTime12h(conflict.time_start)} – ${formatTime12h(conflict.time_end)}`;
      const isTeacherConflict = scheduleMatchesTeacher(conflict, teacherObj);
      const isRoomConflict = !isTeacherConflict && Boolean(newRoomNorm) && String(conflict.room || '').trim().toLowerCase() === newRoomNorm;
      const reason = isTeacherConflict
        ? `Teacher double-booking (${teacherName})`
        : isRoomConflict
          ? `Room "${conflict.room}" already occupied`
          : `Section conflict (${formatGradeSection(conflict.grade_level, conflict.section_name)})`;
      setFormError(`${reason}: overlaps on ${overlapDays} (${timeRange}) with "${conflict.subject}".`);
      setSaving(false);
      return;
    }

    const basePayload = {
      subject:      form.subject.trim(),
      section_name: cleanedSection || null,
      grade_level:  form.grade_level ? Number(form.grade_level) : null,
      day_of_week:  normalizedDays,
      time_start:   normStart,
      time_end:     normEnd,
      room:         form.room.trim() || null,
      school_year:  currentSy?.year_label || form.school_year || activeSy?.year_label || '2025-2026',
    };

    const payloadToTry = {
      ...basePayload,
      teacher: teacherEmail,
      teacher_name: teacherName,
      faculty_id: facRecId,
      faculty_record_id: facRecId,
      section_id: secId,
      school_year_id: syId,
    };

    const optionalCols = ['teacher_name', 'faculty_record_id', 'faculty_id', 'section_id', 'school_year_id'];
    let saveSuccess = false;
    let lastError = null;

    for (let attempt = 0; attempt <= optionalCols.length; attempt++) {
      const { error } = editItem
        ? await supabase.from('schedules').update(payloadToTry).eq('schedule_id', editItem.schedule_id)
        : await supabase.from('schedules').insert([payloadToTry]);
      if (!error) {
        saveSuccess = true;
        break;
      }
      lastError = error;
      const errMsg = error.message || error.code || '';
      if (!/column|schema cache|42703/i.test(errMsg)) {
        break;
      }
      const offending = optionalCols.find(col => col in payloadToTry && new RegExp(`['"]?${col}['"]?`, 'i').test(errMsg));
      if (offending) {
        delete payloadToTry[offending];
      } else {
        const nextRemaining = optionalCols.find(col => col in payloadToTry);
        if (!nextRemaining) break;
        delete payloadToTry[nextRemaining];
      }
    }

    if (!saveSuccess) {
      setFormError(lastError?.message || 'Failed to save schedule record.');
      setSaving(false);
      return;
    }

    setSaving(false);
    setModalOpen(false);
    await fetchAllData();
  }

  /* Delete Schedule */
  async function handleDelete() {
    if (!deleteTarget) return;
    if (isHistoricalYear) {
      alert(`Cannot delete schedules for archived S.Y. ${currentSy?.year_label}.`);
      setDeleteTarget(null);
      return;
    }
    const { error } = await supabase.from('schedules').delete().eq('schedule_id', deleteTarget.schedule_id);
    if (error) {
      alert(`Failed to delete schedule: ${error.message}`);
      return;
    }
    setDeleteTarget(null);
    await fetchAllData();
  }

  /* Export Filtered Schedules to CSV */
  function exportCSV() {
    const headers = ['Teacher', 'Faculty ID', 'Subject', 'Days', 'Start Time', 'End Time', 'Grade & Section', 'Room', 'School Year'];
    const rows = filteredSchedules.map(s => {
      const tInfo = resolveTeacher(s);
      return [
        tInfo.fullName,
        tInfo.facultyId || '—',
        s.subject || '',
        serializeScheduleDays(s.day_of_week) || s.day_of_week || '',
        formatTime12h(s.time_start) || '—',
        formatTime12h(s.time_end) || '—',
        formatGradeSection(s.grade_level, s.section_name),
        s.room || '—',
        currentSy?.year_label || s.school_year || '',
      ];
    });
    const csv = [headers, ...rows]
      .map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `teacher_schedules_${currentSy?.year_label || 'current'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const hasActiveFilters = Boolean(teacherFilter || gradeFilter || dayFilter || search.trim());

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });

  return (
    <>
      {/* Top Header */}
      <div className="top-header">
        <h1><IcoCalendar /> Teacher Schedules</h1>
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
            <span>{currentSy?.year_label ? `S.Y. ${currentSy.year_label}` : `S.Y. ${activeSy?.year_label || '2025-2026'}`}</span>
            {!isHistoricalYear && (selectedQuarter || activeQuarter) && (
              <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                {(selectedQuarter || activeQuarter).quarter_name}
              </span>
            )}
            {isHistoricalYear && (
              <span style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '11px' }}>
                Archived (Read-Only)
              </span>
            )}
          </div>
          <span className="date-time">{dateStr}</span>
        </div>
      </div>

      <div className="content-area">
        {/* Database Notice */}
        {dbNotice && (
          <div style={{ background: '#fff3cd', border: '1px solid #ffeeba', color: '#856404', padding: '12px 16px', borderRadius: '8px', marginBottom: '16px' }}>
            <strong>Notice:</strong> {dbNotice}
          </div>
        )}

        {/* Stat Cards (Matches FacultyPage Layout) */}
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon"><IcoCalendar size={22} /></div>
            <div className="stat-info">
              <div className="stat-number">{sySchedules.length}</div>
              <div className="stat-label">Assigned Class Schedules</div>
            </div>
          </div>
          <div className="stat-card blue">
            <div className="stat-icon"><IcoClock /></div>
            <div className="stat-info">
              <div className="stat-number">{weeklySessionCount}</div>
              <div className="stat-label">{hasActiveFilters ? 'Filtered Weekly Sessions' : 'Total Weekly Sessions'}</div>
            </div>
          </div>
          <div className="stat-card green">
            <div className="stat-icon"><IcoTeachers /></div>
            <div className="stat-info">
              <div className="stat-number">{scheduledTeachersCount}</div>
              <div className="stat-label">Scheduled Teachers</div>
            </div>
          </div>
          <div className="stat-card gold">
            <div className="stat-icon"><IcoAlertUser /></div>
            <div className="stat-info">
              <div className="stat-number">{unscheduledTeachers.length}</div>
              <div className="stat-label">Teachers Without Schedule</div>
            </div>
          </div>
        </div>

        {/* Filters & View Switcher Card (Matches FacultyPage Screenshot) */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm ${viewTab === 'list' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setViewTab('list')}
              >
                <IcoList /> All Schedules ({filteredSchedules.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${viewTab === 'timetable' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setViewTab('timetable')}
              >
                <IcoGrid /> Daily Timetable ({weeklySessionCount})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${viewTab === 'unassigned' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setViewTab('unassigned')}
              >
                <IcoTeachers /> Unscheduled Teachers ({unscheduledTeachers.length})
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {hasActiveFilters && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>
                  Clear Filters
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" onClick={exportCSV} disabled={filteredSchedules.length === 0}>
                <IcoExport /> Export CSV
              </button>
              {!isHistoricalYear && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openAdd()}>
                  <IcoAdd /> Add Class Schedule
                </button>
              )}
            </div>
          </div>

          <div
            className="form-grid"
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', alignItems: 'flex-end', marginTop: '14px' }}
          >
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Teacher</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={teacherFilter}
                onChange={e => handleTeacherFilterChange(e.target.value)}
                disabled={viewTab === 'unassigned'}
              >
                <option value="">All Teachers</option>
                {selectableTeachers.map(t => (
                  <option key={getTeacherKey(t)} value={getTeacherKey(t)}>
                    {t.first_name} {t.last_name}{t.position ? ` (${t.position})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Grade Level</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={gradeFilter}
                onChange={e => setGradeFilter(e.target.value)}
                disabled={viewTab === 'unassigned'}
              >
                <option value="">All Grade Levels</option>
                {GRADE_OPTIONS.map(g => (
                  <option key={g.value} value={g.value}>{g.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Day of Week</label>
              <select
                className="filter-select"
                style={{ width: '100%' }}
                value={dayFilter}
                onChange={e => setDayFilter(e.target.value)}
                disabled={viewTab === 'unassigned'}
              >
                <option value="">All Days (Mon–Fri)</option>
                {DAYS.map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Search Schedules</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className="search-input"
                  style={{ width: '100%', paddingRight: search ? '32px' : '12px' }}
                  placeholder="Teacher, Subject, Section, Room..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      background: '#e9ecef',
                      border: 'none',
                      color: '#666',
                      cursor: 'pointer',
                      borderRadius: '50%',
                      width: '20px',
                      height: '20px',
                      fontSize: '11px',
                      fontWeight: 'bold',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      lineHeight: '1',
                    }}
                    title="Clear search"
                  >
                    x
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Data Table Card (Matches FacultyPage Screenshot) */}
        <div className="card">
          {selectedTeacherObj && viewTab !== 'unassigned' && (
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '10px 14px',
              marginBottom: '14px',
              background: '#fff8f6',
              border: '1px solid #f2dede',
              borderRadius: '8px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: '700', color: '#8B0000', fontSize: '14px' }}>
                  {selectedTeacherObj.first_name} {selectedTeacherObj.last_name}
                </span>
                {selectedTeacherObj.faculty_id && (
                  <span style={styles.badgeFacId}>{selectedTeacherObj.faculty_id}</span>
                )}
                {selectedTeacherObj.department && (
                  <span style={{ fontSize: '12px', color: '#555' }}>{selectedTeacherObj.department}</span>
                )}
                <span style={{ fontSize: '12px', color: '#666' }}>
                  ({filteredSchedules.length} {filteredSchedules.length === 1 ? 'class entry' : 'class entries'}, {weeklySessionCount} weekly sessions)
                </span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleTeacherFilterChange('')}>
                Show All Teachers
              </button>
            </div>
          )}

          {loading ? (
            <p className="empty-message">Loading teaching schedules...</p>
          ) : viewTab === 'unassigned' ? (
            /* ── Unscheduled Faculty Tab ── */
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Faculty ID</th>
                    <th>Teacher Name</th>
                    <th>Position</th>
                    <th>Department</th>
                    <th>Subjects Taught</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {unscheduledTeachers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="empty-message">
                        All active teaching faculty have schedules assigned for S.Y. {currentSy?.year_label || 'Current'}.
                      </td>
                    </tr>
                  ) : (
                    unscheduledTeachers.map(t => (
                      <tr key={t.faculty_record_id}>
                        <td style={{ fontWeight: '700', color: '#8B0000' }}>{t.faculty_id || '—'}</td>
                        <td>
                          <div style={{ fontWeight: '600' }}>{t.first_name} {t.last_name}</div>
                          <div style={{ fontSize: '11px', color: '#777' }}>{t.email || ''}</div>
                        </td>
                        <td><span style={styles.badgeSubtle}>{t.position || 'Subject Teacher'}</span></td>
                        <td style={{ fontSize: '13px', color: '#444' }}>{t.department || '—'}</td>
                        <td style={{ fontSize: '12px', color: '#555' }}>{t.subjects_taught || '—'}</td>
                        <td>
                          {!isHistoricalYear ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openAdd(t)}
                            >
                              <IcoAdd /> Assign Schedule
                            </button>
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
          ) : viewTab === 'list' ? (
            /* ── Master Directory List View (1 Row per Schedule Record) ── */
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Teacher</th>
                    <th>Subject</th>
                    <th>Days</th>
                    <th>Time</th>
                    <th>Grade &amp; Section</th>
                    <th>Room</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSchedules.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="empty-message">
                        No schedules found matching your filters for S.Y. {currentSy?.year_label || 'Current'}.
                      </td>
                    </tr>
                  ) : (
                    filteredSchedules.map(s => {
                      const tInfo = resolveTeacher(s);
                      const daysShort = formatDaysShort(s.day_of_week);
                      const daysFull = serializeScheduleDays(s.day_of_week) || s.day_of_week || '—';

                      return (
                        <tr key={s.schedule_id} style={{ opacity: tInfo.isArchived ? 0.75 : 1 }}>
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{ fontWeight: '600', color: '#1a1a2e' }}>{tInfo.fullName}</span>
                              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                                {tInfo.facultyId && <span style={styles.badgeFacId}>{tInfo.facultyId}</span>}
                                {tInfo.department && <span style={{ fontSize: '11px', color: '#666' }}>{tInfo.department}</span>}
                                {tInfo.isArchived && <span style={styles.badgeArchived}>Archived</span>}
                              </div>
                            </div>
                          </td>
                          <td>
                            <span style={{ fontWeight: '600', color: '#8B0000' }}>{s.subject}</span>
                          </td>
                          <td>
                            <span style={styles.badgeDay} title={daysFull}>
                              {daysShort}
                            </span>
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontSize: '13px', fontWeight: '500' }}>
                            {formatTime12h(s.time_start) || '—'} – {formatTime12h(s.time_end) || '—'}
                          </td>
                          <td>
                            <span style={styles.badgeSection}>
                              {formatGradeSection(s.grade_level, s.section_name)}
                            </span>
                          </td>
                          <td style={{ fontSize: '13px', color: '#444' }}>{s.room || '—'}</td>
                          <td>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              {tInfo.record && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handleInspectTeacherTimetable(tInfo.record)}
                                  title="View Teacher's Daily Timetable"
                                >
                                  <IcoCalendar size={14} />
                                </button>
                              )}
                              {!isHistoricalYear ? (
                                <>
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(s)} title="Edit Schedule">
                                    <IcoEdit />
                                  </button>
                                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(s)} title="Delete Schedule">
                                    <IcoTrash />
                                  </button>
                                </>
                              ) : (
                                <span style={{ fontSize: '12px', color: '#888', alignSelf: 'center' }}>Read-Only</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            /* ── Daily Timetable View (Monday–Friday Grouped View) ── */
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Time</th>
                    <th>Subject</th>
                    {!teacherFilter && <th>Teacher</th>}
                    <th>Grade &amp; Section</th>
                    <th>Room</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSchedules.length === 0 ? (
                    <tr>
                      <td colSpan={teacherFilter ? 6 : 7} className="empty-message">
                        No schedules found matching your filters for S.Y. {currentSy?.year_label || 'Current'}.
                      </td>
                    </tr>
                  ) : (
                    timetableDays.map(day => {
                      const rowsForDay = byDay[day] || [];
                      if (rowsForDay.length === 0) return null;
                      return rowsForDay.map((s, i) => {
                        const tInfo = resolveTeacher(s);
                        const multiDays = parseScheduleDays(s.day_of_week);
                        return (
                          <tr key={`${day}-${s.schedule_id}`}>
                            {i === 0 && (
                              <td rowSpan={rowsForDay.length} style={styles.dayCell}>
                                <div>{day}</div>
                                <div style={{ fontSize: '11px', fontWeight: '500', color: '#777', marginTop: '2px' }}>
                                  {rowsForDay.length} {rowsForDay.length === 1 ? 'class' : 'classes'}
                                </div>
                              </td>
                            )}
                            <td style={{ whiteSpace: 'nowrap', fontWeight: '600', fontSize: '13px' }}>
                              {formatTime12h(s.time_start) || '—'} – {formatTime12h(s.time_end) || '—'}
                            </td>
                            <td>
                              <span style={{ fontWeight: '600', color: '#8B0000' }}>{s.subject}</span>
                              {multiDays.length > 1 && (
                                <span style={{ ...styles.badgeDay, marginLeft: '6px' }}>
                                  {formatDaysShort(s.day_of_week)}
                                </span>
                              )}
                            </td>
                            {!teacherFilter && (
                              <td>
                                <span style={{ fontWeight: '600', fontSize: '13px' }}>{tInfo.fullName}</span>
                              </td>
                            )}
                            <td>
                              <span style={styles.badgeSection}>
                                {formatGradeSection(s.grade_level, s.section_name)}
                              </span>
                            </td>
                            <td style={{ fontSize: '13px', color: '#444' }}>{s.room || '—'}</td>
                            <td>
                              {!isHistoricalYear ? (
                                <div style={{ display: 'flex', gap: '6px' }}>
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(s)} title="Edit Schedule">
                                    <IcoEdit />
                                  </button>
                                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(s)} title="Delete Schedule">
                                    <IcoTrash />
                                  </button>
                                </div>
                              ) : (
                                <span style={{ fontSize: '12px', color: '#888' }}>Read-Only</span>
                              )}
                            </td>
                          </tr>
                        );
                      });
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ── Add / Edit Modal ── */}
      {modalOpen && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setModalOpen(false); }}>
          <div className="modal-content modal-compact">
            <div className="modal-header">
              <h3 className="modal-title">
                <IcoCalendar size={18} /> {editItem ? 'Edit Class Schedule' : 'Add Class Schedule'}
              </h3>
              <button type="button" className="modal-close" onClick={() => setModalOpen(false)}><IcoClose /></button>
            </div>
            <form onSubmit={handleSave}>
              <div className="modal-body">
                {formError && <p style={{ color: '#dc3545', marginBottom: '12px', fontSize: '14px', fontWeight: '500' }}>{formError}</p>}
                <div className="form-grid">
                  {/* Teacher Selector (Editable on Add & Edit) */}
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label>Assigned Teacher *</label>
                    <select
                      value={form.teacherKey}
                      onChange={e => setForm(f => ({ ...f, teacherKey: e.target.value }))}
                      required
                    >
                      <option value="">— Select Teacher —</option>
                      {selectableTeachers.map(t => (
                        <option key={getTeacherKey(t)} value={getTeacherKey(t)}>
                          {t.first_name} {t.last_name} {t.faculty_id ? `(${t.faculty_id})` : ''} {t.position ? `— ${t.position}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Grade Level */}
                  <div className="form-group">
                    <label>Grade Level</label>
                    <select
                      value={form.grade_level || ''}
                      onChange={e => {
                        const newGrade = e.target.value;
                        setForm(f => {
                          const keepSubject = customSubjectMode || !newGrade || allSubjects.some(
                            s => s.subject_name === f.subject && (!s.grade_level || Number(s.grade_level) === Number(newGrade))
                          );
                          return {
                            ...f,
                            grade_level: newGrade,
                            section_name: '',
                            subject: keepSubject ? f.subject : '',
                          };
                        });
                      }}
                    >
                      <option value="">Select Grade Level</option>
                      {GRADE_OPTIONS.map(g => (
                        <option key={g.value} value={g.value}>{g.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Section (Uses unique grade::section token so duplicate section names across grades don't collide) */}
                  <div className="form-group">
                    <label>Section</label>
                    {(() => {
                      const filteredSecs = allSections.filter(s => !form.grade_level || Number(s.grade_level) === Number(form.grade_level));
                      const seenSecs = new Set();
                      const dedupedSecs = filteredSecs.filter(s => {
                        const name = cleanSectionName(s.section_name, s.grade_level);
                        const dedupKey = `${s.grade_level}::${name.toLowerCase()}`;
                        if (!name || seenSecs.has(dedupKey)) return false;
                        seenSecs.add(dedupKey);
                        return true;
                      });
                      const matchedCurrentSec = form.section_name
                        ? dedupedSecs.find(s =>
                            (!form.grade_level || Number(s.grade_level) === Number(form.grade_level)) &&
                            cleanSectionName(s.section_name, s.grade_level).toLowerCase() === form.section_name.toLowerCase()
                          )
                        : null;
                      const currentSecVal = form.section_name
                        ? (matchedCurrentSec
                            ? `${form.grade_level || matchedCurrentSec.grade_level}::${form.section_name}`
                            : `__legacy__::${form.section_name}`)
                        : '';

                      return (
                        <select
                          value={currentSecVal}
                          onChange={e => {
                            const rawVal = e.target.value;
                            if (!rawVal) {
                              setForm(f => ({ ...f, section_name: '' }));
                              return;
                            }
                            if (rawVal.startsWith('__legacy__::')) {
                              setForm(f => ({ ...f, section_name: rawVal.slice('__legacy__::'.length) }));
                              return;
                            }
                            const [pickedGrade, ...secParts] = rawVal.split('::');
                            const secName = secParts.join('::');
                            const prevSec = allSections.find(s =>
                              (!form.grade_level || Number(s.grade_level) === Number(form.grade_level)) &&
                              cleanSectionName(s.section_name, s.grade_level) === form.section_name
                            );
                            const matchingSec = allSections.find(s =>
                              Number(s.grade_level) === Number(pickedGrade) &&
                              cleanSectionName(s.section_name, s.grade_level) === secName
                            );
                            setForm(f => {
                              const canAutoRoom = !f.room || (prevSec?.room_number && f.room === prevSec.room_number);
                              return {
                                ...f,
                                grade_level: f.grade_level || pickedGrade || '',
                                section_name: secName,
                                room: canAutoRoom ? (matchingSec?.room_number || '') : f.room,
                              };
                            });
                            if (!form.room || (prevSec?.room_number && form.room === prevSec.room_number)) {
                              setCustomRoomMode(false);
                            }
                          }}
                        >
                          <option value="">— Select Section —</option>
                          {dedupedSecs.map(s => {
                            const displayName = cleanSectionName(s.section_name, s.grade_level);
                            const token = `${s.grade_level}::${displayName}`;
                            const optionText = form.grade_level
                              ? `${displayName}${s.room_number ? ` (${s.room_number})` : ''}`
                              : `${formatGradeSection(s.grade_level, displayName)}${s.room_number ? ` (${s.room_number})` : ''}`;
                            return (
                              <option key={s.id} value={token}>
                                {optionText}
                              </option>
                            );
                          })}
                          {currentSecVal.startsWith('__legacy__::') && (
                            <option value={currentSecVal}>{form.section_name} (Existing)</option>
                          )}
                        </select>
                      );
                    })()}
                  </div>

                  {/* Subject */}
                  <div className="form-group">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <label style={{ margin: 0 }}>Subject *</label>
                      <button
                        type="button"
                        onClick={() => setCustomSubjectMode(prev => !prev)}
                        style={{ background: 'none', border: 'none', color: '#8B0000', fontSize: '11px', cursor: 'pointer', textDecoration: 'underline' }}
                      >
                        {customSubjectMode ? 'Choose from Catalog' : '+ Custom Subject'}
                      </button>
                    </div>

                    {customSubjectMode ? (
                      <input
                        value={form.subject}
                        onChange={e => setForm(f => ({ ...f, subject: e.target.value }))}
                        placeholder="e.g. Mathematics"
                        autoFocus
                      />
                    ) : (
                      <select
                        value={form.subject}
                        onChange={e => {
                          const val = e.target.value;
                          if (val === '__custom__') {
                            setCustomSubjectMode(true);
                            setForm(f => ({ ...f, subject: '' }));
                          } else {
                            setForm(f => ({
                              ...f,
                              subject: val,
                            }));
                          }
                        }}
                      >
                        <option value="">— Select Subject —</option>
                        {allSubjects
                          .filter(s => !form.grade_level || !s.grade_level || Number(s.grade_level) === Number(form.grade_level))
                          .map(s => (
                            <option key={s.subject_id} value={s.subject_name}>
                              {s.subject_name}{s.subject_code ? ` (${s.subject_code})` : ''}
                            </option>
                          ))}
                        <option value="__custom__">+ Enter Custom Subject...</option>
                      </select>
                    )}
                  </div>

                  {/* Room (Dynamic from Class Sections & S.Y. Schedules + Custom Option) */}
                  <div className="form-group">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <label style={{ margin: 0 }}>Room</label>
                      <button
                        type="button"
                        onClick={() => setCustomRoomMode(prev => !prev)}
                        style={{ background: 'none', border: 'none', color: '#8B0000', fontSize: '11px', cursor: 'pointer', textDecoration: 'underline' }}
                      >
                        {customRoomMode ? 'Choose from Rooms' : '+ Custom Room'}
                      </button>
                    </div>

                    {customRoomMode ? (
                      <input
                        value={form.room}
                        onChange={e => setForm(f => ({ ...f, room: e.target.value }))}
                        placeholder="e.g. Room 101, Science Lab"
                        autoFocus
                      />
                    ) : (() => {
                      const roomTrimmed = String(form.room || '').trim();
                      const matchedRoomOpt = availableRooms.find(
                        r => r.value.toLowerCase() === roomTrimmed.toLowerCase()
                      );
                      const selectVal = matchedRoomOpt ? matchedRoomOpt.value : form.room;
                      return (
                        <select
                          value={selectVal}
                          onChange={e => {
                            const val = e.target.value;
                            if (val === '__custom__') {
                              setCustomRoomMode(true);
                              setForm(f => ({ ...f, room: '' }));
                            } else {
                              setForm(f => ({ ...f, room: val }));
                            }
                          }}
                        >
                          <option value="">
                            {availableRooms.length > 0 ? '— Select Room —' : '— Select or + Custom Room —'}
                          </option>
                          {roomTrimmed && !matchedRoomOpt && (
                            <option value={form.room}>{form.room}</option>
                          )}
                          {availableRooms.map(r => (
                            <option key={r.value} value={r.value} disabled={Boolean(r.conflict)}>
                              {r.label}
                            </option>
                          ))}
                          <option value="__custom__">+ Enter Custom Room...</option>
                        </select>
                      );
                    })()}
                  </div>

                  {/* Multi-Day Selector */}
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px', flexWrap: 'wrap', gap: '6px' }}>
                      <label style={{ margin: 0 }}>Days of Week (Multi-Day Allowed) *</label>
                      <div style={{ display: 'flex', gap: '5px' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ fontSize: '10.5px', padding: '2px 7px' }}
                          onClick={() => setForm(f => ({ ...f, day_of_week: 'Monday, Wednesday, Friday' }))}
                        >
                          M-W-F
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ fontSize: '10.5px', padding: '2px 7px' }}
                          onClick={() => setForm(f => ({ ...f, day_of_week: 'Tuesday, Thursday' }))}
                        >
                          T-Th
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ fontSize: '10.5px', padding: '2px 7px' }}
                          onClick={() => setForm(f => ({ ...f, day_of_week: DAYS.join(', ') }))}
                        >
                          Daily (M-F)
                        </button>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {DAYS.map(d => {
                        const selected = parseScheduleDays(form.day_of_week);
                        const checked = selected.includes(d);
                        return (
                          <label
                            key={d}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: checked ? '1.5px solid #8B0000' : '1px solid #ddd',
                              background: checked ? '#fff5f5' : '#f8f9fa',
                              color: checked ? '#8B0000' : '#444',
                              fontSize: '11.5px',
                              fontWeight: checked ? '600' : '500',
                              cursor: 'pointer',
                              margin: 0,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              style={{ width: 'auto', margin: 0, padding: 0 }}
                              onChange={e => {
                                const next = e.target.checked
                                  ? [...selected, d]
                                  : selected.filter(x => x !== d);
                                setForm(f => ({ ...f, day_of_week: serializeScheduleDays(next) }));
                              }}
                            />
                            {d}
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Start & End Time */}
                  <div className="form-group">
                    <label>Start Time *</label>
                    <input type="time" value={form.time_start} onChange={e => setForm(f => ({ ...f, time_start: e.target.value }))} />
                  </div>
                  <div className="form-group">
                    <label>End Time *</label>
                    <input type="time" value={form.time_end} onChange={e => setForm(f => ({ ...f, time_end: e.target.value }))} />
                  </div>

                  {/* School Year */}
                  <div className="form-group">
                    <label>School Year</label>
                    <input value={currentSy?.year_label || form.school_year} readOnly style={{ backgroundColor: '#f8fafc', color: '#475569' }} />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : editItem ? 'Save Changes' : 'Add Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Delete Confirm Modal ── */}
      {deleteTarget && (
        <div className="modal active" onClick={e => { if (e.target === e.currentTarget) setDeleteTarget(null); }}>
          <div className="modal-content" style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h3 className="modal-title"><IcoTrash /> Delete Schedule</h3>
              <button type="button" className="modal-close" onClick={() => setDeleteTarget(null)}><IcoClose /></button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '15px', color: '#444' }}>
                Are you sure you want to delete the <strong>{deleteTarget.subject}</strong> schedule on <strong>{deleteTarget.day_of_week}</strong>? This cannot be undone.
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button type="button" className="btn btn-danger" onClick={handleDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const styles = {
  dayCell: {
    fontWeight: '700',
    color: '#8B0000',
    verticalAlign: 'top',
    paddingTop: '14px',
    whiteSpace: 'nowrap',
    background: '#fff8f6',
    borderRight: '1px solid #f2dede',
  },
  badgeFacId: {
    display: 'inline-block',
    background: '#fff5f5',
    color: '#8B0000',
    border: '1px solid #f5c2c7',
    padding: '1px 6px',
    borderRadius: '4px',
    fontSize: '11px',
    fontWeight: '700',
  },
  badgeDay: {
    display: 'inline-block',
    background: '#fef7e0',
    color: '#b06000',
    padding: '2px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
    whiteSpace: 'nowrap',
  },
  badgeSection: {
    display: 'inline-block',
    background: '#f1f3f4',
    color: '#333',
    padding: '3px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
    whiteSpace: 'nowrap',
  },
  badgeSubtle: {
    display: 'inline-block',
    background: '#f1f3f4',
    color: '#333',
    padding: '2px 8px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
  },
  badgeArchived: {
    display: 'inline-block',
    background: '#f8d7da',
    color: '#721c24',
    padding: '1px 6px',
    borderRadius: '4px',
    fontSize: '10px',
    fontWeight: '700',
  },
};
