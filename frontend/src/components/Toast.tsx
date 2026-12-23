import { CheckCircle2, TriangleAlert, X, AlertTriangle } from "lucide-react";
import { createContext, ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { Tone } from "./Feedback";

interface ToastItem { id: number; tone: Tone; text: string }
interface ToastApi { push: (text: string, tone?: Tone) => void }

const ToastContext = createContext<ToastApi | null>(null);
const ICON = { ok: CheckCircle2, warn: TriangleAlert, bad: AlertTriangle, info: CheckCircle2 } as const;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);

  const push = useCallback((text: string, tone: Tone = "ok") => {
    const id = nextId.current++;
    setItems((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => dismiss(id), tone === "bad" ? 7000 : 4500);
  }, [dismiss]);

  const api = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="sa-toasts" aria-live="polite">
        {items.map((t) => {
          const Icon = ICON[t.tone];
          return (
            <div key={t.id} className={`sa-toast ${t.tone === "info" ? "" : t.tone}`} role="status">
              <Icon size={18} aria-hidden="true" />
              <span>{t.text}</span>
              <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
