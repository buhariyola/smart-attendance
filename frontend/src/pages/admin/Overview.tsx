import { BookOpen, GraduationCap, Radio, Save, ScrollText, ShieldCheck, UserPlus, Users, Plus, Upload } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AreaChart, type Point } from "../../components/Charts";
import { Alert, EmptyState, LoadingBlock } from "../../components/Feedback";
import { Card, CardHead, KpiCard, PageHead, StatusBadge } from "../../components/Ui";
import { useToast } from "../../components/Toast";
import { api, errorText } from "../../lib/api";
import { dateTime } from "../../lib/format";

interface Overview { users: { total: number; student: number; lecturer: number; administrator: number }; courses: number; open_sessions: number }
interface AuditRow { id: number; user_id: number | null; action: string; target_type: string | null; target_id: string | null; created_at: string | null }
interface ReportSummary { summary: { course_code: string; percentage: number | null }[] }

export function AdminOverview() {
  const toast = useToast();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [threshold, setThreshold] = useState<string>("");
  const [savedThreshold, setSavedThreshold] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      api<Overview>("/admin/overview"),
      api<ReportSummary>("/reports"),
      api<AuditRow[]>("/admin/audit-log"),
      api<{ threshold: number }>("/admin/settings/threshold"),
    ]).then(([o, report, log, t]) => {
      setOverview(o);
      setAudit(log.slice(0, 8));
      setThreshold(String(t.threshold));
      setSavedThreshold(t.threshold);
      // Average attendance per course, from the verified-session percentages in the report.
      const byCourse = new Map<string, number[]>();
      for (const row of report.summary) {
        if (row.percentage === null) continue;
        byCourse.set(row.course_code, [...(byCourse.get(row.course_code) ?? []), row.percentage]);
      }
      setPoints([...byCourse.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([code, values]) => ({ label: code, value: Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10 })));
    }).catch((e) => setError(errorText(e)));
  }, []);

  async function saveThreshold(e: FormEvent) {
    e.preventDefault();
    const value = Number(threshold);
    if (!Number.isInteger(value) || value < 1 || value > 100) return setError("The threshold must be a whole number from 1 to 100.");
    setSaving(true);
    setError(null);
    try {
      const result = await api<{ threshold: number }>("/admin/settings/threshold", { method: "PATCH", json: { threshold: value } });
      setSavedThreshold(result.threshold);
      toast.push(`Minimum attendance set to ${result.threshold}%.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  const kpi = useMemo(() => overview, [overview]);

  return (
    <div>
      <PageHead eyebrow="Administrator" title="Overview" subtitle="Users, courses, live sessions and the attendance threshold at a glance." />
      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}

      <div className="sa-grid-kpi">
        <KpiCard icon={<Users size={20} />} label="Total users" value={kpi ? kpi.users.total : null} />
        <KpiCard icon={<GraduationCap size={20} />} label="Students" value={kpi ? kpi.users.student : null} />
        <KpiCard icon={<ShieldCheck size={20} />} label="Lecturers" value={kpi ? kpi.users.lecturer : null} />
        <KpiCard icon={<BookOpen size={20} />} label="Courses" value={kpi ? kpi.courses : null} />
        <KpiCard icon={<Radio size={20} />} label="Open sessions" value={kpi ? kpi.open_sessions : null} />
      </div>

      <div className="sa-grid-2">
        <Card labelledBy="chart-heading" className="sa-span-2">
          <CardHead id="chart-heading" title="Attendance overview" sub="Average verified attendance by course. Gold marks each course." />
          <div className="sa-card-body">
            {!overview ? <LoadingBlock label="Loading chart" /> : points.length === 0 ? (
              <EmptyState icon={<BookOpen size={24} />} title="No attendance yet">The chart fills in once sessions are held.</EmptyState>
            ) : <AreaChart data={points} label="Average attendance by course, as a percentage" />}
          </div>
        </Card>

        <Card labelledBy="threshold-heading">
          <CardHead id="threshold-heading" title="System settings" sub="Minimum attendance percentage" />
          <form className="sa-card-body stack" onSubmit={saveThreshold}>
            <div className="sa-field">
              <label htmlFor="threshold">Minimum attendance threshold (%)</label>
              <div className="row">
                <input id="threshold" className="sa-input" type="number" min={1} max={100} step={1} inputMode="numeric"
                  value={threshold} onChange={(e) => setThreshold(e.target.value)} style={{ maxWidth: 140 }} />
                <button type="submit" className="sa-btn primary" disabled={saving || !overview}><Save size={16} aria-hidden="true" /> {saving ? "Updating…" : "Update"}</button>
              </div>
            </div>
            <p className="small muted">Students below this figure see an alert. Currently set to {savedThreshold ?? "—"}%.</p>
          </form>
        </Card>

        <Card labelledBy="quick-heading">
          <CardHead id="quick-heading" title="Quick actions" sub="Common administrator tasks" />
          <div className="sa-card-body" style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
            <Link className="sa-btn ghost" to="/admin/users"><UserPlus size={17} aria-hidden="true" /> Add user</Link>
            <Link className="sa-btn ghost" to="/admin/courses"><Plus size={17} aria-hidden="true" /> Add course</Link>
            <Link className="sa-btn ghost" to="/admin/enrolments"><Upload size={17} aria-hidden="true" /> Import enrolments (CSV)</Link>
            <Link className="sa-btn ghost" to="/admin/audit"><ScrollText size={17} aria-hidden="true" /> View audit log</Link>
          </div>
        </Card>

        <Card labelledBy="audit-heading" className="sa-span-2">
          <CardHead id="audit-heading" title="Recent audit logs" sub="The last eight recorded events" actions={<Link className="sa-btn ghost sm" to="/admin/audit">View all</Link>} />
          <div className="sa-card-body">
            {!audit ? <LoadingBlock label="Loading audit log" /> : audit.length === 0 ? (
              <EmptyState icon={<ScrollText size={24} />} title="No events yet" />
            ) : (
              <div className="sa-table-wrap">
                <table className="sa-table">
                  <caption className="visually-hidden">Recent audit events</caption>
                  <thead><tr><th scope="col">Time</th><th scope="col">User</th><th scope="col">Action</th><th scope="col">Target</th></tr></thead>
                  <tbody>
                    {audit.map((r) => (
                      <tr key={r.id}>
                        <td className="small">{dateTime(r.created_at)}</td>
                        <td>{r.user_id ? `User #${r.user_id}` : "System"}</td>
                        <td><StatusBadge tone="neutral">{r.action}</StatusBadge></td>
                        <td className="small muted">{r.target_type ? `${r.target_type} ${r.target_id ?? ""}` : "—"}</td>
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
