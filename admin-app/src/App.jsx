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
import AIAssignments from "./pages/admin/AIAssignments";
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

        <Route
          path="/admin/complaints"
          element={
            <RequireAuthority role="admin">
              <AllComplaints />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/tracking"
          element={
            <RequireAuthority role="admin">
              <ComplaintTracking />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/officers"
          element={
            <RequireAuthority role="admin">
              <OfficerManagement />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/departments"
          element={
            <RequireAuthority role="admin">
              <DepartmentManagement />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/reports"
          element={
            <RequireAuthority role="admin">
              <ReportsAnalytics />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/settings"
          element={
            <RequireAuthority role="admin">
              <AdminSettings />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/ai-assignments"
          element={
            <RequireAuthority role="admin">
              <AIAssignments />
            </RequireAuthority>
          }
        />
        <Route
          path="/admin/map"
          element={
            <RequireAuthority role="admin">
              <ComplaintMap />
            </RequireAuthority>
          }
        />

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