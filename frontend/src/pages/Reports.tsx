import { BarChart3, Download, FileSpreadsheet, Filter, Percent, TriangleAlert, Users } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Alert, EmptyState, LoadingBlock } from "../components/Feedback";
import { Card, CardHead, KpiCard, PageHead, StatusBadge } from "../components/Ui";
import { useToast } from "../components/Toast";
import { api, downloadFile, errorText } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime, pct } from "../lib/format";

interface CourseOption { id: number; code: string; title: string }
interface SummaryRow {
  course_code: string; course_title: string; registration_number: string; student_name: string;
  sessions_held: number; verified: number; flagged: number; rejected: number; percentage: number | null;
}
interface RecordRowOut {
  course_code: string; registration_number: string; student_name: string; session_id: number;
  session_start: string | null; method: string; status: string; review_note: string | null; marked_at: string | null;
}
interface ReportPayload { summary: SummaryRow[]; records: RecordRowOut[] }

export function ReportsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [courseId, setCourseId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [kind, setKind] = useState<"summary" | "records">("summary");
  const [data, setData] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (courseId) params.set("course_id", courseId);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params.toString();
  }, [courseId, from, to]);

  useEffect(() => {
    const path = user?.role === "administrator" ? "/admin/courses" : "/lecturer/courses";
    api<CourseOption[]>(path).then(setCourses).catch(() => setCourses([]));
  }, [user?.role]);

  async function run(e?: FormEvent) {
    e?.preventDefault();
    if (from && to && from > to) return setError("The end date must be on or after the start date.");
    setLoading(true);
    setError(null);
    try {
      setData(await api<ReportPayload>(`/reports?${query}`));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void run(); /* first load only */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function exportAs(format: "csv" | "xlsx") {
    const params = new URLSearchParams(query);
    params.set("format", format);
    params.set("kind", kind);
    try {
      await downloadFile(`/reports/export?${params.toString()}`, `attendance-${kind}.${format}`);
      toast.push(`${format.toUpperCase()} export downloaded. The export is recorded in the audit log.`);
    } catch (err) {
      setError(errorText(err));
    }
  }

  const summary = data?.summary ?? [];
  const rated = summary.filter((r) => r.percentage !== null);
  const average = rated.length ? Math.round((rated.reduce((s, r) => s + (r.percentage ?? 0), 0) / rated.length) * 10) / 10 : null;
  const flaggedTotal = summary.reduce((s, r) => s + r.flagged, 0);

  return (
    <div>
      <PageHead eyebrow="Analysis" title="Reports" subtitle="Attendance by course, student and date. Exports are audited."
        actions={<>
          <button type="button" className="sa-btn ghost" onClick={() => exportAs("csv")} disabled={!data}><Download size={16} aria-hidden="true" /> CSV</button>
          <button type="button" className="sa-btn primary" onClick={() => exportAs("xlsx")} disabled={!data}><FileSpreadsheet size={16} aria-hidden="true" /> Excel</button>
        </>} />

      <Card>
        <form onSubmit={run} className="sa-form-grid" style={{ padding: "20px 22px" }} aria-label="Report filters">
          <div className="sa-field">
            <label htmlFor="rep-course">Course</label>
            <select id="rep-course" className="sa-select" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">All courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}
            </select>
          </div>
          <div className="sa-field">
            <label htmlFor="rep-from">From</label>
            <input id="rep-from" type="date" className="sa-input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="sa-field">
            <label htmlFor="rep-to">To</label>
            <input id="rep-to" type="date" className="sa-input" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="sa-field">
            <label htmlFor="rep-kind">View</label>
            <select id="rep-kind" className="sa-select" value={kind} onChange={(e) => setKind(e.target.value as "summary" | "records")}>
              <option value="summary">Summary by student</option>
              <option value="records">Individual records</option>
            </select>
          </div>
          <button type="submit" className="sa-btn primary" disabled={loading}><Filter size={16} aria-hidden="true" /> {loading ? "Applying…" : "Apply filters"}</button>
        </form>
      </Card>

      {error && <div style={{ margin: "18px 0" }}><Alert tone="bad">{error}</Alert></div>}

      {loading && !data ? <div style={{ marginTop: 20 }}><LoadingBlock label="Loading report" /></div> : data && (
        <>
          <div className="sa-grid-kpi" style={{ marginTop: 20 }}>
            <KpiCard icon={<Users size={20} />} label="Student records" value={summary.length} />
            <KpiCard icon={<Percent size={20} />} label="Average attendance" value={average} suffix="%" />
            <KpiCard icon={<TriangleAlert size={20} />} label="Flagged" value={flaggedTotal} />
            <KpiCard icon={<BarChart3 size={20} />} label="Individual records" value={data.records.length} />
          </div>

          <Card labelledBy="report-heading">
            <CardHead id="report-heading" title={kind === "summary" ? "Summary by student" : "Individual records"}
              sub={kind === "summary" ? "Percentages are verified sessions over sessions held" : "Each attendance decision in the selected range"} />
            <div className="sa-card-body">
              {kind === "summary" ? (
                summary.length === 0 ? <EmptyState icon={<BarChart3 size={24} />} title="No enrolments match these filters" /> : (
                  <div className="sa-table-wrap">
                    <table className="sa-table">
                      <caption className="visually-hidden">Attendance summary by student</caption>
                      <thead><tr>
                        <th scope="col">Course</th><th scope="col">Student</th><th scope="col" className="num">Held</th>
                        <th scope="col" className="num">Verified</th><th scope="col" className="num">Flagged</th>
                        <th scope="col" className="num">Rejected</th><th scope="col" className="num">Attendance</th>
                      </tr></thead>
                      <tbody>
                        {summary.map((r) => (
                          <tr key={`${r.course_code}-${r.registration_number}`}>
                            <td>{r.course_code}</td>
                            <td className="sa-cell-title">{r.student_name}<div className="sa-cell-sub">{r.registration_number}</div></td>
                            <td className="num">{r.sessions_held}</td>
                            <td className="num">{r.verified}</td>
                            <td className="num">{r.flagged ? <StatusBadge tone="warn">{r.flagged}</StatusBadge> : 0}</td>
                            <td className="num">{r.rejected}</td>
                            <td className="num">{pct(r.percentage)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                data.records.length === 0 ? <EmptyState icon={<BarChart3 size={24} />} title="No attendance records in this range" /> : (
                  <div className="sa-table-wrap">
                    <table className="sa-table">
                      <caption className="visually-hidden">Individual attendance records</caption>
                      <thead><tr>
                        <th scope="col">Course</th><th scope="col">Student</th><th scope="col">Session</th>
                        <th scope="col">Method</th><th scope="col">Status</th><th scope="col">Marked at</th>
                      </tr></thead>
                      <tbody>
                        {data.records.map((r, i) => (
                          <tr key={`${r.session_id}-${r.registration_number}-${i}`}>
                            <td>{r.course_code}</td>
                            <td className="sa-cell-title">{r.student_name}<div className="sa-cell-sub">{r.registration_number}</div></td>
                            <td className="small">#{r.session_id}<div className="sa-cell-sub">{dateTime(r.session_start)}</div></td>
                            <td className="small" style={{ textTransform: "capitalize" }}>{r.method.replace("_", " ")}</td>
                            <td><StatusBadge tone={r.status === "verified" ? "ok" : r.status === "flagged" ? "warn" : "neutral"}>{r.status}</StatusBadge></td>
                            <td className="small">{dateTime(r.marked_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
