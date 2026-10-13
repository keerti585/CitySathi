import { useState } from "react";
import {
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  ClipboardList,
  MapPin,
  Users,
} from "lucide-react";

import "./AuthorityLogin.css";

function AuthorityLogin() {
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const handleLogin = (event) => {
    event.preventDefault();
    setError("");

    if (!email.trim() || !password) {
      setError("Please enter your Email / Officer ID and password.");
      return;
    }

    setError("Login API is not connected yet. Please connect the backend.");
  };

  const handleForgotPassword = () => {
    setError("Please contact your system administrator to reset your password.");
  };

  return (
    <div className="auth-page">
      {/* LOGO: top-left corner, same as the citizen app */}
      <header className="brand-header">
        <a href="/" className="brand">
          <img
            src="/images/civicconnect-logo.png"
            alt="CivicConnect"
            className="brand-logo"
          />
        </a>
      </header>

      <main className="auth-layout">
        {/* LEFT: BRANDING AND CITY ILLUSTRATION */}
        <section className="hero-section">
          <div className="hero-copy">
            <h1>
              Smarter Cities
              <br />
              Need Active <span className="gold">Authorities.</span>
            </h1>

            <p>
              Access complaints, assign departments, track progress and build a
              cleaner, safer and better city.
            </p>
          </div>

          <div className="hero-visual">
            <img
              src="/images/civic-city.png"
              alt="Illustration of a clean green city beside a lake"
              className="hero-image"
            />

            <div className="feature-list">
              <div className="feature">
                <span className="feature-icon">
                  <ClipboardList size={24} />
                </span>
                <div>
                  <h3>View &amp; Analyze</h3>
                  <p>Real-time complaints</p>
                </div>
              </div>

              <div className="feature">
                <span className="feature-icon">
                  <MapPin size={24} />
                </span>
                <div>
                  <h3>Track Progress</h3>
                  <p>From submission to resolution</p>
                </div>
              </div>

              <div className="feature">
                <span className="feature-icon">
                  <Users size={24} />
                </span>
                <div>
                  <h3>Assign &amp; Manage</h3>
                  <p>To respective departments</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT: AUTHORITY LOGIN */}
        <section className="auth-card">
          <div className="officer-icon">
            <div className="officer-circle">
              <ShieldCheck strokeWidth={1.6} />
            </div>
            <div className="officer-badge">
              <ShieldCheck />
            </div>
          </div>

          <h2 className="auth-heading">
            Authority <span className="gold">Login</span>
          </h2>

          <p className="card-description">Access your officer dashboard</p>

          <form className="auth-form" onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="officer-email">Email / Officer ID</label>
              <div className="input-wrap">
                <Mail className="input-icon" size={21} aria-hidden="true" />
                <input
                  id="officer-email"
                  type="text"
                  placeholder="Enter your email or Officer ID"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  aria-label="Email or Officer ID"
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

              <button
                type="button"
                className="forgot-button"
                onClick={handleForgotPassword}
              >
                Forgot password?
              </button>
            </div>

            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="primary-button">
              <span>Login</span>
              <ArrowRight size={21} />
            </button>
          </form>

          <div className="security-notice">
            <div className="security-icon">
              <ShieldCheck />
            </div>
            <div>
              <h3>Authorized personnel only</h3>
              <p>Secure access for city officials and department staff.</p>
            </div>
          </div>

          <footer className="login-footer">
            CivicConnect <span>•</span> Safe Cities <span>•</span> Stronger
            Communities
          </footer>
        </section>
      </main>

      {/* BOTTOM SLOGAN */}
      <div className="slogan-band">
        <p>
          Better Management
          <span>→</span>
          Cleaner City
          <span>→</span>
          Happier Citizens
        </p>
      </div>
    </div>
  );
}

export default AuthorityLogin;