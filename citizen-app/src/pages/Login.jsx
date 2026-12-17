
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff, Mail, LockKeyhole } from "lucide-react";
import GoogleAuthButton from "../components/GoogleAuthButton";
import BackToHome from "../components/BackToHome";
import logo from "../assets/civicconnect-logo.jpeg";
import { translateKnownMessage } from "../i18n";
import { buildApiUrl } from "../config/api";
import "./Login.css";

function Login() {
    const navigate = useNavigate();
    const { t } = useTranslation();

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
                buildApiUrl("/auth/login"),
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
                    alt="CitySathi Logo"
                    className="login-logo"
                />

                <h1 className="login-title">{t("auth.loginWelcomeBack")}</h1>

                <p className="login-subtitle">
                        {t("auth.loginSubtitle")}
                    </p>

                <form className="login-form" onSubmit={handleSubmit}>
                    <div className="login-input-wrap">
                        <Mail className="login-input-icon" size={20} />

                        <input
                            id="loginEmail"
                            name="email"
                            type="email"
                            placeholder={t("auth.emailPlaceholder")}
                            autoComplete="email"
                            aria-label={t("auth.emailPlaceholder")}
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
                            placeholder={t("auth.password")}
                            autoComplete="current-password"
                            aria-label={t("auth.password")}
                            required
                        />

                        <button
                            className="login-eye"
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={
                                showPassword
                                    ? t("auth.hidePassword")
                                    : t("auth.showPassword")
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
                            {t("auth.forgotPassword")}
                        </Link>
                    </div>

                    {error && (
                        <p className="login-error" role="alert">
                            {translateKnownMessage(error, t)}
                        </p>
                    )}

                    <button
                        className="login-submit"
                        type="submit"
                        disabled={loading}
                    >
                        {loading ? t("auth.loggingIn") : t("auth.logIn")}
                    </button>
                </form>

                <div className="login-divider">
                    <span>{t("auth.orContinueWith")}</span>
                </div>

                {/* Google Sign-In */}
                <GoogleAuthButton onError={setError} variant="standard" />

                <p className="login-switch">
                    {t("auth.newToCitySathi")}{" "}
                    <Link to="/register">{t("auth.createAccount")}</Link>
                </p>
            </div>
        </div>
    );
}

export default Login;
