import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
    Activity,
    ArrowRight,
    AlertTriangle,
    BrainCircuit,
    Camera,
    ClipboardCheck,
    FileWarning,
    Leaf,
    Map,
    MapPin,
    Menu,
    Siren,
    UserRound,
    X,
} from "lucide-react";
import cityscape from "../assets/citysathi-cityscape.jpeg";
import citySathiLogo from "../assets/civicconnect-logo.jpeg";
import "./Landing.css";

const navigation = [
    { labelKey: "landing.home", href: "#home" },
    { labelKey: "landing.aboutUs", href: "#about" },
    { labelKey: "landing.features", href: "#features" },
    { labelKey: "landing.howItWorksNav", href: "#how-it-works" },
    { labelKey: "landing.contact", href: "#contact" },
];

const featureCards = [
    {
        titleKey: "landing.aiDetectionTitle",
        descriptionKey: "landing.aiDetectionDescription",
        icon: BrainCircuit,
    },
    {
        titleKey: "landing.gpsTitle",
        descriptionKey: "landing.gpsDescription",
        icon: MapPin,
    },
    {
        titleKey: "landing.complaintTrackingTitle",
        descriptionKey: "landing.complaintTrackingDescription",
        icon: Activity,
    },
    {
        titleKey: "landing.severityTitle",
        descriptionKey: "landing.severityDescription",
        icon: AlertTriangle,
    },
    {
        titleKey: "landing.hotspotTitle",
        descriptionKey: "landing.hotspotDescription",
        icon: Map,
    },
    {
        titleKey: "landing.emergencyReportingTitle",
        descriptionKey: "landing.emergencyReportingDescription",
        icon: Siren,
    },
];

const workflowSteps = [
    { titleKey: "landing.capturePhoto", icon: Camera },
    { titleKey: "landing.aiIdentify", icon: BrainCircuit },
    { titleKey: "landing.confirmLocation", icon: MapPin },
    { titleKey: "landing.complaintAssigned", icon: ClipboardCheck },
    { titleKey: "landing.trackProgressStep", icon: Activity },
];

function RevealSection({ id, className, children }) {
    const sectionRef = useRef(null);

    useEffect(() => {
        const section = sectionRef.current;
        if (!section) return undefined;

        if (typeof IntersectionObserver === "undefined") {
            section.classList.add("is-visible");
            return undefined;
        }

        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    section.classList.add("is-visible");
                    observer.unobserve(section);
                }
            },
            { threshold: 0.12 }
        );
        observer.observe(section);

        return () => observer.disconnect();
    }, []);

    return (
        <section
            ref={sectionRef}
            className={`landing-reveal ${className}`}
            id={id}
        >
            {children}
        </section>
    );
}

