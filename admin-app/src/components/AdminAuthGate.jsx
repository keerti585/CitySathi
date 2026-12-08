import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiRequest, getAdminToken } from "../services/api";

function AdminAuthGate({ children }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [checked, setChecked] = useState(() => !getAdminToken());
  const [checkError, setCheckError] = useState("");

  useEffect(() => {
    let active = true;
    const token = getAdminToken();
    if (!token) return undefined;

    apiRequest("/auth/admin/me", { token })
      .then(() => {
        if (active) setAuthenticated(true);
      })
      .catch((error) => {
        if (error.status === 401 || error.status === 403) {
          sessionStorage.removeItem("adminToken");
        } else if (active) {
          setCheckError(error.message);
        }
      })
      .finally(() => {
        if (active) setChecked(true);
      });

    return () => {
      active = false;
    };
  }, []);

  if (!checked) return <p role="status">Checking administrator session...</p>;
  if (checkError) return <p role="alert">{checkError} Refresh the page to retry.</p>;
  if (!authenticated) return <Navigate to="/admin/login" replace />;
  return children;
}

export default AdminAuthGate;
