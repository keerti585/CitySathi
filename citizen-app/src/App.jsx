
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate
} from "react-router-dom";

import Notifications from "./pages/Notifications";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Dashboard from "./pages/Dashboard";
import Complaint from "./pages/Complaint";
import MyReports from "./pages/MyReports";
import TrackComplaint from "./pages/TrackComplaint";
import Profile from "./pages/Profile";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Default route */}
        <Route
          path="/"
          element={<Navigate to="/login" replace />}
        />

        {/* Authentication */}
        <Route
          path="/login"
          element={<Login />}
        />

        <Route
          path="/register"
          element={<Register />}
        />

        {/* Citizen Dashboard */}
        <Route
          path="/dashboard"
          element={<Dashboard />}
        />

        {/* Submit Complaint */}
        <Route
          path="/complaint"
          element={<Complaint />}
        />

        {/* Citizen My Reports */}
        <Route
          path="/my-reports"
          element={<MyReports />}
        />

        {/* Unknown routes */}
        <Route
          path="*"
          element={<Navigate to="/dashboard" replace />}
        />
        <Route
          path="/track-complaint"
          element={<TrackComplaint />}
        />
        <Route
          path="/notifications"
          element={<Notifications />}
        />
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
