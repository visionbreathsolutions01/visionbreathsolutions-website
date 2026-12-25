export function formatInrInput(val) {
  if (val === "" || val === null || val === undefined) return "";
  const cleaned = String(val).replace(/,/g, "").replace(/[^\d.]/g, "");
  if (!cleaned) return "";
  const [intPart, decPart] = cleaned.split(".");
  const formattedInt = intPart ? Number(intPart).toLocaleString("en-IN") : "";
  return decPart !== undefined ? `${formattedInt}.${decPart.slice(0, 2)}` : formattedInt;
}

export function parseInrInput(val) {
  const raw = String(val ?? "").replace(/,/g, "").trim();
  return raw ? Number(raw) : 0;
}

export function formatInr(value) {
  const num = Number(value || 0);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatInrCompact(value) {
  const num = Number(value || 0);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatDateIst(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function formatDateTimeIst(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function toInputDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

export const DATE_PRESETS = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_quarter", label: "This quarter" },
  { value: "this_fy", label: "This financial year" },
  { value: "prev_fy", label: "Previous financial year" },
  { value: "all_time", label: "All time" },
  { value: "custom", label: "Custom range" },
];

export const STATUS_TONES = {
  ACTIVE: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  COMPLETED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  PAID: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  RENEWED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  CONFIRMED: "bg-brand-500/15 text-brand-300 border-brand-500/30",
  IN_PROGRESS: "bg-brand-500/15 text-brand-300 border-brand-500/30",
  ISSUED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  UPCOMING: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  LEAD: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  ENQUIRY: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  PROPOSAL: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  CLIENT_REVIEW: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  REVIEW: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  PARTIALLY_PAID: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  EXPIRING_SOON: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  PAYMENT_DUE: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  ON_HOLD: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  PENDING: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  TODO: "bg-ink-700/60 text-ink-200 border-ink-600",
  INACTIVE: "bg-ink-700/60 text-ink-300 border-ink-600",
  ARCHIVED: "bg-ink-800 text-ink-400 border-ink-700",
  CLOSED: "bg-ink-800 text-ink-300 border-ink-700",
  DRAFT: "bg-ink-800 text-ink-300 border-ink-700",
  OVERDUE: "bg-red-500/15 text-red-300 border-red-500/30",
  EXPIRED: "bg-red-500/15 text-red-300 border-red-500/30",
  REVERSED: "bg-red-500/15 text-red-300 border-red-500/30",
  FAILED: "bg-red-500/15 text-red-300 border-red-500/30",
  CANCELLED: "bg-red-500/10 text-red-400 border-red-500/25",
  REJECTED: "bg-red-500/15 text-red-300 border-red-500/30",
  SCHEDULED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  ONGOING: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  PENDING_REVIEW: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  APPROVED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  PUBLISHED: "bg-brand-500/15 text-brand-300 border-brand-500/30",
  DECIDED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  PROPOSED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  UNCERTAIN: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  PRIVATE: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  TEAM_INTERNAL: "bg-brand-500/15 text-brand-300 border-brand-500/30",
};

export function humanizeEnum(val) {
  if (!val) return "—";
  return String(val)
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
