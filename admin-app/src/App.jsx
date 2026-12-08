import { BrowserRouter, Routes, Route } from "react-router-dom";

import PortalSelection from "./pages/PortalSelection";

import AdministratorLogin from "./pages/admin/AdministratorLogin";
import AdministratorDashboard from "./pages/admin/AdministratorDashboard";
import AllComplaints from "./pages/admin/AllComplaints";
import ComplaintTracking from "./pages/admin/ComplaintTracking";
import OfficerManagement from "./pages/admin/OfficerManagement";
import DepartmentManagement from "./pages/admin/DepartmentManagement";
import ReportsAnalytics from "./pages/admin/ReportsAnalytics";
import AdminSettings from "./pages/admin/AdminSettings";
import ComplaintMap from "./pages/admin/ComplaintMap";

import OfficerLogin from "./pages/officer/OfficerLogin";
import OfficerDashboard from "./pages/officer/OfficerDashboard";

import LandingGate from "./components/LandingGate";
import RequireAuthority from "./components/RequireAuthority";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Portal Selection */}
        <Route path="/" element={<PortalSelection />} />

        {/* Administrator */}
        <Route path="/admin/login" element={<AdministratorLogin />} />

        <Route
          path="/admin/dashboard"
          element={
            <RequireAuthority role="admin">
              <LandingGate>
                <AdministratorDashboard />
              </LandingGate>
            </RequireAuthority>
          }
        />

        <Route path="/admin/complaints" element={<AllComplaints />} />
        <Route path="/admin/tracking" element={<ComplaintTracking />} />
        <Route path="/admin/officers" element={<OfficerManagement />} />
        <Route path="/admin/departments" element={<DepartmentManagement />} />
        <Route path="/admin/reports" element={<ReportsAnalytics />} />
        <Route path="/admin/settings" element={<AdminSettings />} />
        <Route path="/admin/ai-assignments" element={<AIAssignments />} />
        <Route path="/admin/map" element={<ComplaintMap />} />

        {/* Officer */}
        <Route path="/officer/login" element={<OfficerLogin />} />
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