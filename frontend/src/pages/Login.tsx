import { Eye, EyeOff, LogIn, ScanFace, ScanLine, ShieldCheck, BarChart3, GraduationCap } from "lucide-react";
import { FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Alert } from "../components/Feedback";
import { api, errorText } from "../lib/api";
import { homeFor, useAuth } from "../lib/auth";

const FEATURES = [
  { icon: ScanLine, text: "Signed QR codes that expire and cannot be forged" },
  { icon: ScanFace, text: "Face verification with a server-side retry limit" },
  { icon: ShieldCheck, text: "Consent first, with encrypted face templates only" },
  { icon: BarChart3, text: "Live attendance, reports and a full audit trail" },
];

function Brand() {
  return (
    <div className="row" style={{ gap: 12 }}>
      <div className="sa-seal" aria-hidden="true"><GraduationCap size={22} /></div>
      <div>
        <div className="sa-brand-title">Smart Attendance System</div>
        <div className="sa-brand-sub" style={{ color: "inherit", opacity: 0.8 }}>Northwest University Kano</div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.must_change_password ? "/change-password" : homeFor(user.role)} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await login(loginName.trim(), password);
      navigate(me.must_change_password ? "/change-password" : homeFor(me.role), { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sa-auth">
      <section className="sa-auth-hero" aria-label="About Smart Attendance">
        <Brand />
        <div className="stack" style={{ gap: 18 }}>
          <div className="sa-eyebrow">Attendance you can trust</div>
          <h1>Every seat accounted for, with care.</h1>
          <p style={{ opacity: 0.86, maxWidth: "46ch" }}>
            A signed QR code confirms who is in the room. Face verification confirms it is really them. Every decision is recorded.
          </p>
        </div>
        <div className="stack" style={{ gap: 14 }}>
          {FEATURES.map(({ icon: Icon, text }) => (
            <div key={text} className="sa-feature">
              <span className="sa-feature-icon" aria-hidden="true"><Icon size={18} /></span>
              <span>{text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="sa-auth-panel">
        <div className="sa-card sa-auth-card">
          <div className="sa-eyebrow">Welcome back</div>
          <h1>Sign in</h1>
          <p className="muted">Use your registration number, or your administrator username.</p>
          <form onSubmit={submit} noValidate>
            <div className="sa-field">
              <label htmlFor="login-name">Registration number or username</label>
              <input id="login-name" className="sa-input" autoComplete="username" autoCapitalize="characters"
                spellCheck={false} placeholder="e.g. UG22CSC1043" required value={loginName}
                onChange={(e) => setLoginName(e.target.value)} />
            </div>
            <div className="sa-field">
              <label htmlFor="login-password">Password</label>
              <div className="sa-input-wrap">
                <input id="login-password" className="sa-input" type={showPassword ? "text" : "password"}
                  autoComplete="current-password" required value={password}
                  onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="sa-icon-btn" style={{ width: 34, height: 34 }}
                  aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((s) => !s)}>
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
            </div>
            {error && <Alert tone="bad">{error}</Alert>}
            <button type="submit" className="sa-btn primary block" disabled={busy}>
              {busy ? <><span className="sa-spinner" aria-hidden="true" /> Signing in…</> : <><LogIn size={18} aria-hidden="true" /> Sign in</>}
            </button>
          </form>
          <p className="sa-auth-note">Your session ends after 30 minutes without activity.</p>
        </div>
      </section>
    </div>
  );
}

export function ChangePasswordPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!user) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next.length < 12) return setError("The new password must be at least 12 characters.");
    if (next !== confirm) return setError("The new passwords do not match.");
    setBusy(true);
    setError(null);
    try {
      await api("/auth/change-password", { method: "POST", json: { current_password: current, new_password: next } });
      setUser({ ...user!, must_change_password: false });
      navigate(homeFor(user!.role), { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sa-auth-panel" style={{ minHeight: "60vh" }}>
      <div className="sa-card sa-auth-card">
        <div className="sa-eyebrow">Security</div>
        <h1>Change your password</h1>
        <p className="muted">Your account uses a temporary password. Choose a new one to continue.</p>
        <form onSubmit={submit} noValidate>
          <div className="sa-field">
            <label htmlFor="cp-current">Current password</label>
            <input id="cp-current" type="password" className="sa-input" autoComplete="current-password" required
              value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div className="sa-field">
            <label htmlFor="cp-new">New password (12 or more characters)</label>
            <input id="cp-new" type="password" className="sa-input" autoComplete="new-password" required minLength={12}
              value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div className="sa-field">
            <label htmlFor="cp-confirm">Confirm new password</label>
            <input id="cp-confirm" type="password" className="sa-input" autoComplete="new-password" required
              value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          {error && <Alert tone="bad">{error}</Alert>}
          <button type="submit" className="sa-btn primary block" disabled={busy}>
            {busy ? "Saving…" : "Save new password"}
          </button>
        </form>
      </div>
    </div>
  );
}
