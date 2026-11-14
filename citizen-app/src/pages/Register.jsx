
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
    Eye,
    EyeOff,
    UserRound,
    Mail,
    Phone,
    LockKeyhole,
} from "lucide-react";
import AuthLayout from "./AuthLayout";

const API_URL = "http://127.0.0.1:8000";

function Register() {
    const navigate = useNavigate();

    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function handleSubmit(event) {
        event.preventDefault();
        setError("");

        const form = event.currentTarget;

        const name = form.fullName.value.trim();
        const email = form.email.value.trim().toLowerCase();
        const phone = form.phone.value.trim();
        const password = form.password.value;
        const confirmPassword = form.confirmPassword.value;

        // Check whether passwords match
        if (password !== confirmPassword) {
            setError("Passwords do not match!");
            return;
        }

        // Check phone number
        if (!/^[0-9]{10}$/.test(phone)) {
            setError("Please enter a valid 10-digit phone number.");
            return;
        }

        try {
            setLoading(true);

            // Request OTP from FastAPI
            const response = await fetch(
                `${API_URL}/auth/request-otp`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ email }),
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "Unable to send OTP. Please try again."
                );
            }

            // Navigate to OTP page and temporarily pass registration data
            navigate("/verify-otp", {
                state: {
                    name,
                    email,
                    phone,
                    password,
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
        <AuthLayout mode="register">
            <h2 className="auth-heading">Create Your Account</h2>

            <p className="card-description">
                Be a part of the change. Register to track and manage civic issues.
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label htmlFor="fullName">Full Name *</label>
                    <div className="input-wrap">
                        <UserRound className="input-icon" size={19} />
                        <input
                            id="fullName"
                            name="fullName"
                            type="text"
                            placeholder="Enter your full name"
                            autoComplete="name"
                            maxLength={100}
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="registerEmail">Email Address *</label>
                    <div className="input-wrap">
                        <Mail className="input-icon" size={19} />
                        <input
                            id="registerEmail"
                            name="email"
                            type="email"
                            placeholder="Enter your email address"
                            autoComplete="email"
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="phone">Phone Number *</label>
                    <div className="input-wrap">
                        <Phone className="input-icon" size={19} />
                        <input
                            id="phone"
                            name="phone"
                            type="tel"
                            placeholder="Enter your phone number"
                            autoComplete="tel"
                            pattern="[0-9]{10}"
                            title="Enter a 10-digit phone number"
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="registerPassword">Password *</label>
                    <div className="input-wrap">
                        <LockKeyhole className="input-icon" size={19} />
                        <input
                            id="registerPassword"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            placeholder="Create a password"
                            autoComplete="new-password"
                            minLength={8}
                            maxLength={128}
                            required
                        />

                        <button
                            className="password-toggle"
                            type="button"
                            onClick={() =>
                                setShowPassword(!showPassword)
                            }
                            aria-label={
                                showPassword ? "Hide password" : "Show password"
                            }
                        >
                            {showPassword ? (
                                <EyeOff size={20} />
                            ) : (
                                <Eye size={20} />
                            )}
                        </button>
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="confirmPassword">Confirm Password *</label>
                    <div className="input-wrap">
                        <LockKeyhole className="input-icon" size={19} />
                        <input
                            id="confirmPassword"
                            name="confirmPassword"
                            type={showConfirmPassword ? "text" : "password"}
                            placeholder="Confirm your password"
                            autoComplete="new-password"
                            minLength={8}
                            maxLength={128}
                            required
                        />

                        <button
                            className="password-toggle"
                            type="button"
                            onClick={() =>
                                setShowConfirmPassword(!showConfirmPassword)
                            }
                            aria-label={
                                showConfirmPassword
                                    ? "Hide confirm password"
                                    : "Show confirm password"
                            }
                        >
                            {showConfirmPassword ? (
                                <EyeOff size={20} />
                            ) : (
                                <Eye size={20} />
                            )}
                        </button>
                    </div>
                </div>

                <label className="terms-option">
                    <input type="checkbox" required />
                    <span>
                        I agree to the{" "}
                        <a className="text-link" href="#terms">
                            Terms of Service
                        </a>{" "}
                        and{" "}
                        <a className="text-link" href="#privacy">
                            Privacy Policy
                        </a>.
                    </span>
                </label>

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
                    {loading ? "Sending OTP..." : "Register"}
                    {!loading && <span>→</span>}
                </button>

                <div className="divider">
                    <span>or</span>
                </div>

                <button
                    className="google-button"
                    type="button"
                    onClick={() =>
                        alert("Google sign-in will be implemented separately.")
                    }
                >
                    <svg
                        width="20"
                        height="20"
                        viewBox="0 0 48 48"
                        aria-hidden="true"
                    >
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                    Continue with Google
                </button>
            </form>

            <p className="auth-switch">
                Already have an account? <Link to="/login">Login</Link>
            </p>
        </AuthLayout>
    );
}

export default Register;
