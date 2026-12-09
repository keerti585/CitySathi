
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
import GoogleAuthButton from "../components/GoogleAuthButton";
import BackToHome from "../components/BackToHome";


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

            // Navigate to OTP page and pass registration data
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
            <BackToHome />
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

                {/* Google Sign-In */}
                <GoogleAuthButton onError={setError} variant="standard" />
            </form>

            <p className="auth-switch">
                Already have an account? <Link to="/login">Login</Link>
            </p>
        </AuthLayout>
    );
}

export default Register;
