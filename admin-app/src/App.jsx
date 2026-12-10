import { BrowserRouter, Routes, Route } from "react-router-dom";

import PortalSelection from "./pages/PortalSelection";

import AdministratorLogin from "./pages/admin/AdministratorLogin";
import AdministratorDashboard from "./pages/admin/AdministratorDashboard";
import AllComplaints from "./pages/admin/AllComplaints";
import OfficerManagement from "./pages/admin/OfficerManagement";
import DepartmentManagement from "./pages/admin/DepartmentManagement";
import RegionManagement from "./pages/admin/RegionManagement";
import ReportsAnalytics from "./pages/admin/ReportsAnalytics";
import AdminSettings from "./pages/admin/AdminSettings";
import ComplaintMap from "./pages/admin/ComplaintMap";
import AdminNotifications from "./pages/admin/AdminNotifications";

import OfficerLogin from "./pages/officer/OfficerLogin";
import OfficerRegister from "./pages/officer/OfficerRegister";
import OfficerPasswordSetup from "./pages/officer/OfficerPasswordSetup";
import OfficerDashboard from "./pages/officer/OfficerDashboard";

import LandingGate from "./components/LandingGate";
import ProtectedRoute from "./components/ProtectedRoute";
import OfficerAuthGate from "./components/OfficerAuthGate";
import { AdminComplaintDataProvider } from "./components/AdminComplaintDataProvider";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Portal Selection */}
        <Route path="/" element={<PortalSelection />} />

        {/* Administrator Login */}
        <Route path="/admin/login" element={<AdministratorLogin />} />

        {/* Protected Administrator Routes */}
        <Route path="/admin" element={<ProtectedRoute />}>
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
    </BrowserRouter>
  );
}

export default App;