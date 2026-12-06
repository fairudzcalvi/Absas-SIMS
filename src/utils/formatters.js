/**
 * Cleans section names that redundantly prefix the grade level.
 * e.g. "Grade 6 - St. Raphael" with gradeLevel 6 -> "St. Raphael"
 *      "Grade 6 St. Raphael" with gradeLevel 6 -> "St. Raphael"
 *      "Gr. 6 - Diamond" with gradeLevel 6 -> "Diamond"
 */
export function cleanSectionName(sectionName, gradeLevel) {
  if (!sectionName) return '';
  let cleaned = String(sectionName).trim();
  const gradeStr = gradeLevel ? String(gradeLevel).trim() : '\\d+';
  cleaned = cleaned.replace(new RegExp(`^Grade\\s*${gradeStr}\\s*[-–—:]*\\s*`, 'i'), '');
  cleaned = cleaned.replace(new RegExp(`^Gr\\.?\\s*${gradeStr}\\s*[-–—:]*\\s*`, 'i'), '');
  return cleaned.trim() || sectionName;
}

/**
 * Formats Grade and Section cleanly without repeating the grade.
 * e.g. (6, "Grade 6 - St. Raphael") -> "Grade 6 - St. Raphael"
 *      (6, "St. Raphael") -> "Grade 6 - St. Raphael"
 *      (6, null) -> "Grade 6"
 */
export function formatGradeSection(gradeLevel, sectionName) {
  if (!gradeLevel && !sectionName) return '—';
  if (!gradeLevel) return sectionName;
  const cleanSec = cleanSectionName(sectionName, gradeLevel);
  if (!cleanSec) return `Grade ${gradeLevel}`;
  return `Grade ${gradeLevel} - ${cleanSec}`;
}

/**
 * Extracts the 4-digit start year from a School Year object or label (e.g. "2032-2033" -> 2032).
 * Falls back to start_date year or the current calendar year when unavailable.
 */
export function getSchoolYearStartYear(schoolYear, fallback = new Date().getFullYear()) {
  if (typeof schoolYear === 'number' && Number.isFinite(schoolYear)) {
    return schoolYear;
  }
  const label = typeof schoolYear === 'string'
    ? schoolYear
    : (schoolYear?.year_label ?? '');
  const labelMatch = String(label).trim().match(/^(\d{4})/);
  if (labelMatch) return Number(labelMatch[1]);

  const startDate = typeof schoolYear === 'object' ? (schoolYear?.start_date ?? '') : '';
  const dateMatch = String(startDate).trim().match(/^(\d{4})/);
  if (dateMatch) return Number(dateMatch[1]);

  return fallback;
}