import { Check, KeyRound, Moon, Sun, UserRound } from "lucide-react";
import { FormEvent, useState } from "react";
import { Alert } from "../components/Feedback";
import { Card, CardHead, PageHead } from "../components/Ui";
import { useToast } from "../components/Toast";
import { api, errorText } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ROLE_LABEL } from "../lib/format";
import { applyTheme, currentTheme, type ResolvedTheme } from "../lib/theme";

export function SettingsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [theme, setTheme] = useState<ResolvedTheme>(currentTheme);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function choose(value: ResolvedTheme) {
    applyTheme(value);
    setTheme(value);
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (next.length < 12) return setError("The new password must be at least 12 characters.");
    if (next !== confirm) return setError("The new passwords do not match.");
    setBusy(true);
    setError(null);
    try {
      await api("/auth/change-password", { method: "POST", json: { current_password: current, new_password: next } });
      setCurrent(""); setNext(""); setConfirm("");
      toast.push("Your password has been changed.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHead eyebrow="Preferences" title="Settings" subtitle="Appearance and your account." />
      <div className="sa-grid-2">
        <Card labelledBy="appearance-heading">
          <CardHead id="appearance-heading" title="Appearance" sub="Dark burgundy and gold, or cream and champagne." />
          <div className="sa-card-body">
            <div className="sa-grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }} role="radiogroup" aria-label="Theme">
              {([
                { value: "dark" as const, label: "Dark", icon: Moon, swatch: "linear-gradient(135deg,#4a1726,#240a12)", fg: "#e3b85a" },
                { value: "light" as const, label: "Light", icon: Sun, swatch: "linear-gradient(135deg,#fbf3e2,#e8d2a8)", fg: "#8a6a1f" },
              ]).map((opt) => {
                const selected = theme === opt.value;
                return (
                  <button key={opt.value} type="button" role="radio" aria-checked={selected} className="sa-mode"
                    style={{ flexDirection: "column", alignItems: "stretch", gap: 12 }} onClick={() => choose(opt.value)}>
                    <span style={{ height: 80, borderRadius: 12, background: opt.swatch, border: "1px solid var(--border)", display: "grid", placeItems: "center", color: opt.fg }}>
                      <opt.icon size={26} aria-hidden="true" />
                    </span>
                    <span className="row between"><strong>{opt.label}</strong>{selected && <Check size={16} aria-label="Selected" />}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        <Card labelledBy="account-heading">
          <CardHead id="account-heading" title="Your account" icon={<UserRound size={18} />} />
          <div className="sa-card-body stack">
            <dl className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 18px", margin: 0 }}>
              <dt className="muted">Name</dt><dd style={{ margin: 0 }}>{user?.full_name}</dd>
              <dt className="muted">{user?.role === "student" ? "Registration number" : "Username"}</dt><dd style={{ margin: 0 }}>{user?.login_name}</dd>
              <dt className="muted">Role</dt><dd style={{ margin: 0 }}>{user ? ROLE_LABEL[user.role] : ""}</dd>
            </dl>
          </div>
        </Card>

        <Card labelledBy="password-heading" className="sa-span-2">
          <CardHead id="password-heading" title="Change password" sub="Use at least 12 characters." icon={<KeyRound size={18} />} />
          <form className="sa-card-body sa-form-grid" onSubmit={changePassword} noValidate>
            <div className="sa-field"><label htmlFor="st-current">Current password</label>
              <input id="st-current" type="password" className="sa-input" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
            <div className="sa-field"><label htmlFor="st-new">New password</label>
              <input id="st-new" type="password" className="sa-input" autoComplete="new-password" required minLength={12} value={next} onChange={(e) => setNext(e.target.value)} /></div>
            <div className="sa-field"><label htmlFor="st-confirm">Confirm new password</label>
              <input id="st-confirm" type="password" className="sa-input" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
            <div style={{ gridColumn: "1 / -1" }} className="stack">
              {error && <Alert tone="bad">{error}</Alert>}
              <div><button type="submit" className="sa-btn primary" disabled={busy}>{busy ? "Saving…" : "Update password"}</button></div>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
