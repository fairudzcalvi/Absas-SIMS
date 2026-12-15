import { cleanSectionName } from './formatters.js';

/**
 * Shared multi-day schedule parsing & formatting helpers.
 * Supports values like:
 *   "Monday, Wednesday, Friday"
 *   "M-W-F", "MWF", "T-Th", "TTH", "Mon/Wed/Fri"
 *   or an array of day names.
 */
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

const SHORT_CODE_MAP = {
  Monday: 'M',
  Tuesday: 'T',
  Wednesday: 'W',
  Thursday: 'Th',
  Friday: 'F',
};

/** Parse any day_of_week string or array into an ordered list of canonical weekday names. */
export function parseScheduleDays(input) {
  if (!input) return [];
  if (Array.isArray(input)) {
    const set = new Set(input.map(d => String(d).trim()).filter(d => WEEKDAYS.includes(d)));
    return WEEKDAYS.filter(d => set.has(d));
  }

  const raw = String(input).trim();
  if (!raw) return [];

  const lower = raw.toLowerCase();
  const matched = new Set();

  // Tokenize delimited full/short day names & mixed separators (e.g. "Tue, Th", "M-W-F", "Mon/Wed/Fri")
  const tokens = lower.split(/[\s,;/&+-]+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok === 'm' || tok === 'mon' || tok === 'monday') matched.add('Monday');
    else if (tok === 't' || tok === 'tue' || tok === 'tues' || tok === 'tuesday') matched.add('Tuesday');
    else if (tok === 'w' || tok === 'wed' || tok === 'wednesday') matched.add('Wednesday');
    else if (tok === 'th' || tok === 'thu' || tok === 'thur' || tok === 'thurs' || tok === 'thursday') matched.add('Thursday');
    else if (tok === 'f' || tok === 'fri' || tok === 'friday') matched.add('Friday');
  }

  // Concatenated compact codes without delimiters like MWF, TTh, MTWThF, MF
  if (matched.size === 0) {
    const compact = raw.replace(/[^a-z]/gi, '').toUpperCase();
    if (compact === 'MF' || compact === 'MTWTHF') {
      return [...WEEKDAYS];
    }
    let i = 0;
    while (i < compact.length) {
      if (compact.slice(i, i + 2) === 'TH') {
        matched.add('Thursday');
        i += 2;
      } else if (compact[i] === 'M') {
        matched.add('Monday');
        i += 1;
      } else if (compact[i] === 'T') {
        matched.add('Tuesday');
        i += 1;
      } else if (compact[i] === 'W') {
        matched.add('Wednesday');
        i += 1;
      } else if (compact[i] === 'F') {
        matched.add('Friday');
        i += 1;
      } else {
        i += 1;
      }
    }
  }

  return WEEKDAYS.filter(d => matched.has(d));
}

/** True if a schedule entry covers a given weekday (e.g. "Monday"). */
export function scheduleIncludesDay(dayOfWeekValue, targetDay) {
  return parseScheduleDays(dayOfWeekValue).includes(targetDay);
}

/** Format an array or string of days for DB storage: "Monday, Wednesday, Friday". */
export function serializeScheduleDays(days) {
  const list = parseScheduleDays(days);
  return list.join(', ');
}

/** Short display code like "M-W-F" or "T-Th" for tables and badges. */
export function formatDaysShort(days) {
  const list = parseScheduleDays(days);
  if (list.length === 0) return '—';
  if (list.length === 5) return 'M-T-W-Th-F';
  return list.map(d => SHORT_CODE_MAP[d] || d.slice(0, 2)).join('-');
}

/** Format 24h "HH:MM" or "HH:MM:SS" to "h:mm AM/PM". */
export function formatTime12h(t) {
  if (!t) return '';
  const [hStr, mStr = '00'] = String(t).split(':');
  const h = Number(hStr);
  if (Number.isNaN(h)) return String(t);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(mStr).slice(0, 2).padStart(2, '0')} ${suffix}`;
}

export const NON_EXCLUSIVE_ROOMS = new Set(['', 'tba', 'none', 'n/a', '-', '—', 'online']);

/** Convert "HH:MM" / "13:30:00" to integer minutes since midnight. */
export function toMinutes(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).trim().split(':');
  if (parts.length < 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

/**
 * Collect distinct dynamic Room options from active Class Sections and S.Y. Schedules,
 * flagging homeroom matches and live Day/Time occupancy conflicts.
 */
export function buildDynamicRoomOptions({
  sections = [],
  schedules = [],
  dayOfWeek = '',
  timeStart = '',
  timeEnd = '',
  excludeScheduleId = null,
  selectedSectionRoom = '',
} = {}) {
  const roomMap = new Map(); // normalizedLower -> { value, sections: Set<string> }

  const registerRoom = (rawRoom, secLabel = '') => {
    const trimmed = String(rawRoom ?? '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (key === 'none' || key === '-' || key === '—' || key === 'n/a') return;

    if (!roomMap.has(key)) {
      roomMap.set(key, { value: trimmed, sections: new Set() });
    }
    if (secLabel) {
      roomMap.get(key).sections.add(secLabel);
    }
  };

  for (const sec of sections ?? []) {
    if (!sec?.room_number) continue;
    const secName = cleanSectionName(sec.section_name, sec.grade_level);
    const label = sec.grade_level && secName
      ? `Gr ${sec.grade_level} - ${secName}`
      : (secName || '');
    registerRoom(sec.room_number, label);
  }

  for (const sched of schedules ?? []) {
    if (!sched?.room) continue;
    registerRoom(sched.room);
  }

  const selDays = parseScheduleDays(dayOfWeek);
  const startMin = toMinutes(timeStart);
  const endMin = toMinutes(timeEnd);
  const canCheckOverlap = selDays.length > 0 && startMin !== null && endMin !== null && endMin > startMin;
  const homeroomKey = String(selectedSectionRoom ?? '').trim().toLowerCase();

  const list = Array.from(roomMap.entries()).map(([key, entry]) => {
    let conflict = null;
    if (canCheckOverlap && !NON_EXCLUSIVE_ROOMS.has(key)) {
      conflict = (schedules ?? []).find(s => {
        if (excludeScheduleId != null && String(s.schedule_id) === String(excludeScheduleId)) return false;
        const sRoom = String(s.room ?? '').trim().toLowerCase();
        if (!sRoom || sRoom !== key) return false;
        const sDays = parseScheduleDays(s.day_of_week);
        if (!selDays.some(d => sDays.includes(d))) return false;
        const sStart = toMinutes(s.time_start);
        const sEnd = toMinutes(s.time_end);
        if (sStart === null || sEnd === null) return false;
        return startMin < sEnd && sStart < endMin;
      }) || null;
    }

    const secList = Array.from(entry.sections);
    const isHomeroomMatch = Boolean(homeroomKey && key === homeroomKey);

    let label = entry.value;
    if (isHomeroomMatch) {
      label += ' (Section Homeroom)';
    } else if (secList.length > 0) {
      label += ` (${secList.slice(0, 2).join(', ')}${secList.length > 2 ? '...' : ''})`;
    }
    if (conflict) {
      label += ` — Occupied (${conflict.subject}, ${formatTime12h(conflict.time_start)}–${formatTime12h(conflict.time_end)})`;
    }

    return {
      value: entry.value,
      label,
      sections: secList,
      isHomeroomMatch,
      conflict,
    };
  });

  return list.sort((a, b) => {
    if (a.isHomeroomMatch && !b.isHomeroomMatch) return -1;
    if (!a.isHomeroomMatch && b.isHomeroomMatch) return 1;
    return a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' });
  });
}
