import { CheckCircle2, Flag } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, EmptyState, LoadingBlock } from "../components/Feedback";
import { Card, PageHead } from "../components/Ui";
import { useToast } from "../components/Toast";
import { api, errorText } from "../lib/api";
import { dateTime } from "../lib/format";
import type { CourseSummary, SessionSummary } from "./Lecturer";

interface RecordRow { id: number; name: string; registration_number: string; status: string; review_note: string | null; marked_at: string | null }
interface FlaggedRow extends RecordRow { sessionId: number; courseCode: string }

/** Flagged records across the lecturer's most recent sessions. */
export function FlaggedPage() {
  const toast = useToast();
  const [rows, setRows] = useState<FlaggedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [sessions, courses] = await Promise.all([api<SessionSummary[]>("/lecturer/sessions"), api<CourseSummary[]>("/lecturer/courses")]);
      const codes = new Map(courses.map((c) => [c.id, c.code]));
      const perSession = await Promise.all(sessions.map(async (s) => {
        const records = await api<RecordRow[]>(`/sessions/${s.id}/attendance`);
        return records.filter((r) => r.status === "flagged").map((r) => ({ ...r, sessionId: s.id, courseCode: codes.get(s.course_id) ?? "" }));
      }));
      setRows(perSession.flat());
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(id: number, action: "accept" | "reject") {
    try {
      await api(`/attendance/${id}/review`, { method: "POST", json: { action } });
      toast.push(action === "accept" ? "Record accepted as verified." : "Record rejected.", action === "accept" ? "ok" : "warn");
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div>
      <PageHead eyebrow="Review" title="Flagged records" subtitle="Records flagged by QR-only marking or a failed face check, from your recent sessions." />
      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}
      <Card>
        <div className="sa-card-body">
          {loading ? <LoadingBlock label="Loading flagged records" /> : rows.length === 0 ? (
            <EmptyState icon={<CheckCircle2 size={24} />} title="Nothing needs review">Flagged records from your recent sessions will appear here.</EmptyState>
          ) : (
            <div className="sa-table-wrap">
              <table className="sa-table">
                <caption className="visually-hidden">Flagged attendance records</caption>
                <thead>
                  <tr><th scope="col">Student</th><th scope="col">Course</th><th scope="col">Session</th><th scope="col">Marked at</th><th scope="col">Reason</th><th scope="col" className="num">Review</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="sa-cell-title">{r.name}<div className="sa-cell-sub">{r.registration_number}</div></td>
                      <td>{r.courseCode}</td>
                      <td><Link to={`/lecturer/sessions/${r.sessionId}`}>Session {r.sessionId}</Link></td>
                      <td className="small">{dateTime(r.marked_at)}</td>
                      <td className="small muted">{r.review_note || "Flagged for review"}</td>
                      <td className="num">
                        <div className="sa-table-actions">
                          <button type="button" className="sa-btn primary sm" onClick={() => review(r.id, "accept")}>Accept</button>
                          <button type="button" className="sa-btn danger sm" onClick={() => review(r.id, "reject")}>Reject</button>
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
      <p className="small muted row" style={{ marginTop: 16, gap: 6 }}><Flag size={14} aria-hidden="true" /> Accepting or rejecting a record is audited.</p>
    </div>
  );
}
