import { BookOpen, Plus, Users } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, EmptyState, LoadingBlock } from "../../components/Feedback";
import { Card, CardHead, PageHead } from "../../components/Ui";
import { useToast } from "../../components/Toast";
import { api, errorText } from "../../lib/api";

interface CourseRow { id: number; code: string; title: string; lecturer_name: string | null; enrolled: number }
interface Lecturer { id: number; login_name: string; full_name: string }

export function AdminCourses() {
  const toast = useToast();
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [lecturers, setLecturers] = useState<Lecturer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ code: "", title: "", lecturer_login_name: "" });

  const load = useCallback(async () => {
    try {
      const [c, l] = await Promise.all([api<CourseRow[]>("/admin/courses"), api<Lecturer[]>("/admin/lecturers")]);
      setCourses(c);
      setLecturers(l);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const course = await api<CourseRow>("/admin/courses", { method: "POST", json: form });
      toast.push(`${course.code} created.`);
      setForm({ code: "", title: "", lecturer_login_name: "" });
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHead eyebrow="Administration" title="Courses" subtitle="Create courses and assign a lecturer. Enrol students from the Enrolments page." />
      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}
      <div className="sa-grid-2" style={{ gridTemplateColumns: "minmax(300px, 1fr) minmax(0, 2fr)", alignItems: "start" }}>
        <Card labelledBy="new-course">
          <CardHead id="new-course" title="Add a course" icon={<Plus size={18} />} />
          <form className="sa-card-body stack" onSubmit={create}>
            <div className="sa-field"><label htmlFor="c-code">Course code</label>
              <input id="c-code" className="sa-input" required maxLength={20} placeholder="e.g. CSC403" value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
            <div className="sa-field"><label htmlFor="c-title">Course title</label>
              <input id="c-title" className="sa-input" required maxLength={200} value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
            <div className="sa-field"><label htmlFor="c-lecturer">Lecturer</label>
              <select id="c-lecturer" className="sa-select" required value={form.lecturer_login_name}
                onChange={(e) => setForm({ ...form, lecturer_login_name: e.target.value })}>
                <option value="">Choose a lecturer</option>
                {lecturers.map((l) => <option key={l.id} value={l.login_name}>{l.full_name} ({l.login_name})</option>)}
              </select>
              {lecturers.length === 0 && <span className="small muted">Add a lecturer account first, on the Users page.</span>}</div>
            <button type="submit" className="sa-btn primary" disabled={busy || lecturers.length === 0}>Create course</button>
          </form>
        </Card>

        <Card labelledBy="courses-list">
          <CardHead id="courses-list" title="All courses" sub={courses ? `${courses.length} courses` : undefined} />
          <div className="sa-card-body">
            {!courses ? <LoadingBlock label="Loading courses" /> : courses.length === 0 ? (
              <EmptyState icon={<BookOpen size={24} />} title="No courses yet">Create the first course with the form.</EmptyState>
            ) : (
              <div className="sa-table-wrap">
                <table className="sa-table">
                  <caption className="visually-hidden">Courses</caption>
                  <thead><tr><th scope="col">Code</th><th scope="col">Title</th><th scope="col">Lecturer</th><th scope="col" className="num">Enrolled</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
                  <tbody>
                    {courses.map((c) => (
                      <tr key={c.id}>
                        <td className="sa-cell-title">{c.code}</td>
                        <td>{c.title}</td>
                        <td>{c.lecturer_name ?? <span className="muted">Unassigned</span>}</td>
                        <td className="num"><span className="row" style={{ justifyContent: "flex-end", gap: 6 }}><Users size={14} aria-hidden="true" />{c.enrolled}</span></td>
                        <td><div className="sa-table-actions"><Link className="sa-btn ghost sm" to={`/admin/enrolments?course=${c.id}`}>Manage enrolments</Link></div></td>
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
