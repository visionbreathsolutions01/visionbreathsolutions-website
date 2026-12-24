import React, { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Lock } from "lucide-react";
import SEO from "../../components/SEO";
import logo from "../../assests/vbs-logo-nav.png";
import { useAuth } from "../context/AuthContext";
import "../portal.css";

const LoginPage = () => {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    const dest = location.state?.from?.pathname || "/admin/dashboard";
    return <Navigate to={dest} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email, password);
      const dest = location.state?.from?.pathname || "/admin/dashboard";
      navigate(dest, { replace: true });
    } catch (err) {
      setError(err.message || "Unable to sign in");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="portal-root flex min-h-screen flex-col items-center justify-center p-4">
      <SEO
        path="/admin/login"
        title="Portal Sign In"
        description="Internal Business Management Portal for Vision Breath Solutions Pvt. Ltd."
        noindex
      />

      <div className="w-full max-w-md rounded-xl border border-ink-800 bg-ink-900/80 p-7 sm:p-9 shadow-lift">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-md bg-white p-1">
            <img src={logo} alt="" className="h-full w-auto object-contain" />
          </span>
          <div>
            <p className="font-display text-base font-semibold text-white">
              Vision Breath Solutions
            </p>
            <p className="font-mono text-[0.65rem] uppercase tracking-widest text-ink-400">
              Internal Management Portal
            </p>
          </div>
        </div>

        <h1 className="mt-7 font-display text-xl font-semibold text-white">
          Sign in to your workspace
        </h1>
        <p className="mt-1.5 text-xs text-ink-400">
          Authorised management accounts only. All sessions and actions are audited.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-md border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="portal-email" className="portal-label">
              Email address
            </label>
            <input
              id="portal-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@visionbreathsolutions.com"
              className="portal-input"
            />
          </div>

          <div>
            <label htmlFor="portal-password" className="portal-label">
              Password
            </label>
            <input
              id="portal-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="portal-input"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="btn-accent w-full justify-center py-2.5"
          >
            <Lock size={14} />
            {submitting ? "Signing in..." : "Sign in"}
            {!submitting && <ArrowRight size={14} />}
          </button>
        </form>
      </div>
    </div>
  );
};

export default LoginPage;
