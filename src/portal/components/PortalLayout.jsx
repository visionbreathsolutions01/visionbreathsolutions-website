import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CheckSquare,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  FileText,
  FolderLock,
  Globe,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";
import logo from "../../assests/vbs-logo-nav.png";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { useCommSocket } from "../lib/commSocket";
import { formatDateTimeIst } from "../lib/format";

const NAV_GROUPS = [
  {
    label: "Overview",
    items: [
      { to: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard, perm: "dashboard.view" },
      { to: "/admin/reports", label: "Reports", icon: BarChart3, perm: "reports.read" },
    ],
  },
  {
    label: "Communication",
    items: [
      { to: "/admin/communication", label: "Communication & Meetings", icon: MessageSquare, perm: "communication.use" },
    ],
  },
  {
    label: "CRM & Delivery",
    items: [
      { to: "/admin/clients", label: "Clients", icon: Building2, perm: "clients.read" },
      { to: "/admin/projects", label: "Projects", icon: Briefcase, perm: "projects.read" },
      { to: "/admin/services", label: "Services", icon: Layers, perm: "services.read" },
      { to: "/admin/tasks", label: "Tasks", icon: CheckSquare, perm: "tasks.read" },
      { to: "/admin/portfolio", label: "Public Portfolio", icon: Globe, perm: "portfolio.read" },
    ],
  },
  {
    label: "Finance",
    items: [
      { to: "/admin/payments", label: "Payments", icon: CreditCard, perm: "payments.read" },
      { to: "/admin/invoices", label: "Invoices", icon: FileSpreadsheet, perm: "invoices.read" },
      { to: "/admin/amc", label: "AMC Contracts", icon: RefreshCw, perm: "amc.read" },
      { to: "/admin/expenses", label: "Expenses", icon: Receipt, perm: "expenses.read" },
    ],
  },
  {
    label: "Operations & Admin",
    items: [
      { to: "/admin/team", label: "Team", icon: Users, perm: "team.read" },
      { to: "/admin/activity", label: "Audit Logs", icon: Activity, perm: "activity.read" },
      { to: "/admin/settings", label: "Settings", icon: Settings, perm: null },
    ],
  },
];

const ROUTE_TITLES = {
  dashboard: "Executive Dashboard",
  communication: "Communication & Meetings",
  clients: "Clients CRM",
  projects: "Projects",
  services: "Services",
  payments: "Payments & Receivables",
  invoices: "Invoices",
  amc: "AMC Contracts",
  expenses: "Expenses",
  team: "Team & Partners",
  tasks: "Task Tracker",
  documents: "Private Documents",
  portfolio: "Public Portfolio",
  reports: "Reports & Analytics",
  activity: "Activity & Audit Logs",
  settings: "Settings & Access Control",
};

