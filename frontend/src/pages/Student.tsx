import { BookMarked, CalendarCheck, CheckCircle2, FileCheck2, Percent, QrCode, ScanFace, ShieldCheck, TriangleAlert, UserCheck } from "lucide-react";
import QRCode from "qrcode";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { CameraCapture } from "../components/Camera";
import { Alert, LoadingBlock } from "../components/Feedback";
import { Card, CardHead, KpiCard, PageHead, StatusBadge, levelTone } from "../components/Ui";
import { Donut } from "../components/Charts";
import { useToast } from "../components/Toast";
import { api, errorText } from "../lib/api";
import { useAuth } from "../lib/auth";
import { firstName, pct } from "../lib/format";

interface CourseRow {
  course_id: number;
  code: string;
  title: string;
  held: number;
  attended: number;
  percentage: number | null;
  level: "none" | "ok" | "warning" | "alert";
}
interface Summary { threshold: number; courses: CourseRow[] }
interface ConsentState { consent_active: boolean }
interface QrPayload { token: string; qr_version: number }

const MIN_CAPTURES = 3;
const MAX_CAPTURES = 6;
const LEVEL_LABEL = { ok: "Satisfactory", warning: "Near threshold", alert: "Below threshold", none: "No sessions yet" } as const;

export function StudentDashboard() {
  const { user } = useAuth();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState<ConsentState | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [captures, setCaptures] = useState<Blob[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, qr, s] = await Promise.all([
        api<ConsentState>("/student/me/consent"),
        api<QrPayload>("/student/me/qr"),
        api<Summary>("/student/me/summary"),
      ]);
      setConsent(c);
      setSummary(s);
      setQrImage(await QRCode.toDataURL(qr.token, { errorCorrectionLevel: "Q", width: 240, margin: 1 }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const totals = useMemo(() => {
    const rows = summary?.courses ?? [];
    const held = rows.reduce((sum, r) => sum + r.held, 0);
    const attended = rows.reduce((sum, r) => sum + r.attended, 0);
    return { courses: rows.length, held, attended, missed: Math.max(0, held - attended), overall: held ? Math.round((attended * 1000) / held) / 10 : null };
  }, [summary]);

  const threshold = summary?.threshold ?? 75;
  const satisfactory = totals.overall !== null && totals.overall >= threshold;

  async function changeConsent(agree: boolean) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<ConsentState>("/student/me/consent", { method: "POST", json: { agree } });
      setConsent(result);
      setCaptures([]);
      toast.push(agree
        ? "Consent recorded. You can now capture your face for enrolment."
        : "Consent withdrawn. Your stored face data has been deleted.", agree ? "ok" : "warn");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitEnrolment(e: FormEvent) {
    e.preventDefault();
    const form = new FormData();
    captures.forEach((blob, i) => form.append("images", blob, `capture-${i + 1}.jpg`));
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ enrolled_templates: number }>("/student/me/face-enrolment", { method: "POST", body: form });
      setCaptures([]);
      toast.push(`Face enrolment complete: ${result.enrolled_templates} images stored as encrypted templates.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHead eyebrow={`Welcome back, ${firstName(user?.full_name ?? "")}`} title="Student dashboard"
        subtitle={`Registration number ${user?.login_name ?? ""}`} />
      {error && <div className="stack" style={{ marginBottom: 20 }}><Alert tone="bad">{error}</Alert></div>}
      {loading ? <LoadingBlock label="Loading your dashboard" rows={4} /> : (
        <>
          <div className="sa-grid-kpi">
            <KpiCard icon={<BookMarked size={20} />} label="Courses" value={totals.courses} />
            <KpiCard icon={<CalendarCheck size={20} />} label="Sessions held" value={totals.held} />
            <KpiCard icon={<UserCheck size={20} />} label="Attended" value={totals.attended} />
            <KpiCard icon={<Percent size={20} />} label="Overall attendance" value={totals.overall} suffix="%" />
          </div>

          <div className="sa-grid-3">
            <Card lift labelledBy="att-heading">
              <CardHead id="att-heading" title="My attendance" sub="Across all of your courses" />
              <div className="sa-card-body sa-donut-wrap">
                <Donut label={`Attended ${totals.attended} of ${totals.held} sessions`}
                  segments={[
                    { label: "Attended", value: totals.attended, color: "var(--gold-1)" },
                    { label: "Missed", value: totals.missed, color: "rgba(179, 58, 58, 0.8)" },
                  ]}
                  center={<div><div style={{ fontFamily: "var(--font-display)", fontSize: "2rem" }}>{pct(totals.overall)}</div><div className="small muted">attended</div></div>} />
                <div className="sa-legend">
                  <div><span><i style={{ background: "var(--gold-1)" }} />Attended</span><strong>{totals.attended}</strong></div>
                  <div><span><i style={{ background: "rgba(179, 58, 58, 0.8)" }} />Missed</span><strong>{totals.missed}</strong></div>
                  <div><span><i style={{ background: "var(--neutral-bg)" }} />Total sessions</span><strong>{totals.held}</strong></div>
                </div>
              </div>
            </Card>

            <Card lift labelledBy="status-heading">
              <CardHead id="status-heading" title="Attendance status" sub={`Threshold: ${threshold}%`} />
              <div className="sa-card-body sa-status-hero">
                {totals.overall === null ? (
                  <>
                    <div className="sa-status-icon neutral"><FileCheck2 size={28} aria-hidden="true" /></div>
                    <strong>No sessions yet</strong>
                    <p className="muted">Your status appears once your lecturer holds the first session.</p>
                  </>
                ) : satisfactory ? (
                  <>
                    <div className="sa-status-icon ok"><CheckCircle2 size={30} aria-hidden="true" /></div>
                    <strong>Satisfactory</strong>
                    <p className="muted">You are at {totals.overall}%, above the {threshold}% threshold.</p>
                  </>
                ) : (
                  <>
                    <div className="sa-status-icon warn"><TriangleAlert size={30} aria-hidden="true" /></div>
                    <strong>Below threshold</strong>
                    <p className="muted">You are at {totals.overall}%. The threshold is {threshold}%.</p>
                  </>
                )}
                {totals.overall !== null && (
                  <div className="sa-progress sa-threshold-meter" style={{ width: "100%" }} role="meter"
                    aria-label="Overall attendance" aria-valuenow={totals.overall} aria-valuemin={0} aria-valuemax={100}>
                    <span style={{ width: `${totals.overall}%` }} />
                    <div className="mark" style={{ left: `${threshold}%` }} aria-hidden="true" />
                  </div>
                )}
              </div>
            </Card>

            <Card lift labelledBy="qr-heading">
              <CardHead id="qr-heading" title="My QR code" sub="Show this when you arrive" icon={<QrCode size={18} />} />
              <div className="sa-card-body" style={{ textAlign: "center" }}>
                {qrImage ? (
                  <img src={qrImage} alt="Your signed attendance QR code" className="sa-qr" width={240} height={240} />
                ) : (
                  <p className="muted">QR code unavailable.</p>
                )}
                <p className="small muted" style={{ marginTop: 14 }}>Your code is personal. Do not share a screenshot of it.</p>
              </div>
            </Card>
          </div>

          <div className="sa-grid-2" style={{ marginTop: 20 }}>
            <Card labelledBy="courses-heading" className="sa-span-2">
              <CardHead id="courses-heading" title="My courses" sub="Sessions and attendance per course" />
              <div className="sa-card-body">
                {summary?.courses.filter((c) => c.level === "alert").map((c) => (
                  <div key={c.course_id} className="stack" style={{ marginBottom: 12 }}>
                    <Alert tone="bad">{c.code}: attendance {c.percentage}% is below the {summary.threshold}% threshold.</Alert>
                  </div>
                ))}
                {summary?.courses.filter((c) => c.level === "warning").map((c) => (
                  <div key={c.course_id} className="stack" style={{ marginBottom: 12 }}>
                    <Alert tone="warn">{c.code}: attendance {c.percentage}% is within 5 points of the {summary.threshold}% threshold.</Alert>
                  </div>
                ))}
                {summary && summary.courses.length === 0 ? (
                  <p className="muted">You are not enrolled in any courses yet.</p>
                ) : (
                  <div className="sa-table-wrap">
                    <table className="sa-table">
                      <caption className="visually-hidden">Attendance by course</caption>
                      <thead>
                        <tr>
                          <th scope="col">Code</th><th scope="col">Course title</th>
                          <th scope="col" className="num">Sessions</th><th scope="col" className="num">Attended</th>
                          <th scope="col" className="num">Percentage</th><th scope="col">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary?.courses.map((c) => (
                          <tr key={c.course_id}>
                            <td className="sa-cell-title">{c.code}</td>
                            <td>{c.title}</td>
                            <td className="num">{c.held}</td>
                            <td className="num">{c.attended}</td>
                            <td className="num">{pct(c.percentage)}</td>
                            <td><StatusBadge tone={levelTone(c.level)}>{LEVEL_LABEL[c.level]}</StatusBadge></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Card>
          </div>

          <div className="sa-grid-2" style={{ marginTop: 20 }}>
            <Card labelledBy="consent-heading">
              <CardHead id="consent-heading" title="Facial recognition consent" icon={<ShieldCheck size={18} />} />
              <div className="sa-card-body stack">
                {consent?.consent_active ? (
                  <>
                    <Alert tone="ok">Consent is active. Your face is used only to confirm your attendance at sessions.</Alert>
                    <div><button type="button" className="sa-btn danger" disabled={busy} onClick={() => changeConsent(false)}>
                      Withdraw consent and delete my face data
                    </button></div>
                  </>
                ) : (
                  <>
                    <p className="muted">
                      With your consent, the system compares a photo of your face with the enrolment images you provide,
                      to confirm your attendance. Enrolment images become encrypted templates and the photos themselves are
                      not kept. You can withdraw consent at any time, which deletes your templates. QR-only attendance
                      remains possible and is flagged for review.
                    </p>
                    <div><button type="button" className="sa-btn primary" disabled={busy} onClick={() => changeConsent(true)}>
                      I give consent for face enrolment
                    </button></div>
                  </>
                )}
              </div>
            </Card>

            <Card labelledBy="enrol-heading">
              <CardHead id="enrol-heading" title="Face enrolment" sub={consent?.consent_active ? `${captures.length} of ${MAX_CAPTURES} captured` : "Available after you give consent"} icon={<ScanFace size={18} />} />
              <div className="sa-card-body stack">
                {consent?.consent_active ? (
                  <>
                    <p className="muted small">Capture {MIN_CAPTURES} to {MAX_CAPTURES} photos, turning your head slightly between them.</p>
                    <div className="sa-progress" aria-hidden="true"><span style={{ width: `${(captures.length / MAX_CAPTURES) * 100}%` }} /></div>
                    {captures.length < MAX_CAPTURES ? (
                      <CameraCapture label={`Capture photo ${captures.length + 1}`}
                        onCapture={(blob) => setCaptures((prev) => [...prev, blob])} />
                    ) : (
                      <Alert tone="info">All photos captured. Submit them or start again.</Alert>
                    )}
                    <form onSubmit={submitEnrolment} className="row">
                      <button type="submit" className="sa-btn primary" disabled={busy || captures.length < MIN_CAPTURES}>
                        {busy ? "Submitting…" : "Submit enrolment"}
                      </button>
                      <button type="button" className="sa-btn ghost" disabled={busy || captures.length === 0}
                        onClick={() => setCaptures([])}>Start again</button>
                    </form>
                  </>
                ) : (
                  <p className="muted">Give consent first. Enrolment captures stay on this device until they are submitted.</p>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
