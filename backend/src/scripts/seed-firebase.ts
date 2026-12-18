import 'dotenv/config';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  ServiceAccount,
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import * as fs from 'fs';
import * as path from 'path';
import { sha256Hex } from '../common/utils/firestore.util';
import { ProvisioningStatus } from '../common/types/domain.enums';

const PERMISSIONS = [
  { code: 'dashboard.view', module: 'dashboard', description: 'View executive dashboard' },
  { code: 'dashboard.financials', module: 'dashboard', description: 'View financial KPIs and charts on dashboard' },

  { code: 'clients.read', module: 'clients', description: 'View clients and CRM profiles' },
  { code: 'clients.write', module: 'clients', description: 'Create and edit clients' },
  { code: 'clients.archive', module: 'clients', description: 'Archive and restore clients' },

  { code: 'projects.read', module: 'projects', description: 'View assigned or all projects' },
  { code: 'projects.read_all', module: 'projects', description: 'View all company projects regardless of assignment' },
  { code: 'projects.write', module: 'projects', description: 'Create, edit projects and milestones' },

  { code: 'services.read', module: 'services', description: 'View VBS services catalog' },
  { code: 'services.write', module: 'services', description: 'Manage VBS services catalog' },

  { code: 'payments.read', module: 'payments', description: 'View client payments and receivables' },
  { code: 'payments.write', module: 'payments', description: 'Record payments and issue reversal entries' },

  { code: 'invoices.read', module: 'invoices', description: 'View and download invoices' },
  { code: 'invoices.write', module: 'invoices', description: 'Create and manage invoices' },

  { code: 'amc.read', module: 'amc', description: 'View AMC contracts and renewals' },
  { code: 'amc.write', module: 'amc', description: 'Manage AMC contracts and AMC payments' },

  { code: 'expenses.read', module: 'expenses', description: 'View company expenses' },
  { code: 'expenses.write', module: 'expenses', description: 'Record and manage company expenses' },

  { code: 'team.read', module: 'team', description: 'View team members and workload' },
  { code: 'users.manage', module: 'users', description: 'Manage portal user accounts and activation' },
  { code: 'roles.manage', module: 'roles', description: 'Configure role permissions' },

  { code: 'tasks.read', module: 'tasks', description: 'View tasks' },
  { code: 'tasks.write', module: 'tasks', description: 'Create and update tasks' },

  { code: 'documents.read', module: 'documents', description: 'View and download private documents' },
  { code: 'documents.write', module: 'documents', description: 'Upload and manage private documents' },

  { code: 'portfolio.read', module: 'portfolio', description: 'View portfolio manager' },
  { code: 'portfolio.write', module: 'portfolio', description: 'Manage portfolio entries and public visibility' },

  { code: 'reports.read', module: 'reports', description: 'View and export business reports' },
  { code: 'activity.read', module: 'activity', description: 'View system audit logs' },
  { code: 'settings.manage', module: 'settings', description: 'Manage company, GST and system settings' },

  { code: 'communication.use', module: 'communication', description: 'Use internal chat, document sharing, and meetings' },
  { code: 'meetings.schedule', module: 'communication', description: 'Schedule and host internal meetings' },
  { code: 'meetings.manage_all', module: 'communication', description: 'Organization-wide meeting oversight and recording management' },
  { code: 'mom.approve', module: 'communication', description: 'Review, edit, approve, and publish official Minutes of Meeting' },
];

