
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthLayout from "./AuthLayout";

const API_URL = "http://127.0.0.1:8000";

function ForgotPassword() {
    const [email, setEmail] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const navigate = useNavigate();

    async function handleSubmit(event) {
        event.preventDefault();
        setError("");

        if (!email.trim()) {
            setError("Please enter your email address.");
            return;
        }

        try {
            setLoading(true);

            const response = await fetch(
                `${API_URL}/auth/forgot-password/request-otp`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        email: email.trim(),
                    }),
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "Unable to process your request."
                );
            }

            // Navigate to the existing OTP verification page
            navigate("/verify-otp", {
                state: {
                    email: email.trim(),
                    purpose: "forgot-password",
                },
            });

        } catch (err) {
            setError(
                err.message || "Something went wrong. Please try again."
            );
        } finally {
            setLoading(false);
        }
    }

    return (
        <AuthLayout mode="login">
            <h2 className="auth-heading">Forgot Password?</h2>

            <p className="card-description">
                Don't worry! Enter your registered email address.
                We'll send you a 6-digit code to reset your password.
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label htmlFor="email">Email Address *</label>

                    <input
                        id="email"
                        type="email"
                        placeholder="Enter your registered email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                    />
                </div>

                {error && (
                    <p className="form-error" role="alert">
                        {error}
                    </p>
                )}

                <button
                    className="primary-button"
                    type="submit"
                    disabled={loading}
                >
                    {loading ? "Sending..." : "Send Verification Code"}
                    {!loading && <span>→</span>}
                </button>
            </form>

            <p className="auth-switch">
                Remember your password? <Link to="/login">Login</Link>
            </p>
        </AuthLayout>
    );
}

export default ForgotPassword;
