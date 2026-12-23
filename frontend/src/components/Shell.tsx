import { Bell, BookOpen, ChevronDown, ClipboardList, Flag, GraduationCap, LayoutDashboard, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, ScrollText, Settings, ShieldCheck, Sun, Users, BarChart3, type LucideIcon } from "lucide-react";

import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Role, useAuth } from "../lib/auth";
import { ROLE_LABEL, initials } from "../lib/format";
import { applyTheme, currentTheme, type ResolvedTheme } from "../lib/theme";


interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean }

const NAV: Record<Role, NavItem[]> = {
  student: [
    { to: "/student", label: "My dashboard", icon: LayoutDashboard, end: true },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  lecturer: [
    { to: "/lecturer", label: "Dashboard", icon: LayoutDashboard, end: true },
    { to: "/lecturer/flagged", label: "Flagged records", icon: Flag },
    { to: "/reports", label: "Reports", icon: BarChart3 },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  administrator: [
    { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
    { to: "/admin/users", label: "Users", icon: Users },
    { to: "/admin/courses", label: "Courses", icon: BookOpen },
    { to: "/admin/enrolments", label: "Enrolments", icon: ClipboardList },
    { to: "/reports", label: "Reports", icon: BarChart3 },
    { to: "/admin/audit", label: "Audit log", icon: ScrollText },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
};

const NOTIFY: Record<Role, { to: string; label: string }> = {
  student: { to: "/student", label: "View your attendance" },
  lecturer: { to: "/lecturer/flagged", label: "Review flagged records" },
  administrator: { to: "/admin/audit", label: "View audit log" },
};

export function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [theme, setTheme] = useState<ResolvedTheme>(currentTheme);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setDrawer(false); setMenu(false); }, [location.pathname]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [menu]);

  if (!user) return null;
  const items = NAV[user.role];
  const notify = NOTIFY[user.role];

  function toggleTheme() {
    const next: ResolvedTheme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  }

  async function signOut() {
    await logout();
    navigate("/login", { replace: true });
  }

  const today = new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

  return (
    <div className={`sa-shell ${collapsed ? "collapsed" : ""}`}>
      <a href="#main" className="visually-hidden">Skip to content</a>
      <div className={`sa-overlay ${drawer ? "open" : ""}`} onClick={() => setDrawer(false)} aria-hidden="true" />
      <aside className={`sa-sidebar ${drawer ? "open" : ""}`} aria-label="Main navigation">
        <div className="sa-brand">
          <div className="sa-seal" aria-hidden="true"><GraduationCap size={22} /></div>
          <div className="sa-brand-text">
            <div className="sa-brand-title">Smart Attendance</div>
            <div className="sa-brand-sub">Northwest University Kano</div>
          </div>
        </div>
        <span className="sa-role-pill"><ShieldCheck size={13} aria-hidden="true" /><span>{ROLE_LABEL[user.role]}</span></span>
        <nav className="sa-nav">
          {items.map(({ to, label, icon: IconC, end }) => (
            <NavLink key={to} to={to} end={end} title={label}>
              <IconC size={18} aria-hidden={true} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sa-sidebar-foot">
          <button type="button" className="sa-btn ghost block sa-signout" onClick={signOut}>
            <LogOut size={17} aria-hidden="true" /><span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="sa-main">
        <header className="sa-topbar">
          <button type="button" className="sa-icon-btn sa-menu-btn" aria-label="Open navigation" onClick={() => setDrawer(true)}>
            <Menu size={20} aria-hidden="true" />
          </button>
          <button type="button" className="sa-icon-btn sa-collapse-btn" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((c) => !c)}>
            {collapsed ? <PanelLeftOpen size={19} aria-hidden="true" /> : <PanelLeftClose size={19} aria-hidden="true" />}
          </button>
          <div className="grow" />
          <span className="sa-date">{today}</span>
          <button type="button" className="sa-icon-btn" onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
            {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
          <button type="button" className="sa-icon-btn" aria-label={notify.label} title={notify.label}
            onClick={() => navigate(notify.to)}>
            <Bell size={18} aria-hidden="true" />
          </button>
          <div className="sa-user" ref={menuRef}>
            <button type="button" className="sa-user-btn" aria-haspopup="menu" aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}>
              <span className="sa-avatar" aria-hidden="true">{initials(user.full_name)}</span>
              <span className="sa-user-meta"><strong>{user.full_name}</strong><span>{ROLE_LABEL[user.role]}</span></span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {menu && (
              <div className="sa-menu" role="menu">
                <NavLink to="/settings" role="menuitem"><Settings size={17} aria-hidden="true" />Settings</NavLink>
                <button type="button" role="menuitem" onClick={signOut}><LogOut size={17} aria-hidden="true" />Sign out</button>
              </div>
            )}
          </div>
        </header>
        <main className="sa-content" id="main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
