import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

const PortalSelection = lazy(() => import("./pages/PortalSelection"));

const AdministratorLogin = lazy(() => import("./pages/admin/AdministratorLogin"));
const AdministratorDashboard = lazy(() => import("./pages/admin/AdministratorDashboard"));
const AllComplaints = lazy(() => import("./pages/admin/AllComplaints"));
const OfficerManagement = lazy(() => import("./pages/admin/OfficerManagement"));
const DepartmentManagement = lazy(() => import("./pages/admin/DepartmentManagement"));
const RegionManagement = lazy(() => import("./pages/admin/RegionManagement"));
const ReportsAnalytics = lazy(() => import("./pages/admin/ReportsAnalytics"));
const AdminSettings = lazy(() => import("./pages/admin/AdminSettings"));
const ComplaintMap = lazy(() => import("./pages/admin/ComplaintMap"));
const AdminNotifications = lazy(() => import("./pages/admin/AdminNotifications"));

const OfficerLogin = lazy(() => import("./pages/officer/OfficerLogin"));
const OfficerRegister = lazy(() => import("./pages/officer/OfficerRegister"));
const OfficerPasswordSetup = lazy(() => import("./pages/officer/OfficerPasswordSetup"));
const OfficerDashboard = lazy(() => import("./pages/officer/OfficerDashboard"));

import LandingGate from "./components/LandingGate";
import ProtectedRoute from "./components/ProtectedRoute";
import OfficerAuthGate from "./components/OfficerAuthGate";
import { AdminComplaintDataProvider } from "./components/AdminComplaintDataProvider";

function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<p role="status">Loading portal...</p>}>
        <Routes>
        {/* Portal Selection */}
        <Route path="/" element={<PortalSelection />} />

        {/* Administrator Login */}
        <Route path="/admin/login" element={<AdministratorLogin />} />

        {/* Protected Administrator Routes */}
        <Route path="/admin" element={<ProtectedRoute />}>
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route element={<AdminComplaintDataProvider />}>
            <Route
              path="dashboard"
              element={
                <LandingGate>
                  <AdministratorDashboard />
                </LandingGate>
              }
            />

            <Route path="complaints" element={<AllComplaints />} />
            <Route path="officers" element={<OfficerManagement />} />
            <Route path="departments" element={<DepartmentManagement />} />
            <Route path="regions" element={<RegionManagement />} />
            <Route path="reports" element={<ReportsAnalytics />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="map" element={<ComplaintMap />} />
            <Route path="notifications" element={<AdminNotifications />} />
          </Route>
        </Route>

        {/* Officer Routes */}
        <Route path="/officer/login" element={<OfficerLogin />} />
        <Route path="/officer/register" element={<OfficerRegister />} />
        <Route
          path="/officer/set-password"
          element={<OfficerPasswordSetup />}
        />

        {/* Protected Officer Dashboard */}
        <Route
          path="/officer/dashboard"
          element={
            <OfficerAuthGate>
              <OfficerDashboard />
            </OfficerAuthGate>
          }
        />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;