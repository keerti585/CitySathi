
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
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
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";

function Register() {
    const navigate = useNavigate();
    const { t } = useTranslation();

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
            <h2 className="auth-heading">{t("auth.createYourAccount")}</h2>

            <p className="card-description">
                {t("auth.registerDescription")}
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label htmlFor="fullName">{t("auth.fullName")} *</label>
                    <div className="input-wrap">
                        <UserRound className="input-icon" size={19} />
                        <input
                            id="fullName"
                            name="fullName"
                            type="text"
                            placeholder={t("auth.enterFullName")}
                            autoComplete="name"
                            maxLength={100}
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="registerEmail">{t("common.emailAddress")} *</label>
                    <div className="input-wrap">
                        <Mail className="input-icon" size={19} />
                        <input
                            id="registerEmail"
                            name="email"
                            type="email"
                            placeholder={t("auth.enterEmail")}
                            autoComplete="email"
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="phone">{t("common.phoneNumber")} *</label>
                    <div className="input-wrap">
                        <Phone className="input-icon" size={19} />
                        <input
                            id="phone"
                            name="phone"
                            type="tel"
                            placeholder={t("auth.enterPhone")}
                            autoComplete="tel"
                            pattern="[0-9]{10}"
                            title={t("auth.phoneValidation")}
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="registerPassword">{t("auth.password")} *</label>
                    <div className="input-wrap">
                        <LockKeyhole className="input-icon" size={19} />
                        <input
                            id="registerPassword"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            placeholder={t("auth.createPassword")}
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
                                showPassword ? t("auth.hidePassword") : t("auth.showPassword")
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
                    <label htmlFor="confirmPassword">{t("auth.confirmPassword")} *</label>
                    <div className="input-wrap">
                        <LockKeyhole className="input-icon" size={19} />
                        <input
                            id="confirmPassword"
                            name="confirmPassword"
                            type={showConfirmPassword ? "text" : "password"}
                            placeholder={t("auth.confirmYourPassword")}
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
                                    ? t("auth.hideConfirmPassword")
                                    : t("auth.showPassword")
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
                        {t("auth.termsAgreement")}{" "}
                        <a className="text-link" href="#terms">
                            {t("auth.termsOfService")}
                        </a>{" "}
                        {t("auth.and")}{" "}
                        <a className="text-link" href="#privacy">
                            {t("auth.privacyPolicy")}
                        </a>.
                    </span>
                </label>

                {error && (
                    <p className="form-error" role="alert">
                        {translateKnownMessage(error, t)}
                    </p>
                )}

                <button
                    className="primary-button"
                    type="submit"
                    disabled={loading}
                >
                    {loading ? t("auth.sendingOtp") : t("auth.register")}
                    {!loading && <span>→</span>}
                </button>

                <div className="divider">
                    <span>{t("auth.or")}</span>
                </div>

                {/* Google Sign-In */}
                <GoogleAuthButton onError={setError} variant="standard" />
            </form>

            <p className="auth-switch">
                {t("auth.alreadyHaveAccount")} <Link to="/login">{t("auth.login")}</Link>
            </p>
        </AuthLayout>
    );
}

export default Register;
