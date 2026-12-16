import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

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
];

const SERVICES = [
  {
    code: 'AI_ML',
    name: 'AI & Machine Learning',
    description: 'Assistants, document AI, LLM integrations, retrieval systems and forecasting models.',
    sortOrder: 1,
  },
  {
    code: 'WEB_PLATFORMS',
    name: 'Web Platforms',
    description: 'Customer portals, admin dashboards, headless commerce and high-performance web apps.',
    sortOrder: 2,
  },
  {
    code: 'MOBILE_APPS',
    name: 'Mobile Applications',
    description: 'Cross-platform and native iOS and Android apps with release automation.',
    sortOrder: 3,
  },
  {
    code: 'CLOUD_PLATFORM',
    name: 'Cloud & Platform Engineering',
    description: 'Cloud architecture, CI/CD pipelines, observability, security hardening and cost control.',
    sortOrder: 4,
  },
  {
    code: 'SEO_AEO_CONTENT',
    name: 'SEO, AEO & Content Strategy',
    description: 'Technical SEO, AI answer-engine optimisation, local SEO and conversion copywriting.',
    sortOrder: 5,
  },
  {
    code: 'UI_UX_DESIGN',
    name: 'UI/UX Design',
    description: 'Product discovery, wireframing, design systems and interactive interface design.',
    sortOrder: 6,
  },
];

async function main() {
  for (const perm of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      update: { module: perm.module, description: perm.description },
      create: perm,
    });
  }

  const allPermissions = await prisma.permission.findMany();
  const permByCode = new Map(allPermissions.map((p) => [p.code, p.id]));

  const rolesConfig = [
    {
      code: 'SUPER_ADMIN',
      name: 'Super Admin / Managing Director',
      description: 'Full access to all modules, financial records, reports, settings and user permissions.',
      perms: allPermissions.map((p) => p.code),
    },
    {
      code: 'PARTNER_DELIVERY',
      name: 'Business Partner — Delivery & Portfolio',
      description: 'Configurable access for client/project delivery, tasks, documents and public portfolio.',
      perms: [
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
      ],
    },
    {
      code: 'PARTNER_FINANCE',
      name: 'Business Partner — Finance & Operations',
      description: 'Configurable access for payments, invoices, AMC contracts, client records and reports.',
      perms: [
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
      ],
    },
  ];

  const roleMap = new Map<string, number>();

  for (const r of rolesConfig) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name, description: r.description },
      create: { code: r.code, name: r.name, description: r.description, isSystem: true },
    });
    roleMap.set(r.code, role.id);

    const existingCount = await prisma.rolePermission.count({ where: { roleId: role.id } });
    if (existingCount === 0) {
      await prisma.rolePermission.createMany({
        data: r.perms
          .map((code) => permByCode.get(code))
          .filter((id): id is number => typeof id === 'number')
          .map((permissionId) => ({ roleId: role.id, permissionId })),
        skipDuplicates: true,
      });
    }
  }

  const usersToSeed = [
    {
      name: process.env.SEED_MD_NAME || 'Mangalapudi Joy Nicholas',
      email: (process.env.SEED_MD_EMAIL || 'joynicholas@visionbreathsolutions.com').toLowerCase(),
      designation: 'Managing Director',
      password: process.env.SEED_MD_PASSWORD || 'ChangeMe!VBS#MD2026',
      roleCode: 'SUPER_ADMIN',
    },
    {
      name: process.env.SEED_PARTNER1_NAME || 'Delivery Partner',
      email: (process.env.SEED_PARTNER1_EMAIL || 'partner@visionbreathsolutions.com').toLowerCase(),
      designation: 'Business Partner — Delivery',
      password: process.env.SEED_PARTNER1_PASSWORD || 'ChangeMe!VBS#P12026',
      roleCode: 'PARTNER_DELIVERY',
    },
    {
      name: process.env.SEED_PARTNER2_NAME || 'Finance Partner',
      email: (process.env.SEED_PARTNER2_EMAIL || 'partner.finance@visionbreathsolutions.com').toLowerCase(),
      designation: 'Business Partner — Finance & AMC',
      password: process.env.SEED_PARTNER2_PASSWORD || 'ChangeMe!VBS#P22026',
      roleCode: 'PARTNER_FINANCE',
    },
  ];

  for (const u of usersToSeed) {
    const existing = await prisma.user.findUnique({ where: { email: u.email } });
    if (!existing) {
      const passwordHash = await argon2.hash(u.password, { type: argon2.argon2id });
      await prisma.user.create({
        data: {
          name: u.name,
          email: u.email,
          designation: u.designation,
          passwordHash,
          roleId: roleMap.get(u.roleCode)!,
          isActive: true,
        },
      });
    }
  }

  for (const svc of SERVICES) {
    await prisma.service.upsert({
      where: { code: svc.code },
      update: { name: svc.name, description: svc.description, sortOrder: svc.sortOrder },
      create: svc,
    });
  }

  await prisma.companySetting.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      companyName: 'Vision Breath Solutions Pvt. Ltd.',
      addressLine1: 'Pathuru Cross Road, Kunchanapalli',
      addressLine2: 'Vijayawada, Andhra Pradesh, India',
      email: 'contact@visionbreathsolutions.com',
      phone: '+91 9963416422',
      website: 'https://visionbreathsolutions.com',
      gstRegistered: false,
      defaultTaxLabel: 'GST',
      defaultTaxRate: 18.0,
      invoicePrefix: 'VBS-INV',
      defaultPayTerms: 'Payment due within 15 days from invoice date.',
    },
  });

  console.log('Seeded roles, permissions, 3 management accounts, 6 services, and company settings.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
