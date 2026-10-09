
import "./AuthLayout.css";

function CityIllustration() {
    return (
        <svg
            className="city-art"
            viewBox="0 0 520 300"
            role="img"
            aria-label="Illustration of a green, sustainable city"
        >
            <circle cx="390" cy="65" r="25" fill="#F6C45B" />

            <path
                d="M0 180 Q100 125 190 175 T360 160 T520 170 V300 H0Z"
                fill="#DDEBD6"
            />

            <g fill="#527D69">
                <rect x="85" y="105" width="48" height="120" rx="3" />
                <rect x="145" y="75" width="55" height="150" rx="3" />
                <rect x="210" y="125" width="40" height="100" rx="3" />
                <rect x="265" y="95" width="50" height="130" rx="3" />
                <rect x="330" y="140" width="35" height="85" rx="3" />
            </g>

            <g fill="#E7F1D9">
                {Array.from({ length: 5 }, (_, i) => (
                    <g key={i}>
                        <rect x={93 + i * 9} y="120" width="4" height="8" />
                        <rect x={153 + i * 9} y="92" width="5" height="9" />
                        <rect x={273 + i * 8} y="112" width="5" height="8" />
                    </g>
                ))}
            </g>

            <path
                d="M0 230 Q130 185 230 240 T520 225 V300 H0Z"
                fill="#A9CBA1"
            />

            <path
                d="M0 275 Q130 220 270 270 T520 260"
                fill="none"
                stroke="#F7F3DE"
                strokeWidth="22"
            />

            <g fill="#3C785A">
                <circle cx="45" cy="205" r="23" />
                <circle cx="65" cy="220" r="19" />
                <circle cx="400" cy="210" r="26" />
                <circle cx="430" cy="225" r="20" />
                <circle cx="475" cy="205" r="25" />
            </g>

            <g fill="#78A875">
                <circle cx="35" cy="225" r="17" />
                <circle cx="415" cy="230" r="19" />
                <circle cx="460" cy="222" r="18" />
            </g>
        </svg>
    );
}

function AuthLayout({ mode, children }) {
    const isRegister = mode === "register";

    return (
        <main className="auth-page">
            <header className="brand-header">
                <a className="brand" href="/login">
                    <span className="brand-icon">♧</span>
                    <span>Civic<span className="brand-orange">Connect</span></span>
                </a>

                <p className="brand-tagline">
                    Cleaner Streets <span>•</span> Safer Neighborhoods
                    <br />
                    A Stronger Community
                </p>
            </header>

            <section className="auth-layout">
                <aside className="hero-section">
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

                    <CityIllustration />

                    <div className="feature-list">
                        <div className="feature">
                            <span className="feature-icon">♢</span>
                            <span>Report<br />Issues</span>
                        </div>
                        <div className="feature">
                            <span className="feature-icon">⌖</span>
                            <span>Track<br />Progress</span>
                        </div>
                        <div className="feature">
                            <span className="feature-icon">♧</span>
                            <span>Build<br />Community</span>
                        </div>
                    </div>
                </aside>

                <section className="auth-card">
                    {children}
                </section>
            </section>

            <div className="leaf leaf-top">❧</div>
            <div className="leaf leaf-bottom">❧</div>
        </main>
    );
}

export default AuthLayout;