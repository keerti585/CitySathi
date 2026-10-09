
import { useState } from "react";
import { Link } from "react-router-dom";
import AuthLayout from "./AuthLayout";

function Register() {
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    function handleSubmit(event) {
        event.preventDefault();

        const form = event.currentTarget;

        if (
            form.password.value !== form.confirmPassword.value
        ) {
            alert("Passwords do not match!");
            return;
        }

        alert("Registration UI is working! Backend connection comes next.");
    }

    return (
        <AuthLayout mode="register">
            <h2>Create Your Account</h2>
            <p className="card-description">
                Be a part of the change. Register to track and manage civic issues.
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
                <div className="field">
                    <label htmlFor="fullName">Full Name *</label>
                    <div className="input-wrap">
                        <span className="input-icon">♙</span>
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
                        <span className="input-icon">✉</span>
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
                        <span className="input-icon">☎</span>
                        <input
                            id="phone"
                            name="phone"
                            type="tel"
                            placeholder="Enter your phone number"
                            autoComplete="tel"
                            required
                        />
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="registerPassword">Password *</label>
                    <div className="input-wrap">
                        <span className="input-icon">♙</span>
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
                        >
                            {showPassword ? "Hide" : "Show"}
                        </button>
                    </div>
                </div>

                <div className="field">
                    <label htmlFor="confirmPassword">Confirm Password *</label>
                    <div className="input-wrap">
                        <span className="input-icon">♙</span>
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
                            onClick={() =>
                                setShowConfirmPassword(!showConfirmPassword)
                            }
                        >
                            {showConfirmPassword ? "Hide" : "Show"}
                        </button>
                    </div>
                </div>

                <label className="terms-option">
                    <input type="checkbox" required />
                    <span>
                        I agree to the <a className="text-link" href="#terms">Terms of Service</a>
                        {" "}and <a className="text-link" href="#privacy">Privacy Policy</a>.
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