# VBS Business Management Portal — Setup, Security & Deployment Guide

## 1. Architecture Overview

- **Public Website (`/` and existing routes)**: Unchanged React 18 + Vite 4 + Tailwind CSS v3 + Framer Motion application deployed on Vercel (`visionbreathsolutions.com`).
- **Private Management Portal (`/portal/*`)**: Lazy-loaded module under [src/portal/](src/portal/PortalRouter.jsx) with its own `PortalLayout`, dark VBS design system (`src/portal/portal.css`), RBAC route guards, and zero impact on public marketing routes.
- **Backend API (`backend/`)**: Separate NestJS + TypeScript + Prisma + MySQL 8 application exposing versioned REST endpoints at `/api/v1/*` (`api.visionbreathsolutions.com`).

---

## 2. Local Development Setup

### Prerequisites
- Node.js 20/22 LTS & npm
- MySQL 8.0 (or Docker Desktop running `backend/docker-compose.yml`)

### Step A — Start MySQL 8 & Configure Backend
```bash
cd backend
cp .env.example .env
# Edit backend/.env with your MySQL DATABASE_URL, SESSION_SECRET, and seed passwords

# Optional: start local MySQL 8 via Docker
docker compose up -d mysql

npm install
npx prisma generate
npx prisma migrate dev --name init
npm run prisma:seed
npm run start:dev
```
The API listens on `http://localhost:4000/api/v1` (Swagger docs at `http://localhost:4000/api/docs` when `ENABLE_SWAGGER=true`).

### Step B — Start Frontend
From the repository root:
```bash
npm install
npm run dev
```
Vite runs on `http://localhost:3000` and proxies `/api/*` to `http://localhost:4000` in development.
- Public website: `http://localhost:3000/`
- Portal login: `http://localhost:3000/portal/login`

---

## 3. Initial Seeded Accounts & RBAC

Running `npm run prisma:seed` inside `backend/` creates:
1. **Super Admin / Managing Director** (`SEED_MD_EMAIL`) — Full access to all modules, financials, reports, user management, role permissions, and company/GST settings.
2. **Business Partner — Delivery & Portfolio** (`SEED_PARTNER1_EMAIL`) — Clients, assigned projects, tasks, private documents, and public portfolio approval.
3. **Business Partner — Finance & Operations** (`SEED_PARTNER2_EMAIL`) — Payments, invoices, AMC contracts, expenses, client records, and reports.

All role permissions are stored in `roles`, `permissions`, and `role_permissions` and can be reconfigured at any time under **`/portal/settings` → Role Permissions**. Change the seeded passwords immediately after first login.

---

## 4. Production Deployment

### Backend (Oracle Cloud VM + MySQL 8 + Nginx HTTPS)
1. Provision MySQL 8 (local container/service or MySQL HeatWave) and ensure the database is NOT publicly exposed.
2. Set production values in `backend/.env`:
   - `NODE_ENV=production`
   - `ENABLE_SWAGGER=false`
   - `CORS_ORIGINS=https://visionbreathsolutions.com,https://www.visionbreathsolutions.com`
   - `COOKIE_DOMAIN=.visionbreathsolutions.com`
   - `COOKIE_SECURE=true`
   - `COOKIE_SAME_SITE=lax`
   - Strong 64+ character `SESSION_SECRET`
3. Build and run via Docker or Node:
   ```bash
   cd backend
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run prisma:seed
   npm run build
   npm run start:prod
   ```
4. Place `backend/deploy/nginx-api.conf` in Nginx and issue TLS certificates with Certbot for `api.visionbreathsolutions.com`.

### Frontend (Vercel)
1. Keep the existing Vercel root build (`npm run build` -> `dist/`).
2. Add environment variable in Vercel Project Settings:
   - `VITE_API_BASE_URL=https://api.visionbreathsolutions.com/api/v1`
3. Redeploy. All existing public routes and `/portal/*` SPA routes resolve through `vercel.json`.

---

## 5. Backups & Restoration Testing

Schedule `backend/deploy/backup-mysql.sh` via cron (with `~/.my.cnf` credentials so passwords are never passed on CLI):
```bash
0 2 * * * /opt/vbs/backend/deploy/backup-mysql.sh >> /var/log/vbs-backup.log 2>&1
```
**Verify restoration monthly** into a scratch database:
```bash
mysql -e "CREATE DATABASE vbs_restore_test;"
gunzip -c /var/backups/vbs-portal/vbs_portal_YYYYMMDDTHHMMSSZ.sql.gz | mysql vbs_restore_test
mysql -e "SELECT COUNT(*) FROM clients; SELECT COUNT(*) FROM payments;" vbs_restore_test
mysql -e "DROP DATABASE vbs_restore_test;"
```
