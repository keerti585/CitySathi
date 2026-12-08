import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  KeyRound,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import { apiRequest } from "../../services/api";

import "./OfficerRegister.css";

function OfficerRegister() {
  const navigate = useNavigate();
  const [officerId, setOfficerId] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleVerify = async (event) => {
    event.preventDefault();
    setError("");
    if (!officerId.trim() || !activationCode.trim()) {
      setError("Enter your Officer ID and One-Time Activation Code.");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await apiRequest("/officers/verify-activation", {
        method: "POST",
        body: JSON.stringify({
          officer_id: officerId.trim(),
          activation_code: activationCode.trim(),
        }),
      });
      navigate("/officer/set-password", {
        state: { setupToken: result.setup_token },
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
        <img
          src="/images/civicconnect-logo.png"
          alt="CitySathi Logo"
        />

        <button
          type="button"
          onClick={() => navigate("/officer/login")}
        >
          <ArrowLeft size={17} />
          Back to Login
        </button>
      </header>

      <main className="register-main">
        <div className="register-card">

          <div className="register-icon">
            <ShieldCheck size={32} />
          </div>

          <h1>Officer Account Registration</h1>

          <p className="register-subtitle">
            Activate your administrator-created officer account using your
            Officer ID and One-Time Activation Code.
          </p>

          <form onSubmit={handleVerify}>
            <div className="register-field">
              <label htmlFor="officer-registration-id">Officer ID</label>
              <div className="register-input-wrapper">
                <ShieldCheck size={18} />
                <input
                  id="officer-registration-id"
                  type="text"
                  placeholder="Enter your Officer ID"
                  value={officerId}
                  onChange={(event) => setOfficerId(event.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
            </div>

            <div className="register-field">
              <label htmlFor="officer-activation-code">One-Time Activation Code</label>
              <div className="register-input-wrapper">
                <KeyRound size={18} />
                <input
                  id="officer-activation-code"
                  type="text"
                  placeholder="Enter your activation code"
                  value={activationCode}
                  onChange={(event) => setActivationCode(event.target.value)}
                  autoComplete="one-time-code"
                  required
                />
              </div>
            </div>

            {error && (
              <div className="register-error" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="register-submit-btn"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Verifying..." : "Verify & Continue"}
            </button>
          </form>

          <div className="register-footer">
            Already activated your account?

            <button
              type="button"
              onClick={() => navigate("/officer/login")}
            >
              Login
            </button>
          </div>

        </div>
      </main>
    </div>
  );
}

export default OfficerRegister;