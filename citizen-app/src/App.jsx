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
import LandingPage from "./pages/Landing";

import Dashboard from "./pages/Dashboard";
import Complaint from "./pages/Complaint";
import ReviewComplaint from "./pages/ReviewComplaint";
import MyReports from "./pages/MyReports";
import TrackComplaint from "./pages/TrackComplaint";
import Notifications from "./pages/Notifications";
import Profile from "./pages/Profile";
import Emergency from "./pages/Emergency";

import CitizenLayout from "./components/CitizenLayout";
import { ComplaintDraftProvider } from "./components/ComplaintDraftProvider";
import ProtectedRoute from "./components/ProtectedRoute";

function App() {
  return (
    <BrowserRouter>
      <Routes>

        {/* Public landing page */}
        <Route path="/" element={<LandingPage />} />

        {/* Authentication routes */}
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-otp" element={<VerifyOTP />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {/* Shared Citizen Layout */}
        <Route element={<CitizenLayout />}>

          {/* Complaint creation and review */}
          <Route element={<ComplaintDraftProvider />}>
            <Route
              path="/complaint"
              element={
                <ProtectedRoute>
                  <Complaint />
                </ProtectedRoute>
              }
            />

            <Route
              path="/complaint/review"
              element={
                <ProtectedRoute>
                  <ReviewComplaint />
                </ProtectedRoute>
              }
            />
          </Route>

          {/* Citizen dashboard */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />

          {/* Citizen reports */}
          <Route
            path="/my-reports"
            element={
              <ProtectedRoute>
                <MyReports />
              </ProtectedRoute>
            }
          />

          {/* Complaint tracking */}
          <Route
            path="/track-complaint"
            element={
              <ProtectedRoute>
                <TrackComplaint />
              </ProtectedRoute>
            }
          />

          <Route
            path="/complaint-tracking/:complaintId"
            element={
              <ProtectedRoute>
                <TrackComplaint />
              </ProtectedRoute>
            }
          />

          {/* Notifications */}
          <Route
            path="/notifications"
            element={
              <ProtectedRoute>
                <Notifications />
              </ProtectedRoute>
            }
          />

          {/* Citizen profile */}
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <Profile />
              </ProtectedRoute>
            }
          />

          {/* Emergency reporting */}
          <Route
            path="/emergency"
            element={<Emergency />}
          />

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