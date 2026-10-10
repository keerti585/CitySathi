import { useState } from "react";

import {
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  ClipboardList,
  UserRoundCog,
  MapPin,
  ChartNoAxesColumnIncreasing,
  Shield,
} from "lucide-react";

import "../App.css";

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

    // Connect this form to your FastAPI login endpoint later.
    setError(
      "Login API is not connected yet. Please connect the backend."
    );
  };

  return (
    <main className="authority-page">

      {/* LEFT SECTION */}

      <section className="hero-section">

<div
  className="hero-background"
  role="img"
  aria-label="Green city park with a lake and skyline"
/>
        <div className="hero-content">

          {/* BRAND LOGO */}

          <div className="brand">

            <img
              src="/images/civicconnect-logo.png"
              alt="CivicConnect Logo"
              className="brand-logo"
            />

          </div>

          {/* MAIN HEADING */}

          <div className="hero-heading">

            <h1>
              Smarter Cities
              <br />
              Need Active <span>Authorities</span>
            </h1>

            <p>
              Access complaints, assign departments,
              <br className="desktop-break" />
              track progress and build a cleaner, safer
              <br className="desktop-break" />
              and better city.
            </p>

          </div>

          {/* FEATURE LIST */}

          <div className="features-grid">

            <div className="feature-item">

              <div className="feature-icon">
                <ClipboardList size={27} />
              </div>

              <div>
                <h3>View &amp; Analyze</h3>
                <p>Real-time complaints</p>
              </div>

            </div>

            <div className="feature-item">

              <div className="feature-icon">
                <UserRoundCog size={28} />
              </div>

              <div>
                <h3>Assign &amp; Manage</h3>
                <p>To respective departments</p>
              </div>

            </div>

            <div className="feature-item">

              <div className="feature-icon">
                <MapPin size={27} />
              </div>

              <div>
                <h3>Track Progress</h3>
                <p>From submission to resolution</p>
              </div>

            </div>

            <div className="feature-item">

              <div className="feature-icon">
                <ChartNoAxesColumnIncreasing size={28} />
              </div>

              <div>
                <h3>Make Data-Driven</h3>
                <p>Decisions for a better city</p>
              </div>

            </div>

          </div>

        </div>

        {/* BOTTOM SLOGAN */}

        <div className="hero-bottom">

          <p>
            Better Management
            <span>→</span>
            Cleaner City
            <span>→</span>
            Happier Citizens
          </p>

        </div>

      </section>


      {/* RIGHT SECTION */}

      <section className="login-section">

        <div className="login-card">

          {/* OFFICER ICON */}

          <div className="officer-icon">

            <div className="officer-circle">
              <ShieldCheck size={78} strokeWidth={1.5} />
            </div>

            <div className="officer-badge">
              <ShieldCheck size={25} />
            </div>

          </div>


          {/* LOGIN HEADING */}

          <div className="login-heading">

            <h2>
              Authority <span>Login</span>
            </h2>

            <p>Access your officer dashboard</p>

          </div>


          {/* LOGIN FORM */}

          <form
            className="login-form"
            onSubmit={handleLogin}
          >

            {/* EMAIL / OFFICER ID */}

            <div className="input-box">

              <Mail size={25} />

              <input
                type="text"
                placeholder="Email / Officer ID"
                value={email}
                onChange={(event) =>
                  setEmail(event.target.value)
                }
                autoComplete="username"
                aria-label="Email or Officer ID"
              />

            </div>


            {/* PASSWORD */}

            <div className="input-box">

              <LockKeyhole size={25} />

              <input
                type={showPassword ? "text" : "password"}
                placeholder="Password"
                value={password}
                onChange={(event) =>
                  setPassword(event.target.value)
                }
                autoComplete="current-password"
                aria-label="Password"
              />

              <button
                type="button"
                className="password-toggle"
                onClick={() =>
                  setShowPassword(!showPassword)
                }
                aria-label={
                  showPassword
                    ? "Hide password"
                    : "Show password"
                }
              >

                {showPassword ? (
                  <Eye size={23} />
                ) : (
                  <EyeOff size={23} />
                )}

              </button>

            </div>


            {/* REMEMBER ME AND FORGOT PASSWORD */}

            <div className="login-options">

              <label className="remember-option">

                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(event) =>
                    setRememberMe(event.target.checked)
                  }
                />

                <span>Remember me</span>

              </label>

              <button
                type="button"
                className="forgot-button"
                onClick={() => {
                  setError(
                    "Please contact your system administrator to reset your password."
                  );
                }}
              >
                Forgot password?
              </button>

            </div>


            {/* ERROR MESSAGE */}

            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}


            {/* LOGIN BUTTON */}

            <button
              type="submit"
              className="login-button"
            >

              <ArrowRight size={27} />

              <span>Login</span>

            </button>

          </form>


          {/* DIVIDER */}

          <div className="divider">

            <span></span>

            <p>or</p>

            <span></span>

          </div>


          {/* SECURITY NOTICE */}

          <div className="security-notice">

            <div className="security-icon">
              <Shield size={36} fill="currentColor" />
            </div>

            <div>

              <h3>Authorized personnel only</h3>

              <p>
                Secure access for city officials and
                department staff.
              </p>

            </div>

          </div>


          {/* FOOTER */}

          <footer className="login-footer">

            <div className="city-line">
              <span>♜</span>
              <span>♜</span>
              <span>♜</span>
              <span>♜</span>
              <span>♜</span>
            </div>

            <p>
              CivicConnect <span>•</span> Safe Cities
              <span>•</span> Stronger Communities
            </p>

          </footer>

        </div>

      </section>

    </main>
  );
}

export default AuthorityLogin;