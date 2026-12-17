
import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import AuthLayout from "./AuthLayout";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";

function VerifyOTP() {
    const { t } = useTranslation();
    const [otp, setOtp] = useState(["", "", "", "", "", ""]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const inputRefs = useRef([]);
    const location = useLocation();
    const navigate = useNavigate();

    // Details received from the previous page
    const verificationData = location.state;

    // If purpose is not specified, treat it as registration
    const purpose = verificationData?.purpose || "register";

    const isForgotPassword = purpose === "forgot-password";

    function handleChange(value, index) {
        if (!/^\d*$/.test(value)) return;

        const digits = value.slice(0, 6).split("");

        if (digits.length > 1) {
            const updatedOtp = ["", "", "", "", "", ""];

            digits.forEach((digit, i) => {
                updatedOtp[i] = digit;
            });

            setOtp(updatedOtp);
            inputRefs.current[Math.min(digits.length, 5)]?.focus();
            return;
        }

        const updatedOtp = [...otp];
        updatedOtp[index] = value;
        setOtp(updatedOtp);

        if (value && index < 5) {
            inputRefs.current[index + 1]?.focus();
        }
    }

    function handleKeyDown(event, index) {
        if (event.key === "Backspace") {
            if (otp[index]) {
                const updatedOtp = [...otp];
                updatedOtp[index] = "";
                setOtp(updatedOtp);
            } else if (index > 0) {
                inputRefs.current[index - 1]?.focus();
            }
        }

        if (event.key === "ArrowLeft" && index > 0) {
            inputRefs.current[index - 1]?.focus();
        }

        if (event.key === "ArrowRight" && index < 5) {
            inputRefs.current[index + 1]?.focus();
        }
    }

    async function handleSubmit(event) {
        event.preventDefault();
        setError("");

        if (!verificationData?.email) {
            setError("Email details are missing. Please try again.");
            return;
        }

        const enteredOtp = otp.join("");

        if (enteredOtp.length !== 6) {
            setError("Please enter the complete 6-digit OTP.");
            return;
        }

        try {
            setLoading(true);

            // FORGOT PASSWORD FLOW
            if (isForgotPassword) {
                const response = await fetch(
                    `${API_URL}/auth/forgot-password/verify-otp`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                        },
                        body: JSON.stringify({
                            email: verificationData.email,
                            otp: enteredOtp,
                        }),
                    }
                );

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(
                        data.detail || "OTP verification failed."
                    );
                }

                // Navigate to Reset Password page
                navigate("/reset-password", {
                    state: {
                        email: verificationData.email,
                        resetToken: data.reset_token,
                    },
                });

                return;
            }

            // REGISTRATION FLOW (existing functionality)

            // Step 1: Verify registration OTP
            const verifyResponse = await fetch(
                `${API_URL}/auth/verify-otp`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        email: verificationData.email,
                        otp: enteredOtp,
                    }),
                }
            );

            const verifyData = await verifyResponse.json();

            if (!verifyResponse.ok) {
                throw new Error(
                    verifyData.detail || "OTP verification failed."
                );
            }

            // Step 2: Register citizen
            const registerResponse = await fetch(
                `${API_URL}/auth/register`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        name: verificationData.name,
                        email: verificationData.email,
                        phone: verificationData.phone,
                        password: verificationData.password,
                        registration_token: verifyData.registration_token,
                    }),
                }
            );

            const registerData = await registerResponse.json();

            if (!registerResponse.ok) {
                throw new Error(
                    registerData.detail || "Account registration failed."
                );
            }

            // Step 3: Account created successfully
            navigate("/login", {
                state: {
                    message: "Account created successfully! Please log in.",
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

    async function handleResendOTP() {
        setError("");
        setOtp(["", "", "", "", "", ""]);
        inputRefs.current[0]?.focus();

        if (!verificationData?.email) {
            setError("Email details are missing. Please try again.");
            return;
        }

        // Resend integration for Forgot Password
        if (isForgotPassword) {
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
                            email: verificationData.email,
                        }),
                    }
                );

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(
                        data.detail || "Unable to resend OTP."
                    );
                }

                alert(data.message);

            } catch (err) {
                setError(err.message || "Unable to resend OTP.");
            } finally {
                setLoading(false);
            }

            return;
        }

        // Existing registration resend behavior
        alert(t("auth.resendOtpComingSoon"));
    }

    return (
        <AuthLayout mode="register">
            <h2 className="auth-heading">
                {isForgotPassword ? t("auth.verifyingIdentity") : t("auth.verifyEmail")}
            </h2>

            <p className="card-description">
                {isForgotPassword
                    ? t("auth.forgotOtpDescription")
                    : t("auth.registerOtpDescription")
                }
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label>{t("auth.verificationCode")} *</label>

                    <div className="otp-inputs">
                        {otp.map((digit, index) => (
                            <input
                                key={index}
                                ref={(element) => {
                                    inputRefs.current[index] = element;
                                }}
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                value={digit}
                                onChange={(event) =>
                                    handleChange(event.target.value, index)
                                }
                                onKeyDown={(event) =>
                                    handleKeyDown(event, index)
                                }
                                onFocus={(event) => event.target.select()}
                                aria-label={t("auth.otpDigit", { number: index + 1 })}
                                required
                            />
                        ))}
                    </div>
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
                    {loading
                        ? t("auth.verifying")
                        : isForgotPassword
                            ? t("auth.verifyCode")
                            : t("auth.verifyOtp")
                    }
                    {!loading && <span>→</span>}
                </button>

                <p className="resend-text">
                    {t("auth.didNotReceiveCode")}{" "}
                    <button
                        type="button"
                        className="resend-button"
                        onClick={handleResendOTP}
                        disabled={loading}
                    >
                        {t("auth.resendOtp")}
                    </button>
                </p>
            </form>

            <p className="auth-switch">
                {t("auth.alreadyHaveAccount")} <Link to="/login">{t("auth.login")}</Link>
            </p>
        </AuthLayout>
    );
}

export default VerifyOTP;
