import { useEffect } from "react";
import { Navigate } from "react-router-dom";
import { hasAdminSessionStarted, markAdminSessionStarted, useSettings } from "../data/settingsStore";

/* Wraps the dashboard route. The first time it is opened in a login session
   (which is where the existing login page sends the administrator), it
   redirects to the landing page chosen in Settings. After that, and whenever
   the administrator clicks "Dashboard" in the sidebar, the dashboard opens
   normally. */
function LandingGate({ children }) {
  const settings = useSettings();
  const target = settings.dashboard.landingPage;
  const shouldRedirect = !hasAdminSessionStarted() && target !== "/admin/dashboard";

  useEffect(() => {
    markAdminSessionStarted();
  }, []);

  if (shouldRedirect) return <Navigate to={target} replace />;
  return children;
}

export default LandingGate;