const SERVICES = [
  {
    id: 1,
    code: 'AI_ML',
    name: 'AI & Machine Learning',
    description: 'Assistants, document AI, LLM integrations, retrieval systems and forecasting models.',
    sortOrder: 1,
  },
  {
    id: 2,
    code: 'WEB_PLATFORMS',
    name: 'Web Platforms',
    description: 'Customer portals, admin dashboards, headless commerce and high-performance web apps.',
    sortOrder: 2,
  },
  {
    id: 3,
    code: 'MOBILE_APPS',
    name: 'Mobile Applications',
    description: 'Cross-platform and native iOS and Android apps with release automation.',
    sortOrder: 3,
  },
  {
    id: 4,
    code: 'CLOUD_PLATFORM',
    name: 'Cloud & Platform Engineering',
    description: 'Cloud architecture, CI/CD pipelines, observability, security hardening and cost control.',
    sortOrder: 4,
  },
  {
    id: 5,
    code: 'SEO_AEO_CONTENT',
    name: 'SEO, AEO & Content Strategy',
    description: 'Technical SEO, AI answer-engine optimisation, local SEO and conversion copywriting.',
    sortOrder: 5,
  },
  {
    id: 6,
    code: 'UI_UX_DESIGN',
    name: 'UI/UX Design',
    description: 'Product discovery, wireframing, design systems and interactive interface design.',
    sortOrder: 6,
  },
];

