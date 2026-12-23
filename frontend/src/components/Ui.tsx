import type { ReactNode } from "react";
import { useCountUp } from "../lib/format";

export function Card({ children, className = "", lift = false, id, labelledBy }: {
  children: ReactNode; className?: string; lift?: boolean; id?: string; labelledBy?: string;
}) {
  return (
    <section className={`sa-card ${lift ? "lift" : ""} ${className}`} id={id} aria-labelledby={labelledBy}>
      {children}
    </section>
  );
}

export function CardHead({ title, sub, id, actions, icon }: {
  title: string; sub?: string; id?: string; actions?: ReactNode; icon?: ReactNode;
}) {
  return (
    <div className="sa-card-head">
      <div className="row" style={{ gap: 12 }}>
        {icon && <span className="sa-kpi-icon" style={{ width: 36, height: 36, borderRadius: 12 }} aria-hidden="true">{icon}</span>}
        <div>
          <h2 id={id} style={{ fontSize: "1.15rem" }}>{title}</h2>
          {sub && <p className="sa-card-sub">{sub}</p>}
        </div>
      </div>
      {actions}
    </div>
  );
}

export function KpiCard({ icon, label, value, suffix = "" }: {
  icon: ReactNode; label: string; value: number | null; suffix?: string;
}) {
  const counted = useCountUp(value ?? 0);
  return (
    <div className="sa-card lift sa-kpi">
      <div className="sa-kpi-top">
        <span className="sa-kpi-icon" aria-hidden="true">{icon}</span>
      </div>
      <div>
        <div className="sa-kpi-value" aria-live="off">
          {value === null ? "—" : counted}
          {value !== null && suffix && <span style={{ fontSize: "1rem", marginLeft: 3 }}>{suffix}</span>}
        </div>
        <div className="sa-kpi-label">{label}</div>
      </div>
    </div>
  );
}

export function StatusBadge({ tone, children, icon, live = false }: {
  tone: "ok" | "warn" | "bad" | "neutral"; children: ReactNode; icon?: ReactNode; live?: boolean;
}) {
  return (
    <span className={`sa-badge ${tone}`}>
      {live ? <span className="sa-dot" aria-hidden="true" /> : icon}
      {children}
    </span>
  );
}

export function levelTone(level: "none" | "ok" | "warning" | "alert"): "ok" | "warn" | "bad" | "neutral" {
  return level === "ok" ? "ok" : level === "warning" ? "warn" : level === "alert" ? "bad" : "neutral";
}

export function PageHead({ eyebrow, title, subtitle, actions }: {
  eyebrow?: string; title: string; subtitle?: ReactNode; actions?: ReactNode;
}) {
  return (
    <header className="sa-page-head">
      <div>
        {eyebrow && <div className="sa-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p className="muted" style={{ marginTop: 8 }}>{subtitle}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}
