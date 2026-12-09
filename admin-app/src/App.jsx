import { BrowserRouter, Routes, Route } from "react-router-dom";

// ==================================================
// PORTAL
// ==================================================

import PortalSelection from "./pages/PortalSelection";

// ==================================================
// ADMINISTRATOR PAGES
// ==================================================

import AdministratorLogin from "./pages/admin/AdministratorLogin";
import AdministratorDashboard from "./pages/admin/AdministratorDashboard";
import AllComplaints from "./pages/admin/AllComplaints";
import ComplaintTracking from "./pages/admin/ComplaintTracking";
import OfficerManagement from "./pages/admin/OfficerManagement";
import DepartmentManagement from "./pages/admin/DepartmentManagement";
import RegionManagement from "./pages/admin/RegionManagement";
import ReportsAnalytics from "./pages/admin/ReportsAnalytics";
import AdminSettings from "./pages/admin/AdminSettings";
import ComplaintMap from "./pages/admin/ComplaintMap";

// ==================================================
// OFFICER PAGES
// ==================================================

import OfficerLogin from "./pages/officer/OfficerLogin";
import OfficerDashboard from "./pages/officer/OfficerDashboard";
import OfficerRegister from "./pages/officer/OfficerRegister";
import OfficerPasswordSetup from "./pages/officer/OfficerPasswordSetup";

// ==================================================
// COMPONENTS
// ==================================================

import LandingGate from "./components/LandingGate";
import ProtectedRoute from "./components/ProtectedRoute";

// ==================================================
// APP
// ==================================================

function App() {
  return (
    <BrowserRouter>
      <Routes>

        {/* ======================================
            PORTAL SELECTION
        ====================================== */}

        <Route
          path="/"
          element={<PortalSelection />}
        />

        {/* ======================================
            ADMINISTRATOR
        ====================================== */}

        <Route
          path="/admin/login"
          element={<AdministratorLogin />}
        />

        <Route path="/admin" element={<ProtectedRoute />}>

          <Route
            path="dashboard"
            element={
              <LandingGate>
                <AdministratorDashboard />
              </LandingGate>
            }
          />

          <Route
            path="complaints"
            element={<AllComplaints />}
          />

          <Route
            path="tracking"
            element={<ComplaintTracking />}
          />

          <Route
            path="officers"
            element={<OfficerManagement />}
          />

          <Route
            path="departments"
            element={<DepartmentManagement />}
          />

          <Route
            path="regions"
            element={<RegionManagement />}
          />

          <Route
            path="reports"
            element={<ReportsAnalytics />}
          />

          <Route
            path="settings"
            element={<AdminSettings />}
          />

          <Route
            path="map"
            element={<ComplaintMap />}
          />

        </Route>

        {/* ======================================
            OFFICER ACTIVATION
        ====================================== */}

        <Route
          path="/officer/register"
          element={<OfficerRegister />}
        />

        <Route
          path="/officer/set-password"
          element={<OfficerPasswordSetup />}
        />

        {/* ======================================
            OFFICER LOGIN AND DASHBOARD
        ====================================== */}

        <Route
          path="/officer/login"
          element={<OfficerLogin />}
        />

        <Route
          path="/officer/dashboard"
          element={<OfficerDashboard />}
        />

      </Routes>
    </BrowserRouter>
  );
}

export default App;