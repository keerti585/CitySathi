import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { apiRequest } from "../../services/api";
import "./OfficerRegister.css";

function OfficerPasswordSetup() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const setupToken = state?.setupToken;
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!setupToken) {
    return <Navigate to="/officer/register" replace />;
  }

  const handleActivate = async (event) => {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Your password must contain at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      await apiRequest("/officer/setup/complete", {
        method: "POST",
        body: JSON.stringify({ setup_token: setupToken, new_password: password }),
      });
      navigate("/officer/login", {
        replace: true,
        state: { message: "Your account is activated. Log in with your Officer ID and new password." },
      });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="officer-register-page">
      <header className="register-header">
        <img src="/images/civicconnect-logo.png" alt="CitySathi Logo" />
        <button type="button" onClick={() => navigate("/officer/register")}>
          <ArrowLeft size={17} />
          Back to Registration
        </button>
      </header>

      <main className="register-main">
        <div className="register-card">
          <div className="register-icon"><ShieldCheck size={32} /></div>
          <h1>Set Your Password</h1>
          <p className="register-subtitle">
            Your account has been verified successfully! Create your personal
            password to securely access your Officer Dashboard.
          </p>

          <form onSubmit={handleActivate}>
            <div className="register-field">
              <label htmlFor="officer-new-password">Create New Password</label>
              <div className="register-input-wrapper">
                <LockKeyhole size={18} />
                <input
                  id="officer-new-password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Create a new password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((shown) => !shown)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <small>Minimum 8 characters.</small>
            </div>

            <div className="register-field">
              <label htmlFor="officer-confirm-password">Confirm New Password</label>
              <div className="register-input-wrapper">
                <LockKeyhole size={18} />
                <input
                  id="officer-confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  placeholder="Confirm your new password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  maxLength={128}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((shown) => !shown)}
                  aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                >
                  {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {error && <div className="register-error" role="alert">{error}</div>}
            <button type="submit" className="register-submit-btn" disabled={isSubmitting}>
              {isSubmitting ? "Activating..." : "Activate Account"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}

export default OfficerPasswordSetup;
