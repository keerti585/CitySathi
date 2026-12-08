import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";

const API_URL = "http://127.0.0.1:8000";

function ProtectedRoute({ children }) {
  const token =
    localStorage.getItem("access_token") ||
    localStorage.getItem("token");
  const [retryCount, setRetryCount] = useState(0);
  const [verification, setVerification] = useState({
    attempt: 0,
    status: "checking",
  });

  useEffect(() => {
    if (!token) return undefined;

    const controller = new AbortController();

    async function verifyToken() {
      try {
        const response = await fetch(`${API_URL}/auth/me`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });

        if (response.status === 401 || response.status === 403) {
          localStorage.removeItem("access_token");
          localStorage.removeItem("token");
          localStorage.removeItem("user");
          setVerification({ attempt: retryCount, status: "invalid" });
          return;
        }

        if (!response.ok) {
          setVerification({ attempt: retryCount, status: "error" });
          return;
        }

        setVerification({ attempt: retryCount, status: "valid" });
      } catch {
        if (!controller.signal.aborted) {
          setVerification({ attempt: retryCount, status: "error" });
        }
      }
    }

    verifyToken();
    return () => controller.abort();
  }, [retryCount, token]);

  if (!token || verification.status === "invalid") {
    return <Navigate to="/login" replace />;
  }

  const status =
    verification.attempt === retryCount
      ? verification.status
      : "checking";

  if (status === "checking") {
    return <p role="status">Verifying your session...</p>;
  }

  if (status === "error") {
    return (
      <div role="alert">
        <p>Unable to verify your session. Check your connection and try again.</p>
        <button onClick={() => setRetryCount((count) => count + 1)}>
          Try Again
        </button>
      </div>
    );
  }

  return children;
}

export default ProtectedRoute;
