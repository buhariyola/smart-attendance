import { Camera, Check, Circle, Clock, Eye, Flag, ScanFace, ScanLine, Square, UserX, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CameraCapture, QrScanner } from "../components/Camera";
import { Alert, EmptyState, LoadingBlock } from "../components/Feedback";
import { Card, CardHead, PageHead, StatusBadge } from "../components/Ui";
import { useToast } from "../components/Toast";
import { ApiError, api, errorText } from "../lib/api";
import { dateTime } from "../lib/format";
import { MODES, SessionSummary, modeLabel, type CourseSummary } from "./Lecturer";

interface AttendanceRow {
  id: number;
  student_id: number;
  name: string;
  registration_number: string;
  status: "verified" | "flagged" | "rejected";
  method: string;
  marked_at: string | null;
  review_note: string | null;
}
interface StudentRef { student_id: number; name: string }
type Tone = "ok" | "warn" | "bad" | "info";
interface Feedback { tone: Tone; text: string }
interface Attempts { used: number; allowed: number }

const STATUS_TONE = { verified: "ok", flagged: "warn", rejected: "neutral" } as const;

export function SessionPage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const toast = useToast();
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [course, setCourse] = useState<CourseSummary | null>(null);
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [pending, setPending] = useState<StudentRef | null>(null);
  const [attempts, setAttempts] = useState<Attempts | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadSession = useCallback(async () => {
    const [all, courses] = await Promise.all([api<SessionSummary[]>("/lecturer/sessions"), api<CourseSummary[]>("/lecturer/courses")]);
    const found = all.find((s) => s.id === sessionId) ?? null;
    setSession(found);
    setCourse(courses.find((c) => c.id === found?.course_id) ?? null);
  }, [sessionId]);

  const loadRows = useCallback(async () => {
    setRows(await api<AttendanceRow[]>(`/sessions/${sessionId}/attendance`));
  }, [sessionId]);

  useEffect(() => {
    Promise.all([loadSession(), loadRows()])
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
    const timer = window.setInterval(() => void loadRows().catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [loadSession, loadRows]);

  async function handleScan(token: string) {
    if (busy || pending) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await api<{ status: string; student: StudentRef }>(`/sessions/${sessionId}/scan`, {
        method: "POST",
        json: { token },
      });
      if (result.status === "proceed") {
        setPending(result.student);
        setAttempts(null);
        setFeedback({ tone: "info", text: `QR accepted for ${result.student.name}. Capture their face to verify.` });
      } else {
        setFeedback({ tone: "warn", text: `${result.student.name} recorded and flagged for review (QR only).` });
        await loadRows();
      }
    } catch (err) {
      const duplicate = err instanceof ApiError && err.code === "duplicate";
      setFeedback({ tone: duplicate ? "warn" : "bad", text: duplicate ? "Duplicate: this student is already recorded for this session." : errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleFace(blob: Blob) {
    if (!pending) return;
    setBusy(true);
    const form = new FormData();
    form.append("student_id", String(pending.student_id));
    form.append("image", blob, "face.jpg");
    try {
      const r = await api<{ status: string; attempts_used: number; attempts_allowed: number }>(
        `/sessions/${sessionId}/face-check`, { method: "POST", body: form });
      if (r.status === "verified") {
        setPending(null);
        setAttempts(null);
        setFeedback({ tone: "ok", text: `Verified: ${pending.name} is recorded as present.` });
        toast.push(`${pending.name} verified.`);
      } else if (r.status === "retry") {
        setAttempts({ used: r.attempts_used, allowed: r.attempts_allowed });
        setFeedback({ tone: "warn", text: `Face did not match. Attempt ${r.attempts_used} of ${r.attempts_allowed} used. Capture again.` });
      } else {
        setPending(null);
        setAttempts(null);
        setFeedback({ tone: "warn", text: `${pending.name} is saved as flagged for review.` });
      }
      await loadRows();
    } catch (err) {
      setPending(null);
      setFeedback({ tone: "bad", text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleFaceOnly(blob: Blob) {
    setBusy(true);
    setFeedback(null);
    const form = new FormData();
    form.append("image", blob, "face.jpg");
    try {
      const r = await api<{ status: string }>(`/sessions/${sessionId}/face-only`, { method: "POST", body: form });
      setFeedback(r.status === "verified"
        ? { tone: "ok", text: "Verified: an enrolled student in this course was recorded." }
        : r.status === "duplicate"
          ? { tone: "warn", text: "That student is already recorded for this session." }
          : { tone: "warn", text: "No enrolled student in this course matched. Nothing was recorded." });
      await loadRows();
    } catch (err) {
      setFeedback({ tone: "bad", text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function review(recordId: number, action: "accept" | "reject") {
    try {
      await api(`/attendance/${recordId}/review`, { method: "POST", json: { action } });
      toast.push(action === "accept" ? "Record accepted as verified." : "Record rejected.", action === "accept" ? "ok" : "warn");
      await loadRows();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function closeSession() {
    try {
      await api(`/sessions/${sessionId}/close`, { method: "POST" });
      toast.push("Session closed.", "info");
      await loadSession();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (loading) return <LoadingBlock label="Loading session" rows={4} />;
  const open = session?.status === "open";
  const mode = session?.mode ?? "verified";
  const verifiedCount = rows.filter((r) => r.status === "verified").length;
  const flaggedCount = rows.filter((r) => r.status === "flagged").length;

  return (
    <div>
      <PageHead eyebrow={course ? `${course.code} · ${course.title}` : "Class session"} title={`Session ${sessionId}`}
        subtitle={session ? <>Mode: {modeLabel(mode)}. Started {dateTime(session.start_time)}.</> : "Session not found."}
        actions={open
          ? <><StatusBadge tone="ok" live>Session open</StatusBadge><button type="button" className="sa-btn ghost" onClick={closeSession}><Square size={16} aria-hidden="true" /> Close session</button></>
          : <StatusBadge tone="neutral">Session closed</StatusBadge>} />

      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}
      <div aria-live="polite" className="stack" style={{ marginBottom: 18 }}>
        {feedback && <Alert tone={feedback.tone}>{feedback.text}</Alert>}
      </div>

      <div className="sa-grid-3">
        <Card lift labelledBy="mode-heading">
          <CardHead id="mode-heading" title="Attendance mode" sub="Chosen when the session opened" />
          <div className="sa-card-body">
            <div className="sa-modes" role="radiogroup" aria-labelledby="mode-heading">
              {MODES.map((m) => {
                const selected = m.value === mode;
                return (
                  <button key={m.value} type="button" role="radio" aria-checked={selected} disabled className="sa-mode">
                    <span className="sa-mode-radio" aria-hidden="true" />
                    <span><strong>{m.label}</strong><span className="small muted">{m.help}</span></span>
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        <Card labelledBy="scan-heading">
          <CardHead id="scan-heading" title="Step 1 · Scan the QR code" sub={mode === "face_only" ? "Not used in face-only sessions" : "Point the camera at the student's code"}
            icon={<ScanLine size={18} />} />
          <div className="sa-card-body">
            {!open && <EmptyState icon={<Clock size={24} />} title="This session is closed">Open a new session from the dashboard to take attendance.</EmptyState>}
            {open && mode !== "face_only" && !pending && <QrScanner onDecode={handleScan} paused={busy} />}
            {open && mode !== "face_only" && pending && (
              <EmptyState icon={<Check size={24} />} title={`Verifying ${pending.name}`}>Scanner paused until the face check is complete.</EmptyState>
            )}
            {open && mode === "face_only" && (
              <EmptyState icon={<ScanFace size={24} />} title="Face-only session">Use the camera on the right to recognise enrolled students.</EmptyState>
            )}
          </div>
        </Card>

        <Card labelledBy="face-heading">
          <CardHead id="face-heading" title={mode === "face_only" ? "Capture face" : "Step 2 · Verify the face"} icon={<ScanFace size={18} />}
            sub={pending && attempts ? `Retry ${attempts.used} of ${attempts.allowed} used` : pending ? "Each capture is one attempt" : "Waiting for a QR scan"} />
          <div className="sa-card-body stack">
            {open && mode === "face_only" && (
              <CameraCapture label="Capture face to mark attendance" ring onCapture={handleFaceOnly} />
            )}
            {open && mode !== "face_only" && pending && (
              <>
                <div className="row small muted" style={{ gap: 6 }}>
                  <Circle size={10} fill="currentColor" aria-hidden="true" /> Student: <strong style={{ color: "var(--text)" }}>{pending.name}</strong>
                </div>
                <CameraCapture label="Capture and verify" ring onCapture={handleFace} />
                <button type="button" className="sa-link-btn" onClick={() => { setPending(null); setAttempts(null); }}>
                  Cancel this student
                </button>
              </>
            )}
            {(!open || (mode !== "face_only" && !pending)) && (
              <EmptyState icon={<Camera size={24} />} title="Camera idle">The face check starts when a QR code has been accepted.</EmptyState>
            )}
          </div>
        </Card>
      </div>

      <div style={{ marginTop: 20 }}>
        <Card labelledBy="live-heading">
          <CardHead id="live-heading" title="Live attendance" icon={<Eye size={18} />}
            sub={`${verifiedCount} verified · ${flaggedCount} flagged · refreshes every 3 seconds`}
            actions={<StatusBadge tone="ok" live>Live</StatusBadge>} />
          <div className="sa-card-body">
            {rows.length === 0 ? (
              <EmptyState icon={<UserX size={24} />} title="No attendance yet">Recorded students appear here as they are verified.</EmptyState>
            ) : (
              <div className="sa-table-wrap">
                <table className="sa-table">
                  <caption className="visually-hidden">Attendance records for this session</caption>
                  <thead>
                    <tr>
                      <th scope="col">#</th><th scope="col">Student</th><th scope="col">Reg. no.</th>
                      <th scope="col">Marked at</th><th scope="col">Method</th><th scope="col">Status</th><th scope="col"><span className="visually-hidden">Review</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id}>
                        <td className="num">{i + 1}</td>
                        <td className="sa-cell-title">{r.name}{r.review_note && <div className="sa-cell-sub">{r.review_note}</div>}</td>
                        <td>{r.registration_number}</td>
                        <td className="small">{dateTime(r.marked_at)}</td>
                        <td className="small" style={{ textTransform: "capitalize" }}>{r.method.replace("_", " ")}</td>
                        <td><StatusBadge tone={STATUS_TONE[r.status]} icon={r.status === "verified" ? <Check size={13} /> : r.status === "flagged" ? <Flag size={13} /> : <X size={13} />}>{r.status === "verified" ? "Verified" : r.status === "flagged" ? "Flagged" : "Rejected"}</StatusBadge></td>
                        <td>
                          {r.status === "flagged" && (
                            <div className="sa-table-actions">
                              <button type="button" className="sa-btn primary sm" onClick={() => review(r.id, "accept")}>Accept</button>
                              <button type="button" className="sa-btn danger sm" onClick={() => review(r.id, "reject")}>Reject</button>
                            </div>
                          )}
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
