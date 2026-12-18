// Dev-only interactive sandbox used ONLY when `import.meta.env.DEV` is true
// and the NestJS backend (localhost:4000) is not running. Tree-shaken in prod.

const store = {
  services: [
    { id: 1, code: "AI_ML", name: "AI & Machine Learning", description: "Assistants, document AI, LLM integrations and forecasting.", isActive: true, sortOrder: 1 },
    { id: 2, code: "WEB_PLATFORMS", name: "Web Platforms", description: "Customer portals, admin dashboards and web apps.", isActive: true, sortOrder: 2 },
    { id: 3, code: "MOBILE_APPS", name: "Mobile Applications", description: "iOS and Android apps with release automation.", isActive: true, sortOrder: 3 },
    { id: 4, code: "CLOUD_PLATFORM", name: "Cloud & Platform Engineering", description: "Cloud architecture, CI/CD, observability and security.", isActive: true, sortOrder: 4 },
    { id: 5, code: "SEO_AEO_CONTENT", name: "SEO, AEO & Content Strategy", description: "Technical SEO, AI answer-engine optimisation and copy.", isActive: true, sortOrder: 5 },
    { id: 6, code: "UI_UX_DESIGN", name: "UI/UX Design", description: "Product discovery, wireframing and design systems.", isActive: true, sortOrder: 6 },
  ],
  users: [
    { id: 1, name: "Mangalapudi Joy Nicholas", email: "joynicholas@visionbreathsolutions.com", designation: "Managing Director", isActive: true, lastLoginAt: new Date().toISOString(), role: { id: 1, code: "SUPER_ADMIN", name: "Super Admin / Managing Director" } },
    { id: 2, name: "Delivery Partner", email: "partner@visionbreathsolutions.com", designation: "Business Partner — Delivery", isActive: true, lastLoginAt: null, role: { id: 2, code: "PARTNER_DELIVERY", name: "Business Partner — Delivery & Portfolio" } },
    { id: 3, name: "Finance Partner", email: "partner.finance@visionbreathsolutions.com", designation: "Business Partner — Finance & AMC", isActive: true, lastLoginAt: null, role: { id: 3, code: "PARTNER_FINANCE", name: "Business Partner — Finance & Operations" } },
  ],
  clients: [],
  projects: [],
  payments: [],
  invoices: [],
  amcContracts: [],
  expenses: [],
  tasks: [],
  documents: [],
  portfolio: [],
  activityLogs: [],
  notifications: [],
  conversations: [],
  convMessages: {},
  meetings: [],
  meetingTranscripts: {},
  meetingMoms: {},
  actionItems: [],
  settings: {
    id: 1,
    companyName: "Vision Breath Solutions Pvt. Ltd.",
    addressLine1: "Pathuru Cross Road, Kunchanapalli",
    addressLine2: "Vijayawada, Andhra Pradesh, India",
    email: "contact@visionbreathsolutions.com",
    phone: "+91 9963416422",
    website: "https://visionbreathsolutions.com",
    gstRegistered: false,
    gstin: "",
    defaultTaxLabel: "GST",
    defaultTaxRate: 18,
    invoicePrefix: "VBS-INV",
    defaultPayTerms: "Payment due within 15 days from invoice date.",
    bankDetails: "",
  },
};

const pad = (prefix, n, width = 3) => `${prefix}-${String(n).padStart(width, "0")}`;
const num = (v) => Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;

function logActivity(action, entityType, entityId, summary) {
  store.activityLogs.unshift({
    id: store.activityLogs.length + 1,
    action,
    entityType,
    entityId: String(entityId),
    summary,
    ipAddress: "127.0.0.1",
    createdAt: new Date().toISOString(),
    user: { id: 1, name: "Dev Preview User" },
  });
}

