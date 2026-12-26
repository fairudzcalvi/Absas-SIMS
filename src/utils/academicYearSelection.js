/**
 * Pure school-year selection logic used by AuthContext (and unit-tested offline).
 *
 * Distinguishes:
 *  - no school-year rows at all            -> activeYear null, selected null
 *  - rows exist but NONE is active          -> hasActiveSchoolYear false; the fallback year is
 *                                              returned for display/compat ONLY and is never
 *                                              reported as the active (writable) year
 *  - explicitly selected historical year    -> retained while it still exists
 *  - previously active year became inactive -> selection retained, now read-only
 */
export function resolveAcademicYearSelection({
  yearsList = [],
  prevSelected = null,
  prevActiveId = null,
} = {}) {
  const list = Array.isArray(yearsList) ? yearsList.filter(Boolean) : [];
  const trueActiveYear = list.find(y => Boolean(y.is_active)) || null;
  const hasActiveSchoolYear = Boolean(trueActiveYear);
  // Compatibility fallback (existing Admin/Student pages read `activeSchoolYear`).
  const fallbackYear = trueActiveYear || list[0] || null;

  let selected;
  if (!prevSelected) {
    selected = fallbackYear;
  } else {
    const stillExists =
      list.find(y => prevSelected.id !== undefined && String(y.id) === String(prevSelected.id)) || null;
    if (!stillExists) {
      selected = fallbackYear;
    } else if (
      prevActiveId &&
      String(prevSelected.id) === String(prevActiveId) &&
      trueActiveYear &&
      String(trueActiveYear.id) !== String(prevSelected.id)
    ) {
      selected = trueActiveYear;
    } else {
      selected = stillExists;
    }
  }

  return {
    activeYear: fallbackYear,
    trueActiveYear,
    hasActiveSchoolYear,
    selected,
    state: list.length === 0 ? 'no_years' : hasActiveSchoolYear ? 'has_active' : 'no_active_year',
  };
}
