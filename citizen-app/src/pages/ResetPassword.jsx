
import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import AuthLayout from "./AuthLayout";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";

function ResetPassword() {
    const { t } = useTranslation();
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");

    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const location = useLocation();
    const navigate = useNavigate();

    // Get the reset token received after OTP verification.
    const resetToken = location.state?.resetToken;

    // Redirect if the user opens this page without a valid flow.
    useEffect(() => {
        if (!resetToken) {
            navigate("/forgot-password", { replace: true });
        }
    }, [resetToken, navigate]);

    async function handleSubmit(event) {
        event.preventDefault();

        setError("");
        setSuccess("");

        if (password.length < 8) {
            setError("Password must contain at least 8 characters.");
            return;
        }

        if (password !== confirmPassword) {
            setError("Passwords do not match.");
            return;
        }

        try {
            setLoading(true);

            const response = await fetch(
                `${API_URL}/auth/forgot-password/reset`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        reset_token: resetToken,
                        new_password: password,
                    }),
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "Unable to reset password. Please try again."
                );
            }

            setSuccess("Password reset successfully!");

            setSuccess("Password reset successfully!");

            setTimeout(() => {
                navigate("/login", {
                    replace: true,
                    state: {
                        message:
                            t("auth.passwordResetSuccessLogin"),
                    },
                });
            }, 3000);

        } catch (err) {
            setError(
                err.message || "Something went wrong. Please try again."
            );
        } finally {
            setLoading(false);
        }
    }

    if (!resetToken) {
        return null;
    }

    return (
        <AuthLayout mode="login">
            <h2 className="auth-heading">{t("auth.resetPasswordTitle")}</h2>

            <p className="card-description">
                {t("auth.resetPasswordDescription")}
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                {/* New Password */}
                <div className="field">
                    <label htmlFor="password">{t("auth.newPassword")} *</label>

                    <div className="input-wrap">
                        <input
                            id="password"
                            type={showPassword ? "text" : "password"}
                            placeholder={t("auth.enterNewPassword")}
                            value={password}
                            onChange={(event) =>
                                setPassword(event.target.value)
                            }
                            required
                            minLength={8}
                        />

                        <button
                            type="button"
                            className="password-toggle"
                            onClick={() =>
                                setShowPassword(!showPassword)
                            }
                            aria-label={
                                showPassword ? t("auth.hidePassword") : t("auth.showPassword")
                            }
                        >
                            {showPassword ? <EyeOff /> : <Eye />}
                        </button>
                    </div>
                </div>

                {/* Confirm Password */}
                <div className="field">
                    <label htmlFor="confirmPassword">
                        {t("auth.confirmNewPassword")} *
                    </label>

                    <div className="input-wrap">
                        <input
                            id="confirmPassword"
                            type={showConfirmPassword ? "text" : "password"}
                            placeholder={t("auth.confirmNewPasswordPlaceholder")}
                            value={confirmPassword}
                            onChange={(event) =>
                                setConfirmPassword(event.target.value)
                            }
                            required
                            minLength={8}
                        />

                        <button
                            type="button"
                            className="password-toggle"
                            onClick={() =>
                                setShowConfirmPassword(!showConfirmPassword)
                            }
                            aria-label={
                                showConfirmPassword
                                    ? t("auth.hidePassword")
                                    : t("auth.showPassword")
                            }
                        >
                            {showConfirmPassword ? <EyeOff /> : <Eye />}
                        </button>
                    </div>
                </div>

                {error && (
                    <p className="form-error" role="alert">
                        {translateKnownMessage(error, t)}
                    </p>
                )}

                {success && (
                    <p className="form-success" role="status">
                        {translateKnownMessage(success, t)}
                    </p>
                )}

                <button
                    className="primary-button"
                    type="submit"
                    disabled={loading || !!success}
                >
                    {loading ? t("auth.resetting") : t("auth.resetPassword")}
                    {!loading && <span>→</span>}
                </button>
            </form>

            <p className="auth-switch">
                {t("auth.rememberPassword")} <Link to="/login">{t("auth.login")}</Link>
            </p>
        </AuthLayout>
    );
}

export default ResetPassword;
