import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, KeyRound, User } from "lucide-react";
import "./OfficerLogin.css";
import { completeOfficerSetup, verifyOfficerSetup } from "../../services/officerSetupService";
import { loginAuthority } from "../../services/auth";

function OfficerSetup() {
  const navigate = useNavigate();
  const [officerId, setOfficerId] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleVerify(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const token = await verifyOfficerSetup(
        officerId.trim().toUpperCase(),
        setupCode.trim()
      );
      setSetupToken(token);
    } catch (setupError) {
      setError(
        setupError instanceof Error
          ? setupError.message
          : "Unable to verify setup credentials."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleComplete(event) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }

    setLoading(true);
    try {
      const officer = await completeOfficerSetup(setupToken, password);
      await loginAuthority("officer", officer.email, password);
      navigate("/officer/dashboard", { replace: true });
    } catch (setupError) {
      setError(
        setupError instanceof Error
          ? setupError.message
          : "Unable to complete Officer setup."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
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
        <section className="hero-section">
          <div className="hero-copy">
            <h1>
              Secure Your Access.
              <br />
              <span className="gold">Serve Your Community.</span>
            </h1>
            <p>
              Verify the one-time setup code provided by your Administrator
              and create your Officer password.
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

        <section className="auth-card">
          <div className="officer-icon">
            <div className="officer-circle">
              {setupToken ? <KeyRound strokeWidth={1.6} /> : <User strokeWidth={1.6} />}
            </div>
          </div>
          <h2 className="auth-heading">
            {setupToken ? "Create Officer Password" : "Officer Account Setup"}
          </h2>
          <p className="card-description">
            {setupToken
              ? "Choose a password with at least 8 characters."
              : "Enter your Officer ID and one-time setup code."}
          </p>

          {!setupToken ? (
            <form className="auth-form" onSubmit={handleVerify}>
              <div className="field">
                <label htmlFor="setup-officer-id">Officer ID</label>
                <div className="input-wrap">
                  <input
                    id="setup-officer-id"
                    type="text"
                    value={officerId}
                    onChange={(event) => setOfficerId(event.target.value)}
                    autoComplete="username"
                    maxLength={20}
                    required
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="setup-code">One-time setup code</label>
                <div className="input-wrap">
                  <input
                    id="setup-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    value={setupCode}
                    onChange={(event) =>
                      setSetupCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                  />
                </div>
              </div>
              {error && <p className="login-error" role="alert">{error}</p>}
              <button type="submit" className="primary-button" disabled={loading}>
                <span>{loading ? "Verifying..." : "Verify credentials"}</span>
                <ArrowRight size={21} />
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleComplete}>
              <div className="field">
                <label htmlFor="setup-password">New password</label>
                <div className="input-wrap">
                  <input
                    id="setup-password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="setup-confirm-password">Confirm password</label>
                <div className="input-wrap">
                  <input
                    id="setup-confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                  />
                </div>
              </div>
              {error && <p className="login-error" role="alert">{error}</p>}
              <button type="submit" className="primary-button" disabled={loading}>
                <span>{loading ? "Creating account..." : "Create account"}</span>
                <ArrowRight size={21} />
              </button>
            </form>
          )}

          <button
            type="button"
            className="back-button"
            onClick={() => navigate("/officer/login")}
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Back to Officer Login</span>
          </button>
          <footer className="login-footer">
            CivicConnect <span>•</span> Safe Cities <span>•</span> Stronger
            Communities
          </footer>
        </section>
      </main>
    </div>
  );
}

export default OfficerSetup;
