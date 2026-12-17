import React, { useCallback, useEffect, useState } from "react";
import { KeyRound, Shield, UserCheck, UserX } from "lucide-react";
import { api } from "../lib/api";
import { formatDateTimeIst } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { ErrorState, LoadingState, PageHeader, StatusBadge } from "../components/ui/PortalPrimitives";

const SettingsPage = () => {
  const { user, hasPermission } = useAuth();
  const canSettings = hasPermission("settings.manage");
  const canUsers = hasPermission("users.manage");
  const canRoles = hasPermission("roles.manage");

  const [tab, setTab] = useState("security");
  const [loginHistory, setLoginHistory] = useState([]);
  const [companySettings, setCompanySettings] = useState(null);
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [hist, settings, userRows, roleRows, permRows] = await Promise.all([
        api.get("/auth/login-history").catch(() => []),
        canSettings ? api.get("/settings").catch(() => null) : Promise.resolve(null),
        canUsers ? api.get("/users").catch(() => []) : Promise.resolve([]),
        canRoles ? api.get("/roles").catch(() => []) : Promise.resolve([]),
        canRoles ? api.get("/permissions").catch(() => []) : Promise.resolve([]),
      ]);
      setLoginHistory(hist || []);
      setCompanySettings(settings);
      setUsers(userRows || []);
      setRoles(roleRows || []);
      setPermissions(permRows || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [canSettings, canUsers, canRoles]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      await api.post("/auth/change-password", pwForm);
      setPwForm({ currentPassword: "", newPassword: "" });
      setMsg("Password updated. Other active sessions have been signed out.");
    } catch (e) {
      setErr(e.message || "Unable to update password");
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      await api.patch("/settings", {
        ...companySettings,
        defaultTaxRate: Number(companySettings.defaultTaxRate || 0),
      });
      setMsg("Company and tax settings updated.");
    } catch (e) {
      setErr(e.message || "Failed to update settings");
    }
  };

  const toggleUserActive = async (u) => {
    await api.patch(`/users/${u.id}`, { isActive: !u.isActive });
    load();
  };

  const toggleRolePermission = async (role, permCode) => {
    const current = role.rolePermissions.map((rp) => rp.permission.code);
    const next = current.includes(permCode)
      ? current.filter((c) => c !== permCode)
      : [...current, permCode];
    await api.put(`/roles/${role.id}/permissions`, { permissions: next });
    load();
  };

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Access Control"
        subtitle="Manage account security, company & optional GST settings, portal users, and configurable RBAC permissions."
      />

      {msg && <div className="rounded border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">{msg}</div>}
      {err && <ErrorState message={err} />}

      <div className="flex gap-1 overflow-x-auto border-b border-ink-800 pb-px">
        <button type="button" onClick={() => setTab("security")} className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium border-b-2 ${tab === "security" ? "border-brand-500 text-white" : "border-transparent text-ink-400"}`}>
          Account & Login History
        </button>
        {canSettings && (
          <button type="button" onClick={() => setTab("company")} className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium border-b-2 ${tab === "company" ? "border-brand-500 text-white" : "border-transparent text-ink-400"}`}>
            Company & Tax (GST)
          </button>
        )}
        {canUsers && (
          <button type="button" onClick={() => setTab("users")} className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium border-b-2 ${tab === "users" ? "border-brand-500 text-white" : "border-transparent text-ink-400"}`}>
            User Accounts
          </button>
        )}
        {canRoles && (
          <button type="button" onClick={() => setTab("rbac")} className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium border-b-2 ${tab === "rbac" ? "border-brand-500 text-white" : "border-transparent text-ink-400"}`}>
            Role Permissions
          </button>
        )}
      </div>

      {tab === "security" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="portal-card p-5 lg:col-span-5">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <KeyRound size={16} /> Change Password
            </h2>
            <p className="mt-1 text-xs text-ink-400">Signed in as {user?.email}</p>
            <form onSubmit={handlePasswordChange} className="mt-4 space-y-4">
              <div>
                <label className="portal-label">Current Password</label>
                <input type="password" required className="portal-input" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} />
              </div>
              <div>
                <label className="portal-label">New Password (min 10 chars)</label>
                <input type="password" minLength={10} required className="portal-input" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} />
              </div>
              <button type="submit" className="btn-accent text-xs">Update Password</button>
            </form>
          </div>

          <div className="portal-card p-4 sm:p-5 lg:col-span-7 min-w-0">
            <h2 className="font-display text-base font-semibold text-white mb-4">Recent Login History</h2>
            <div className="space-y-2.5 md:hidden">
              {loginHistory.map((h) => (
                <div key={h.id} className="rounded-lg border border-ink-800 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-white truncate">{h.email}</span>
                    <StatusBadge value={h.success ? "ACTIVE" : "FAILED"} label={h.success ? "Success" : "Failed"} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-ink-400">
                    <span className="font-mono">{formatDateTimeIst(h.createdAt)}</span>
                    <span className="font-mono">{h.ipAddress || "—"}</span>
                  </div>
                  {h.failureReason && <p className="text-red-300">{h.failureReason}</p>}
                </div>
              ))}
            </div>
            <div className="hidden md:block portal-table-wrap">
              <table className="portal-table">
                <thead><tr><th>Time (IST)</th><th>Email</th><th>Status</th><th>IP</th><th>Note</th></tr></thead>
                <tbody>
                  {loginHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="font-mono text-xs">{formatDateTimeIst(h.createdAt)}</td>
                      <td className="text-xs">{h.email}</td>
                      <td><StatusBadge value={h.success ? "ACTIVE" : "FAILED"} label={h.success ? "Success" : "Failed"} /></td>
                      <td className="font-mono text-xs text-ink-400">{h.ipAddress || "—"}</td>
                      <td className="text-xs text-ink-400">{h.failureReason || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === "company" && companySettings && (
        <form onSubmit={handleSaveSettings} className="portal-card p-6 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="portal-label">Company Legal Name</label>
            <input className="portal-input" value={companySettings.companyName || ""} onChange={(e) => setCompanySettings({ ...companySettings, companyName: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Invoice Prefix</label>
            <input className="portal-input" value={companySettings.invoicePrefix || ""} onChange={(e) => setCompanySettings({ ...companySettings, invoicePrefix: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Address Line 1</label>
            <input className="portal-input" value={companySettings.addressLine1 || ""} onChange={(e) => setCompanySettings({ ...companySettings, addressLine1: e.target.value })} />
          </div>
          <div>
            <label className="portal-label">Address Line 2</label>
            <input className="portal-input" value={companySettings.addressLine2 || ""} onChange={(e) => setCompanySettings({ ...companySettings, addressLine2: e.target.value })} />
          </div>
          <div className="sm:col-span-2 rounded border border-ink-800 bg-ink-950/60 p-4">
            <label className="flex items-center gap-2 text-xs font-medium text-white cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(companySettings.gstRegistered)}
                onChange={(e) => setCompanySettings({ ...companySettings, gstRegistered: e.target.checked })}
              />
              Company is GST Registered (enables GST line calculation on new invoices when selected)
            </label>
            {companySettings.gstRegistered && (
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="portal-label">GSTIN</label>
                  <input className="portal-input" value={companySettings.gstin || ""} onChange={(e) => setCompanySettings({ ...companySettings, gstin: e.target.value })} />
                </div>
                <div>
                  <label className="portal-label">Tax Label</label>
                  <input className="portal-input" value={companySettings.defaultTaxLabel || "GST"} onChange={(e) => setCompanySettings({ ...companySettings, defaultTaxLabel: e.target.value })} />
                </div>
                <div>
                  <label className="portal-label">Default Tax Rate (%)</label>
                  <input type="number" step="0.01" className="portal-input" value={companySettings.defaultTaxRate ?? 18} onChange={(e) => setCompanySettings({ ...companySettings, defaultTaxRate: e.target.value })} />
                </div>
              </div>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Default Invoice Payment Terms</label>
            <textarea rows={2} className="portal-input" value={companySettings.defaultPayTerms || ""} onChange={(e) => setCompanySettings({ ...companySettings, defaultPayTerms: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="portal-label">Bank / UPI Details (printed on invoice PDFs)</label>
            <textarea rows={3} className="portal-input" value={companySettings.bankDetails || ""} onChange={(e) => setCompanySettings({ ...companySettings, bankDetails: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" className="btn-accent w-full sm:w-auto justify-center text-xs">Save Settings</button>
          </div>
        </form>
      )}

      {tab === "users" && (
        <>
          <div className="space-y-3 md:hidden">
            {users.map((u) => (
              <div key={u.id} className="portal-card p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-white break-words">{u.name}</p>
                    <p className="text-ink-400 break-words">{u.designation}</p>
                    <p className="mt-0.5 font-mono text-ink-300 break-all">{u.email}</p>
                  </div>
                  <StatusBadge value={u.isActive ? "ACTIVE" : "INACTIVE"} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-800 pt-2.5 text-ink-400">
                  <span>{u.role?.name}</span>
                  <span>Last login: {formatDateTimeIst(u.lastLoginAt)}</span>
                </div>
                {u.id !== user?.id && (
                  <button type="button" onClick={() => toggleUserActive(u)} className="btn-outline w-full justify-center !py-2 text-xs">
                    {u.isActive ? <><UserX size={12} /> Deactivate</> : <><UserCheck size={12} /> Activate</>}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="hidden md:block portal-table-wrap">
          <table className="portal-table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <p className="text-xs font-medium text-white">{u.name}</p>
                    <p className="text-[0.7rem] text-ink-400">{u.designation}</p>
                  </td>
                  <td className="font-mono text-xs">{u.email}</td>
                  <td className="text-xs">{u.role?.name}</td>
                  <td><StatusBadge value={u.isActive ? "ACTIVE" : "INACTIVE"} /></td>
                  <td className="text-xs">{formatDateTimeIst(u.lastLoginAt)}</td>
                  <td className="text-right">
                    {u.id !== user?.id && (
                      <button type="button" onClick={() => toggleUserActive(u)} className="btn-outline !py-1 !px-2 text-xs">
                        {u.isActive ? <><UserX size={12} /> Deactivate</> : <><UserCheck size={12} /> Activate</>}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "rbac" && (
        <div className="space-y-5">
          {roles.map((r) => {
            const activeCodes = new Set((r.rolePermissions || []).map((rp) => rp.permission.code));
            const isSuper = r.code === "SUPER_ADMIN";
            return (
              <div key={r.id} className="portal-card p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-2 font-display text-base font-semibold text-white">
                      <Shield size={15} className="text-brand-400" /> {r.name}
                    </h3>
                    <p className="mt-1 text-xs text-ink-400">{r.description}</p>
                  </div>
                  <span className="font-mono text-xs text-ink-400">{r._count?.users || 0} user(s)</span>
                </div>

                <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {permissions.map((p) => (
                    <label
                      key={p.code}
                      className={`flex items-start gap-2 rounded border border-ink-800 bg-ink-950/60 p-2.5 text-xs ${isSuper ? "opacity-60" : "cursor-pointer hover:border-ink-700"}`}
                    >
                      <input
                        type="checkbox"
                        disabled={isSuper}
                        checked={isSuper || activeCodes.has(p.code)}
                        onChange={() => toggleRolePermission(r, p.code)}
                      />
                      <span>
                        <span className="block font-mono text-[0.7rem] text-white">{p.code}</span>
                        <span className="block text-[0.68rem] text-ink-400">{p.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SettingsPage;