function projectCollected(projectId) {
  return num(
    store.payments
      .filter((p) => p.projectId === projectId)
      .reduce((a, p) => a + (p.entryType === "REVERSAL" ? -num(p.amount) : num(p.amount)), 0),
  );
}

function enrichClient(c) {
  const projs = store.projects.filter((p) => p.clientId === c.id);
  const pays = store.payments.filter((p) => p.clientId === c.id);
  const invs = store.invoices.filter((i) => i.clientId === c.id);
  const amcs = store.amcContracts.filter((a) => a.clientId === c.id);
  const totalProjectValue = num(projs.filter((p) => p.status !== "CANCELLED").reduce((a, p) => a + num(p.projectValue), 0));
  const totalInvoiced = num(invs.filter((i) => i.status !== "CANCELLED").reduce((a, i) => a + num(i.totalAmount), 0));
  const totalCollected = num(pays.reduce((a, p) => a + (p.entryType === "REVERSAL" ? -num(p.amount) : num(p.amount)), 0));
  return {
    ...c,
    projects: projs,
    payments: pays,
    invoices: invs,
    amcContracts: amcs,
    documents: store.documents.filter((d) => d.clientId === c.id),
    servicesPurchased: Array.from(new Set(projs.map((p) => p.service?.name).filter(Boolean))),
    totalProjectValue,
    totalInvoiced,
    totalCollected,
    outstandingBalance: Math.max(0, num(totalProjectValue - totalCollected)),
    financials: {
      totalProjectValue,
      totalInvoiced,
      totalCollected,
      outstandingBalance: Math.max(0, num(totalProjectValue - totalCollected)),
    },
    activityHistory: store.activityLogs.filter((l) => l.entityType === "client" && l.entityId === String(c.id)),
  };
}

