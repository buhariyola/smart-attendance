import { BrowserQRCodeReader, IScannerControls } from "@zxing/browser";
import { Camera, ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cameraSupported, describeCameraError } from "../lib/camera";
import { Alert } from "./Feedback";

const UNSUPPORTED = "This browser does not support camera access.";

function Corners() {
  return (
    <>
      <span className="sa-corners-r" aria-hidden="true" />
      <span className="sa-corners" aria-hidden="true" />
    </>
  );
}

/** Live camera preview that captures one JPEG per click. */
export function CameraCapture({ onCapture, label, ring = false }: {
  onCapture: (blob: Blob) => void; label: string; ring?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cameraSupported()) {
      setError(UNSUPPORTED);
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
        setReady(true);
      })
      .catch((e: unknown) => setError(describeCameraError(e)));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function capture() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    canvas.toBlob((blob) => blob && onCapture(blob), "image/jpeg", 0.92);
  }

  return (
    <div className="stack">
      {error && <Alert tone="bad">{error}</Alert>}
      <div className="sa-frame">
        <video ref={video} playsInline muted aria-label="Camera preview" />
        <Corners />
        {ring && <span className="sa-face-ring" aria-hidden="true" />}
        {!ready && !error && <div className="sa-frame-empty">Starting camera…</div>}
      </div>
      <button type="button" className="sa-btn primary block" onClick={capture} disabled={!ready}>
        <Camera size={18} aria-hidden="true" />
        {label}
      </button>
    </div>
  );
}

/** Continuous QR scanner backed by @zxing/browser. Decodes are ignored while `paused`. */
export function QrScanner({ onDecode, paused }: { onDecode: (text: string) => void; paused: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const onDecodeRef = useRef(onDecode);
  const pausedRef = useRef(paused);
  onDecodeRef.current = onDecode;
  pausedRef.current = paused;
  const [status, setStatus] = useState<"starting" | "scanning" | "error">("starting");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cameraSupported()) {
      setStatus("error");
      setError(UNSUPPORTED);
      return;
    }
    let cancelled = false;
    let controls: IScannerControls | undefined;
    const reader = new BrowserQRCodeReader();
    reader
      .decodeFromVideoDevice(undefined, video.current ?? undefined, (result) => {
        if (result && !pausedRef.current) onDecodeRef.current(result.getText());
      })
      .then((c) => {
        if (cancelled) c.stop();
        else {
          controls = c;
          setStatus("scanning");
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setStatus("error");
          setError(describeCameraError(e));
        }
      });
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, []);

  return (
    <div className="stack">
      {error && <Alert tone="bad">{error}</Alert>}
      <div className="sa-frame">
        <video ref={video} playsInline muted aria-label="QR scanner preview" />
        <Corners />
        {status === "scanning" && <span className="sa-laser" aria-hidden="true" />}
        {status === "starting" && <div className="sa-frame-empty">Starting camera…</div>}
      </div>
      <p className="small muted row" aria-live="polite" style={{ gap: 6 }}>
        {status === "scanning" && <><ScanLine size={15} aria-hidden="true" /> Point the camera at the student's QR code.</>}
      </p>
    </div>
  );
}
