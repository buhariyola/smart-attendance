import { describe, expect, it } from "vitest";
import { describeCameraError } from "./camera";

describe("describeCameraError", () => {
  it("explains a denied camera permission", () => {
    expect(describeCameraError({ name: "NotAllowedError" })).toMatch(/permission was denied/);
  });
  it("explains that no camera exists", () => {
    expect(describeCameraError({ name: "NotFoundError" })).toMatch(/No suitable camera/);
  });
  it("explains that another app holds the camera", () => {
    expect(describeCameraError({ name: "NotReadableError" })).toMatch(/in use by another application/);
  });
  it("falls back to a generic message for unknown failures", () => {
    expect(describeCameraError(new TypeError("boom"))).toMatch(/could not be started/);
  });
});
