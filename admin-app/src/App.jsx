import { BrowserRouter, Routes, Route } from "react-router-dom";
import OfficerLogin from "./pages/OfficerLogin";
import PortalSelection from "./pages/PortalSelection";
import AdministratorLogin from "./pages/AdministratorLogin";
import AdministratorDashboard from "./pages/AdministratorDashboard";
import AllComplaints from "./pages/AllComplaints";
import OfficerManagement from "./pages/OfficerManagement";
import DepartmentManagement from "./pages/DepartmentManagement";
import ReportsAnalytics from "./pages/ReportsAnalytics";
import ComplaintTracking from "./pages/ComplaintTracking";
import AdminSettings from "./pages/AdminSettings";
import LandingGate from "./components/LandingGate";
import AIAssignments from "./pages/AIAssignments";
import ComplaintMap from "./pages/ComplaintMap";



function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<PortalSelection />} />
        <Route path="/admin/login" element={<AdministratorLogin />} />
        <Route path="/admin/dashboard" element={
            <LandingGate>
              <AdministratorDashboard />
            </LandingGate>
          }
        />
        <Route path="/admin/complaints" element={<AllComplaints />} />
        <Route path="/admin/tracking" element={<ComplaintTracking />} />
        <Route path="/admin/officers" element={<OfficerManagement />} />
        <Route path="/admin/departments" element={<DepartmentManagement />} />
        <Route path="/admin/reports" element={<ReportsAnalytics />} />
        <Route path="/admin/settings" element={<AdminSettings />} />
        <Route path="/officer/login" element={<OfficerLogin />} />
        <Route path="/admin/ai-assignments" element={<AIAssignments />} />
        <Route path="/admin/map" element={<ComplaintMap />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;