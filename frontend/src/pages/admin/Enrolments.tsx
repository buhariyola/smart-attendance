import { ClipboardList, FileUp, UserPlus } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Alert, EmptyState, LoadingBlock } from "../../components/Feedback";
import { Card, CardHead, PageHead } from "../../components/Ui";
import { useToast } from "../../components/Toast";
import { api, errorText } from "../../lib/api";

interface CourseOption { id: number; code: string; title: string }
interface EnrolmentRow { student_id: number; registration_number: string; name: string }
interface ImportResult { enrolled: number; already_enrolled: number; not_found: number; rows: number; not_found_sample: string[] }

export function AdminEnrolments() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [courses, setCourses] = useState<CourseOption[] | null>(null);
  const [courseId, setCourseId] = useState<string>(params.get("course") ?? "");
  const [rows, setRows] = useState<EnrolmentRow[] | null>(null);
  const [registration, setRegistration] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<CourseOption[]>("/admin/courses").then((c) => {
      setCourses(c);
      setCourseId((current) => current || String(c[0]?.id ?? ""));
    }).catch((e) => setError(errorText(e)));
  }, []);

  const loadRows = useCallback(async (id: string) => {
    if (!id) return setRows([]);
    setRows(null);
    try {
      setRows(await api<EnrolmentRow[]>(`/admin/courses/${id}/enrolments`));
      setError(null);
    } catch (err) {
      setError(errorText(err));
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void loadRows(courseId);
    setParams(courseId ? { course: courseId } : {}, { replace: true });
  }, [courseId, loadRows, setParams]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/courses/${courseId}/enrolments`, { method: "POST", json: { registration_number: registration.trim() } });
      toast.push(`${registration.trim()} enrolled.`);
      setRegistration("");
      await loadRows(courseId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function importCsv(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const form = new FormData();
    form.append("file", file, file.name);
    try {
      const r = await api<ImportResult>(`/admin/courses/${courseId}/enrolments/import`, { method: "POST", body: form });
      setResult(r);
      setFile(null);
      toast.push(`Import finished: ${r.enrolled} enrolled, ${r.not_found} not found.`, r.not_found ? "warn" : "ok");
      await loadRows(courseId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const course = courses?.find((c) => String(c.id) === courseId);

  return (
    <div>
      <PageHead eyebrow="Administration" title="Enrolments" subtitle="Enrol students one at a time, or import a CSV with one registration number per row."
        actions={courses && courses.length > 0 ? (
          <div className="sa-field" style={{ minWidth: 260 }}>
            <label htmlFor="e-course" className="visually-hidden">Course</label>
            <select id="e-course" className="sa-select" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}
            </select>
          </div>
        ) : undefined} />

      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}

      {!courses ? <LoadingBlock label="Loading courses" /> : courses.length === 0 ? (
        <EmptyState icon={<ClipboardList size={24} />} title="No courses yet">Create a course first, on the Courses page.</EmptyState>
      ) : (
        <div className="sa-grid-2" style={{ gridTemplateColumns: "minmax(300px, 1fr) minmax(0, 2fr)", alignItems: "start" }}>
          <div className="stack">
            <Card labelledBy="add-enrol">
              <CardHead id="add-enrol" title="Enrol a student" icon={<UserPlus size={18} />} />
              <form className="sa-card-body stack" onSubmit={add}>
                <div className="sa-field"><label htmlFor="e-reg">Registration number</label>
                  <input id="e-reg" className="sa-input" required placeholder="e.g. UG22CSC1043" value={registration}
                    onChange={(e) => setRegistration(e.target.value)} /></div>
                <button type="submit" className="sa-btn primary" disabled={busy || !registration.trim()}>Enrol student</button>
              </form>
            </Card>
            <Card labelledBy="import-heading">
              <CardHead id="import-heading" title="Import from CSV" icon={<FileUp size={18} />} sub="UTF-8 file, up to 2,000 rows" />
              <form className="sa-card-body stack" onSubmit={importCsv}>
                <p className="small muted">A header named registration_number is optional. Each row needs one registration number in the first column.</p>
                <div className="sa-field"><label htmlFor="e-file">CSV file</label>
                  <input id="e-file" type="file" accept=".csv,text/csv" className="sa-input" style={{ padding: 9 }}
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
                <button type="submit" className="sa-btn ghost" disabled={busy || !file}>Import enrolments</button>
                {result && (
                  <Alert tone={result.not_found ? "warn" : "ok"}>
                    {result.rows} rows: {result.enrolled} enrolled, {result.already_enrolled} already enrolled, {result.not_found} not found.
                    {result.not_found_sample.length > 0 && <div className="small" style={{ marginTop: 6 }}>Not found: {result.not_found_sample.join(", ")}</div>}
                  </Alert>
                )}
              </form>
            </Card>
          </div>

          <Card labelledBy="roster-heading">
            <CardHead id="roster-heading" title={course ? `${course.code} roster` : "Roster"} sub={rows ? `${rows.length} enrolled students` : undefined} />
            <div className="sa-card-body">
              {!rows ? <LoadingBlock label="Loading roster" /> : rows.length === 0 ? (
                <EmptyState icon={<ClipboardList size={24} />} title="No students enrolled yet">Add students with the form or import a CSV.</EmptyState>
              ) : (
                <div className="sa-table-wrap">
                  <table className="sa-table">
                    <caption className="visually-hidden">Enrolled students</caption>
                    <thead><tr><th scope="col">Registration number</th><th scope="col">Name</th></tr></thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.student_id}><td className="sa-cell-title">{r.registration_number}</td><td>{r.name}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
