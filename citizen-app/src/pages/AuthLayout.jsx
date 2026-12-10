import { Link } from "react-router-dom";
import { Megaphone, MapPin, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import logo from "../assets/civicconnect-logo.jpeg";
import heroImage from "../assets/hero.jpeg";
import "./AuthLayout.css";

function AuthLayout({ mode, children }) {
    const isRegister = mode === "register";
    const { t } = useTranslation();

    return (
        <div className="auth-page">
            <header className="brand-header">
                <Link to="/login" className="brand">
                    <img
                        src={logo}
                        alt="CitySathi Logo"
                        className="brand-logo"
                    />
                </Link>
            </header>

            <main className="auth-layout">
                <section className="auth-hero-section">
                    <div className="hero-copy">
                        <h1>
                            {isRegister
                                ? t("auth.togetherCity")
                                : t("auth.welcomeBack")}
                        </h1>

                        <p>
                            {isRegister
                                ? t("auth.registerHero")
                                : t("auth.loginHero")}
                        </p>
                    </div>

                    <div className="hero-visual">
                        <img
                            src={heroImage}
                            alt={t("auth.heroImageAlt")}
                            className="auth-hero-image"
                        />

                        <div className="feature-list">
                            <div className="feature">
                                <span className="feature-icon">
                                    <Megaphone size={24} />
                                </span>
                                <span>{t("auth.report")}<br />{t("auth.issues")}</span>
                            </div>

                            <div className="feature">
                                <span className="feature-icon">
                                    <MapPin size={24} />
                                </span>
                                <span>{t("auth.track")}<br />{t("auth.progress")}</span>
                            </div>

                            <div className="feature">
                                <span className="feature-icon">
                                    <Users size={24} />
                                </span>
                                <span>{t("auth.build")}<br />{t("auth.community")}</span>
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