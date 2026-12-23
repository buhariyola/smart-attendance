import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, TriangleAlert } from "lucide-react";

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="row" role="status">
      <span className="sa-spinner" aria-hidden="true" />
      <span className="muted">{label}…</span>
    </div>
  );
}

export function Skeleton({ height = 16, width = "100%" }: { height?: number; width?: number | string }) {
  return <div className="sa-skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function LoadingBlock({ label = "Loading", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="stack" aria-busy="true">
      <Spinner label={label} />
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={18} width={`${92 - i * 14}%`} />)}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="sa-empty">
      <div className="sa-empty-icon">{icon}</div>
      <strong style={{ color: "var(--text)" }}>{title}</strong>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export type Tone = "ok" | "warn" | "bad" | "info";

const TONE_ICON = { ok: CheckCircle2, warn: TriangleAlert, bad: AlertTriangle, info: Info } as const;

/** Inline alert. `role` defaults to status for polite announcements; errors use alert. */
export function Alert({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = TONE_ICON[tone];
  return (
    <div className={`sa-alert ${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon size={18} aria-hidden="true" />
      <div className="grow">{children}</div>
    </div>
  );
}
