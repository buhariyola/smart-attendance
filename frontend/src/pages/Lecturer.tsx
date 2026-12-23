import { BookOpen, CalendarRange, Flag, Radio, Play, Square, Eye } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Alert, LoadingBlock } from "../components/Feedback";
import { Card, KpiCard, PageHead, StatusBadge } from "../components/Ui";
import { api, errorText } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dateTime } from "../lib/format";
import { useToast } from "../components/Toast";

export interface CourseSummary { id: number; code: string; title: string }
export interface SessionSummary {
  id: number;
  course_id: number;
  status: "open" | "closed";
  mode: "verified" | "qr_only" | "face_only";
  start_time: string | null;
  end_time: string | null;
}

export const MODES: { value: SessionSummary["mode"]; label: string; help: string }[] = [
  { value: "verified", label: "Verified (QR and face)", help: "The strongest check. Recommended." },
  { value: "qr_only", label: "QR only", help: "Records are flagged for review." },
  { value: "face_only", label: "Face only", help: "Matches enrolled students in this course." },
];

export function modeLabel(mode: SessionSummary["mode"]): string {
  return MODES.find((m) => m.value === mode)?.label ?? mode;
}

export function LecturerDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [modes, setModes] = useState<Record<number, SessionSummary["mode"]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([api<CourseSummary[]>("/lecturer/courses"), api<SessionSummary[]>("/lecturer/sessions")]);
      setCourses(c);
      setSessions(s);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  async function openSession(courseId: number, code: string) {
    setBusy(true);
    setError(null);
    try {
      const session = await api<SessionSummary>(`/courses/${courseId}/sessions`, {
        method: "POST",
        json: { mode: modes[courseId] ?? "verified" },
      });
      toast.push(`Session opened for ${code}.`);
      navigate(`/lecturer/sessions/${session.id}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function closeSession(sessionId: number) {
    setBusy(true);
    try {
      await api(`/sessions/${sessionId}/close`, { method: "POST" });
      toast.push("Session closed.", "info");
      await reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const codeOf = (courseId: number) => courses.find((c) => c.id === courseId)?.code ?? `Course ${courseId}`;
  const openCount = sessions.filter((s) => s.status === "open").length;

  return (
    <div>
      <PageHead eyebrow="Lecturer" title="Lecturer dashboard" subtitle={`Signed in as ${user?.full_name}`}
        actions={<Link className="sa-btn ghost" to="/lecturer/flagged"><Flag size={17} aria-hidden="true" /> Flagged records</Link>} />
      {error && <div className="stack" style={{ marginBottom: 20 }}><Alert tone="bad">{error}</Alert></div>}

      <div className="sa-grid-kpi">
        <KpiCard icon={<BookOpen size={20} />} label="Your courses" value={loading ? null : courses.length} />
        <KpiCard icon={<Radio size={20} />} label="Open sessions" value={loading ? null : openCount} />
        <KpiCard icon={<CalendarRange size={20} />} label="Recent sessions" value={loading ? null : sessions.length} />
      </div>

      {loading ? <LoadingBlock label="Loading your courses" /> : (
        <div className="sa-grid-2">
          <section aria-labelledby="courses-heading" className="stack">
            <h2 id="courses-heading">Your courses</h2>
            {courses.length === 0 && <Card><div className="sa-card-body muted">You have no assigned courses yet.</div></Card>}
            {courses.map((course) => (
              <Card key={course.id} lift>
                <div className="sa-card-body stack">
                  <div>
                    <div className="sa-cell-title" style={{ fontSize: "1.05rem" }}>{course.code}</div>
                    <div className="sa-cell-sub">{course.title}</div>
                  </div>
                  <div className="sa-form-grid">
                    <div className="sa-field">
                      <label htmlFor={`mode-${course.id}`}>Attendance mode</label>
                      <select id={`mode-${course.id}`} className="sa-select" value={modes[course.id] ?? "verified"}
                        onChange={(e) => setModes({ ...modes, [course.id]: e.target.value as SessionSummary["mode"] })}>
                        {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </select>
                    </div>
                    <button type="button" className="sa-btn primary" disabled={busy} onClick={() => openSession(course.id, course.code)}>
                      <Play size={16} aria-hidden="true" /> Open session
                    </button>
                  </div>
                  <p className="small muted">{MODES.find((m) => m.value === (modes[course.id] ?? "verified"))?.help}</p>
                </div>
              </Card>
            ))}
          </section>

          <section aria-labelledby="sessions-heading" className="stack">
            <h2 id="sessions-heading">Recent sessions</h2>
            <Card>
              <div className="sa-card-body">
                {sessions.length === 0 ? (
                  <p className="muted">No sessions yet. Open one from your courses.</p>
                ) : (
                  <div className="sa-table-wrap">
                    <table className="sa-table">
                      <caption className="visually-hidden">Recent sessions</caption>
                      <thead>
                        <tr><th scope="col">Session</th><th scope="col">Course</th><th scope="col">Started</th><th scope="col">Status</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr>
                      </thead>
                      <tbody>
                        {sessions.map((s) => (
                          <tr key={s.id}>
                            <td className="sa-cell-title">#{s.id}<div className="sa-cell-sub">{modeLabel(s.mode)}</div></td>
                            <td>{codeOf(s.course_id)}</td>
                            <td className="small">{dateTime(s.start_time)}</td>
                            <td><StatusBadge tone={s.status === "open" ? "ok" : "neutral"} live={s.status === "open"}>{s.status === "open" ? "Open" : "Closed"}</StatusBadge></td>
                            <td>
                              <div className="sa-table-actions">
                                <Link className="sa-btn ghost sm" to={`/lecturer/sessions/${s.id}`}>
                                  <Eye size={14} aria-hidden="true" />{s.status === "open" ? "Open" : "View"}
                                </Link>
                                {s.status === "open" && (
                                  <button type="button" className="sa-btn danger sm" disabled={busy} onClick={() => closeSession(s.id)}>
                                    <Square size={13} aria-hidden="true" /> Close
                                  </button>
                                )}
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
          </section>
        </div>
      )}
    </div>
  );
}
