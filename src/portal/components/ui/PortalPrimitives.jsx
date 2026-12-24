import React, { useEffect } from "react";
import { AlertTriangle, Inbox, Loader2, X } from "lucide-react";
import { humanizeEnum, STATUS_TONES } from "../../lib/format";

export const StatusBadge = ({ value, label }) => {
  const tone = STATUS_TONES[value] || "bg-ink-800 text-ink-300 border-ink-700";
  return (
    <span
      className={`inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[0.6875rem] uppercase tracking-wide whitespace-nowrap ${tone}`}
    >
      {label || humanizeEnum(value)}
    </span>
  );
};

export const StatCard = ({ label, value, hint, accent = "default" }) => {
  const borderClass =
    accent === "brand"
      ? "border-brand-500/40"
      : accent === "warn"
      ? "border-amber-500/40"
      : accent === "danger"
      ? "border-red-500/40"
      : accent === "success"
      ? "border-emerald-500/40"
      : "border-ink-800";

  return (
    <div className={`portal-card min-w-0 border ${borderClass} p-4 sm:p-5`}>
      <p className="font-mono text-[0.6875rem] uppercase tracking-wider text-ink-400 break-words">{label}</p>
      <p className="mt-2 font-display text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-white tabular-nums break-words">
        {value}
      </p>
      {hint && <p className="mt-1.5 text-xs text-ink-400 break-words">{hint}</p>}
    </div>
  );
};

export const LoadingState = ({ label = "Loading data..." }) => (
  <div className="portal-card flex flex-col items-center justify-center gap-3 p-10 text-center" aria-live="polite">
    <Loader2 size={22} className="animate-spin text-brand-400" />
    <p className="font-mono text-xs text-ink-400">{label}</p>
  </div>
);

export const ErrorState = ({ message = "Unable to load data.", onRetry }) => (
  <div className="portal-card border-red-500/30 p-8 text-center" role="alert">
    <span className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-red-500/30 bg-red-500/10 text-red-300">
      <AlertTriangle size={18} />
    </span>
    <p className="mt-3 text-sm font-medium text-white">{message}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} className="btn-outline mt-4 text-xs">
        Retry
      </button>
    )}
  </div>
);

export const EmptyState = ({ title = "No records yet", description, action }) => (
  <div className="portal-card border-dashed p-10 text-center">
    <span className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-ink-700 bg-ink-900 text-ink-400">
      <Inbox size={18} />
    </span>
    <p className="mt-3 font-display text-base font-medium text-white">{title}</p>
    {description && <p className="mx-auto mt-1.5 max-w-md text-xs text-ink-400">{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Modal = ({ open, onClose, title, subtitle, children, maxWidth = "max-w-2xl" }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-2.5 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`w-full ${maxWidth} max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto rounded-lg border border-ink-700 bg-ink-950 shadow-lift`}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ink-800 bg-ink-950 px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-semibold text-white break-words">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-ink-400 break-words">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="shrink-0 rounded-md p-2 text-ink-300 hover:bg-ink-800 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-4 sm:p-6">{children}</div>
      </div>
    </div>
  );
};

export const ConfirmDialog = ({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = "Confirm",
  danger = false,
  busy = false,
}) => (
  <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
    <p className="text-sm text-ink-300">{message}</p>
    <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
      <button type="button" onClick={onClose} className="btn-outline w-full sm:w-auto justify-center" disabled={busy}>
        Cancel
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={busy}
        className={`btn w-full sm:w-auto justify-center ${danger ? "bg-red-600 text-white hover:bg-red-700" : "btn-accent"}`}
      >
        {busy ? "Working..." : confirmLabel}
      </button>
    </div>
  </Modal>
);

export const PageHeader = ({ title, subtitle, actions }) => (
  <div className="mb-5 sm:mb-6 flex flex-col gap-3 sm:gap-4 border-b border-ink-800 pb-4 sm:pb-5 sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0">
      <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.025em] text-white break-words">{title}</h1>
      {subtitle && <p className="mt-1 text-xs sm:text-sm text-ink-400 break-words">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">{actions}</div>}
  </div>
);

export const SimpleBarChart = ({ items = [], valueKey = "value", labelKey = "label", formatter = (v) => v, colorClass = "bg-brand-500" }) => {
  if (!items.length) {
    return <p className="py-6 text-center font-mono text-xs text-ink-500">No data in selected period</p>;
  }
  const max = Math.max(1, ...items.map((i) => Math.abs(Number(i[valueKey] || 0))));
  return (
    <div className="space-y-3">
      {items.map((item, idx) => {
        const val = Number(item[valueKey] || 0);
        const pct = Math.min(100, Math.round((Math.abs(val) / max) * 100));
        return (
          <div key={`${item[labelKey]}-${idx}`}>
            <div className="mb-1 flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-ink-200">{item[labelKey]}</span>
              <span className="font-mono text-ink-300 tabular-nums shrink-0">{formatter(val)}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-ink-800">
              <div className={`h-full rounded-full ${colorClass}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
};
