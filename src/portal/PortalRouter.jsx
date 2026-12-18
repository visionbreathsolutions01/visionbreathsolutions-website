import React, { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import SEO from "../components/SEO";
import { AuthProvider } from "./context/AuthContext";
import PortalLayout from "./components/PortalLayout";
import ProtectedRoute from "./components/ProtectedRoute";
import { LoadingState } from "./components/ui/PortalPrimitives";
import "./portal.css";

const LoginPage = lazy(() => import("./pages/LoginPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const ClientsPage = lazy(() => import("./pages/ClientsPage"));
const ClientDetailPage = lazy(() => import("./pages/ClientDetailPage"));
const ProjectsPage = lazy(() => import("./pages/ProjectsPage"));
const ProjectDetailPage = lazy(() => import("./pages/ProjectDetailPage"));
const ServicesPage = lazy(() => import("./pages/ServicesPage"));
const PaymentsPage = lazy(() => import("./pages/PaymentsPage"));
const InvoicesPage = lazy(() => import("./pages/InvoicesPage"));
const AmcPage = lazy(() => import("./pages/AmcPage"));
const ExpensesPage = lazy(() => import("./pages/ExpensesPage"));
const TeamPage = lazy(() => import("./pages/TeamPage"));
const TasksPage = lazy(() => import("./pages/TasksPage"));
const PortfolioPage = lazy(() => import("./pages/PortfolioPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const ActivityPage = lazy(() => import("./pages/ActivityPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const CommunicationPage = lazy(() => import("./pages/CommunicationPage"));

const PortalFallback = () => (
  <div className="portal-root flex min-h-screen items-center justify-center p-6">
    <LoadingState label="Loading portal module..." />
  </div>
);

const Guard = ({ permission, children }) => (
  <ProtectedRoute permission={permission}>{children}</ProtectedRoute>
);

const PortalRouter = () => (
  <AuthProvider>
    <SEO
      path="/admin"
      title="VBS Management Portal"
      description="Internal management portal for Vision Breath Solutions Pvt. Ltd."
      noindex
    />
    <Suspense fallback={<PortalFallback />}>
      <Routes>
        <Route path="login" element={<LoginPage />} />
        <Route
          element={
            <ProtectedRoute>
              <PortalLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<Guard permission="dashboard.view"><DashboardPage /></Guard>} />
          <Route path="communication" element={<Guard permission="communication.use"><CommunicationPage /></Guard>} />
          <Route path="clients" element={<Guard permission="clients.read"><ClientsPage /></Guard>} />
          <Route path="clients/:id" element={<Guard permission="clients.read"><ClientDetailPage /></Guard>} />
          <Route path="projects" element={<Guard permission="projects.read"><ProjectsPage /></Guard>} />
          <Route path="projects/:id" element={<Guard permission="projects.read"><ProjectDetailPage /></Guard>} />
          <Route path="services" element={<Guard permission="services.read"><ServicesPage /></Guard>} />
          <Route path="payments" element={<Guard permission="payments.read"><PaymentsPage /></Guard>} />
          <Route path="invoices" element={<Guard permission="invoices.read"><InvoicesPage /></Guard>} />
          <Route path="amc" element={<Guard permission="amc.read"><AmcPage /></Guard>} />
          <Route path="expenses" element={<Guard permission="expenses.read"><ExpensesPage /></Guard>} />
          <Route path="team" element={<Guard permission="team.read"><TeamPage /></Guard>} />
          <Route path="tasks" element={<Guard permission="tasks.read"><TasksPage /></Guard>} />
          <Route path="portfolio" element={<Guard permission="portfolio.read"><PortfolioPage /></Guard>} />
          <Route path="reports" element={<Guard permission="reports.read"><ReportsPage /></Guard>} />
          <Route path="activity" element={<Guard permission="activity.read"><ActivityPage /></Guard>} />
          <Route path="settings" element={<Guard><SettingsPage /></Guard>} />
          <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
        </Route>
      </Routes>
    </Suspense>
  </AuthProvider>
);

export default PortalRouter;
