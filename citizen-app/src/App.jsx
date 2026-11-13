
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
import Profile from "./pages/Profile";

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

        {/* Authentication */}
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />

        {/* Shared Citizen Layout */}
        <Route element={<CitizenLayout />}>

          <Route path="/dashboard" element={<Dashboard />} />

          <Route path="/complaint" element={<Complaint />} />

          <Route path="/my-reports" element={<MyReports />} />

         
          <Route path="/notifications" element={<Notifications />} />

          <Route path="/profile" element={<Profile />} />

        </Route>

        {/* Unknown routes */}
        <Route
          path="*"
          element={<Navigate to="/dashboard" replace />}
        />

      </Routes>
    </BrowserRouter>
  );
}

export default App;
