/**
 * Minimal structured, secret-safe database error logger for TF-RC1 teacher filtering.
 * Keeps student-mis AuthContext Supabase client initialization unchanged.
 */
export function logDbError(context, error) {
  if (!error) return;
  const payload = {
    code: error.code ?? null,
    status: error.status ?? null,
    message: error.message ?? String(error),
    details: error.details ?? null,
    hint: error.hint ?? null,
  };
  console.error(`[ABSAS-SIMS DB] ${context}:`, payload);
}
