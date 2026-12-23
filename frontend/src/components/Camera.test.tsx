import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QrScanner } from "./Camera";

const decodeFromVideoDevice = vi.fn();

vi.mock("@zxing/browser", () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice(...args: unknown[]) {
      return decodeFromVideoDevice(...args);
    }
  },
}));

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, "mediaDevices", { value, configurable: true });
}

beforeEach(() => {
  decodeFromVideoDevice.mockReset();
  setMediaDevices({ getUserMedia: vi.fn() });
});

describe("QrScanner", () => {
  it("shows a permission message when the camera is denied", async () => {
    decodeFromVideoDevice.mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    render(<QrScanner onDecode={vi.fn()} paused={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/permission was denied/);
  });

  it("reports unsupported browsers without starting the reader", () => {
    setMediaDevices(undefined);
    render(<QrScanner onDecode={vi.fn()} paused={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/does not support camera access/);
    expect(decodeFromVideoDevice).not.toHaveBeenCalled();
  });

  it("passes each decoded QR text to the parent", async () => {
    decodeFromVideoDevice.mockImplementation(async (_device: unknown, _video: unknown, cb: (r: unknown) => void) => {
      cb({ getText: () => "TOKEN-1" });
      return { stop() {} };
    });
    const onDecode = vi.fn();
    render(<QrScanner onDecode={onDecode} paused={false} />);
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith("TOKEN-1"));
  });

  it("ignores decodes while paused", async () => {
    decodeFromVideoDevice.mockImplementation(async (_device: unknown, _video: unknown, cb: (r: unknown) => void) => {
      cb({ getText: () => "TOKEN-2" });
      return { stop() {} };
    });
    const onDecode = vi.fn();
    render(<QrScanner onDecode={onDecode} paused />);
    await waitFor(() => expect(decodeFromVideoDevice).toHaveBeenCalled());
    expect(onDecode).not.toHaveBeenCalled();
  });
});
