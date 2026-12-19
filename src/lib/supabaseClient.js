import { createClient } from '@supabase/supabase-js';

const runtimeEnv = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
const SUPABASE_URL = (runtimeEnv.VITE_SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = (
  runtimeEnv.VITE_SUPABASE_ANON_KEY ||
  runtimeEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ''
).trim();

const missingEnvVars = [];
if (!SUPABASE_URL) missingEnvVars.push('VITE_SUPABASE_URL');
if (!SUPABASE_ANON_KEY) missingEnvVars.push('VITE_SUPABASE_ANON_KEY');

export const isSupabaseConfigured = missingEnvVars.length === 0;

export const supabaseConfigError = isSupabaseConfigured
  ? ''
  : `Missing required Supabase environment variable(s): ${missingEnvVars.join(', ')}. ` +
    'Copy .env.example to .env for local development, or configure these build-time environment variables before running npm run build / wrangler deploy.';

if (!isSupabaseConfigured && typeof window !== 'undefined' && typeof console !== 'undefined') {
  console.error(`[ABSAS-SIMS DB Config] ${supabaseConfigError}`);
}

/**
 * Single centralized browser Supabase client shared across Admin, Teacher, and Student portals.
 * Uses the publishable/anon key only (never service_role).
 */
export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

/**
 * Returns an ephemeral, non-persisting Supabase client pointing at the same shared project.
 * Used when an Admin provisions a Teacher/Student auth account without replacing the Admin session.
 */
export function createEphemeralSupabaseClient() {
  if (!isSupabaseConfigured) {
    throw new Error(supabaseConfigError);
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Structured, secret-safe database error logger so Supabase failures are never silent.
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
