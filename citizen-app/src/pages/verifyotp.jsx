
import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "./AuthLayout";

const API_URL = "http://127.0.0.1:8000";

function VerifyOTP() {
    const [otp, setOtp] = useState(["", "", "", "", "", ""]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const inputRefs = useRef([]);
    const location = useLocation();
    const navigate = useNavigate();

    // Details received from Register.jsx
    const registrationData = location.state;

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

        if (!registrationData?.email) {
            setError("Registration details are missing. Please register again.");
            return;
        }

        const enteredOtp = otp.join("");

        if (enteredOtp.length !== 6) {
            setError("Please enter the complete 6-digit OTP.");
            return;
        }

        try {
            setLoading(true);

            // Step 1: Verify OTP
            const verifyResponse = await fetch(
                `${API_URL}/auth/verify-otp`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        email: registrationData.email,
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

            // Step 2: Register citizen using the registration token
            const registerResponse = await fetch(
                `${API_URL}/auth/register`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        name: registrationData.name,
                        email: registrationData.email,
                        phone: registrationData.phone,
                        password: registrationData.password,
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
            setError(err.message || "Something went wrong. Please try again.");
        } finally {
            setLoading(false);
        }
    }

    function handleResendOTP() {
        setOtp(["", "", "", "", "", ""]);
        setError("");
        inputRefs.current[0]?.focus();
        alert("Resend OTP integration will be added next.");
    }

    return (
        <AuthLayout mode="register">
            <h2 className="auth-heading">Verify Your Email</h2>

            <p className="card-description">
                We've sent a 6-digit verification code to your email address.
                Enter the code below to continue creating your account.
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label>Verification Code *</label>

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
                                aria-label={`OTP digit ${index + 1}`}
                                required
                            />
                        ))}
                    </div>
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
                    {loading ? "Verifying..." : "Verify OTP"}
                    {!loading && <span>→</span>}
                </button>

                <p className="resend-text">
                    Didn't receive the code?{" "}
                    <button
                        type="button"
                        className="resend-button"
                        onClick={handleResendOTP}
                    >
                        Resend OTP
                    </button>
                </p>
            </form>

            <p className="auth-switch">
                Already have an account? <Link to="/login">Login</Link>
            </p>
        </AuthLayout>
    );
}

export default VerifyOTP;
