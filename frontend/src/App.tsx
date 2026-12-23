import { Navigate, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { EmptyState, Spinner } from "./components/Feedback";
import { AppShell } from "./components/Shell";
import { ToastProvider } from "./components/Toast";
import { AuthProvider, Role, homeFor, useAuth } from "./lib/auth";
import { SearchX } from "lucide-react";
import { LoginPage, ChangePasswordPage } from "./pages/Login";
import { LecturerDashboard } from "./pages/Lecturer";
import { SessionPage } from "./pages/Session";
import { StudentDashboard } from "./pages/Student";
import { FlaggedPage } from "./pages/Flagged";
import { ReportsPage } from "./pages/Reports";
import { SettingsPage } from "./pages/Settings";
import { AdminOverview } from "./pages/admin/Overview";
import { AdminUsers } from "./pages/admin/Users";
import { AdminCourses } from "./pages/admin/Courses";
import { AdminEnrolments } from "./pages/admin/Enrolments";
import { AdminAudit } from "./pages/admin/Audit";

const ALL_ROLES: Role[] = ["student", "lecturer", "administrator"];

/** Role guard. Wrong-role users go to their own area; signed-out users go to sign-in. */
function Guard({ roles, allowPending = false, children }: { roles: Role[]; allowPending?: boolean; children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="sa-centered"><Spinner label="Checking your session" /></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  if (user.must_change_password && !allowPending) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <div className="sa-centered"><Spinner label="Loading" /></div>;
  return <Navigate to={user ? (user.must_change_password ? "/change-password" : homeFor(user.role)) : "/login"} replace />;
}

function NotFound() {
  return (
    <div className="stack">
      <EmptyState icon={<SearchX size={26} />} title="Page not found">
        The page you asked for does not exist. Use the sidebar to get back to your area.
      </EmptyState>
    </div>
  );
}

function AppRoutes() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Guard roles={ALL_ROLES} allowPending><AppShell /></Guard>}>
            <Route path="/change-password" element={<ChangePasswordPage />} />
            <Route path="/student" element={<Guard roles={["student"]}><StudentDashboard /></Guard>} />
            <Route path="/lecturer" element={<Guard roles={["lecturer"]}><LecturerDashboard /></Guard>} />
            <Route path="/lecturer/sessions/:id" element={<Guard roles={["lecturer"]}><SessionPage /></Guard>} />
            <Route path="/lecturer/flagged" element={<Guard roles={["lecturer"]}><FlaggedPage /></Guard>} />
            <Route path="/reports" element={<Guard roles={["lecturer", "administrator"]}><ReportsPage /></Guard>} />
            <Route path="/settings" element={<Guard roles={ALL_ROLES}><SettingsPage /></Guard>} />
            <Route path="/admin" element={<Guard roles={["administrator"]}><AdminOverview /></Guard>} />
            <Route path="/admin/users" element={<Guard roles={["administrator"]}><AdminUsers /></Guard>} />
            <Route path="/admin/courses" element={<Guard roles={["administrator"]}><AdminCourses /></Guard>} />
            <Route path="/admin/enrolments" element={<Guard roles={["administrator"]}><AdminEnrolments /></Guard>} />
            <Route path="/admin/audit" element={<Guard roles={["administrator"]}><AdminAudit /></Guard>} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </ToastProvider>
    </AuthProvider>
  );
}

export { AppRoutes };
export default AppRoutes;
