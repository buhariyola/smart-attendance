import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTheme, getStoredTheme } from "./theme";

function stubPrefersDark(dark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: dark, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => localStorage.clear());

describe("theme", () => {
  it("defaults to dark burgundy when nothing is stored", () => {
    expect(getStoredTheme()).toBe("dark");
  });

  it("persists an explicit dark choice and applies it", () => {
    stubPrefersDark(false);
    applyTheme("dark");
    expect(localStorage.getItem("sa-theme")).toBe("dark");
    expect(getStoredTheme()).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("applies light even when the system prefers dark", () => {
    stubPrefersDark(true);
    applyTheme("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  it("follows the system preference when set to system", () => {
    stubPrefersDark(true);
    applyTheme("system");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });
});
