import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { LoadingState } from "./ui/PortalPrimitives";

const ProtectedRoute = ({ permission, children }) => {
  const { user, loading, hasPermission } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="portal-root flex min-h-screen items-center justify-center p-6">
        <LoadingState label="Verifying portal session..." />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/admin/login" state={{ from: location }} replace />;
  }

  if (permission && !hasPermission(permission)) {
    return (
      <div className="portal-card p-8 text-center">
        <span className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-red-500/30 bg-red-500/10 text-red-300">
          <ShieldAlert size={20} />
        </span>
        <h2 className="mt-4 font-display text-lg font-semibold text-white">Access restricted</h2>
        <p className="mt-2 text-sm text-ink-400">
          Your role ({user.roleName}) does not currently have the <code className="font-mono text-xs text-ink-200">{permission}</code> permission.
        </p>
      </div>
    );
  }

  return children;
};

export default ProtectedRoute;
