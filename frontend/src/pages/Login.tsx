import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  School,
  ShieldCheck,
  Smartphone,
  User,
  Users,
} from 'lucide-react';

import bhavyaAxisLogo from '@/assets/bhavya-axis-logo-removebg-preview.png';
import InteractiveCompass from '@components/login/InteractiveCompass';
import { useAuth } from '@/contexts/AuthProvider';
import { apiService } from '@services/api';
import type { TwoStepChallenge } from '@services/api';
import type { PortalIntent, SchoolPublicBranding } from '@types';

const DEFAULT_BRANDING: SchoolPublicBranding = {
  school_name: 'School ERP',
  portal_name: 'School ERP',
  tagline: '',
  logo_url: '',
  banner_url: '',
  favicon_url: '',
  background_image_url: '',
  welcome_message: 'Welcome back',
  footer_text: 'Use the account provided by your school',
  primary_color: '#0b1f4d',
  secondary_color: '#163a8a',
  accent_color: '#f5b41f',
  theme: 'auto',
};

/*
 * Who signs in where (the server checks the same rules; a wrong page is refused there):
 *   /login        Staff    mobile number + authenticator code (first time: mobile + password, then QR)
 *                 Student  username + password given by the school
 *                 Parent   username + password given by the school
 *   lock icon     Admin    (on /login) mobile number (or email) + password + authenticator code
 */
type Tab = 'staff' | 'student' | 'parent';

const TABS: { key: Tab; label: string; hint: string; Icon: typeof School; color: string; color2: string }[] = [
  { key: 'staff', label: 'Staff', hint: 'Teachers and office staff: your mobile number and the code from your authenticator app.', Icon: School, color: '#2563eb', color2: '#7c3aed' },
  { key: 'student', label: 'Student', hint: 'Use the username and password your school gave you.', Icon: GraduationCap, color: '#7c3aed', color2: '#db2777' },
  { key: 'parent', label: 'Parent', hint: 'Use the username and password your child’s school gave you.', Icon: Users, color: '#ea580c', color2: '#e11d48' },
];

const ADMIN_COLORS = { color: '#0d9488', color2: '#2563eb' };

const PORTAL_OF_TAB: Record<Tab, PortalIntent> = {
  staff: 'school_erp',
  student: 'student_portal',
  parent: 'parent_portal',
};

/** Supabase gives the QR code as SVG, as "data:img/svg+xml;utf-8,<svg…>" (note: "img", and the
 * SVG not URL-encoded), so browsers cannot show it as it is. Turn any of its forms into a proper URL. */
export function qrImageSource(qr: string): string {
  const text = (qr || '').trim();
  let svg = '';
  if (text.startsWith('<')) {
    svg = text;
  } else {
    const match = /^data:[^,]*svg[^,]*,([\s\S]*)$/i.exec(text);
    if (!match) return text;
    const body = match[1].trim();
    if (/;base64/i.test(text.slice(0, text.indexOf(',')))) {
      try {
        svg = atob(body);
      } catch {
        return text;
      }
    } else {
      svg = body.startsWith('<') ? body : decodeURIComponent(body);
    }
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function errorText(requestError: any, fallback: string): string {
  return String(
    requestError?.conflict?.message ||
      requestError?.response?.data?.detail ||
      requestError?.message ||
      requestError?.error_description ||
      fallback,
  );
}

const CODE_LENGTH = 6;

/** Six boxes for the authenticator code (typing moves on, Backspace moves back, paste fills all). */
function CodeBoxes({ value, onChange, autoFocus }: { value: string; onChange: (next: string) => void; autoFocus?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);
  useEffect(() => {
    if (value === '') refs.current[0]?.focus({ preventScroll: true });
  }, [value]);
  const digits = Array.from({ length: CODE_LENGTH }, (_, index) => value[index] || '');
  const setAt = (index: number, digit: string) => {
    const next = digits.slice();
    next[index] = digit;
    onChange(next.join('').slice(0, CODE_LENGTH));
  };
  return (
    <div className="lp-code" role="group" aria-label="6-digit code">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(element) => {
            refs.current[index] = element;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          value={digit}
          aria-label={`Digit ${index + 1}`}
          onChange={(event) => {
            const cleaned = event.target.value.replace(/\D/g, '').slice(-1);
            setAt(index, cleaned);
            if (cleaned && index < CODE_LENGTH - 1) refs.current[index + 1]?.focus();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && !digit && index > 0) {
              event.preventDefault();
              setAt(index - 1, '');
              refs.current[index - 1]?.focus();
            }
            if (event.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus();
            if (event.key === 'ArrowRight' && index < CODE_LENGTH - 1) refs.current[index + 1]?.focus();
          }}
          onPaste={(event) => {
            event.preventDefault();
            const pasted = (event.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, CODE_LENGTH);
            onChange(pasted);
            refs.current[Math.min(pasted.length, CODE_LENGTH - 1)]?.focus();
          }}
        />
      ))}
    </div>
  );
}

