import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  ClipboardList,
  MapPin,
  Users,
} from "lucide-react";

import "./AdministratorLogin.css";
import { loginAuthority } from "../../services/auth";

function AdministratorLogin() {
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (event) => {
    event.preventDefault();
    setError("");

    if (!email.trim() || !password) {
      setError("Please enter your email address and password.");
      return;
    }

    setLoading(true);
    try {
      await loginAuthority("admin", email.trim(), password);
      navigate("/admin/dashboard", { replace: true });
    } catch (loginError) {
      setError(loginError.message || "Unable to log in. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = () => {
    setError("Password reset is not connected yet. Please connect the backend.");
  };

  return (
    <div className="admin-login-page">
      {/* LOGO: top-left corner */}
      <header className="admin-login-brand-header">
        <a href="/" className="admin-login-brand">
          <img
            src="/images/civicconnect-logo.png"
            alt="CivicConnect"
            className="admin-login-logo"
          />
        </a>
      </header>

      <main className="admin-login-layout">
        {/* LEFT: BRANDING AND CITY ILLUSTRATION */}
        <section className="admin-login-hero">
          <div className="admin-login-hero-copy">
            <h1>
              Smarter Cities
              <br />
              Need Active
              <br />
              <span className="admin-login-gold">Authorities.</span>
            </h1>

            <p>
              Access and manage officers, departments, track progress and build
              a cleaner, safer and better city.
            </p>
          </div>

          <div className="admin-login-features">
            <div className="admin-login-feature">
              <span className="admin-login-feature-icon">
                <ClipboardList size={24} aria-hidden="true" />
              </span>
              <span>
                View &amp; Manage
                <br />
                Complaints
              </span>
            </div>

            <div className="admin-login-feature">
              <span className="admin-login-feature-icon">
                <MapPin size={24} aria-hidden="true" />
              </span>
              <span>
                Track Progress
                <br />
                In Real-time
              </span>
            </div>

            <div className="admin-login-feature">
              <span className="admin-login-feature-icon">
                <Users size={24} aria-hidden="true" />
              </span>
              <span>
                Assign &amp; Manage
                <br />
                Departments
              </span>
            </div>
          </div>

          <div className="admin-login-hero-visual">
            <img
              src="/images/civic-city.png"
              alt="Illustration of a clean green city beside a lake"
              className="admin-login-hero-image"
            />
          </div>
        </section>

        {/* RIGHT: ADMINISTRATOR LOGIN */}
        <section className="admin-login-card">
          <div className="admin-login-card-icon">
            <ShieldCheck strokeWidth={1.6} aria-hidden="true" />
          </div>

          <h2 className="admin-login-title">Administrator Login</h2>

          <p className="admin-login-description">
            Access your administration portal.
          </p>

          <form className="admin-login-form" onSubmit={handleLogin}>
            <div className="admin-login-field">
              <label htmlFor="admin-email">Email Address</label>
              <div className="admin-login-input-wrap">
                <Mail
                  className="admin-login-input-icon"
                  size={21}
                  aria-hidden="true"
                />
                <input
                  id="admin-email"
                  type="email"
                  inputMode="email"
                  placeholder="Email address"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
            </div>

            <div className="admin-login-field">
              <label htmlFor="admin-password">Password</label>
              <div className="admin-login-input-wrap">
                <LockKeyhole
                  className="admin-login-input-icon"
                  size={21}
                  aria-hidden="true"
                />
                <input
                  id="admin-password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />

                <button
                  type="button"
                  className="admin-login-password-toggle"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <Eye size={20} /> : <EyeOff size={20} />}
                </button>
              </div>
            </div>

            <div className="admin-login-options">
              <label className="admin-login-remember">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                />
                <span>Remember me</span>
              </label>

              <button
                type="button"
                className="admin-login-forgot"
                onClick={handleForgotPassword}
              >
                Forgot password?
              </button>
            </div>

            {error && (
              <p className="admin-login-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="admin-login-submit" disabled={loading}>
              <span>{loading ? "Logging in..." : "Login"}</span>
              <ArrowRight size={21} aria-hidden="true" />
            </button>
          </form>

          <div className="admin-login-notice">
            <div className="admin-login-notice-icon">
              <ShieldCheck aria-hidden="true" />
            </div>
            <div>
              <h3>Authorized Administrator Only</h3>
              <p>Secure access to the CivicConnect administration portal.</p>
            </div>
          </div>

          <button
            type="button"
            className="admin-login-back"
            onClick={() => navigate("/")}
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Back to Portal</span>
          </button>

          <footer className="admin-login-footer">
            CivicConnect <span>â€¢</span> Safe Cities <span>â€¢</span> Stronger
            Communities
          </footer>
        </section>
      </main>
    </div>
  );
}

export default AdministratorLogin;
