import { Copy, KeyRound, Power, PowerOff, Search, UserPlus } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Alert, EmptyState, LoadingBlock } from "../../components/Feedback";
import { Card, CardHead, PageHead, StatusBadge } from "../../components/Ui";
import { useToast } from "../../components/Toast";
import { api, errorText } from "../../lib/api";
import { ROLE_LABEL } from "../../lib/format";

interface UserRow { id: number; role: "student" | "lecturer" | "administrator"; login_name: string; full_name: string; is_active: boolean; must_change_password: boolean }
interface Secret { login: string; password: string; reason: string }

export function AdminUsers() {
  const toast = useToast();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [form, setForm] = useState({ role: "student", login_name: "", full_name: "", email: "", department: "" });

  const load = useCallback(async () => {
    try {
      setUsers(await api<UserRow[]>("/admin/users"));
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (users ?? []).filter((u) => !q || u.login_name.toLowerCase().includes(q) || u.full_name.toLowerCase().includes(q));
  }, [users, query]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ user: UserRow; temporary_password: string }>("/admin/users", {
        method: "POST",
        json: { ...form, email: form.email || null, department: form.department || undefined },
      });
      setSecret({ login: result.user.login_name, password: result.temporary_password, reason: "Account created. Share this temporary password once." });
      setForm({ role: "student", login_name: "", full_name: "", email: "", department: "" });
      toast.push(`${result.user.full_name} added.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(u: UserRow) {
    setBusy(true);
    try {
      const result = await api<{ temporary_password: string }>(`/admin/users/${u.id}/reset-password`, { method: "POST" });
      setSecret({ login: u.login_name, password: result.temporary_password, reason: "Password reset. The user must change it at next sign-in." });
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: UserRow) {
    setBusy(true);
    try {
      await api(`/admin/users/${u.id}/${u.is_active ? "deactivate" : "activate"}`, { method: "POST" });
      toast.push(`${u.login_name} ${u.is_active ? "deactivated" : "activated"}.`, u.is_active ? "warn" : "ok");
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function copySecret() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.password);
      toast.push("Temporary password copied.", "info");
    } catch {
      toast.push("Copy was blocked. Select the password and copy it manually.", "warn");
    }
  }

  return (
    <div>
      <PageHead eyebrow="Administration" title="Users" subtitle="Create accounts, reset passwords and manage access." />
      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}
      {secret && (
        <div className="stack" style={{ marginBottom: 18 }}>
          <div className="sa-secret" role="status">
            <strong>Temporary password for {secret.login}</strong>
            <span className="small muted">{secret.reason}</span>
            <div className="row"><span className="sa-code">{secret.password}</span>
              <button type="button" className="sa-btn ghost sm" onClick={copySecret}><Copy size={14} aria-hidden="true" /> Copy</button>
              <button type="button" className="sa-btn ghost sm" onClick={() => setSecret(null)}>Done</button></div>
          </div>
        </div>
      )}

      <div className="sa-grid-2" style={{ gridTemplateColumns: "minmax(300px, 1fr) minmax(0, 2fr)", alignItems: "start" }}>
        <Card labelledBy="add-user-heading">
          <CardHead id="add-user-heading" title="Add a user" icon={<UserPlus size={18} />} sub="A temporary password is generated" />
          <form className="sa-card-body stack" onSubmit={create}>
            <div className="sa-field"><label htmlFor="u-role">Role</label>
              <select id="u-role" className="sa-select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="student">Student</option><option value="lecturer">Lecturer</option><option value="administrator">Administrator</option>
              </select></div>
            <div className="sa-field"><label htmlFor="u-login">{form.role === "student" ? "Registration number" : "Username"}</label>
              <input id="u-login" className="sa-input" required value={form.login_name} onChange={(e) => setForm({ ...form, login_name: e.target.value })} /></div>
            <div className="sa-field"><label htmlFor="u-name">Full name</label>
              <input id="u-name" className="sa-input" required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></div>
            <div className="sa-field"><label htmlFor="u-email">Email (optional)</label>
              <input id="u-email" type="email" className="sa-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            {form.role === "lecturer" && (
              <div className="sa-field"><label htmlFor="u-dept">Department</label>
                <input id="u-dept" className="sa-input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></div>
            )}
            <button type="submit" className="sa-btn primary" disabled={busy}>Create user</button>
          </form>
        </Card>

        <Card labelledBy="users-heading">
          <CardHead id="users-heading" title="All users" sub={users ? `${users.length} accounts` : undefined}
            actions={<div className="sa-search" style={{ width: "min(280px, 100%)" }}>
              <Search size={16} aria-hidden="true" />
              <label htmlFor="u-search" className="visually-hidden">Search users</label>
              <input id="u-search" className="sa-input" placeholder="Search name or login" value={query} onChange={(e) => setQuery(e.target.value)} /></div>} />
          <div className="sa-card-body">
            {!users ? <LoadingBlock label="Loading users" /> : visible.length === 0 ? (
              <EmptyState icon={<Search size={24} />} title="No users match">Try a different name or login.</EmptyState>
            ) : (
              <div className="sa-table-wrap">
                <table className="sa-table">
                  <caption className="visually-hidden">User accounts</caption>
                  <thead><tr><th scope="col">Login</th><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
                  <tbody>
                    {visible.map((u) => (
                      <tr key={u.id}>
                        <td className="sa-cell-title">{u.login_name}</td>
                        <td>{u.full_name}</td>
                        <td><StatusBadge tone="neutral">{ROLE_LABEL[u.role]}</StatusBadge></td>
                        <td>
                          {u.is_active ? <StatusBadge tone="ok">Active</StatusBadge> : <StatusBadge tone="bad">Inactive</StatusBadge>}
                          {u.must_change_password && <div className="sa-cell-sub">Must change password</div>}
                        </td>
                        <td>
                          <div className="sa-table-actions">
                            <button type="button" className="sa-btn ghost sm" disabled={busy} onClick={() => resetPassword(u)}>
                              <KeyRound size={14} aria-hidden="true" /> Reset password
                            </button>
                            <button type="button" className={`sa-btn sm ${u.is_active ? "danger" : "primary"}`} disabled={busy} onClick={() => toggleActive(u)}>
                              {u.is_active ? <PowerOff size={14} aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
                              {u.is_active ? "Deactivate" : "Activate"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
