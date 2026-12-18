import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../lib/api";

const AuthContext = createContext(null);

const DEV_PREVIEW_USERS = import.meta.env.DEV
  ? {
      "joynicholas@visionbreathsolutions.com": {
        password: "ChangeMe!VBS#MD2026",
        user: {
          id: 1,
          name: "Mangalapudi Joy Nicholas",
          email: "joynicholas@visionbreathsolutions.com",
          designation: "Managing Director",
          roleId: 1,
          roleCode: "SUPER_ADMIN",
          roleName: "Super Admin / Managing Director (Dev Preview)",
          permissions: [],
        },
      },
      "partner@visionbreathsolutions.com": {
        password: "ChangeMe!VBS#P12026",
        user: {
          id: 2,
          name: "Delivery Partner",
          email: "partner@visionbreathsolutions.com",
          designation: "Business Partner — Delivery",
          roleId: 2,
          roleCode: "PARTNER_DELIVERY",
          roleName: "Business Partner — Delivery & Portfolio (Dev Preview)",
          permissions: [
            "dashboard.view",
            "clients.read",
            "clients.write",
            "projects.read",
            "projects.write",
            "services.read",
            "team.read",
            "tasks.read",
            "tasks.write",
            "documents.read",
            "documents.write",
            "portfolio.read",
            "portfolio.write",
            "communication.use",
            "meetings.schedule",
          ],
        },
      },
    }
  : null;

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get("/auth/me");
      setUser(data?.user ?? null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = async (email, password) => {
    try {
      const data = await api.post("/auth/login", { email, password });
      setUser(data.user);
      return data.user;
    } catch (err) {
      if (import.meta.env.DEV && DEV_PREVIEW_USERS && err?.status >= 500) {
        const entry = DEV_PREVIEW_USERS[String(email || "").trim().toLowerCase()];
        if (entry && entry.password === password) {
          setUser(entry.user);
          return entry.user;
        }
      }
      throw err;
    }
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      setUser(null);
    }
  };

  const hasPermission = useCallback(
    (perm) => {
      if (!user) return false;
      if (!perm) return true;
      if (user.roleCode === "SUPER_ADMIN") return true;
      return Array.isArray(user.permissions) && user.permissions.includes(perm);
    },
    [user],
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refresh, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
};