function Landing() {
    const [menuOpen, setMenuOpen] = useState(false);
    const [activeSection, setActiveSection] = useState("home");
    const { t } = useTranslation();

    return (
        <main className="landing-page">
            <section className="landing-hero" id="home">
                <div
                    className="landing-city-art"
                    role="group"
                    aria-label={t("landing.sustainableCityAlt")}
                >
                    <img
                        className="landing-city-image"
                        src={cityscape}
                        alt={t("landing.cityImageAlt")}
                    />
                    <article className="landing-art-card landing-art-card--progress">
                        <MapPin aria-hidden="true" />
                        <span>{t("landing.track")}<br />{t("landing.progress")}</span>
                    </article>
                    <article className="landing-art-card landing-art-card--report">
                        <FileWarning aria-hidden="true" />
                        <span>{t("landing.report")}<br />{t("landing.issues")}</span>
                    </article>
                    <article className="landing-art-card landing-art-card--better">
                        <Leaf aria-hidden="true" />
                        <span>{t("landing.build")}<br />{t("landing.better")}</span>
                    </article>
                </div>

                <header className="landing-header">
                    <a className="landing-brand" href="#home" aria-label={t("landing.citySathiHome")}>
                        <img className="landing-logo" src={citySathiLogo} alt="CitySathi logo" />
                        <span className="landing-brand-name">
                            <span>City</span><span>Sathi</span>
                        </span>
                    </a>

                    <button
                        className="landing-menu-toggle"
                        type="button"
                        aria-label={menuOpen ? t("landing.closeNavigation") : t("landing.openNavigation")}
                        aria-expanded={menuOpen}
                        aria-controls="landing-navigation"
                        onClick={() => setMenuOpen(!menuOpen)}
                    >
                        {menuOpen ? <X size={25} /> : <Menu size={25} />}
                    </button>

                    <nav
                        id="landing-navigation"
                        className={`landing-nav${menuOpen ? " is-open" : ""}`}
                        aria-label={t("landing.mainNavigation")}
                    >
                        {navigation.map((item) => (
                            <a
                                key={item.href}
                                className={activeSection === item.href.slice(1) ? "is-active" : ""}
                                href={item.href}
                                onClick={() => {
                                    setActiveSection(item.href.slice(1));
                                    setMenuOpen(false);
                                }}
                            >
                                {t(item.labelKey)}
                            </a>
                        ))}
                    </nav>

                    <Link className="landing-login" to="/login">
                        <UserRound size={23} strokeWidth={2.8} />
                        <span>{t("landing.login")}</span>
                    </Link>
                </header>

                <div className="landing-copy">
                    <p className="landing-eyebrow">
                        <span>{t("landing.smartSolutions")}</span>
                        <span className="eyebrow-rule" aria-hidden="true" />
                        <span className="eyebrow-rays" aria-hidden="true"></span>
                    </p>

                    <h1>
                        <span>{t("landing.ourSmartCity")}</span>
                        <span>{t("landing.ourResponsibility")}</span>
                    </h1>

                    <p className="landing-description"><br/>
    {t("landing.descriptionFirst")}
    <br className="desktop-break" /> {t("landing.descriptionSecond")}

    <br className="desktop-break" /> <br/>{t("landing.descriptionClosing")}
</p>

                    <Link className="landing-cta" to="/register">
                        <span>{t("landing.joinCitySathi")}</span>
                        <ArrowRight size={35} strokeWidth={2.2} />
                    </Link>
                </div>

                <svg
                    className="landing-waves"
                    viewBox="0 0 1600 220"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                >
                    <path
                        fill="#DCE8C8"
                        d="M0 10C188 30 339 66 514 103c207 44 380 73 571 58 209-17 363-85 515-58v117H0Z"
                    />
                    <path
                        fill="#176B45"
                        d="M0 96c165-52 291-8 448 29 203 48 367 82 566 61 235-25 374-91 586-76v110H0Z"
                    />
                    <path
                        fill="#FAF7EB"
                        d="M0 174c162-44 302-46 462-21 200 31 375 56 577 31 235-29 373-75 561-62v98H0Z"
                    />
                    <path
                        fill="#2D8051"
                        d="M0 202c184-23 303-11 466 5 205 20 408 10 611-13 202-22 360-42 523-25v51H0Z"
                    />
                </svg>

                <div className="landing-tagline">
    <Leaf
        size={28}
        fill="#75A947"
        strokeWidth={1.5}
    />
    <span>{t("landing.smarterTomorrow")}</span>
</div>
</section>

            <RevealSection className="landing-info landing-about" id="about">
                <span className="landing-section-kicker">{t("landing.ourSharedCity")}</span>
                <h2>{t("landing.betterCity")}</h2>
                <p>
                    {t("landing.aboutDescription")}
                </p>
            </RevealSection>

            <RevealSection className="landing-info landing-features" id="features">
                <span className="landing-section-kicker">{t("landing.madeForCitizens")}</span>
                <h2>{t("landing.smallActions")}</h2>
                <div className="landing-feature-list">
                    {featureCards.map((feature) => {
                        const Icon = feature.icon;
                        return (
                            <article key={feature.titleKey}>
                                <Icon aria-hidden="true" />
                                <h3>{t(feature.titleKey)}</h3>
                                <p>{t(feature.descriptionKey)}</p>
                            </article>
                        );
                    })}
                </div>
            </RevealSection>

            <RevealSection className="landing-info landing-how" id="how-it-works">
                <span className="landing-section-kicker">{t("landing.howItWorksSection")}</span>
                <h2>{t("landing.fiveSteps")}</h2>
                <ol className="landing-workflow">
                    {workflowSteps.map((step, index) => {
                        const Icon = step.icon;
                        return (
                            <li key={step.titleKey}>
                                <span className="workflow-number">{`0${index + 1}`}</span>
                                <Icon aria-hidden="true" />
                                <h3>{t(step.titleKey)}</h3>
                            </li>
                        );
                    })}
                </ol>
            </RevealSection>

            <RevealSection className="landing-contact" id="contact">
                <div>
                    <span className="landing-section-kicker">{t("landing.letsMakeItBetter")}</span>
                    <h2>{t("landing.togetherSmarterTomorrow")}</h2>
                </div>
                <div className="landing-contact-details">
                    <p><span>{t("landing.email")}</span><strong>sudha@gmail.com</strong></p>
                    <p><span>{t("landing.phone")}</span><strong>+91 9036523437</strong></p>
                </div>
                <Link to="/register" className="landing-footer-link">
                    {t("landing.joinCitySathi")} <ArrowRight size={20} />
                </Link>
            </RevealSection>
        </main>
    );
}

export default Landing;
