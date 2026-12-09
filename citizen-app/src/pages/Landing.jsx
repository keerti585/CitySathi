import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
    { label: "Home", href: "#home" },
    { label: "About us", href: "#about" },
    { label: "Features", href: "#features" },
    { label: "How it Works", href: "#how-it-works" },
    { label: "Contact", href: "#contact" },
];

const featureCards = [
    {
        title: "AI-Based Issue Detection",
        description: "Identify common civic issues from a submitted photo.",
        icon: BrainCircuit,
    },
    {
        title: "GPS-Based Location Identification",
        description: "Pinpoint where an issue needs attention.",
        icon: MapPin,
    },
    {
        title: "Complaint Tracking",
        description: "Follow each report from submission to resolution.",
        icon: Activity,
    },
    {
        title: "Severity-Based Prioritization",
        description: "Help teams focus on issues that need faster action.",
        icon: AlertTriangle,
    },
    {
        title: "Hotspot Identification",
        description: "Make recurring concerns easier to identify.",
        icon: Map,
    },
    {
        title: "Emergency Issue Reporting",
        description: "Flag urgent civic concerns for prompt attention.",
        icon: Siren,
    },
];

const workflowSteps = [
    { title: "Capture or upload an issue photo", icon: Camera },
    { title: "AI identifies the civic issue", icon: BrainCircuit },
    { title: "Confirm the location", icon: MapPin },
    { title: "Complaint gets assigned", icon: ClipboardCheck },
    { title: "Track complaint progress", icon: Activity },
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

    return (
        <main className="landing-page">
            <section className="landing-hero" id="home">
                <div
                    className="landing-city-art"
                    role="group"
                    aria-label="Sustainable city illustration and citizen features"
                >
                    <img
                        className="landing-city-image"
                        src={cityscape}
                        alt="Green city with buildings, streetlights, a road, and the Smart City – Greener Tomorrow board"
                    />
                    <article className="landing-art-card landing-art-card--progress">
                        <MapPin aria-hidden="true" />
                        <span>Track<br />Progress</span>
                    </article>
                    <article className="landing-art-card landing-art-card--report">
                        <FileWarning aria-hidden="true" />
                        <span>Report<br />Issues</span>
                    </article>
                    <article className="landing-art-card landing-art-card--better">
                        <Leaf aria-hidden="true" />
                        <span>Build a<br />Better City</span>
                    </article>
                </div>

                <header className="landing-header">
                    <a className="landing-brand" href="#home" aria-label="CitySathi home">
                        <img className="landing-logo" src={citySathiLogo} alt="CitySathi logo" />
                        <span className="landing-brand-name">
                            <span>City</span><span>Sathi</span>
                        </span>
                    </a>

                    <button
                        className="landing-menu-toggle"
                        type="button"
                        aria-label={menuOpen ? "Close navigation" : "Open navigation"}
                        aria-expanded={menuOpen}
                        aria-controls="landing-navigation"
                        onClick={() => setMenuOpen(!menuOpen)}
                    >
                        {menuOpen ? <X size={25} /> : <Menu size={25} />}
                    </button>

                    <nav
                        id="landing-navigation"
                        className={`landing-nav${menuOpen ? " is-open" : ""}`}
                        aria-label="Main navigation"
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
                                {item.label}
                            </a>
                        ))}
                    </nav>

                    <Link className="landing-login" to="/login">
                        <UserRound size={23} strokeWidth={2.8} />
                        <span>Login</span>
                    </Link>
                </header>

                <div className="landing-copy">
                    <p className="landing-eyebrow">
                        <span>Smart City <i>•</i> Smart Solutions</span>
                        <span className="eyebrow-rule" aria-hidden="true" />
                        <span className="eyebrow-rays" aria-hidden="true"></span>
                    </p>

                    <h1>
                        <span>Our Smart City</span>
                        <span>Our <em>Responsibility</em></span>
                    </h1>

                    <p className="landing-description"><br/>
    Join CitySathi and be a part of a cleaner,
    <br className="desktop-break" /> greener and safer city.

    <br className="desktop-break" /> <br/>Together, let's make our city a better place for everyone.
</p>

                    <Link className="landing-cta" to="/register">
                        <span>Join CitySathi</span>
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
    <span>Together for a Smarter Tomorrow</span>
</div>
</section>

            <RevealSection className="landing-info landing-about" id="about">
                <span className="landing-section-kicker">Our shared city</span>
                <h2>A better city starts with us.</h2>
                <p>
                    CitySathi helps citizens report civic issues, confirm where
                    they are happening, and track each complaint as it moves
                    toward resolution. Clear updates connect neighbourhoods
                    with the teams working to make the city cleaner, greener,
                    and safer.
                </p>
            </RevealSection>

            <RevealSection className="landing-info landing-features" id="features">
                <span className="landing-section-kicker">Made for citizens</span>
                <h2>Small actions. Lasting change.</h2>
                <div className="landing-feature-list">
                    {featureCards.map((feature) => {
                        const Icon = feature.icon;
                        return (
                            <article key={feature.title}>
                                <Icon aria-hidden="true" />
                                <h3>{feature.title}</h3>
                                <p>{feature.description}</p>
                            </article>
                        );
                    })}
                </div>
            </RevealSection>

            <RevealSection className="landing-info landing-how" id="how-it-works">
                <span className="landing-section-kicker">How it works</span>
                <h2>Your voice, in five simple steps.</h2>
                <ol className="landing-workflow">
                    {workflowSteps.map((step, index) => {
                        const Icon = step.icon;
                        return (
                            <li key={step.title}>
                                <span className="workflow-number">{`0${index + 1}`}</span>
                                <Icon aria-hidden="true" />
                                <h3>{step.title}</h3>
                            </li>
                        );
                    })}
                </ol>
            </RevealSection>

            <RevealSection className="landing-contact" id="contact">
                <div>
                    <span className="landing-section-kicker">Let’s make it better</span>
                    <h2>Together for a smarter tomorrow.</h2>
                </div>
                <div className="landing-contact-details">
                    <p><span>Email</span><strong>sudha@gmail.com</strong></p>
                    <p><span>Phone</span><strong>+91 9036523437</strong></p>
                </div>
                <Link to="/register" className="landing-footer-link">
                    Join CitySathi <ArrowRight size={20} />
                </Link>
            </RevealSection>
        </main>
    );
}

export default Landing;
