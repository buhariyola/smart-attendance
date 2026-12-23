/** Maps browser camera failures to messages a person can act on. */
export function cameraSupported(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

export function describeCameraError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera permission was denied. Allow camera access in your browser settings and try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No suitable camera was found on this device.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is in use by another application. Close it and try again.";
    default:
      return "The camera could not be started.";
  }
}
