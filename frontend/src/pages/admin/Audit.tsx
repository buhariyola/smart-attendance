import { ScrollText, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyState, Alert, LoadingBlock } from "../../components/Feedback";
import { Card, CardHead, PageHead, StatusBadge } from "../../components/Ui";
import { api, errorText } from "../../lib/api";
import { dateTime } from "../../lib/format";

interface AuditRow {
  id: number; user_id: number | null; action: string; target_type: string | null; target_id: string | null;
  ip_address: string | null; created_at: string | null; details: Record<string, unknown> | null;
}

export function AdminAudit() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<AuditRow[]>("/admin/audit-log").then(setRows).catch((e) => setError(errorText(e)));
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter((r) => !q || r.action.toLowerCase().includes(q) || `${r.target_type ?? ""}`.toLowerCase().includes(q)
      || `${r.user_id ?? ""}`.includes(q));
  }, [rows, query]);

  return (
    <div>
      <PageHead eyebrow="Administration" title="Audit log" subtitle="The latest 200 recorded events. The log is append-only." />
      {error && <div className="stack" style={{ marginBottom: 18 }}><Alert tone="bad">{error}</Alert></div>}
      <Card labelledBy="audit-list">
        <CardHead id="audit-list" title="Events" sub={rows ? `${visible.length} shown` : undefined}
          actions={<div className="sa-search" style={{ width: "min(300px, 100%)" }}>
            <Search size={16} aria-hidden="true" />
            <label htmlFor="audit-q" className="visually-hidden">Filter events</label>
            <input id="audit-q" className="sa-input" placeholder="Filter by action, target or user ID" value={query} onChange={(e) => setQuery(e.target.value)} /></div>} />
        <div className="sa-card-body">
          {!rows ? <LoadingBlock label="Loading audit log" /> : visible.length === 0 ? (
            <EmptyState icon={<ScrollText size={24} />} title="No events match">Clear the filter to see every event.</EmptyState>
          ) : (
            <div className="sa-table-wrap">
              <table className="sa-table">
                <caption className="visually-hidden">Audit events</caption>
                <thead><tr><th scope="col">Time</th><th scope="col">User</th><th scope="col">Action</th><th scope="col">Target</th><th scope="col">IP address</th><th scope="col">Details</th></tr></thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id}>
                      <td className="small" style={{ whiteSpace: "nowrap" }}>{dateTime(r.created_at)}</td>
                      <td>{r.user_id ? `User #${r.user_id}` : "System"}</td>
                      <td><StatusBadge tone={r.action.includes("denied") || r.action.includes("failure") ? "bad" : "neutral"}>{r.action}</StatusBadge></td>
                      <td className="small">{r.target_type ? `${r.target_type} ${r.target_id ?? ""}` : "—"}</td>
                      <td className="small muted">{r.ip_address ?? "—"}</td>
                      <td className="small muted" style={{ maxWidth: 260, wordBreak: "break-word" }}>{r.details ? JSON.stringify(r.details) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
