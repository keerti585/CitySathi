import { useEffect, useState } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { getCurrentAdministrator } from "../services/adminAuthService";

function clearStoredAdministratorCredentials() {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    storage.removeItem("adminAccessToken");
    storage.removeItem("adminTokenType");
  }
}

function ProtectedRoute() {
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let isCurrent = true;

    async function validateAdministrator() {
      setStatus("loading");
      setErrorMessage("");

      try {
        const result = await getCurrentAdministrator();

        if (!isCurrent) {
          return;
        }

        if (!result.authenticated) {
          try {
            clearStoredAdministratorCredentials();
          } catch {
            setErrorMessage(
              "Unable to clear saved administrator credentials. Check your browser storage settings and retry."
            );
            setStatus("error");
            return;
          }

          setStatus("unauthenticated");
          return;
        }

        setStatus("authenticated");
      } catch {
        if (isCurrent) {
          setErrorMessage(
            "Unable to verify administrator access. Check your connection and retry."
          );
          setStatus("error");
        }
      }
    }

    void validateAdministrator();

    return () => {
      isCurrent = false;
    };
  }, [retryCount]);

  if (status === "loading") {
    return <p>Checking administrator access...</p>;
  }

  if (status === "error") {
    return (
      <div role="alert">
        <p>{errorMessage}</p>
        <button
          type="button"
          onClick={() => setRetryCount((count) => count + 1)}
        >
          Retry
        </button>
      </div>
    );
  }

  if (status === "unauthenticated") {
    return <Navigate to="/admin/login" replace />;
  }

  return <Outlet />;
}

export default ProtectedRoute;
