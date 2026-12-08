
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, Mail, LockKeyhole } from "lucide-react";
import GoogleAuthButton from "../components/GoogleAuthButton";
import BackToHome from "../components/BackToHome";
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
            localStorage.setItem("token", data.access_token);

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

    return (
        <div className="login-page">
            <div className="login-card">
                <BackToHome />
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

                {/* Google Sign-In */}
                <GoogleAuthButton onError={setError} variant="standard" />

                <p className="login-switch">
                    New to CivicConnect?{" "}
                    <Link to="/register">Create an account</Link>
                </p>
            </div>
        </div>
    );
}

export default Login;
