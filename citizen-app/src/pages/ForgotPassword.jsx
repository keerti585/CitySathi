
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import AuthLayout from "./AuthLayout";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";

function ForgotPassword() {
    const { t } = useTranslation();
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
            <h2 className="auth-heading">{t("auth.forgotPasswordTitle")}</h2>

            <p className="card-description">
                {t("auth.forgotPasswordDescription")}
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label htmlFor="email">{t("common.emailAddress")} *</label>

                    <input
                        id="email"
                        type="email"
                        placeholder={t("auth.enterRegisteredEmail")}
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                    />
                </div>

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
                    {loading ? t("auth.sending") : t("auth.sendVerificationCode")}
                    {!loading && <span>→</span>}
                </button>
            </form>

            <p className="auth-switch">
                {t("auth.rememberPassword")} <Link to="/login">{t("auth.login")}</Link>
            </p>
        </AuthLayout>
    );
}

export default ForgotPassword;
