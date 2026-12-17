import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Download, ArrowLeft } from "lucide-react";
import { api } from "../lib/api";
import { formatDateIst, formatDateTimeIst, formatInr } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import {
  ErrorState,
  LoadingState,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../components/ui/PortalPrimitives";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "projects", label: "Projects" },
  { id: "payments", label: "Payments" },
  { id: "invoices", label: "Invoices" },
  { id: "amc", label: "AMC" },
  { id: "documents", label: "Documents" },
  { id: "activity", label: "Activity History" },
];

const ClientDetailPage = () => {
  const { id } = useParams();
  const { hasPermission } = useAuth();
  const canFin = hasPermission("dashboard.financials") || hasPermission("payments.read");
  const canPayments = hasPermission("payments.read");
  const canInvoices = hasPermission("invoices.read");
  const canAmc = hasPermission("amc.read");
  const canActivity = hasPermission("activity.read");

  const visibleTabs = [
    { id: "overview", label: "Overview" },
    { id: "projects", label: "Projects" },
    ...(canPayments ? [{ id: "payments", label: "Payments" }] : []),
    ...(canInvoices ? [{ id: "invoices", label: "Invoices" }] : []),
    ...(canAmc ? [{ id: "amc", label: "AMC" }] : []),
    ...(canActivity ? [{ id: "activity", label: "Activity History" }] : []),
  ];

  const [client, setClient] = useState(null);
  const [tab, setTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get(`/clients/${id}`);
      setClient(data);
    } catch (err) {
      setError(err.message || "Failed to load client profile");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingState label="Loading client profile..." />;
  if (error || !client) return <ErrorState message={error || "Client not found"} onRetry={load} />;

  const fin = client.financials || {};

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link to="/admin/clients" className="btn-outline !py-1.5 !px-2.5 text-xs">
          <ArrowLeft size={14} /> All Clients
        </Link>
        <span className="font-mono text-xs text-brand-300">{client.clientCode}</span>
        <StatusBadge value={client.status} />
      </div>

      <PageHeader
        title={client.name}
        subtitle={`Primary contact: ${client.contactPerson} · ${client.phone}${client.email ? ` · ${client.email}` : ""}`}
      />

      {canFin && (
        <div className="grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total Project Value" value={formatInr(fin.totalProjectValue)} />
          <StatCard label="Total Invoiced" value={formatInr(fin.totalInvoiced)} />
          <StatCard label="Total Collected" value={formatInr(fin.totalCollected)} accent="success" />
          <StatCard
            label="Outstanding Balance"
            value={formatInr(fin.outstandingBalance)}
            accent={fin.outstandingBalance > 0 ? "warn" : "default"}
          />
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-ink-800 pb-px">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium border-b-2 transition-colors ${
              tab === t.id
                ? "border-brand-500 text-white"
                : "border-transparent text-ink-400 hover:text-ink-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="portal-card p-5 space-y-3 text-sm">
            <h2 className="font-display text-base font-semibold text-white">Client Information</h2>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div><dt className="text-ink-400">Industry</dt><dd className="text-white mt-0.5">{client.industry || "—"}</dd></div>
              <div><dt className="text-ink-400">Onboarded</dt><dd className="text-white mt-0.5">{formatDateIst(client.onboardingDate)}</dd></div>
              <div><dt className="text-ink-400">Enquiry Source</dt><dd className="text-white mt-0.5">{client.enquirySource || "—"}</dd></div>
              <div><dt className="text-ink-400">Alternate Phone</dt><dd className="text-white mt-0.5">{client.alternatePhone || "—"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-ink-400">Address</dt><dd className="text-white mt-0.5 break-words">{client.address || "—"}</dd></div>
              <div className="sm:col-span-2">
                <dt className="text-ink-400">Services Purchased</dt>
                <dd className="mt-1.5 flex flex-wrap gap-1.5">
                  {(client.servicesPurchased || []).length === 0 ? "—" : client.servicesPurchased.map((s) => <span key={s} className="tag">{s}</span>)}
                </dd>
              </div>
            </dl>
          </div>
          <div className="portal-card p-5 text-sm">
            <h2 className="font-display text-base font-semibold text-white">Internal Notes</h2>
            <p className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-ink-300">
              {client.internalNotes || "No internal notes recorded."}
            </p>
          </div>
        </div>
      )}

      {tab === "projects" && (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>Project ID</th><th>Title</th><th>Service</th><th>Partner</th><th>Value</th><th>Status</th></tr>
            </thead>
            <tbody>
              {(client.projects || []).length === 0 ? (
                <tr><td colSpan={6} className="text-center text-xs text-ink-500 py-8">No projects yet.</td></tr>
              ) : (
                client.projects.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs text-brand-300">{p.projectCode}</td>
                    <td><Link to={`/admin/projects/${p.id}`} className="font-medium text-white hover:text-brand-300">{p.title}</Link></td>
                    <td className="text-xs">{p.service?.name}</td>
                    <td className="text-xs">{p.assignedPartner?.name || "—"}</td>
                    <td className="font-mono text-xs tabular-nums">{formatInr(p.projectValue)}</td>
                    <td><StatusBadge value={p.status} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "payments" && (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>Payment ID</th><th>Type</th><th>Date</th><th>Project / Invoice</th><th>Method</th><th>Ref</th><th>Amount</th><th>Status</th></tr>
            </thead>
            <tbody>
              {(client.payments || []).length === 0 ? (
                <tr><td colSpan={8} className="text-center text-xs text-ink-500 py-8">No payments recorded.</td></tr>
              ) : (
                client.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs">{p.paymentCode}</td>
                    <td className="font-mono text-xs">{p.entryType}</td>
                    <td className="text-xs">{formatDateIst(p.paymentDate)}</td>
                    <td className="text-xs">{p.project?.title || p.invoice?.invoiceNumber || "—"}</td>
                    <td className="text-xs">{p.paymentMethod}</td>
                    <td className="font-mono text-xs">{p.transactionRef || "—"}</td>
                    <td className={`font-mono text-xs tabular-nums ${p.entryType === "REVERSAL" ? "text-red-300" : "text-emerald-300"}`}>
                      {p.entryType === "REVERSAL" ? "-" : ""}{formatInr(p.amount)}
                    </td>
                    <td><StatusBadge value={p.status} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "invoices" && (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>Invoice #</th><th>Date</th><th>Due Date</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th><th>PDF</th></tr>
            </thead>
            <tbody>
              {(client.invoices || []).length === 0 ? (
                <tr><td colSpan={8} className="text-center text-xs text-ink-500 py-8">No invoices issued.</td></tr>
              ) : (
                client.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="font-mono text-xs text-brand-300">{i.invoiceNumber}</td>
                    <td className="text-xs">{formatDateIst(i.invoiceDate)}</td>
                    <td className="text-xs">{formatDateIst(i.dueDate)}</td>
                    <td className="font-mono text-xs tabular-nums">{formatInr(i.totalAmount)}</td>
                    <td className="font-mono text-xs text-emerald-300 tabular-nums">{formatInr(i.amountPaid)}</td>
                    <td className="font-mono text-xs text-amber-300 tabular-nums">{formatInr(i.balanceDue)}</td>
                    <td><StatusBadge value={i.status} /></td>
                    <td>
                      <button
                        type="button"
                        onClick={() => api.download(`/invoices/${i.id}/pdf`, `${i.invoiceNumber}.pdf`)}
                        className="btn-outline !py-1 !px-2 text-xs"
                      >
                        <Download size={12} /> PDF
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "amc" && (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>AMC ID</th><th>Description</th><th>Period</th><th>Frequency</th><th>Amount</th><th>Next Due</th><th>Status</th></tr>
            </thead>
            <tbody>
              {(client.amcContracts || []).length === 0 ? (
                <tr><td colSpan={7} className="text-center text-xs text-ink-500 py-8">No AMC contracts.</td></tr>
              ) : (
                client.amcContracts.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono text-xs text-brand-300">{a.amcCode}</td>
                    <td className="text-xs">{a.serviceDescription}</td>
                    <td className="text-xs">{formatDateIst(a.startDate)} – {formatDateIst(a.endDate)}</td>
                    <td className="text-xs">{a.billingFrequency}</td>
                    <td className="font-mono text-xs tabular-nums">{formatInr(a.amount)}</td>
                    <td className="text-xs">{formatDateIst(a.nextDueDate)}</td>
                    <td><StatusBadge value={a.status} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "documents" && (
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th>Doc ID</th><th>Title</th><th>Category</th><th>File</th><th>Uploaded</th><th>Action</th></tr>
            </thead>
            <tbody>
              {(client.documents || []).length === 0 ? (
                <tr><td colSpan={6} className="text-center text-xs text-ink-500 py-8">No documents uploaded.</td></tr>
              ) : (
                client.documents.map((d) => (
                  <tr key={d.id}>
                    <td className="font-mono text-xs">{d.documentCode}</td>
                    <td className="text-xs font-medium text-white">{d.title}</td>
                    <td><StatusBadge value={d.category} /></td>
                    <td className="text-xs text-ink-400">{d.originalName}</td>
                    <td className="text-xs">{formatDateIst(d.createdAt)}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => api.download(`/documents/${d.id}/download`, d.originalName)}
                        className="btn-outline !py-1 !px-2 text-xs"
                      >
                        <Download size={12} /> Download
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "activity" && (
        <div className="portal-card divide-y divide-ink-800">
          {(client.activityHistory || []).length === 0 ? (
            <p className="p-8 text-center text-xs text-ink-500">No activity recorded yet.</p>
          ) : (
            client.activityHistory.map((a) => (
              <div key={a.id} className="px-5 py-3.5 text-xs">
                <p className="text-white">{a.summary}</p>
                <p className="mt-1 font-mono text-[0.65rem] text-ink-500">
                  {a.action} · {a.user?.name || "System"} · {formatDateTimeIst(a.createdAt)}
                </p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default ClientDetailPage;
