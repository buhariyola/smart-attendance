import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";

const STUDENT = { id: 1, role: "student", login_name: "NWU/CS/2024/001", full_name: "Demo Student", must_change_password: false };
const LECTURER = { id: 2, role: "lecturer", login_name: "LEC-001", full_name: "Demo Lecturer", must_change_password: false };
const NEW_LECTURER = { ...LECTURER, must_change_password: true };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Answers /auth/me with the given user; any other call returns an empty success. */
function signedInAs(user: unknown | null) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) {
      return user ? json(user) : json({ error: { code: "unauthenticated", message: "Sign in required" } }, 401);
    }
    if (url.endsWith("/student/me/summary")) return json({ threshold: 75, courses: [] });
    if (url.endsWith("/student/me/consent")) return json({ consent_active: false });
    if (url.endsWith("/student/me/qr")) return json({ token: "test-token", qr_version: 1 });
    return json([]);
  }));
}

function renderAt(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
}

afterEach(() => vi.unstubAllGlobals());

describe("sign-in page", () => {
  it("labels the identifier field 'Registration number or username'", async () => {
    signedInAs(null);
    renderAt("/login");
    expect(await screen.findByLabelText("Registration number or username")).toBeInTheDocument();
  });
});

describe("role-based navigation", () => {
  it("sends signed-out users to the sign-in page", async () => {
    signedInAs(null);
    renderAt("/student");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("keeps a lecturer out of the student area", async () => {
    signedInAs(LECTURER);
    renderAt("/student");
    expect(await screen.findByRole("heading", { name: "Lecturer dashboard" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Student dashboard" })).not.toBeInTheDocument();
  });

  it("lets a student reach the student dashboard", async () => {
    signedInAs(STUDENT);
    renderAt("/student");
    expect(await screen.findByRole("heading", { name: "Student dashboard" })).toBeInTheDocument();
  });

  it("forces a temporary-password account to change its password first", async () => {
    signedInAs(NEW_LECTURER);
    renderAt("/lecturer");
    expect(await screen.findByRole("heading", { name: "Change your password" })).toBeInTheDocument();
  });
});