export default function Login() {
  const { signIn, staffSignInWithCode, completeTwoStepSignIn, user, authError, getDefaultRoute } = useAuth();
  const location = useLocation();
  // The lock icon on the page opens the admin sign-in (the server still checks the role).
  const [admin, setAdmin] = useState(false);
  const [tab, setTab] = useState<Tab>('staff');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  // Staff only: the first time (or with a new phone) they set up the app with their password.
  const [staffSetup, setStaffSetup] = useState(false);
  const [challenge, setChallenge] = useState<TwoStepChallenge | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sessionConflict, setSessionConflict] = useState<any | null>(null);
  const [branding, setBranding] = useState<SchoolPublicBranding>(DEFAULT_BRANDING);

  const activeTab = TABS.find((item) => item.key === tab) || TABS[0];
  const colors = admin ? ADMIN_COLORS : activeTab;
  const portalIntent: PortalIntent = admin ? 'platform_admin' : PORTAL_OF_TAB[tab];
  const staffCodeMode = !admin && tab === 'staff' && !staffSetup && !challenge;
  const usesMobile = admin || tab === 'staff';

  const schoolHint = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const explicitSchool = params.get('school')?.trim();
    if (explicitSchool) return explicitSchool;
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    if (host && !['localhost', '127.0.0.1'].includes(host)) {
      return host;
    }
    return undefined;
  }, [location.search]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await apiService.getPublicSchoolBranding(schoolHint ? { school: schoolHint } : {});
        if (active) setBranding({ ...DEFAULT_BRANDING, ...response.data });
      } catch {
        if (active) setBranding(DEFAULT_BRANDING);
      }
    })();
    return () => {
      active = false;
    };
  }, [schoolHint]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = admin ? 'Admin login' : branding.school_name || branding.portal_name || 'Sign in';
    }
    const faviconUrl = branding.favicon_url;
    if (!faviconUrl || typeof document === 'undefined') return;
    let favicon = document.querySelector("link[rel='icon']") as HTMLLinkElement | null;
    if (!favicon) {
      favicon = document.createElement('link');
      favicon.rel = 'icon';
      document.head.appendChild(favicon);
    }
    favicon.href = faviconUrl;
  }, [admin, branding.favicon_url, branding.portal_name, branding.school_name]);

  if (user) return <Navigate to={getDefaultRoute(user)} replace />;

  const resetMessages = () => {
    setError(null);
    setNotice(null);
    setSessionConflict(null);
  };

  const toggleAdmin = () => {
    setAdmin(!admin);
    setTab('staff');
    setIdentifier('');
    setPassword('');
    setCode('');
    setStaffSetup(false);
    setChallenge(null);
    resetMessages();
  };

  const chooseTab = (key: Tab) => {
    setTab(key);
    setIdentifier('');
    setPassword('');
    setCode('');
    setStaffSetup(false);
    resetMessages();
  };

  const handleFailure = (requestError: any, fallback: string) => {
    if (requestError?.code === 'session_limit_exceeded') {
      setSessionConflict(requestError?.conflict || null);
      return;
    }
    setError(errorText(requestError, fallback));
  };

  const idLabel = admin ? 'Mobile number or email' : tab === 'staff' ? 'Mobile number' : 'Username';
  const idPlaceholder = admin ? '98765 43210' : tab === 'staff' ? '98765 43210' : tab === 'student' ? 'Your student username' : 'Your parent username';

  const submitPassword = async () => {
    const name = identifier.trim();
    if (!name || !password) {
      setError(`Please enter your ${idLabel.toLowerCase()} and password.`);
      return;
    }
    setLoading(true);
    resetMessages();
    try {
      const next = await signIn(name, password, { portalIntent, schoolHint });
      if (next) {
        setChallenge(next);
        setCode('');
        setPassword('');
      }
    } catch (requestError: any) {
      handleFailure(requestError, 'Sign-in failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const submitStaffCode = async () => {
    const mobile = identifier.trim();
    if (mobile.replace(/\D/g, '').length < 10) {
      setError('Enter your 10-digit mobile number.');
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code shown in your authenticator app.');
      return;
    }
    setLoading(true);
    resetMessages();
    try {
      await staffSignInWithCode(mobile, code, { schoolHint });
    } catch (requestError: any) {
      setCode('');
      if (requestError?.status === 409) {
        setStaffSetup(true);
        setNotice(errorText(requestError, 'Set up your authenticator app with your password first.'));
        return;
      }
      handleFailure(requestError, 'That mobile number or code is not right.');
    } finally {
      setLoading(false);
    }
  };

  const submitChallengeCode = async () => {
    if (!challenge) return;
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code shown in your authenticator app.');
      return;
    }
    setLoading(true);
    resetMessages();
    try {
      await completeTwoStepSignIn(challenge.ticket, code);
    } catch (requestError: any) {
      const message = errorText(requestError, 'That code is not right.');
      if (message.toLowerCase().includes('expired')) setChallenge(null);
      setCode('');
      handleFailure(requestError, message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (challenge) await submitChallengeCode();
    else if (staffCodeMode) await submitStaffCode();
    else await submitPassword();
  };

  const backToStart = () => {
    setChallenge(null);
    setCode('');
    resetMessages();
  };

  const copySecret = async () => {
    if (!challenge?.setup?.secret) return;
    try {
      await navigator.clipboard.writeText(challenge.setup.secret);
      setNotice('Setup key copied.');
    } catch {
      setNotice('Select the key and copy it by hand.');
    }
  };

  const message = error || (!challenge ? authError : null) || null;
  const setup = challenge?.setup || null;

  const title = challenge
    ? setup
      ? 'Set up your authenticator app'
      : 'Enter your code'
    : admin
      ? 'Admin Secure Login'
      : staffSetup
        ? 'Staff: first-time setup'
        : branding.welcome_message || 'Welcome back';
  const subtitle = challenge
    ? setup
      ? 'Scan the QR code once. From then on you sign in with the code from the app.'
      : 'Open your authenticator app and enter the 6-digit code for this account.'
    : admin
      ? 'Mobile number, password, then the code from your authenticator app.'
      : staffSetup
        ? 'Sign in once with the password your school admin gave you, then scan the QR code.'
        : 'Choose who you are, then sign in.';

  const submitLabel = loading
    ? 'Please wait…'
    : challenge
      ? setup
        ? 'Verify and sign in'
        : 'Verify & Login'
      : staffCodeMode
        ? 'Verify & Login'
        : admin || staffSetup
          ? 'Next'
          : 'Sign in';

  return (
    <div
      className="lp"
      style={{
        ['--lp-primary' as any]: branding.primary_color || DEFAULT_BRANDING.primary_color,
        ['--lp-accent' as any]: branding.accent_color || DEFAULT_BRANDING.accent_color,
        ['--lp-tab' as any]: colors.color,
        ['--lp-tab2' as any]: colors.color2,
      }}
    >
      <div className="lp-blob lp-blob--one" aria-hidden />
      <div className="lp-blob lp-blob--two" aria-hidden />
      <div className="lp-blob lp-blob--three" aria-hidden />
      <div className="lp-shell">
        <section className="lp-form-side">
          <header className="lp-brand">
            {!admin && !challenge ? (
              <button type="button" className="lp-lock" onClick={toggleAdmin} aria-label="Admin sign in" title="Admin sign in">
                <Lock className="lp-lock__icon" aria-hidden />
              </button>
            ) : null}
            <img src={branding.logo_url || bhavyaAxisLogo} alt="" className="lp-brand__logo" />
            <div>
              <p className="lp-brand__name">{branding.school_name || branding.portal_name}</p>
              {admin ? <p className="lp-brand__tagline">Administrators only</p> : branding.tagline ? <p className="lp-brand__tagline">{branding.tagline}</p> : null}
            </div>
          </header>

          {challenge ? (
            <button type="button" className="lp-back" onClick={backToStart} disabled={loading}>
              <ArrowLeft className="lp-back__icon" aria-hidden /> Back
            </button>
          ) : admin ? (
            <button type="button" className="lp-back" onClick={toggleAdmin} disabled={loading}>
              <ArrowLeft className="lp-back__icon" aria-hidden /> Back to sign in
            </button>
          ) : null}

          <h1 className="lp-title">{title}</h1>
          <p className="lp-subtitle">{subtitle}</p>

          {!admin && !challenge ? (
            <>
              <div className="lp-portals lp-portals--three" role="tablist" aria-label="Who is signing in">
                {TABS.map(({ key, label, Icon, color, color2 }) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    style={{ ['--tab' as any]: color, ['--tab2' as any]: color2 }}
                    className={`lp-portal ${tab === key ? 'lp-portal--active' : ''}`}
                    onClick={() => chooseTab(key)}
                  >
                    <span className="lp-portal__bubble">
                      <Icon className="lp-portal__icon" aria-hidden />
                    </span>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <p className="lp-portal-hint">{staffSetup ? 'First time or new phone: mobile number and password, then scan the QR code.' : activeTab.hint}</p>
            </>
          ) : null}

          {(admin || staffSetup) && !challenge ? (
            <ol className="lp-progress" aria-label="Sign-in steps">
              <li className="lp-progress__step lp-progress__step--on">
                <span>1</span>Password
              </li>
              <li className="lp-progress__bar" aria-hidden />
              <li className="lp-progress__step">
                <span>2</span>
                <ShieldCheck className="lp-progress__icon" aria-hidden />
                Authenticator code
              </li>
            </ol>
          ) : null}
          {challenge ? (
            <ol className="lp-progress" aria-label="Sign-in steps">
              <li className="lp-progress__step lp-progress__step--done">
                <span>✓</span>Password
              </li>
              <li className="lp-progress__bar lp-progress__bar--on" aria-hidden />
              <li className="lp-progress__step lp-progress__step--on">
                <span>2</span>
                <ShieldCheck className="lp-progress__icon" aria-hidden />
                Authenticator code
              </li>
            </ol>
          ) : null}

          <form onSubmit={handleSubmit} className="lp-form" noValidate>
            {!challenge ? (
              <>
                <label className="lp-field">
                  <span className="lp-field__label">{idLabel}</span>
                  <span className="lp-input">
                    {usesMobile ? <Smartphone className="lp-input__icon" aria-hidden /> : <User className="lp-input__icon" aria-hidden />}
                    <input
                      type={usesMobile && !admin ? 'tel' : 'text'}
                      inputMode={usesMobile && !admin ? 'numeric' : undefined}
                      value={identifier}
                      autoComplete="username"
                      onChange={(event) => setIdentifier(event.target.value)}
                      placeholder={idPlaceholder}
                    />
                  </span>
                </label>

                {staffCodeMode ? (
                  <div className="lp-field">
                    <span className="lp-field__label">
                      <ShieldCheck className="lp-field__icon" aria-hidden /> Authenticator app code
                    </span>
                    <CodeBoxes value={code} onChange={setCode} />
                  </div>
                ) : (
                  <label className="lp-field">
                    <span className="lp-field__label">Password</span>
                    <span className="lp-input">
                      <Lock className="lp-input__icon" aria-hidden />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        autoComplete="current-password"
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="Your password"
                      />
                      <button
                        type="button"
                        className="lp-input__toggle"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((current) => !current)}
                      >
                        {showPassword ? <EyeOff className="lp-input__icon" /> : <Eye className="lp-input__icon" />}
                      </button>
                    </span>
                  </label>
                )}

                <div className="lp-row">
                  {!admin && tab === 'staff' ? (
                    <button
                      type="button"
                      className="lp-link"
                      onClick={() => {
                        setStaffSetup(!staffSetup);
                        setPassword('');
                        setCode('');
                        resetMessages();
                      }}
                    >
                      {staffSetup ? 'App already set up? Sign in with code' : 'First time or new phone?'}
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    className="lp-link lp-link--muted"
                    onClick={() =>
                      setNotice(
                        staffCodeMode
                          ? 'Lost your phone? Ask your school admin to reset your authenticator, then use “First time or new phone?”.'
                          : admin
                            ? 'Lost your password or phone? Ask another platform admin to reset it.'
                            : 'Ask your school admin to reset your password. They will give you a new one.',
                      )
                    }
                  >
                    {staffCodeMode ? 'Lost phone?' : 'Forgot password?'}
                  </button>
                </div>
              </>
            ) : (
              <>
                {setup ? (
                  <ol className="lp-steps">
                    <li>
                      <Smartphone className="lp-steps__icon" aria-hidden />
                      <span>
                        Install <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> on your phone.
                      </span>
                    </li>
                    <li>
                      <KeyRound className="lp-steps__icon" aria-hidden />
                      <span>In the app, tap + and scan this QR code.</span>
                    </li>
                    <li className="lp-qr">
                      <img src={qrImageSource(setup.qr_code)} alt="QR code for your authenticator app" />
                      <div className="lp-qr__manual">
                        <p>Can’t scan? Enter this key in the app:</p>
                        <code>{setup.secret}</code>
                        <button type="button" className="lp-link" onClick={() => void copySecret()}>
                          <Copy className="lp-link__icon" aria-hidden /> Copy key
                        </button>
                      </div>
                    </li>
                  </ol>
                ) : null}
                <div className="lp-field">
                  <span className="lp-field__label">{setup ? 'Enter the 6-digit code the app shows' : '6-digit code'}</span>
                  <CodeBoxes value={code} onChange={setCode} autoFocus />
                </div>
              </>
            )}

            <div className="lp-messages" aria-live="polite">
              {sessionConflict ? (
                <div className="lp-conflict">
                  <div>
                    <p className="lp-conflict__title">You are signed in on another device.</p>
                    <p className="lp-conflict__detail">
                      {sessionConflict?.current_session?.device_name || 'Another device'} · {sessionConflict?.current_session?.browser || 'Browser'}
                    </p>
                  </div>
                </div>
              ) : message ? (
                <p className="lp-error" role="alert">
                  {message.toLowerCase().includes('session registration')
                    ? 'You are signed in, but the session could not be set up. Please try again.'
                    : message}
                </p>
              ) : notice ? (
                <p className="lp-notice">{notice}</p>
              ) : null}
            </div>

            <button type="submit" disabled={loading} className="lp-submit">
              {loading ? <span className="lp-spinner" aria-hidden /> : null}
              <span>{submitLabel}</span>
              {!loading ? <ArrowRight className="lp-submit__icon" aria-hidden /> : null}
            </button>
          </form>

          <footer className="lp-footer">
            <ShieldCheck className="lp-footer__icon" aria-hidden />
            <span>{admin ? 'Every admin sign-in needs your password and your authenticator app.' : branding.footer_text || DEFAULT_BRANDING.footer_text}</span>
          </footer>
        </section>

        <section className="lp-hero" aria-hidden>
          <div className="lp-hero__glow lp-hero__glow--one" />
          <div className="lp-hero__glow lp-hero__glow--two" />
          <div className="lp-hero__compass">
            <InteractiveCompass activePortal={portalIntent} />
          </div>
          <ul className="lp-hero__points">
            <li>Exam seating &amp; invigilation</li>
            <li>Attendance &amp; timetable</li>
            <li>Students, staff &amp; hostel</li>
          </ul>
        </section>
      </div>

      <style>{`
        .lp {
          --lp-ink: #0f172a;
          --lp-muted: #5b6477;
          --lp-line: #dfe4ee;
          min-height: 100dvh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
          box-sizing: border-box;
          font-family: 'Nunito', 'DM Sans', system-ui, sans-serif;
          position: relative;
          overflow: hidden;
          background: linear-gradient(135deg, #eef2ff 0%, #fdf2f8 45%, #fff7ed 100%);
        }
        .lp-blob {
          position: absolute; border-radius: 50%; filter: blur(70px); opacity: 0.55; pointer-events: none;
          animation: lp-float 18s ease-in-out infinite alternate;
        }
        .lp-blob--one { width: 520px; height: 520px; left: -140px; top: -160px; background: var(--lp-tab); transition: background 0.6s; }
        .lp-blob--two { width: 460px; height: 460px; right: -120px; bottom: -160px; background: var(--lp-tab2); animation-delay: -6s; transition: background 0.6s; }
        .lp-blob--three { width: 300px; height: 300px; left: 45%; top: 55%; background: var(--lp-accent); opacity: 0.35; animation-delay: -12s; }
        @keyframes lp-float { from { transform: translate(0, 0) scale(1); } to { transform: translate(40px, 30px) scale(1.08); } }
        @media (prefers-reduced-motion: reduce) { .lp-blob { animation: none; } }
        .lp *, .lp *::before, .lp *::after { box-sizing: border-box; }

        .lp-shell {
          display: grid;
          grid-template-columns: minmax(360px, 480px) minmax(0, 1fr);
          width: 100%;
          max-width: 1180px;
          min-height: min(720px, calc(100dvh - 40px));
          background: #ffffff;
          border-radius: 28px;
          overflow: hidden;
          position: relative;
          z-index: 1;
          border: 1px solid rgba(255, 255, 255, 0.7);
          box-shadow: 0 30px 80px color-mix(in srgb, var(--lp-tab) 22%, rgba(15, 23, 42, 0.12)), 0 2px 6px rgba(15, 23, 42, 0.06);
        }

        .lp-form-side {
          display: flex;
          flex-direction: column;
          padding: 36px 40px 28px;
          color: var(--lp-ink);
          overflow-y: auto;
        }

        .lp-brand { position: relative; display: flex; align-items: center; gap: 12px; margin-bottom: 28px; padding-right: 44px; }
        .lp-lock {
          position: absolute; right: 0; top: 50%; transform: translateY(-50%);
          display: grid; place-items: center; width: 36px; height: 36px;
          border: 1px solid var(--lp-line); border-radius: 12px; background: #ffffff;
          color: #94a3b8; cursor: pointer; transition: color 0.15s, border-color 0.15s, box-shadow 0.15s;
        }
        .lp-lock:hover, .lp-lock:focus-visible { color: var(--lp-tab); border-color: var(--lp-tab); box-shadow: 0 4px 12px color-mix(in srgb, var(--lp-tab) 20%, transparent); outline: none; }
        .lp-lock__icon { width: 16px; height: 16px; }
        .lp-brand__logo { width: 48px; height: 48px; object-fit: contain; border-radius: 12px; background: #f5f7fb; padding: 4px; }
        .lp-brand__name { margin: 0; font-weight: 800; font-size: 17px; line-height: 1.2; }
        .lp-brand__tagline { margin: 2px 0 0; font-size: 13px; color: var(--lp-muted); }

        .lp-title {
          margin: 0; font-size: 30px; font-weight: 900; letter-spacing: -0.02em;
          background: linear-gradient(90deg, var(--lp-tab), var(--lp-tab2));
          -webkit-background-clip: text; background-clip: text; color: transparent;
          transition: background 0.4s;
        }
        .lp-subtitle { margin: 6px 0 20px; color: var(--lp-muted); font-size: 14.5px; line-height: 1.5; }

        .lp-portals {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 6px;
          padding: 5px;
          border-radius: 16px;
          background: #f1f4f9;
        }
        .lp-portal {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          padding: 10px 4px;
          border: 0;
          border-radius: 12px;
          background: transparent;
          color: var(--lp-muted);
          font: inherit;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.15s, color 0.15s, box-shadow 0.15s;
        }
        .lp-portal:hover { color: var(--tab); }
        .lp-portal__bubble {
          display: grid; place-items: center; width: 36px; height: 36px; border-radius: 12px;
          background: color-mix(in srgb, var(--tab) 12%, #ffffff); color: var(--tab);
          transition: background 0.2s, color 0.2s, transform 0.2s;
        }
        .lp-portal:hover .lp-portal__bubble { transform: translateY(-2px); }
        .lp-portal--active {
          background: #ffffff;
          color: var(--tab);
          box-shadow: 0 6px 18px color-mix(in srgb, var(--tab) 25%, transparent);
        }
        .lp-portal--active .lp-portal__bubble {
          background: linear-gradient(135deg, var(--tab), var(--tab2)); color: #ffffff;
        }
        .lp-portal__icon { width: 19px; height: 19px; }
        .lp-portals--three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .lp-progress {
          list-style: none; margin: -6px 0 16px; padding: 10px 12px;
          display: flex; align-items: center; gap: 8px;
          border-radius: 14px; background: color-mix(in srgb, var(--lp-tab) 7%, #ffffff);
          border: 1px solid color-mix(in srgb, var(--lp-tab) 18%, #ffffff);
          font-size: 13px; font-weight: 700; color: var(--lp-muted);
        }
        .lp-progress__step { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
        .lp-progress__step span {
          display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%;
          background: #e5e9f2; color: var(--lp-muted); font-size: 12px; font-weight: 800;
        }
        .lp-progress__step--on { color: var(--lp-tab); }
        .lp-progress__step--on span, .lp-progress__step--done span {
          background: linear-gradient(135deg, var(--lp-tab), var(--lp-tab2)); color: #ffffff;
        }
        .lp-progress__step--done { color: #16a34a; }
        .lp-progress__icon { width: 15px; height: 15px; }
        .lp-progress__bar { flex: 1; height: 3px; min-width: 18px; border-radius: 3px; background: #e5e9f2; }
        .lp-progress__bar--on { background: linear-gradient(90deg, var(--lp-tab), var(--lp-tab2)); }
        .lp-portal-hint { margin: 10px 2px 18px; font-size: 13px; color: var(--lp-muted); }

        .lp-back {
          align-self: flex-start;
          display: inline-flex; align-items: center; gap: 6px;
          margin: -8px 0 14px; padding: 6px 10px 6px 6px;
          border: 0; border-radius: 10px; background: transparent;
          color: var(--lp-muted); font: inherit; font-weight: 700; cursor: pointer;
        }
        .lp-back:hover { background: #f1f4f9; color: var(--lp-ink); }
        .lp-back__icon { width: 18px; height: 18px; }

        .lp-form { display: flex; flex-direction: column; gap: 14px; }
        .lp-field { display: flex; flex-direction: column; gap: 6px; }
        .lp-field__label { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 700; }
        .lp-input {
          display: flex; align-items: center; gap: 10px;
          height: 50px; padding: 0 14px;
          border: 1.5px solid var(--lp-line); border-radius: 14px; background: #fbfcfe;
          transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
        }
        .lp-input:focus-within {
          border-color: var(--lp-tab);
          background: #ffffff;
          box-shadow: 0 0 0 4px color-mix(in srgb, var(--lp-tab) 16%, transparent);
        }
        .lp-input:focus-within .lp-input__icon { color: var(--lp-tab); }
        .lp-input input {
          flex: 1; min-width: 0; height: 100%;
          border: 0; outline: 0; background: transparent;
          font: inherit; font-size: 15px; color: var(--lp-ink);
        }
        .lp-input__icon { width: 18px; height: 18px; color: #8a93a6; flex: none; }
        .lp-input__toggle { display: flex; border: 0; background: transparent; padding: 4px; cursor: pointer; border-radius: 8px; }
        .lp-field__icon { width: 15px; height: 15px; vertical-align: -2px; color: var(--lp-tab); }
        .lp-code { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
        .lp-code input {
          width: 100%; height: 56px; text-align: center;
          border: 1.5px solid var(--lp-line); border-radius: 14px; background: #fbfcfe;
          font: inherit; font-size: 24px; font-weight: 800; color: var(--lp-ink); outline: 0;
          transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
        }
        .lp-code input:focus {
          border-color: var(--lp-tab); background: #ffffff;
          box-shadow: 0 0 0 4px color-mix(in srgb, var(--lp-tab) 16%, transparent);
        }
        .lp-link--muted { color: var(--lp-muted); }

        .lp-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
        .lp-badge {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 5px 10px; border-radius: 999px;
          background: color-mix(in srgb, var(--lp-accent) 18%, #ffffff);
          color: #6b4a00; font-size: 12.5px; font-weight: 700;
        }
        .lp-badge__icon { width: 15px; height: 15px; }
        .lp-link {
          display: inline-flex; align-items: center; gap: 5px;
          border: 0; background: transparent; padding: 0;
          color: var(--lp-tab); font: inherit; font-size: 13.5px; font-weight: 700; cursor: pointer;
        }
        .lp-link:hover { text-decoration: underline; }
        .lp-link__icon { width: 14px; height: 14px; }

        .lp-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; font-size: 14px; }
        .lp-steps li { display: flex; gap: 10px; align-items: flex-start; }
        .lp-steps__icon { width: 18px; height: 18px; color: var(--lp-tab); flex: none; margin-top: 1px; }
        .lp-qr {
          display: flex; gap: 14px; align-items: center;
          padding: 12px; border: 1.5px dashed var(--lp-line); border-radius: 16px; background: #fbfcfe;
        }
        .lp-qr img { width: 150px; height: 150px; background: #ffffff; border-radius: 10px; padding: 6px; flex: none; }
        .lp-qr__manual { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 13px; color: var(--lp-muted); }
        .lp-qr__manual p { margin: 0; }
        .lp-qr__manual code {
          display: block; padding: 6px 8px; border-radius: 8px; background: #eef2f9;
          color: var(--lp-ink); font-size: 12.5px; word-break: break-all; user-select: all;
        }

        .lp-messages { min-height: 4px; }
        .lp-error, .lp-notice { margin: 0; padding: 10px 12px; border-radius: 12px; font-size: 13.5px; line-height: 1.45; }
        .lp-error { background: #fdecec; color: #a12121; border: 1px solid #f6c9c9; }
        .lp-notice { background: #eaf3ff; color: #1d4f91; border: 1px solid #cfe2fb; }
        .lp-conflict {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          padding: 10px 12px; border-radius: 12px; background: #fff7e6; border: 1px solid #f3dca8;
        }
        .lp-conflict__title { margin: 0; font-weight: 800; font-size: 13.5px; }
        .lp-conflict__detail { margin: 2px 0 0; font-size: 12.5px; color: var(--lp-muted); }
        .lp-conflict__btn {
          border: 0; border-radius: 10px; padding: 8px 12px; cursor: pointer;
          background: var(--lp-primary); color: #ffffff; font: inherit; font-weight: 700; font-size: 13px; white-space: nowrap;
        }

        .lp-submit {
          display: flex; align-items: center; justify-content: center; gap: 8px;
          height: 52px; border: 0; border-radius: 14px; cursor: pointer;
          background: linear-gradient(135deg, var(--lp-tab), var(--lp-tab2));
          background-size: 160% 160%;
          color: #ffffff; font: inherit; font-size: 16px; font-weight: 800;
          box-shadow: 0 12px 26px color-mix(in srgb, var(--lp-tab) 35%, transparent);
          transition: transform 0.12s, box-shadow 0.12s, opacity 0.12s;
        }
        .lp-submit:hover:not(:disabled) { transform: translateY(-1px); background-position: 100% 0; }
        .lp-submit:disabled { opacity: 0.75; cursor: progress; }
        .lp-submit__icon { width: 18px; height: 18px; }
        .lp-spinner {
          width: 18px; height: 18px; border-radius: 50%;
          border: 2.5px solid rgba(255, 255, 255, 0.35); border-top-color: #ffffff;
          animation: lp-spin 0.8s linear infinite;
        }
        @keyframes lp-spin { to { transform: rotate(360deg); } }

        .lp-footer {
          display: flex; align-items: center; gap: 8px;
          margin-top: auto; padding-top: 24px;
          font-size: 12.5px; color: var(--lp-muted);
        }
        .lp-footer__icon { width: 16px; height: 16px; color: #16a34a; flex: none; }

        .lp-hero {
          position: relative;
          display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px;
          padding: 28px;
          overflow: hidden;
          background:
            radial-gradient(circle at 20% 10%, rgba(255, 255, 255, 0.10), transparent 40%),
            radial-gradient(circle at 85% 90%, color-mix(in srgb, var(--lp-tab2) 55%, transparent), transparent 45%),
            linear-gradient(150deg, var(--lp-primary) 0%, color-mix(in srgb, var(--lp-primary) 60%, var(--lp-tab)) 60%, color-mix(in srgb, var(--lp-primary) 70%, #000000) 100%);
          transition: background 0.6s;
          color: #ffffff;
        }
        .lp-hero__glow { position: absolute; border-radius: 50%; filter: blur(30px); pointer-events: none; }
        .lp-hero__glow--one { width: 260px; height: 260px; right: 6%; top: 8%; background: rgba(59, 130, 246, 0.25); }
        .lp-hero__glow--two { width: 220px; height: 220px; left: 8%; bottom: 6%; background: color-mix(in srgb, var(--lp-accent) 30%, transparent); }
        .lp-hero__compass { position: relative; width: 100%; max-width: 560px; display: flex; justify-content: center; }
        .lp-hero__points {
          position: relative; list-style: none; margin: 0; padding: 0;
          display: flex; flex-wrap: wrap; justify-content: center; gap: 8px;
        }
        .lp-hero__points li {
          padding: 7px 14px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.10); border: 1px solid rgba(255, 255, 255, 0.18);
          font-size: 13px; font-weight: 700;
        }

        /* The compass (components/login/InteractiveCompass) */
        .compass-shell {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          width: 100%;
          max-width: 700px;
          gap: 10px;
          height: 100%;
          padding: 4px;
          min-height: 0;
        }

        .compass-stage {
          width: min(100%, 520px, calc(100dvh - 200px));
          max-width: 100%;
          max-height: 100%;
          aspect-ratio: 1;
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .compass-svg {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          filter: drop-shadow(0 8px 24px rgba(15, 23, 42, 0.14));
          overflow: visible;
        }

        .compass-ball-layer {
          position: absolute;
          inset: 0;
          display: none;
        }

        .compass-ball {
          position: absolute;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
          letter-spacing: 0.4px;
          text-transform: uppercase;
          will-change: transform;
          z-index: 5;
          user-select: none;
          -webkit-user-select: none;
          touch-action: none;
          transition: box-shadow 0.3s ease, border-color 0.3s ease;
          box-shadow:
            0 4px 14px rgba(0, 0, 0, 0.35),
            inset 0 -4px 8px rgba(0, 0, 0, 0.2),
            inset 0 2px 4px rgba(255, 255, 255, 0.12);
          border: 2px solid rgba(255, 255, 255, 0.1);
        }

        .compass-ball::before {
          content: '';
          position: absolute;
          top: 14%;
          left: 18%;
          width: 28%;
          height: 18%;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.15);
          pointer-events: none;
        }

        .compass-ball-label {
          pointer-events: none;
          text-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
          font-size: 10px;
        }

        .compass-ball[data-active="true"] {
          box-shadow:
            0 4px 14px rgba(0, 0, 0, 0.35),
            inset 0 -4px 8px rgba(0, 0, 0, 0.2),
            inset 0 2px 4px rgba(255, 255, 255, 0.12),
            0 0 0 4px var(--ball-glow, rgba(59, 130, 246, 0.4)),
            0 0 24px var(--ball-glow, rgba(59, 130, 246, 0.15)) !important;
          border-color: var(--ball-glow, rgba(59, 130, 246, 0.5)) !important;
        }

        .compass-ball[data-kind="logo"] {
          background: rgba(255, 255, 255, 0.92);
          box-shadow:
            0 6px 28px rgba(0, 0, 0, 0.35),
            inset 0 -4px 12px rgba(0, 0, 0, 0.12),
            inset 0 3px 8px rgba(255, 255, 255, 0.35);
          border: 3px solid rgba(249, 115, 22, 0.2);
          transition: border-color 0.3s ease, box-shadow 0.3s ease;
        }

        .compass-ball[data-kind="logo"]::before {
          content: '';
          position: absolute;
          inset: 0;
          border-radius: 50%;
          background: radial-gradient(circle at 35% 30%, rgba(255, 255, 255, 0.2), transparent 60%);
          pointer-events: none;
        }

        .compass-ball[data-kind="logo"]::after {
          content: '';
          position: absolute;
          top: 14%;
          left: 18%;
          width: 28%;
          height: 18%;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.25);
          pointer-events: none;
        }

        .compass-ball-logo-img {
          width: 70%;
          height: 70%;
          object-fit: contain;
          border-radius: 50%;
          pointer-events: none;
          z-index: 1;
        }

        .compass-ball[data-kind="logo"][data-active="true"] {
          border-color: rgba(249, 115, 22, 0.5) !important;
          box-shadow:
            0 6px 28px rgba(0, 0, 0, 0.35),
            inset 0 -4px 12px rgba(0, 0, 0, 0.12),
            inset 0 3px 8px rgba(255, 255, 255, 0.35),
            0 0 0 4px rgba(249, 115, 22, 0.3),
            0 0 24px rgba(249, 115, 22, 0.12) !important;
        }


        @media (max-width: 960px) {
          .lp { padding: 0; align-items: stretch; }
          .lp-shell { grid-template-columns: 1fr; border-radius: 0; min-height: 100dvh; box-shadow: none; }
          .lp-hero { display: none; }
          .lp-form-side { padding: 28px 22px 22px; max-width: 520px; width: 100%; margin: 0 auto; }
        }
        @media (max-width: 420px) {
          .lp-portal { font-size: 12px; padding: 9px 2px; }
          .lp-qr { flex-direction: column; align-items: flex-start; }
        }
      `}</style>
    </div>
  );
}
