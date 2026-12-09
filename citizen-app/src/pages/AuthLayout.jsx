import { Link } from "react-router-dom";
import { Megaphone, MapPin, Users } from "lucide-react";
import logo from "../assets/civicconnect-logo.jpeg";
import heroImage from "../assets/hero.jpeg";
import "./AuthLayout.css";

function AuthLayout({ mode, children }) {
    const isRegister = mode === "register";

    return (
        <div className="auth-page">
            <header className="brand-header">
                <Link to="/login" className="brand">
                    <img
                        src={logo}
                        alt="CivicConnect Logo"
                        className="brand-logo"
                    />
                </Link>
            </header>

            <main className="auth-layout">
                <section className="auth-hero-section">
                    <div className="hero-copy">
                        <h1>
                            {isRegister
                                ? "Together for a Cleaner, Safer and Smarter City."
                                : "Welcome Back!"}
                        </h1>

                        <p>
                            {isRegister
                                ? "Join CivicConnect and be a part of a smarter, cleaner and safer community."
                                : "Log in to your CivicConnect account and continue making a difference."}
                        </p>
                    </div>

                    <div className="hero-visual">
                        <img
                            src={heroImage}
                            alt="Green city skyline, trees and lake"
                            className="auth-hero-image"
                        />

                        <div className="feature-list">
                            <div className="feature">
                                <span className="feature-icon">
                                    <Megaphone size={24} />
                                </span>
                                <span>Report<br />Issues</span>
                            </div>

                            <div className="feature">
                                <span className="feature-icon">
                                    <MapPin size={24} />
                                </span>
                                <span>Track<br />Progress</span>
                            </div>

                            <div className="feature">
                                <span className="feature-icon">
                                    <Users size={24} />
                                </span>
                                <span>Build<br />Community</span>
                            </div>
                        </div>
                    </div>
                </section>

                <section className="auth-card">
                    {children}
                </section>
            </main>
        </div>
    );
}

export default AuthLayout;