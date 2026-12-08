
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate
} from "react-router-dom";

import Login from "./pages/Login";
import Register from "./pages/Register";
import VerifyOTP from "./pages/verifyotp";
import ResetPassword from "./pages/ResetPassword";
import ForgotPassword from "./pages/ForgotPassword";

import Dashboard from "./pages/Dashboard";
import Complaint from "./pages/Complaint";
import MyReports from "./pages/MyReports";
import TrackComplaint from "./pages/TrackComplaint";
import Notifications from "./pages/Notifications";
import Profile from "./pages/Profile";
import Emergency from "./pages/Emergency";

import CitizenLayout from "./components/CitizenLayout";

function App() {
  return (
    <BrowserRouter>
      <Routes>

        {/* Default route */}
        <Route
          path="/"
          element={<Navigate to="/login" replace />}
        />

        {/* Authentication routes */}
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-otp" element={<VerifyOTP />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {/* Shared Citizen Layout */}
        <Route element={<CitizenLayout />}>

          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/complaint" element={<Complaint />} />
          <Route path="/my-reports" element={<MyReports />} />
          <Route path="/track-complaint" element={<TrackComplaint />} />
          <Route
            path="/complaint-tracking/:complaintId"
            element={<TrackComplaint />}
          />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/profile" element={<Profile />} />

          <Route path="/emergency" element={<Emergency />} />

        </Route>

        {/* Unknown routes */}
        <Route
          path="*"
          element={<Navigate to="/login" replace />}
        />

      </Routes>
    </BrowserRouter>
  );
}

export default App;
