import { useState } from 'react';
import { normalizeEmail } from '../utils/email';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { logDbError } from '../lib/supabaseClient';
import { ROLE_HOME, PORTAL_ROLES } from '../lib/roles';
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from '../lib/passwordPolicy';
import schoolLogo from '../assets/logo.png';

const CRIMSON = '#8B0000';

export default function LoginPage() {
  const { session, supabase, role, dbError, isPasswordRecovery, clearPasswordRecovery, logout } = useAuth();
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [forgotMode, setForgotMode]     = useState(false);
  const [resetInput, setResetInput]     = useState('');
  const [resetSending, setResetSending] = useState(false);
  const [resetStatus, setResetStatus]   = useState({ type: '', text: '' });
  const [newPassword, setNewPassword]                 = useState('');
  const [confirmPassword, setConfirmPassword]         = useState('');
  const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);
  const [recoverySaving, setRecoverySaving]           = useState(false);
  const [recoveryStatus, setRecoveryStatus]           = useState({ type: '', text: '' });

  async function handleCompletePasswordReset(e) {
    e.preventDefault();
    setRecoveryStatus({ type: '', text: '' });
    if (!newPassword || newPassword.trim().length < MIN_PASSWORD_LENGTH || newPassword !== newPassword.trim()) {
      setRecoveryStatus({ type: 'error', text: PASSWORD_LENGTH_ERROR });
      return;
    }
    if (newPassword !== confirmPassword) {
      setRecoveryStatus({ type: 'error', text: 'Passwords do not match.' });
      return;
    }

    setRecoverySaving(true);
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updErr) throw updErr;
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/login');
      }
      setNewPassword('');
      setConfirmPassword('');
      setRecoveryStatus({
        type: 'success',
        text: 'Your portal password has been updated. You can now continue to your portal or sign in with your new password.',
      });
    } catch (err) {
      setRecoveryStatus({
        type: 'error',
        text: err.message || 'Unable to update password. Please request a fresh reset link.',
      });
    } finally {
      setRecoverySaving(false);
    }
  }

  function exitRecoveryMode(shouldLogout = false) {
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/login');
    }
    setNewPassword('');
    setConfirmPassword('');
    setRecoveryStatus({ type: '', text: '' });
    clearPasswordRecovery();
    if (shouldLogout) logout();
  }

  // Still resolving session on page load
  if (session === undefined) {
    return <div style={styles.loadScreen}>Loading...</div>;
  }

  // Password recovery link opened: allow user to set a new password before entering portal
  if (session && isPasswordRecovery) {
    const resetDone = recoveryStatus.type === 'success';
    return (
      <div style={styles.wrapper}>
        <div style={styles.card} className="login-card-responsive">
          <div style={styles.logoWrap}>
            <img src={schoolLogo} alt="ABSAS Logo" style={styles.logo} />
          </div>
          <h1 style={styles.title}>A.B. Simpson Alliance School</h1>
          <p style={styles.subtitle}>Set New Portal Password</p>

          {resetDone ? (
            <div style={styles.form}>
              <p style={{
                color: '#166534',
                backgroundColor: '#f0fdf4',
                border: '1px solid #bbf7d0',
                borderRadius: '6px',
                padding: '12px',
                fontSize: '13px',
                margin: 0,
                lineHeight: '1.5',
              }}>
                {recoveryStatus.text}
              </p>
              <button
                type="button"
                style={styles.loginBtn}
                onClick={() => exitRecoveryMode(false)}
              >
                Continue to Portal
              </button>
              <button
                type="button"
                style={styles.forgotBtn}
                onClick={() => exitRecoveryMode(true)}
              >
                Back to Login
              </button>
            </div>
          ) : (
            <form onSubmit={handleCompletePasswordReset} style={styles.form}>
              <div style={{ fontSize: '13px', color: '#555', lineHeight: '1.5' }}>
                Enter a new password for <strong>{session.user?.email}</strong> (minimum {MIN_PASSWORD_LENGTH} characters).
              </div>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>New Password</label>
                <div style={styles.passwordWrapper}>
                  <input
                    type={showRecoveryPassword ? 'text' : 'password'}
                    placeholder={`Enter new password (min ${MIN_PASSWORD_LENGTH} chars)`}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    style={styles.passwordInput}
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRecoveryPassword(prev => !prev)}
                    style={styles.eyeBtn}
                    aria-label={showRecoveryPassword ? 'Hide password' : 'Show password'}
                    title={showRecoveryPassword ? 'Hide password' : 'Show password'}
                  >
                    {showRecoveryPassword ? <IcoEyeOff /> : <IcoEye />}
                  </button>
                </div>
              </div>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>Confirm New Password</label>
                <input
                  type={showRecoveryPassword ? 'text' : 'password'}
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  style={styles.input}
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                />
              </div>

              {recoveryStatus.text && <p style={styles.error}>{recoveryStatus.text}</p>}

              <button
                type="submit"
                style={{ ...styles.loginBtn, opacity: recoverySaving ? 0.7 : 1 }}
                disabled={recoverySaving}
              >
                {recoverySaving ? 'Updating Password...' : 'Save New Password'}
              </button>

              <button
                type="button"
                style={styles.forgotBtn}
                onClick={() => exitRecoveryMode(true)}
              >
                Cancel and Back to Login
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // Logged in + role known → go to correct portal
  if (session && role && ROLE_HOME[role]) {
    return <Navigate to={ROLE_HOME[role]} replace />;
  }

  // Logged in but the account is archived or deactivated
  if (session && role === PORTAL_ROLES.INACTIVE) {
    return (
      <div style={styles.loadScreen}>
        <div style={{ textAlign: 'center', maxWidth: '420px', padding: '0 16px' }}>
          <p style={{ fontWeight: 700, fontSize: '18px' }}>Account Archived or Deactivated</p>
          <p style={{ fontSize: '13px', opacity: 0.9, marginTop: '8px' }}>
            Your student or faculty record is currently archived or inactive. Contact the Registrar or School Administrator for assistance.
          </p>
          <button
            type="button"
            onClick={() => { setLoading(false); logout(); }}
            style={{ marginTop: '16px', padding: '10px 20px', borderRadius: '8px', border: 'none', backgroundColor: '#fff', color: CRIMSON, fontWeight: 600, cursor: 'pointer' }}
          >
            Back to Login
          </button>
        </div>
      </div>
    );
  }

  // Logged in but the account isn't recognized in admins/faculty/students
  if (session && role === PORTAL_ROLES.UNKNOWN) {
    return (
      <div style={styles.loadScreen}>
        <div style={{ textAlign: 'center', maxWidth: '460px', padding: '0 16px' }}>
          <p>{dbError ? 'Could not verify your portal account due to a database error.' : "This account isn't linked to any admin, faculty, or student record."}</p>
          <p style={{ fontSize: '13px', opacity: 0.85, marginTop: '8px' }}>
            {dbError || 'Contact your administrator, or make sure your login email matches the email on file.'}
          </p>
          <button
            type="button"
            onClick={() => { setLoading(false); logout(); }}
            style={{ marginTop: '16px', padding: '10px 20px', borderRadius: '8px', border: 'none', backgroundColor: '#fff', color: CRIMSON, fontWeight: 600, cursor: 'pointer' }}
          >
            Back to Login
          </button>
        </div>
      </div>
    );
  }

  // Logged in but role still resolving
  if (session && !role) {
    return <div style={styles.loadScreen}>Redirecting...</div>;
  }

  async function resolveUsernameEmail(usernameInput) {
    const { data: rpcEmail, error: rpcErr } = await supabase.rpc('resolve_login_email', {
      p_identifier: usernameInput,
    });

    if (!rpcErr) {
      return { email: rpcEmail ? normalizeEmail(rpcEmail) : '', failed: false };
    }

    if (rpcErr.code === 'PGRST202' || /could not find the function/i.test(rpcErr.message || '')) {
      // Fallback only if resolve_login_email RPC has not yet been deployed to Supabase
      const [adminRes, facultyRes, studentRes] = await Promise.all([
        supabase.from('admins').select('email').eq('username', usernameInput).limit(1).maybeSingle(),
        supabase.from('faculty').select('email').eq('username', usernameInput).limit(1).maybeSingle(),
        supabase.from('students').select('email').eq('username', usernameInput).limit(1).maybeSingle(),
      ]);
      if (adminRes.error) logDbError('LoginPage.resolveUsernameEmail(admins)', adminRes.error);
      if (facultyRes.error) logDbError('LoginPage.resolveUsernameEmail(faculty)', facultyRes.error);
      if (studentRes.error) logDbError('LoginPage.resolveUsernameEmail(students)', studentRes.error);
      const found = adminRes.data?.email || facultyRes.data?.email || studentRes.data?.email;
      return { email: found ? normalizeEmail(found) : '', failed: false };
    }

    logDbError('LoginPage.resolveUsernameEmail(rpc)', rpcErr);
    return { email: '', failed: true };
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    setLoading(true);

    const input = email.trim();
    let loginEmail = input.includes('@') ? normalizeEmail(input) : input;

    // If the input doesn't look like an email, treat it as a username
    if (!input.includes('@')) {
      const { email: resolved, failed } = await resolveUsernameEmail(input);
      if (failed) {
        setError('Unable to verify username right now. Please sign in with your email address.');
        setLoading(false);
        return;
      }
      if (!resolved) {
        setError('No account found with that username.');
        setLoading(false);
        return;
      }
      loginEmail = resolved;
    }

    if (!loginEmail) {
      setError('This account does not have a registered email address on file. Contact the Registrar or Administrator.');
      setLoading(false);
      return;
    }

    const { error: err } = await supabase.auth.signInWithPassword({ email: loginEmail, password });
    if (err) {
      setError(err.message);
      setLoading(false);
    }
    // On success: onAuthStateChange fires -> resolveRole runs -> role is set -> Navigate above triggers
  }

  async function handleForgotPassword(e) {
    e.preventDefault();
    setResetStatus({ type: '', text: '' });
    const input = resetInput.trim();
    if (!input) {
      setResetStatus({ type: 'error', text: 'Please enter your email address or username.' });
      return;
    }

    setResetSending(true);
    try {
      let targetEmail = input.includes('@') ? normalizeEmail(input) : '';
      if (!targetEmail) {
        const { email: resolved, failed } = await resolveUsernameEmail(input);
        if (failed) {
          setResetStatus({ type: 'error', text: 'Unable to look up that username right now. Please enter your registered email address.' });
          setResetSending(false);
          return;
        }
        if (!resolved) {
          setResetStatus({ type: 'error', text: 'No account found with that username. Please enter your registered email or contact the Registrar.' });
          setResetSending(false);
          return;
        }
        targetEmail = resolved;
      }

      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: `${window.location.origin}/login`,
      });
      if (resetErr) throw resetErr;

      setResetStatus({
        type: 'success',
        text: `Password reset instructions sent to ${targetEmail}. If you do not have access to this email, contact the School Administrator or Registrar to reset your portal credentials.`,
      });
    } catch (err) {
      setResetStatus({
        type: 'error',
        text: err.message || 'Unable to send reset link. Contact the School Administrator for assistance.',
      });
    } finally {
      setResetSending(false);
    }
  }

  return (
    <div style={styles.wrapper}>
      <div style={styles.card} className="login-card-responsive">

        {/* Logo */}
        <div style={styles.logoWrap}>
          <img src={schoolLogo} alt="ABSAS Logo" style={styles.logo} />
        </div>

        {/* Title */}
        <h1 style={styles.title}>A.B. Simpson Alliance School</h1>
        <p style={styles.subtitle}>{forgotMode ? 'Reset Portal Password' : ''}</p>

        {forgotMode ? (
          <form onSubmit={handleForgotPassword} style={styles.form}>
            <div style={{ fontSize: '13px', color: '#555', lineHeight: '1.5' }}>
              Enter your registered email address or username to receive a password reset link, or ask the School Administrator to update your login.
            </div>
            <div style={styles.fieldGroup}>
              <label style={styles.label}>Email Address or Username</label>
              <input
                type="text"
                placeholder="Enter your email or username"
                value={resetInput}
                onChange={e => setResetInput(e.target.value)}
                style={styles.input}
                required
              />
            </div>

            {resetStatus.text && (
              <p style={{
                color: resetStatus.type === 'success' ? '#166534' : '#c0392b',
                backgroundColor: resetStatus.type === 'success' ? '#f0fdf4' : '#fef2f2',
                border: `1px solid ${resetStatus.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
                borderRadius: '6px',
                padding: '10px 12px',
                fontSize: '13px',
                margin: 0,
              }}>
                {resetStatus.text}
              </p>
            )}

            <button
              type="submit"
              style={{ ...styles.loginBtn, opacity: resetSending ? 0.7 : 1 }}
              disabled={resetSending}
            >
              {resetSending ? 'Sending Reset Link...' : 'Send Password Reset Link'}
            </button>

            <button
              style={styles.forgotBtn}
              type="button"
              onClick={() => { setForgotMode(false); setResetStatus({ type: '', text: '' }); }}
            >
              Back to Login
            </button>
          </form>
        ) : (
          <>
            {/* Form */}
            <form onSubmit={handleLogin} style={styles.form}>
              <div style={styles.fieldGroup}>
                <label style={styles.label}>Username / Email</label>
                <input
                  type="text"
                  placeholder="Enter your username or email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  style={styles.input}
                  required
                  autoComplete="username"
                />
              </div>

              <div style={styles.fieldGroup}>
                <label style={styles.label}>Password</label>
                <div style={styles.passwordWrapper}>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter your password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    style={styles.passwordInput}
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    style={styles.eyeBtn}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <IcoEyeOff /> : <IcoEye />}
                  </button>
                </div>
              </div>

              {error && <p style={styles.error}>{error}</p>}

              <button
                type="submit"
                style={{ ...styles.loginBtn, opacity: loading ? 0.7 : 1 }}
                disabled={loading}
              >
                {loading ? 'Logging in...' : 'Login'}
              </button>
            </form>

            <button
              style={styles.forgotBtn}
              type="button"
              onClick={() => { setForgotMode(true); setResetInput(email); setResetStatus({ type: '', text: '' }); }}
            >
              Forgot Password?
            </button>
          </>
        )}
      </div>

    </div>
  );
}

function IcoEye({ size = 18 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IcoEyeOff({ size = 18 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

const styles = {
  loadScreen: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    height: '100vh', backgroundColor: CRIMSON, color: '#fff', fontSize: '16px', padding: '24px', textAlign: 'center',
  },
  wrapper: {
    minHeight: '100vh',
    backgroundColor: CRIMSON,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
    position: 'relative',
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: '12px',
    padding: '40px 48px',
    width: '100%',
    maxWidth: '480px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    boxShadow: '0 8px 32px rgba(0,0,0,0.25)',
  },
  logoWrap: {
    width: '120px',
    height: '120px',
    borderRadius: '50%',
    border: `2px solid ${CRIMSON}`,
    overflow: 'hidden',
    marginBottom: '20px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  logo: {
    width: '100%',
    height: '100%',
    objectFit: 'contain',
  },
  title: {
    fontSize: '22px',
    fontWeight: '700',
    color: CRIMSON,
    textAlign: 'center',
    marginBottom: '6px',
    lineHeight: '1.3',
  },
  subtitle: {
    fontSize: '13px',
    color: '#555',
    textAlign: 'center',
    marginBottom: '28px',
  },
  form: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: '18px',
  },
  fieldGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  label: {
    fontSize: '14px',
    fontWeight: '500',
    color: '#333',
  },
  input: {
    width: '100%',
    padding: '12px 14px',
    border: '1px solid #ddd',
    borderRadius: '8px',
    fontSize: '14px',
    color: '#333',
    outline: 'none',
    boxSizing: 'border-box',
  },
  passwordWrapper: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    width: '100%',
  },
  passwordInput: {
    width: '100%',
    padding: '12px 42px 12px 14px',
    border: '1px solid #ddd',
    borderRadius: '8px',
    fontSize: '14px',
    color: '#333',
    outline: 'none',
    boxSizing: 'border-box',
  },
  eyeBtn: {
    position: 'absolute',
    right: '12px',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    padding: '4px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#777',
  },
  error: {
    color: '#c0392b',
    fontSize: '13px',
    textAlign: 'center',
    margin: '-8px 0',
  },
  loginBtn: {
    width: '100%',
    padding: '14px',
    backgroundColor: CRIMSON,
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    fontSize: '15px',
    fontWeight: '600',
    cursor: 'pointer',
    marginTop: '4px',
  },
  forgotBtn: {
    marginTop: '16px',
    background: 'none',
    border: 'none',
    color: CRIMSON,
    fontSize: '13px',
    cursor: 'pointer',
  },
  hint: {
    position: 'fixed',
    bottom: '16px',
    right: '16px',
    backgroundColor: '#fff',
    border: '1px solid #ddd',
    borderRadius: '8px',
    padding: '10px 14px',
    fontSize: '12px',
    color: '#333',
    lineHeight: '1.6',
    boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
  },
};