export function handleDevSandbox(method, rawPath, body) {
  const [path, qs] = rawPath.split("?");
  const params = new URLSearchParams(qs || "");

  // Notifications
  if (path === "/notifications" && method === "GET") {
    return { items: store.notifications, unreadCount: store.notifications.filter((n) => !n.isRead).length };
  }
  if (path === "/notifications/read-all" && method === "PATCH") {
    store.notifications.forEach((n) => { n.isRead = true; });
    return { success: true };
  }

  // Services
  if (path === "/services" && method === "GET") {
    return store.services.map((s) => {
      const projs = store.projects.filter((p) => p.serviceId === s.id);
      return {
        ...s,
        projectCount: projs.length,
        activeProjects: projs.filter((p) => ["CONFIRMED", "IN_PROGRESS", "CLIENT_REVIEW"].includes(p.status)).length,
        contractedValue: num(projs.reduce((a, p) => a + num(p.projectValue), 0)),
        collectedRevenue: num(projs.reduce((a, p) => a + projectCollected(p.id), 0)),
      };
    });
  }
  if (path === "/services" && method === "POST") {
    const svc = { id: store.services.length + 1, ...body, isActive: true, sortOrder: store.services.length + 1 };
    store.services.push(svc);
    return svc;
  }
  if (path.match(/^\/services\/\d+$/) && method === "PATCH") {
    const id = Number(path.split("/")[2]);
    const svc = store.services.find((s) => s.id === id);
    if (svc) Object.assign(svc, body);
    return svc;
  }

  // Team
  if (path === "/team" && method === "GET") {
    return store.users.map((u) => {
      const assignedProjects = store.projects.filter((p) => p.assignedPartnerId === u.id);
      const assignedTasks = store.tasks.filter((t) => t.assignedToId === u.id);
      return {
        ...u,
        assignedProjects,
        assignedTasks,
        taskStats: {
          total: assignedTasks.length,
          completed: assignedTasks.filter((t) => t.status === "COMPLETED").length,
          pending: assignedTasks.filter((t) => ["TODO", "IN_PROGRESS", "REVIEW"].includes(t.status)).length,
        },
        recentActivity: [],
      };
    });
  }

  // Clients
  if (path === "/clients" && method === "GET") {
    const search = (params.get("search") || "").toLowerCase();
    return store.clients
      .filter((c) => (params.get("includeArchived") === "true" ? true : !c.isArchived))
      .filter((c) => !search || c.name.toLowerCase().includes(search) || c.clientCode.toLowerCase().includes(search))
      .map(enrichClient);
  }
  if (path.match(/^\/clients\/\d+$/) && method === "GET") {
    const id = Number(path.split("/")[2]);
    const c = store.clients.find((x) => x.id === id);
    return c ? enrichClient(c) : null;
  }
  if (path === "/clients" && method === "POST") {
    const id = store.clients.length + 1;
    const client = {
      id,
      clientCode: pad("VBS-CL", id),
      isArchived: false,
      createdAt: new Date().toISOString(),
      ...body,
    };
    store.clients.push(client);
    logActivity("CLIENT_CREATED", "client", id, `Added client ${client.clientCode} — ${client.name}`);
    return enrichClient(client);
  }
  if (path.match(/^\/clients\/\d+$/) && method === "PATCH") {
    const id = Number(path.split("/")[2]);
    const c = store.clients.find((x) => x.id === id);
    if (c) Object.assign(c, body);
    return c;
  }
  if (path.match(/^\/clients\/\d+\/archive$/) && method === "POST") {
    const id = Number(path.split("/")[2]);
    const c = store.clients.find((x) => x.id === id);
    if (c) { c.isArchived = true; c.status = "ARCHIVED"; }
    return c;
  }
  if (path.match(/^\/clients\/\d+\/restore$/) && method === "POST") {
    const id = Number(path.split("/")[2]);
    const c = store.clients.find((x) => x.id === id);
    if (c) { c.isArchived = false; c.status = "ACTIVE"; }
    return c;
  }

  // Projects
  if (path === "/projects" && method === "GET") {
    return store.projects.map((p) => {
      const col = projectCollected(p.id);
      return {
        ...p,
        amountCollected: col,
        outstandingBalance: Math.max(0, num(num(p.projectValue) - col)),
      };
    });
  }
  if (path.match(/^\/projects\/\d+$/) && method === "GET") {
    const id = Number(path.split("/")[2]);
    const p = store.projects.find((x) => x.id === id);
    if (!p) return null;
    const col = projectCollected(p.id);
    return {
      ...p,
      amountCollected: col,
      outstandingBalance: Math.max(0, num(num(p.projectValue) - col)),
      payments: store.payments.filter((pay) => pay.projectId === id),
      milestones: p.milestones || [],
    };
  }
  if (path === "/projects" && method === "POST") {
    const id = store.projects.length + 1;
    const client = store.clients.find((c) => c.id === Number(body.clientId));
    const service = store.services.find((s) => s.id === Number(body.serviceId));
    const assignedPartner = store.users.find((u) => u.id === Number(body.assignedPartnerId)) || null;
    const proj = {
      id,
      projectCode: pad("VBS-PRJ", id),
      ...body,
      client,
      service,
      assignedPartner,
      milestones: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    store.projects.push(proj);
    logActivity("PROJECT_CREATED", "project", id, `Created project ${proj.projectCode} — ${proj.title}`);
    return proj;
  }
  if (path.match(/^\/projects\/\d+$/) && method === "PATCH") {
    const id = Number(path.split("/")[2]);
    const p = store.projects.find((x) => x.id === id);
    if (p) {
      Object.assign(p, body, { updatedAt: new Date().toISOString() });
      if (body.clientId) p.client = store.clients.find((c) => c.id === Number(body.clientId));
      if (body.serviceId) p.service = store.services.find((s) => s.id === Number(body.serviceId));
      if (body.assignedPartnerId !== undefined) {
        p.assignedPartner = store.users.find((u) => u.id === Number(body.assignedPartnerId)) || null;
      }
    }
    return p;
  }
  if (path.match(/^\/projects\/\d+\/milestones$/) && method === "POST") {
    const id = Number(path.split("/")[2]);
    const p = store.projects.find((x) => x.id === id);
    const ms = { id: Date.now(), ...body, status: "PENDING" };
    if (p) { p.milestones = [...(p.milestones || []), ms]; }
    return ms;
  }
  if (path.match(/^\/projects\/\d+\/milestones\/\d+$/) && method === "PATCH") {
    const [, , pid, , mid] = path.split("/");
    const p = store.projects.find((x) => x.id === Number(pid));
    const ms = p?.milestones?.find((m) => m.id === Number(mid));
    if (ms) Object.assign(ms, body);
    return ms;
  }

  // Payments
  if (path === "/payments" && method === "GET") {
    const netCollected = num(store.payments.reduce((a, p) => a + (p.entryType === "REVERSAL" ? -num(p.amount) : num(p.amount)), 0));
    return { items: store.payments, netCollected };
  }
  if (path === "/payments/receivables" && method === "GET") {
    const projectReceivables = store.projects.map((p) => {
      const col = projectCollected(p.id);
      return {
        projectId: p.id,
        projectCode: p.projectCode,
        title: p.title,
        client: p.client,
        service: p.service?.name || "",
        status: p.status,
        contractedValue: num(p.projectValue),
        collectedAmount: col,
        outstandingBalance: Math.max(0, num(num(p.projectValue) - col)),
      };
    });
    return {
      projectReceivables,
      totalContracted: num(projectReceivables.reduce((a, r) => a + r.contractedValue, 0)),
      totalCollected: num(projectReceivables.reduce((a, r) => a + r.collectedAmount, 0)),
      totalOutstanding: num(projectReceivables.reduce((a, r) => a + r.outstandingBalance, 0)),
    };
  }
  if (path === "/payments" && method === "POST") {
    const id = store.payments.length + 1;
    const client = store.clients.find((c) => c.id === Number(body.clientId));
    const project = store.projects.find((p) => p.id === Number(body.projectId)) || null;
    const invoice = store.invoices.find((i) => i.id === Number(body.invoiceId)) || null;
    const pay = {
      id,
      paymentCode: pad("VBS-PAY", id),
      entryType: "PAYMENT",
      status: "COMPLETED",
      ...body,
      client,
      project,
      invoice,
      recordedBy: { id: 1, name: "Dev Preview User" },
    };
    store.payments.unshift(pay);
    if (invoice) {
      invoice.amountPaid = num(num(invoice.amountPaid) + num(body.amount));
      invoice.balanceDue = Math.max(0, num(num(invoice.totalAmount) - invoice.amountPaid));
      invoice.status = invoice.balanceDue <= 0 ? "PAID" : "PARTIALLY_PAID";
    }
    logActivity("PAYMENT_RECORDED", "payment", id, `Recorded ${pay.paymentCode} (₹${num(pay.amount).toFixed(2)})`);
    return pay;
  }
  if (path.match(/^\/payments\/\d+\/reverse$/) && method === "POST") {
    const id = Number(path.split("/")[2]);
    const orig = store.payments.find((p) => p.id === id);
    if (!orig) return null;
    orig.status = "REVERSED";
    const revId = store.payments.length + 1;
    const rev = {
      ...orig,
      id: revId,
      paymentCode: pad("VBS-PAY", revId),
      entryType: "REVERSAL",
      status: "COMPLETED",
      notes: `Reversal of ${orig.paymentCode}: ${body.reason}`,
    };
    store.payments.unshift(rev);
    logActivity("PAYMENT_REVERSED", "payment", id, `Reversed ${orig.paymentCode}`);
    return { originalId: id, reversal: rev };
  }

  // Invoices
  if (path === "/invoices" && method === "GET") return store.invoices;
  if (path === "/invoices" && method === "POST") {
    const id = store.invoices.length + 1;
    const client = store.clients.find((c) => c.id === Number(body.clientId));
    const project = store.projects.find((p) => p.id === Number(body.projectId)) || null;
    const subtotal = num((body.items || []).reduce((a, i) => a + num(i.quantity) * num(i.unitPrice), 0));
    const taxAmount = body.applyTax && store.settings.gstRegistered ? num((subtotal * num(store.settings.defaultTaxRate)) / 100) : 0;
    const totalAmount = num(subtotal + taxAmount);
    const inv = {
      id,
      invoiceNumber: `${store.settings.invoicePrefix}-${new Date().getFullYear()}-${String(id).padStart(4, "0")}`,
      ...body,
      client,
      project,
      subtotal,
      taxAmount,
      totalAmount,
      amountPaid: 0,
      balanceDue: totalAmount,
      status: "ISSUED",
    };
    store.invoices.unshift(inv);
    logActivity("INVOICE_CREATED", "invoice", id, `Issued ${inv.invoiceNumber}`);
    return inv;
  }
  if (path.match(/^\/invoices\/\d+\/cancel$/) && method === "POST") {
    const id = Number(path.split("/")[2]);
    const inv = store.invoices.find((i) => i.id === id);
    if (inv) { inv.status = "CANCELLED"; inv.balanceDue = 0; }
    return inv;
  }

  // AMC
  if (path === "/amc" && method === "GET") return store.amcContracts;
  if (path === "/amc" && method === "POST") {
    const id = store.amcContracts.length + 1;
    const client = store.clients.find((c) => c.id === Number(body.clientId));
    const amc = { id, amcCode: pad("VBS-AMC", id), status: "ACTIVE", amcPayments: [], ...body, client };
    store.amcContracts.unshift(amc);
    logActivity("AMC_CREATED", "amc", id, `Created ${amc.amcCode}`);
    return amc;
  }
  if (path.match(/^\/amc\/\d+\/payments$/) && method === "POST") {
    const id = Number(path.split("/")[2]);
    const amc = store.amcContracts.find((a) => a.id === id);
    const pay = { id: Date.now(), paymentCode: pad("VBS-AMCPAY", Date.now() % 1000), ...body };
    if (amc) { amc.amcPayments.unshift(pay); amc.lastPaymentDate = body.paymentDate; }
    return pay;
  }
  if (path === "/amc/check-reminders" && method === "POST") return { checked: store.amcContracts.length };

  // Expenses
  if (path === "/expenses" && method === "GET") {
    return { items: store.expenses, totalAmount: num(store.expenses.reduce((a, e) => a + num(e.amount), 0)) };
  }
  if (path === "/expenses" && method === "POST") {
    const id = store.expenses.length + 1;
    const exp = { id, expenseCode: pad("VBS-EXP", id), ...body };
    store.expenses.unshift(exp);
    logActivity("EXPENSE_CREATED", "expense", id, `Recorded ${exp.expenseCode} — ${exp.description}`);
    return exp;
  }

  // Tasks
  if (path === "/tasks" && method === "GET") return store.tasks;
  if (path === "/tasks" && method === "POST") {
    const id = store.tasks.length + 1;
    const project = store.projects.find((p) => p.id === Number(body.projectId)) || null;
    const assignedTo = store.users.find((u) => u.id === Number(body.assignedToId)) || null;
    const task = { id, taskCode: pad("VBS-TSK", id), status: "TODO", ...body, project, assignedTo };
    store.tasks.unshift(task);
    return task;
  }
  if (path.match(/^\/tasks\/\d+$/) && method === "PATCH") {
    const id = Number(path.split("/")[2]);
    const t = store.tasks.find((x) => x.id === id);
    if (t) Object.assign(t, body);
    return t;
  }

  // Documents
  if (path === "/documents" && method === "GET") return store.documents;

  // Portfolio
  if (path === "/portfolio" && method === "GET") return store.portfolio;
  if (path === "/portfolio" && method === "POST") {
    const id = store.portfolio.length + 1;
    const item = { id, ...body, stackJson: body.stack || [] };
    store.portfolio.unshift(item);
    return item;
  }
  if (path.match(/^\/portfolio\/\d+$/) && method === "PATCH") {
    const id = Number(path.split("/")[2]);
    const item = store.portfolio.find((x) => x.id === id);
    if (item) Object.assign(item, body);
    return item;
  }

  // Dashboard & Reports
  if (path === "/dashboard" && method === "GET") {
    const contracted = num(store.projects.reduce((a, p) => a + num(p.projectValue), 0));
    const invoiced = num(store.invoices.filter((i) => i.status !== "CANCELLED").reduce((a, i) => a + num(i.totalAmount), 0));
    const projCollected = num(store.payments.reduce((a, p) => a + (p.entryType === "REVERSAL" ? -num(p.amount) : num(p.amount)), 0));
    const amcCollected = num(store.amcContracts.reduce((a, c) => a + c.amcPayments.reduce((x, p) => x + num(p.amount), 0), 0));
    const totalCollected = num(projCollected + amcCollected);
    const expenses = num(store.expenses.reduce((a, e) => a + num(e.amount), 0));
    return {
      range: { preset: params.get("preset") || "this_fy", label: "Dev Sandbox", timezone: "Asia/Kolkata", currency: "INR" },
      canSeeFinancials: true,
      metrics: {
        totalClients: store.clients.length,
        activeClients: store.clients.filter((c) => c.status === "ACTIVE").length,
        totalProjects: store.projects.length,
        activeProjects: store.projects.filter((p) => ["CONFIRMED", "IN_PROGRESS", "CLIENT_REVIEW"].includes(p.status)).length,
        completedProjects: store.projects.filter((p) => ["COMPLETED", "CLOSED"].includes(p.status)).length,
        projectsOnHold: store.projects.filter((p) => p.status === "ON_HOLD").length,
        activeAmcContracts: store.amcContracts.filter((a) => a.status === "ACTIVE").length,
        totalContractedProjectValue: contracted,
        totalInvoicedRevenue: invoiced,
        totalPaymentsCollected: totalCollected,
        projectCollections: projCollected,
        amcRevenue: amcCollected,
        outstandingReceivables: Math.max(0, num(contracted - projCollected)),
        totalCompanyExpenses: expenses,
        netOperatingResult: num(totalCollected - expenses),
      },
      charts: { monthlyRevenue: [], revenueByService: [], projectStatusDistribution: [], clientAcquisition: [], amcRenewalOverview: [], expenseBreakdown: [] },
      sections: {
        recentClients: store.clients.slice(0, 5),
        recentProjects: store.projects.slice(0, 5),
        pendingPayments: [],
        upcomingAmcRenewals: [],
        overdueInvoices: [],
        upcomingDeadlines: [],
        recentTransactions: [],
        recentActivities: store.activityLogs.slice(0, 8),
      },
    };
  }

  if (path === "/reports" && method === "GET") {
    const projCollected = num(store.payments.reduce((a, p) => a + (p.entryType === "REVERSAL" ? -num(p.amount) : num(p.amount)), 0));
    const expenses = num(store.expenses.reduce((a, e) => a + num(e.amount), 0));
    return {
      definitions: {
        cashCollectionsNote: "Dev sandbox mode — data is stored in memory for testing.",
        netOperatingNote: "Net operating result = Total cash collections minus recorded expenses.",
        financialYearConvention: "Indian Financial Year (April 1 to March 31, Asia/Kolkata)",
      },
      range: { label: "Dev Sandbox" },
      headline: {
        projectCashCollected: projCollected,
        amcCashCollected: 0,
        totalCashCollected: projCollected,
        totalInvoiced: num(store.invoices.reduce((a, i) => a + num(i.totalAmount), 0)),
        totalExpenses: expenses,
        netOperatingCashResult: num(projCollected - expenses),
        newClientsAcquired: store.clients.length,
        totalOutstandingReceivables: 0,
      },
      financialYearBreakdown: [],
      byService: [],
      partnerPerformance: [],
      upcomingAmcs: [],
    };
  }

  // Activity, Settings, Users, Roles, Permissions
  if (path === "/activity-logs" && method === "GET") return { items: store.activityLogs, total: store.activityLogs.length };
  if (path === "/auth/login-history" && method === "GET") return [];
  if (path === "/settings" && method === "GET") return store.settings;
  if (path === "/settings" && method === "PATCH") { Object.assign(store.settings, body); return store.settings; }
  if (path === "/users" && method === "GET") return store.users;
  if (path === "/users" && method === "POST") {
    const roles = [
      { id: 1, code: "SUPER_ADMIN", name: "Super Admin / Managing Director" },
      { id: 2, code: "PARTNER_DELIVERY", name: "Business Partner — Delivery & Portfolio" },
      { id: 3, code: "PARTNER_FINANCE", name: "Business Partner — Finance & Operations" },
    ];
    const role = roles.find((r) => r.id === Number(body.roleId)) || roles[1];
    const u = {
      id: store.users.length + 1,
      name: body.name,
      email: String(body.email || "").toLowerCase(),
      designation: body.designation,
      isActive: true,
      lastLoginAt: null,
      role,
    };
    store.users.push(u);
    logActivity("USER_CREATED", "user", u.id, `Created portal account for ${u.name}`);
    return u;
  }
  if (path.match(/^\/users\/\d+$/) && method === "PATCH") {
    const id = Number(path.split("/")[2]);
    const u = store.users.find((x) => x.id === id);
    if (u) {
      if (body.name !== undefined) u.name = body.name;
      if (body.email !== undefined) u.email = String(body.email).toLowerCase();
      if (body.designation !== undefined) u.designation = body.designation;
      if (body.isActive !== undefined) u.isActive = body.isActive;
      if (body.roleId !== undefined) {
        const roles = [
          { id: 1, code: "SUPER_ADMIN", name: "Super Admin / Managing Director" },
          { id: 2, code: "PARTNER_DELIVERY", name: "Business Partner — Delivery & Portfolio" },
          { id: 3, code: "PARTNER_FINANCE", name: "Business Partner — Finance & Operations" },
        ];
        u.role = roles.find((r) => r.id === Number(body.roleId)) || u.role;
      }
      logActivity("USER_UPDATED", "user", id, `Updated team member ${u.name}`);
    }
    return u;
  }
  if (path === "/roles" && method === "GET") {
    return [
      { id: 1, code: "SUPER_ADMIN", name: "Super Admin / Managing Director", description: "Full access", rolePermissions: [], _count: { users: 1 } },
      { id: 2, code: "PARTNER_DELIVERY", name: "Business Partner — Delivery & Portfolio", description: "Delivery & portfolio", rolePermissions: [], _count: { users: 1 } },
      { id: 3, code: "PARTNER_FINANCE", name: "Business Partner — Finance & Operations", description: "Finance & AMC", rolePermissions: [], _count: { users: 1 } },
    ];
  }
  if (path === "/permissions" && method === "GET") return [];

  // Communication & Meetings dev sandbox fallbacks
  if (path === "/communication/directory" && method === "GET") {
    return store.users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      designation: u.designation,
      roleCode: u.role?.code,
      roleName: u.role?.name,
      isCurrentUser: u.id === 1,
    }));
  }
  if (path === "/communication/conversations" && method === "GET") {
    return store.conversations;
  }
  if (path === "/communication/conversations" && method === "POST") {
    const id = `dev-conv-${store.conversations.length + 1}`;
    const pids = Array.from(new Set([1, ...(body?.participantIds || []).map(Number)]));
    const participants = store.users.filter((u) => pids.includes(u.id));
    const conv = {
      id,
      type: body?.type || "DIRECT",
      name: body?.name || null,
      description: body?.description || null,
      participantIds: pids,
      adminIds: [1],
      createdById: 1,
      participants,
      displayName: body?.type === "GROUP" ? body?.name : participants.find((p) => p.id !== 1)?.name || "Direct Chat",
      lastMessageText: null,
      lastMessageAt: null,
      unreadCount: 0,
      createdAt: new Date().toISOString(),
    };
    store.conversations.unshift(conv);
    store.convMessages[id] = [];
    return conv;
  }
  if (path.match(/^\/communication\/conversations\/[^/]+\/messages$/) && method === "GET") {
    const cid = path.split("/")[3];
    return { items: store.convMessages[cid] || [], hasMore: false, nextCursor: null };
  }
  if (path.match(/^\/communication\/conversations\/[^/]+\/messages$/) && method === "POST") {
    const cid = path.split("/")[3];
    const msg = {
      id: `dev-msg-${Date.now()}`,
      conversationId: cid,
      senderId: 1,
      senderName: store.users[0].name,
      body: body?.body || "",
      attachments: [],
      readByIds: [1],
      createdAt: new Date().toISOString(),
    };
    store.convMessages[cid] = [...(store.convMessages[cid] || []), msg];
    const conv = store.conversations.find((c) => c.id === cid);
    if (conv) {
      conv.lastMessageText = msg.body;
      conv.lastMessageAt = msg.createdAt;
    }
    return msg;
  }
  if (path.match(/^\/communication\/conversations\/[^/]+\/documents$/) && method === "GET") return [];
  if (path.match(/^\/communication\/conversations\/[^/]+\/read$/) && method === "PATCH") return { success: true };
  if (path === "/communication/meetings" && method === "GET") return store.meetings;
  if (path === "/communication/meetings" && method === "POST") {
    const id = store.meetings.length + 1;
    const pids = Array.from(new Set([1, ...(body?.participantIds || []).map(Number)]));
    const mtg = {
      id,
      meetingCode: pad("VBS-MTG", id),
      title: body?.title || "Meeting",
      description: body?.description || null,
      agenda: body?.agenda || null,
      organizerId: 1,
      organizer: store.users[0],
      participantIds: pids,
      participants: store.users.filter((u) => pids.includes(u.id)),
      scheduledStart: body?.scheduledStart || new Date().toISOString(),
      scheduledEnd: body?.scheduledEnd || new Date(Date.now() + 3600000).toISOString(),
      durationMinutes: 60,
      timeZone: body?.timeZone || "Asia/Kolkata",
      meetingStatus: "SCHEDULED",
      privacy: body?.privacy || "PRIVATE",
      recordingPreference: body?.recordingPreference || "OPTIONAL_WITH_CONSENT",
      transcriptionEnabled: Boolean(body?.transcriptionEnabled),
      consentRecords: {},
      attachments: [],
      recordings: [],
      createdAt: new Date().toISOString(),
    };
    store.meetings.unshift(mtg);
    return mtg;
  }
  if (path.match(/^\/communication\/meetings\/\d+$/) && method === "GET") {
    const id = Number(path.split("/")[3]);
    return store.meetings.find((m) => m.id === id) || {};
  }
  if (path.match(/^\/communication\/meetings\/\d+\/transcripts$/) && method === "GET") {
    const id = Number(path.split("/")[3]);
    return store.meetingTranscripts[id] || [];
  }
  if (path.match(/^\/communication\/meetings\/\d+\/mom$/) && method === "GET") {
    const id = Number(path.split("/")[3]);
    return store.meetingMoms[id] || [];
  }
  if (path === "/communication/action-items" && method === "GET") return store.actionItems;

  return {};
}
