import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiRequest, getOfficerToken } from "../services/api";

function OfficerAuthGate({ children }) {
  const [officer, setOfficer] = useState(null);
  const [checked, setChecked] = useState(() => !getOfficerToken());
  const [checkError, setCheckError] = useState("");

  useEffect(() => {
    let active = true;
    const token = getOfficerToken();
    if (!token) return undefined;

    apiRequest("/officers/me", { token })
      .then(({ user }) => {
        if (!active) return;
        setOfficer(user);
        const storage = sessionStorage.getItem("officerToken") ? sessionStorage : localStorage;
        storage.setItem("officerData", JSON.stringify(user));
        storage.setItem("officerId", user.id);
      })
      .catch((error) => {
        if (error.status === 401 || error.status === 403) {
          sessionStorage.removeItem("officerToken");
          localStorage.removeItem("officerToken");
          sessionStorage.removeItem("officerData");
          localStorage.removeItem("officerData");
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

  if (!checked) return <p role="status">Checking officer session...</p>;
  if (checkError) return <p role="alert">{checkError} Refresh the page to retry.</p>;
  if (!officer) return <Navigate to="/officer/login" replace />;
  return children;
}

export default OfficerAuthGate;
