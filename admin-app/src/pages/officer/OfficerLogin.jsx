import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  User,
} from "lucide-react";

import "./OfficerLogin.css";
import { apiRequest } from "../../services/api";
import { clearAuthoritySession } from "../../services/auth";

function OfficerLogin() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [officerId, setOfficerId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (event) => {
    event.preventDefault();
    setError("");

    if (!officerId.trim() || !password) {
      setError("Please enter your Officer ID and password.");
      return;
    }

    setLoading(true);
    try {
      const result = await apiRequest("/officers/login", {
        method: "POST",
        body: JSON.stringify({
          officer_id: officerId.trim(),
          password,
        }),
      });
      clearAuthoritySession();
      const storage = rememberMe ? localStorage : sessionStorage;
      storage.setItem("officerToken", result.access_token);
      storage.setItem("officerData", JSON.stringify(result.user));
      storage.setItem("officerId", result.user.id);
      navigate("/officer/dashboard", { replace: true });
    } catch (loginError) {
      setError(loginError.message || "Unable to log in. Please try again.");
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="auth-page">
      {/* LOGO: top-left corner */}
      <header className="brand-header">
        <a href="/" className="brand">
          <img
            src="/images/civicconnect-logo.png"
            alt="CitySathi"
            className="brand-logo"
          />
        </a>
      </header>

      <main className="auth-layout">
        {/* LEFT: BRANDING AND CITY ILLUSTRATION */}
        <section className="hero-section">
          <div className="hero-copy">
            <h1>
              Serve Your City.
              <br />
              <span className="gold">Make a Difference.</span>
            </h1>

            <p>
              Access your assigned complaints, update status and help build a
              cleaner, safer city.
            </p>
          </div>

          <div className="hero-visual">
            <img
              src="/images/civic-city.png"
              alt="Illustration of a clean green city beside a lake"
              className="hero-image"
            />
          </div>
        </section>

        {/* RIGHT: OFFICER LOGIN */}
        <section className="auth-card">
          <div className="officer-icon">
            <div className="officer-circle">
              <User strokeWidth={1.6} />
            </div>
            <div className="officer-badge">
              <ShieldCheck />
            </div>
          </div>

          <h2 className="auth-heading">Officer Login</h2>

          <p className="card-description">Access your officer portal.</p>

          <form className="auth-form" onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="officer-id">Officer ID</label>
              <div className="input-wrap">
                <Mail className="input-icon" size={21} aria-hidden="true" />
                <input
                  id="officer-id"
                  type="text"
                  placeholder="Enter your Officer ID"
                  value={officerId}
                  onChange={(event) => setOfficerId(event.target.value)}
                  autoComplete="username"
                  aria-label="Officer ID"
                  required
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="officer-password">Password</label>
              <div className="input-wrap">
                <LockKeyhole className="input-icon" size={21} aria-hidden="true" />
                <input
                  id="officer-password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  aria-label="Password"
                  required
                />

                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <Eye size={20} /> : <EyeOff size={20} />}
                </button>
              </div>
            </div>

            <div className="login-options">
              <label className="remember-option">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                />
                <span>Remember me</span>
              </label>

              <Link className="forgot-button" to="/officer/register">
                Activate account
              </Link>
            </div>

            {state?.message && (
              <p className="login-success" role="status">{state.message}</p>
            )}
            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="primary-button" disabled={loading}>
              <span>{loading ? "Logging in..." : "Login"}</span>
              <ArrowRight size={21} />
            </button>
          </form>

          <p className="card-description">
            First time here? <Link to="/officer/register">Set up your Officer account</Link>.
          </p>

          <div className="security-notice">
            <div className="security-icon">
              <ShieldCheck />
            </div>
            <div>
              <h3>Authorized Officer Only</h3>
              <p>Secure access to your assigned complaints.</p>
            </div>
          </div>

          <button
            type="button"
            className="back-button"
            onClick={() => navigate("/")}
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Back to Portal</span>
          </button>

          <footer className="login-footer">
            CitySathi <span>•</span> Safe Cities <span>•</span> Stronger
            Communities
          </footer>
        </section>
      </main>
    </div>
  );
}

export default OfficerLogin;