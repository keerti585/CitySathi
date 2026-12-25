import { lazy, Suspense } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate
} from "react-router-dom";
import { useTranslation } from "react-i18next";

const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const VerifyOTP = lazy(() => import("./pages/verifyotp"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const LandingPage = lazy(() => import("./pages/Landing"));

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Complaint = lazy(() => import("./pages/Complaint"));
const ReviewComplaint = lazy(() => import("./pages/ReviewComplaint"));
const MyReports = lazy(() => import("./pages/MyReports"));
const TrackComplaint = lazy(() => import("./pages/TrackComplaint"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Profile = lazy(() => import("./pages/Profile"));
const Emergency = lazy(() => import("./pages/Emergency"));
const CommunityIssues = lazy(() => import("./pages/CommunityIssues"));

import CitizenLayout from "./components/CitizenLayout";
import { ComplaintDraftProvider } from "./components/ComplaintDraftProvider";
import ProtectedRoute from "./components/ProtectedRoute";

function App() {
  const { t } = useTranslation();

  return (
    <BrowserRouter>
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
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

          <Route
            path="/community-issues"
            element={
              <ProtectedRoute>
                <CommunityIssues />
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
      </Suspense>
    </BrowserRouter>
  );
}

export default App;