
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, Mail, LockKeyhole } from "lucide-react";
import logo from "../assets/civicconnect-logo.jpeg";
import "./Login.css";

function Login() {
    const navigate = useNavigate();

    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function handleSubmit(event) {
        event.preventDefault();

        setError("");
        setLoading(true);

        const formData = new FormData(event.currentTarget);

        const email = formData.get("email").trim();
        const password = formData.get("password");

        try {
            const response = await fetch(
                "http://127.0.0.1:8000/auth/login",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        email: email,
                        password: password,
                    }),
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.detail || "Login failed.");
            }

            // Store JWT token
            localStorage.setItem("access_token", data.access_token);

            // Store logged-in user details
            localStorage.setItem("user", JSON.stringify(data.user));

            // Navigate to Citizen Dashboard
            navigate("/dashboard", { replace: true });

        } catch (err) {
            setError(
                err.message === "Failed to fetch"
                    ? "Unable to connect to server. Please try again."
                    : err.message || "Something went wrong."
            );
        } finally {
            setLoading(false);
        }
    }

    function handleGoogleLogin() {
        alert("Google login coming soon.");
    }

    return (
        <div className="login-page">
            <div className="login-card">
                <img
                    src={logo}
                    alt="CivicConnect Logo"
                    className="login-logo"
                />

                <h1 className="login-title">Welcome Back</h1>

                <p className="login-subtitle">
                    Sign in to continue to CivicConnect
                </p>

                <form className="login-form" onSubmit={handleSubmit}>
                    <div className="login-input-wrap">
                        <Mail className="login-input-icon" size={20} />

                        <input
                            id="loginEmail"
                            name="email"
                            type="email"
                            placeholder="Email Address"
                            autoComplete="email"
                            aria-label="Email Address"
                            required
                        />
                    </div>

                    <div className="login-input-wrap">
                        <LockKeyhole
                            className="login-input-icon"
                            size={20}
                        />

                        <input
                            id="loginPassword"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            placeholder="Password"
                            autoComplete="current-password"
                            aria-label="Password"
                            required
                        />

                        <button
                            className="login-eye"
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={
                                showPassword
                                    ? "Hide password"
                                    : "Show password"
                            }
                        >
                            {showPassword
                                ? <EyeOff size={21} />
                                : <Eye size={21} />
                            }
                        </button>
                    </div>

                    <div className="login-forgot">
                        <Link to="/forgot-password">
                            Forgot password?
                        </Link>
                    </div>

                    {error && (
                        <p className="login-error" role="alert">
                            {error}
                        </p>
                    )}

                    <button
                        className="login-submit"
                        type="submit"
                        disabled={loading}
                    >
                        {loading ? "Logging in..." : "Log In"}
                    </button>
                </form>

                <div className="login-divider">
                    <span>or continue with</span>
                </div>

                <button
                    className="login-google"
                    type="button"
                    onClick={handleGoogleLogin}
                    aria-label="Continue with Google"
                >
                    <svg
                        width="24"
                        height="24"
                        viewBox="0 0 48 48"
                        aria-hidden="true"
                    >
                        <path
                            fill="#FFC107"
                            d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"
                        />
                        <path
                            fill="#FF3D00"
                            d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
                        />
                        <path
                            fill="#4CAF50"
                            d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
                        />
                        <path
                            fill="#1976D2"
                            d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"
                        />
                    </svg>
                </button>

                <p className="login-switch">
                    New to CivicConnect?{" "}
                    <Link to="/register">Create an account</Link>
                </p>
            </div>
        </div>
    );
}

export default Login;
