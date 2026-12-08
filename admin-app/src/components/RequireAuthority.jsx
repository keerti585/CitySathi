import { Navigate } from "react-router-dom";
import { getAuthorityUser } from "../services/auth";

function RequireAuthority({ role, children }) {
  const user = getAuthorityUser(role);
  if (!user) {
    const portal = role === "admin" ? "admin" : "officer";
    return <Navigate to={`/${portal}/login`} replace />;
  }

  return children;
}

export default RequireAuthority;
