
import { useState } from "react";
import { Link } from "react-router-dom";
import { Eye, EyeOff, UserRound, Mail, Phone, LockKeyhole } from "lucide-react";
import AuthLayout from "./AuthLayout";

function Register() {
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    function handleSubmit(event) {
        event.preventDefault();

        const form = event.currentTarget;

        if (form.password.value !== form.confirmPassword.value) {
            alert("Passwords do not match!");
            return;
        }

        alert("Registration UI is working! Backend connection comes next.");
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
                            required
                        />

                        <button
                            className="password-toggle"
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={showPassword ? "Hide password" : "Show password"}
                        >
                            {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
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
                            required
                        />

                        <button
                            className="password-toggle"
                            type="button"
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                            aria-label={
                                showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                            }
                        >
                            {showConfirmPassword ? <EyeOff size={20} /> : <Eye size={20} />}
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

                <button className="primary-button" type="submit">
                    Register <span>→</span>
                </button>
            </form>

            <p className="auth-switch">
                Already have an account? <Link to="/login">Login</Link>
            </p>
        </AuthLayout>
    );
}

export default Register;