const PortalLayout = () => {
  const { user, logout, hasPermission } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("vbs_portal_theme") || "dark";
    } catch {
      return "dark";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("vbs_portal_theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    setSidebarOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
  }, [location.pathname]);

  const loadNotifications = async () => {
    try {
      const data = await api.get("/notifications?limit=15");
      setNotifications(data.items || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // ignore transient errors
    }
  };

  const { socket } = useCommSocket(Boolean(user));

  useEffect(() => {
    if (!user) return;
    loadNotifications();
    const timer = setInterval(loadNotifications, 60000);
    return () => clearInterval(timer);
  }, [user]);

  useEffect(() => {
    if (!socket) return undefined;
    const onNewNotif = () => loadNotifications();
    socket.on("notification:new", onNewNotif);
    return () => socket.off("notification:new", onNewNotif);
  }, [socket]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sidebarOpen]);

  const markRead = async (id) => {
    await api.patch(`/notifications/${id}/read`);
    loadNotifications();
  };

  const markAllRead = async () => {
    await api.patch("/notifications/read-all");
    loadNotifications();
  };

  const handleLogout = async () => {
    await logout();
    navigate("/admin/login", { replace: true });
  };

  const segments = location.pathname.replace(/^\/admin\/?/, "").split("/").filter(Boolean);
  const sectionKey = segments[0] || "dashboard";

  const renderNav = () => (
    <nav aria-label="Portal navigation" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => {
        const visible = group.items.filter((i) => !i.perm || hasPermission(i.perm));
        if (!visible.length) return null;
        return (
          <div key={group.label}>
            <p className="px-3 mb-2 font-mono text-[0.625rem] uppercase tracking-[0.14em] text-ink-500">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {visible.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      className={({ isActive }) =>
                        `group flex items-center gap-2.5 rounded-md px-3 py-2 text-[0.84375rem] transition-all duration-150 ${
                          isActive
                            ? "bg-brand-600/20 text-white border border-brand-500/35 font-medium shadow-sm"
                            : "text-ink-300 border border-transparent hover:bg-[#27272a] hover:text-white hover:border-[#3f3f46] hover:translate-x-0.5 hover:shadow-sm"
                        }`
                      }
                    >
                      <Icon size={16} strokeWidth={1.8} className="shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="portal-root flex min-h-screen" data-portal-theme={theme}>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-ink-800 bg-ink-950">
        <div className="flex h-16 items-center gap-2.5 border-b border-ink-800 px-4">
          <Link to="/admin/dashboard" className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded bg-white p-1">
              <img src={logo} alt="" className="h-full w-auto object-contain" />
            </span>
            <span className="leading-none">
              <span className="block font-display text-sm font-semibold text-white">VBS Portal</span>
              <span className="mt-0.5 block font-mono text-[0.6rem] uppercase tracking-widest text-ink-400">
                Management
              </span>
            </span>
          </Link>
        </div>

        {renderNav()}

        <div className="border-t border-ink-800 p-3">
          <Link
            to="/"
            target="_blank"
            rel="noreferrer"
            className="portal-public-site-btn flex items-center justify-between rounded-md border border-ink-700 px-3 py-2 text-xs font-medium transition-colors"
          >
            <span>Public Website</span>
            <FileText size={13} />
          </Link>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
          <aside className="fixed inset-y-0 left-0 flex w-72 flex-col border-r border-ink-800 bg-ink-950">
            <div className="flex h-16 items-center justify-between border-b border-ink-800 px-4">
              <span className="font-display text-sm font-semibold text-white">VBS Portal</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="rounded p-1.5 text-ink-400 hover:bg-ink-800 hover:text-white"
                aria-label="Close navigation"
              >
                <X size={18} />
              </button>
            </div>
            {renderNav()}
            <div className="border-t border-ink-800 p-3">
              <Link
                to="/"
                target="_blank"
                rel="noreferrer"
                className="portal-public-site-btn flex items-center justify-between rounded-md border border-ink-700 px-3 py-2 text-xs font-medium transition-colors"
              >
                <span>Public Website</span>
                <FileText size={13} />
              </Link>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex flex-1 flex-col lg:pl-64 min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-4 border-b border-ink-800 bg-ink-950/90 px-4 sm:px-6 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-md p-2 text-ink-300 hover:bg-ink-800 hover:text-white"
              aria-label="Open navigation"
            >
              <Menu size={18} />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-ink-400 truncate">
              <Link to="/admin/dashboard" className="hover:text-white">
                Portal
              </Link>
              <ChevronRight size={13} className="text-ink-600 shrink-0" />
              <span className="font-medium text-white truncate">
                {ROUTE_TITLES[sectionKey] || sectionKey}
              </span>
              {segments[1] && (
                <>
                  <ChevronRight size={13} className="text-ink-600 shrink-0" />
                  <span className="font-mono text-ink-300">#{segments[1]}</span>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-md border border-ink-800 bg-ink-900 px-2.5 py-1.5 text-xs text-ink-300 hover:bg-ink-800 hover:text-white"
              aria-label="Refresh page"
              title="Refresh page"
            >
              <RefreshCw size={14} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              className="inline-flex items-center gap-1.5 rounded-md border border-ink-800 bg-ink-900 px-2.5 py-1.5 text-xs text-ink-300 hover:bg-ink-800 hover:text-white"
              aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            >
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
              <span className="hidden sm:inline">{theme === "dark" ? "Light" : "Dark"}</span>
            </button>
            <span className="hidden md:inline-flex items-center rounded border border-ink-800 bg-ink-900 px-2.5 py-1 font-mono text-[0.65rem] text-ink-400">
              IST · INR (₹)
            </span>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Notifications"
                className="relative grid h-9 w-9 place-items-center rounded-md border border-ink-800 bg-ink-900 text-ink-300 hover:border-ink-700 hover:text-white"
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 grid h-4 min-w-[16px] place-items-center rounded-full bg-brand-600 px-1 font-mono text-[0.6rem] font-semibold text-white">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-lg border border-ink-700 bg-ink-950 shadow-lift z-50">
                  <div className="flex items-center justify-between border-b border-ink-800 px-4 py-3">
                    <span className="font-mono text-xs uppercase text-ink-300">
                      Notifications ({unreadCount} unread)
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="font-mono text-[0.6875rem] text-brand-400 hover:text-brand-300"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-ink-800">
                    {notifications.length === 0 ? (
                      <p className="p-6 text-center text-xs text-ink-500">No notifications yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`px-4 py-3 text-xs ${n.isRead ? "opacity-65" : "bg-brand-900/10"}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-medium text-white">{n.title}</p>
                            {!n.isRead && (
                              <button
                                type="button"
                                onClick={() => markRead(n.id)}
                                className="shrink-0 font-mono text-[0.625rem] text-brand-400 hover:underline"
                              >
                                Read
                              </button>
                            )}
                          </div>
                          <p className="mt-1 text-ink-400">{n.message}</p>
                          <p className="mt-1.5 font-mono text-[0.625rem] text-ink-500">
                            {formatDateTimeIst(n.createdAt)}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2.5 rounded-md border border-ink-800 bg-ink-900 px-2.5 py-1.5 text-left hover:border-ink-700"
              >
                <span className="grid h-6 w-6 place-items-center rounded bg-brand-600/25 font-mono text-xs font-semibold text-brand-300">
                  {user?.name?.charAt(0)?.toUpperCase() || "V"}
                </span>
                <span className="hidden sm:block leading-tight">
                  <span className="block text-xs font-medium text-white">{user?.name}</span>
                  <span className="block font-mono text-[0.6rem] text-ink-400">{user?.designation}</span>
                </span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-lg border border-ink-700 bg-ink-950 p-2 shadow-lift z-50">
                  <div className="border-b border-ink-800 px-3 py-2">
                    <p className="text-xs font-medium text-white">{user?.name}</p>
                    <p className="text-[0.7rem] text-ink-400">{user?.email}</p>
                    <span className="mt-1.5 inline-flex items-center gap-1 rounded bg-brand-600/15 px-1.5 py-0.5 font-mono text-[0.625rem] text-brand-300">
                      <ShieldCheck size={11} />
                      {user?.roleName}
                    </span>
                  </div>
                  <Link
                    to="/admin/settings"
                    className="mt-1 flex items-center gap-2 rounded px-3 py-2 text-xs text-ink-200 hover:bg-ink-900 hover:text-white"
                  >
                    <Settings size={14} /> Account & Security
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded px-3 py-2 text-xs text-red-300 hover:bg-red-500/10"
                  >
                    <LogOut size={14} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-[1380px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};

export default PortalLayout;
