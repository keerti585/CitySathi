import { BrowserRouter, Routes, Route } from "react-router-dom";

import PortalSelection from "./pages/PortalSelection";

import AdministratorLogin from "./pages/admin/AdministratorLogin";
import AdministratorDashboard from "./pages/admin/AdministratorDashboard";
import AllComplaints from "./pages/admin/AllComplaints";
import ComplaintTracking from "./pages/admin/ComplaintTracking";
import OfficerManagement from "./pages/admin/OfficerManagement";
import DepartmentManagement from "./pages/admin/DepartmentManagement";
import RegionManagement from "./pages/admin/RegionManagement";
import ReportsAnalytics from "./pages/admin/ReportsAnalytics";
import AdminSettings from "./pages/admin/AdminSettings";
import AIAssignments from "./pages/admin/AIAssignments";
import ComplaintMap from "./pages/admin/ComplaintMap";

import OfficerLogin from "./pages/officer/OfficerLogin";
import OfficerSetup from "./pages/officer/OfficerSetup";
import OfficerDashboard from "./pages/officer/OfficerDashboard";

import LandingGate from "./components/LandingGate";
import RequireAuthority from "./components/RequireAuthority";
import ProtectedRoute from "./components/ProtectedRoute";
import { AdminComplaintDataProvider } from "./components/AdminComplaintDataProvider";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Portal Selection */}
        <Route path="/" element={<PortalSelection />} />

        {/* Administrator */}
        <Route path="/admin/login" element={<AdministratorLogin />} />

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
            <Route path="tracking" element={<ComplaintTracking />} />
            <Route path="officers" element={<OfficerManagement />} />
            <Route path="departments" element={<DepartmentManagement />} />
            <Route path="regions" element={<RegionManagement />} />
            <Route path="reports" element={<ReportsAnalytics />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="ai-assignments" element={<AIAssignments />} />
            <Route path="map" element={<ComplaintMap />} />
          </Route>
        </Route>

        {/* Officer */}
        <Route path="/officer/login" element={<OfficerLogin />} />
        <Route path="/officer/setup" element={<OfficerSetup />} />
        <Route
          path="/officer/dashboard"
          element={
            <RequireAuthority role="officer">
              <OfficerDashboard />
            </RequireAuthority>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;