function initFirebase() {
  if (getApps().length > 0) return getApps()[0];
  const isProd = process.env.NODE_ENV === 'production';
  const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const projectId = process.env.FIREBASE_PROJECT_ID || undefined;

  if (!isProd && saPath) {
    const resolved = path.resolve(process.cwd(), saPath);
    const saJson = JSON.parse(fs.readFileSync(resolved, 'utf8')) as ServiceAccount;
    return initializeApp({ credential: cert(saJson), ...(projectId ? { projectId } : {}) });
  }
  return initializeApp({ credential: applicationDefault(), ...(projectId ? { projectId } : {}) });
}

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.CONFIRM_PROD_SEED !== 'YES') {
    throw new Error('Refusing automatic production seed without CONFIRM_PROD_SEED=YES');
  }

  const app = initFirebase();
  const auth = getAuth(app);
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });

  const now = new Date();

  // 1. Seed Permissions catalog
  const commSeedMarker = await db.collection('permissions').doc('communication.use').get();
  const isFirstCommSeed = !commSeedMarker.exists;

  for (const p of PERMISSIONS) {
    await db.collection('permissions').doc(p.code).set(
      { ...p, createdAt: now },
      { merge: true },
    );
  }

  // 2. Seed the 3 Roles (preserving any customized permissionCodes if already present)
  const rolesConfig = [
    {
      id: 1,
      code: 'SUPER_ADMIN',
      name: 'Super Admin / Managing Director',
      description: 'Full access to all modules, financial records, reports, settings and user permissions.',
      permissionCodes: PERMISSIONS.map((p) => p.code),
    },
    {
      id: 2,
      code: 'PARTNER_DELIVERY',
      name: 'Business Partner — Delivery & Portfolio',
      description: 'Configurable access for client/project delivery, tasks, documents and public portfolio.',
      permissionCodes: [
        'dashboard.view',
        'clients.read',
        'clients.write',
        'projects.read',
        'projects.write',
        'services.read',
        'team.read',
        'tasks.read',
        'tasks.write',
        'documents.read',
        'documents.write',
        'portfolio.read',
        'portfolio.write',
        'communication.use',
        'meetings.schedule',
      ],
    },
    {
      id: 3,
      code: 'PARTNER_FINANCE',
      name: 'Business Partner — Finance & Operations',
      description: 'Configurable access for payments, invoices, AMC contracts, client records and reports.',
      permissionCodes: [
        'dashboard.view',
        'dashboard.financials',
        'clients.read',
        'clients.write',
        'projects.read_all',
        'projects.read',
        'services.read',
        'payments.read',
        'payments.write',
        'invoices.read',
        'invoices.write',
        'amc.read',
        'amc.write',
        'expenses.read',
        'expenses.write',
        'team.read',
        'tasks.read',
        'documents.read',
        'documents.write',
        'reports.read',
        'communication.use',
        'meetings.schedule',
      ],
    },
  ];

  for (const r of rolesConfig) {
    const ref = db.collection('roles').doc(String(r.id));
    const snap = await ref.get();
    if (!snap.exists) {
      await ref.set({ ...r, isSystem: true, createdAt: now, updatedAt: now });
    } else {
      if (isFirstCommSeed) {
        const existing = Array.isArray(snap.data()?.permissionCodes)
          ? (snap.data()!.permissionCodes as string[])
          : [];
        const addedDefaults =
          r.code === 'SUPER_ADMIN'
            ? r.permissionCodes
            : ['communication.use', 'meetings.schedule'];
        const merged = Array.from(new Set([...existing, ...addedDefaults]));
        await ref.update({
          name: r.name,
          description: r.description,
          permissionCodes: merged,
          updatedAt: now,
        });
      } else {
        await ref.update({ name: r.name, description: r.description, updatedAt: now });
      }
    }
  }
  await db.collection('counters').doc('roles').set({ value: 3, updatedAt: now }, { merge: true });

  // 3. Seed strictly the 3 authorized management accounts
  const usersToSeed = [
    {
      id: 1,
      name: process.env.SEED_MD_NAME || 'Mangalapudi Joy Nicholas',
      email: (process.env.SEED_MD_EMAIL || 'joynicholas@visionbreathsolutions.com').toLowerCase(),
      designation: 'Managing Director',
      password: process.env.SEED_MD_PASSWORD || 'ChangeMe!VBS#MD2026',
      roleId: 1,
      roleCode: 'SUPER_ADMIN',
    },
    {
      id: 2,
      name: process.env.SEED_PARTNER1_NAME || 'Delivery Partner',
      email: (process.env.SEED_PARTNER1_EMAIL || 'partner@visionbreathsolutions.com').toLowerCase(),
      designation: 'Business Partner — Delivery',
      password: process.env.SEED_PARTNER1_PASSWORD || 'ChangeMe!VBS#P12026',
      roleId: 2,
      roleCode: 'PARTNER_DELIVERY',
    },
    {
      id: 3,
      name: process.env.SEED_PARTNER2_NAME || 'Finance Partner',
      email: (process.env.SEED_PARTNER2_EMAIL || 'partner.finance@visionbreathsolutions.com').toLowerCase(),
      designation: 'Business Partner — Finance & AMC',
      password: process.env.SEED_PARTNER2_PASSWORD || 'ChangeMe!VBS#P22026',
      roleId: 3,
      roleCode: 'PARTNER_FINANCE',
    },
  ];

  for (const u of usersToSeed) {
    let authUser;
    try {
      authUser = await auth.getUserByEmail(u.email);
    } catch {
      authUser = await auth.createUser({
        email: u.email,
        password: u.password,
        displayName: u.name,
        disabled: false,
      });
    }

    const userRef = db.collection('users').doc(String(u.id));
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      await userRef.set({
        id: u.id,
        firebaseUid: authUser.uid,
        name: u.name,
        email: u.email,
        designation: u.designation,
        roleId: u.roleId,
        roleCode: u.roleCode,
        isActive: true,
        provisioningStatus: ProvisioningStatus.ACTIVE,
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: null,
        passwordChangedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    }

    await db.collection('user_emails').doc(sha256Hex(u.email)).set(
      {
        userId: u.id,
        firebaseUid: authUser.uid,
        email: u.email,
        provisioningStatus: ProvisioningStatus.ACTIVE,
      },
      { merge: true },
    );
    await db.collection('user_uids').doc(authUser.uid).set(
      { userId: u.id, email: u.email },
      { merge: true },
    );
  }
  await db.collection('counters').doc('users').set({ value: 3, updatedAt: now }, { merge: true });

  // 4. Seed the 6 VBS Services
  for (const svc of SERVICES) {
    const ref = db.collection('services').doc(String(svc.id));
    const snap = await ref.get();
    if (!snap.exists) {
      await ref.set({ ...svc, isActive: true, createdAt: now, updatedAt: now });
    }
  }
  await db.collection('counters').doc('services').set({ value: 6, updatedAt: now }, { merge: true });

  // 5. Seed Company Settings (GST not assumed)
  const settingsRef = db.collection('settings').doc('company');
  if (!(await settingsRef.get()).exists) {
    await settingsRef.set({
      id: 1,
      companyName: 'Vision Breath Solutions Pvt. Ltd.',
      addressLine1: 'Pathuru Cross Road, Kunchanapalli',
      addressLine2: 'Vijayawada, Andhra Pradesh, India',
      email: 'contact@visionbreathsolutions.com',
      phone: '+91 9963416422',
      website: 'https://visionbreathsolutions.com',
      gstRegistered: false,
      gstin: null,
      pan: null,
      cin: null,
      defaultTaxLabel: 'GST',
      defaultTaxRateBps: 1800,
      invoicePrefix: 'VBS-INV',
      defaultPayTerms: 'Payment due within 15 days from invoice date.',
      bankDetails: null,
      updatedAt: now,
    });
  }

  // 6. Seed the 5 Public Portfolio Projects (if not already present)
  const PORTFOLIO_SEED = [
    {
      id: 1,
      clientName: 'AI Customer Support Chatbot',
      industry: 'AI & Machine Learning',
      projectTitle: 'AI-Powered Customer Support Assistant',
      serviceProvided: 'AI & Machine Learning',
      projectDescription:
        "An AI-powered chatbot that answers customer queries using a company's internal knowledge base, documents, and frequently asked questions.",
      completionMonth: 1,
      completionYear: 2026,
      showOnPublicWebsite: true,
      displayOrder: 1,
      scope: [
        'AI & Machine Learning',
        'RAG-based Chat Assistant',
        'Knowledge Base Integration',
        'Document Processing',
        'Human Agent Handoff',
      ],
      stack: ['Python', 'LangChain', 'React', 'Vector Database'],
    },
    {
      id: 2,
      clientName: 'Inventory Management Platform',
      industry: 'Web Platform',
      projectTitle: 'Inventory and Stock Management System',
      serviceProvided: 'Web Platforms',
      projectDescription:
        'A centralized inventory management application for tracking stock, purchases, suppliers, and business reports.',
      completionMonth: 1,
      completionYear: 2026,
      showOnPublicWebsite: true,
      displayOrder: 2,
      scope: [
        'Web Platform',
        'Inventory Management',
        'Purchase Order Management',
        'Supplier Management',
        'Multi-location Stock Tracking',
        'Admin Dashboard',
        'Reporting and Analytics',
      ],
      stack: ['React', 'Node.js', 'PostgreSQL'],
    },
    {
      id: 3,
      clientName: 'Household Goods E-commerce Store',
      industry: 'E-commerce',
      projectTitle: 'Household Products E-commerce Platform',
      serviceProvided: 'Web Platforms',
      projectDescription:
        'A complete e-commerce web application for a household products business, supporting online shopping, payments, and order management.',
      completionMonth: 1,
      completionYear: 2026,
      showOnPublicWebsite: true,
      displayOrder: 3,
      scope: [
        'E-commerce Website',
        'Product Catalogue',
        'Shopping Cart',
        'Online Payment Integration',
        'Order Management',
        'Inventory Synchronization',
        'Admin Dashboard',
      ],
      stack: ['Next.js', 'Node.js', 'MongoDB'],
    },
    {
      id: 4,
      clientName: 'Zionic Arc',
      industry: 'Web Platform',
      projectTitle: 'Architecture Portfolio and Content Management Platform',
      serviceProvided: 'Web Platforms',
      projectDescription:
        'A professional portfolio platform for an architecture practice, allowing the studio to independently manage and publish its architectural projects.',
      completionMonth: 12,
      completionYear: 2025,
      showOnPublicWebsite: true,
      displayOrder: 4,
      scope: [
        'Web Platform',
        'Project Portfolio',
        'Content Management System (CMS)',
        'Project Case Studies',
        'Image Management',
        'Performance Optimization',
      ],
      stack: ['React', 'TypeScript', 'Node.js'],
    },
    {
      id: 5,
      clientName: 'New Balan Pharmacy',
      industry: 'E-commerce / Web & Mobile',
      projectTitle: 'Pharmacy Online Ordering Platform',
      serviceProvided: 'Mobile Applications',
      projectDescription:
        'An online pharmacy ordering platform that enables customers to browse a medicine catalogue and place orders, while pharmacy staff manage inventory and incoming orders.',
      completionMonth: 12,
      completionYear: 2025,
      showOnPublicWebsite: true,
      displayOrder: 5,
      scope: [
        'E-commerce',
        'Web Application',
        'Mobile Application',
        'Medicine Catalogue',
        'Online Order Management',
        'Inventory Management',
        'Admin Dashboard',
      ],
      stack: ['React.js', 'Flutter'],
    },
  ];

  for (const item of PORTFOLIO_SEED) {
    const ref = db.collection('portfolio').doc(String(item.id));
    if (!(await ref.get()).exists) {
      await ref.set({ ...item, createdAt: now, updatedAt: now });
    }
  }
  await db.collection('counters').doc('portfolio').set({ value: 5, updatedAt: now }, { merge: true });

  // 7. Seed Default Client & the 5 Projects in Admin Projects
  const defaultClientRef = db.collection('clients').doc('1');
  if (!(await defaultClientRef.get()).exists) {
    await defaultClientRef.set({
      id: 1,
      clientCode: 'VBS-CL-001',
      name: 'VBS Portfolio Clients',
      contactPerson: 'Mangalapudi Joy Nicholas',
      email: 'contact@visionbreathsolutions.com',
      phone: '+91 9963416422',
      status: 'ACTIVE',
      isArchived: false,
      onboardingDate: now,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('counters').doc('clients').set({ value: 1, updatedAt: now }, { merge: true });
  }

  const PROJECTS_SEED = [
    { id: 1, projectCode: 'VBS-PRJ-001', title: 'AI-Powered Customer Support Assistant', description: "An AI-powered chatbot that answers customer queries using a company's internal knowledge base, documents, and frequently asked questions.", serviceId: 1, status: 'COMPLETED', projectValuePaise: 0 },
    { id: 2, projectCode: 'VBS-PRJ-002', title: 'Inventory and Stock Management System', description: 'A centralized inventory management application for tracking stock, purchases, suppliers, and business reports.', serviceId: 2, status: 'COMPLETED', projectValuePaise: 0 },
    { id: 3, projectCode: 'VBS-PRJ-003', title: 'Household Products E-commerce Platform', description: 'A complete e-commerce web application for a household products business, supporting online shopping, payments, and order management.', serviceId: 2, status: 'COMPLETED', projectValuePaise: 0 },
    { id: 4, projectCode: 'VBS-PRJ-004', title: 'Architecture Portfolio and Content Management Platform', description: 'A professional portfolio platform for an architecture practice, allowing the studio to independently manage and publish its architectural projects.', serviceId: 2, status: 'COMPLETED', projectValuePaise: 0 },
    { id: 5, projectCode: 'VBS-PRJ-005', title: 'Pharmacy Online Ordering Platform', description: 'An online pharmacy ordering platform that enables customers to browse a medicine catalogue and place orders, while pharmacy staff manage inventory and incoming orders.', serviceId: 3, status: 'COMPLETED', projectValuePaise: 0 },
  ];

  for (const prj of PROJECTS_SEED) {
    const ref = db.collection('projects').doc(String(prj.id));
    if (!(await ref.get()).exists) {
      await ref.set({
        ...prj,
        clientId: 1,
        assignedPartnerId: 1,
        startDate: now,
        expectedDeliveryDate: now,
        actualCompletionDate: now,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  await db.collection('counters').doc('projects').set({ value: 5, updatedAt: now }, { merge: true });

  console.log('Seeded Firestore permissions, 3 roles, 3 management accounts, 6 services, 5 portfolio projects, 5 admin projects, and company settings.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
