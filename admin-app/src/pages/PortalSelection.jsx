import { useNavigate } from "react-router-dom";
import { ShieldCheck, ClipboardList, ArrowRight } from "lucide-react";
import "./PortalSelection.css";

const roles = [
  {
    id: "administrator",
    title: "Administrator",
    description:
      "Manage complaints, officers, departments, and overall city performance.",
    buttonLabel: "Continue as Administrator",
    path: "/admin/login",
    Icon: ShieldCheck,
  },
  {
    id: "officer",
    title: "Officer",
    description:
      "View assigned complaints, update complaint status, and coordinate issue resolution.",
    buttonLabel: "Continue as Officer",
    path: "/officer/login",
    Icon: ClipboardList,
  },
];

function PortalSelection() {
  const navigate = useNavigate();

  return (
    <div className="portal-selection-page">
      <img
        src="/images/civic-city.png"
        alt=""
        aria-hidden="true"
        className="portal-selection-bg-city"
      />
      <span className="portal-selection-bg-leaf" aria-hidden="true" />

      <header className="portal-selection-header">
        <a href="/" className="portal-selection-brand" aria-label="CivicConnect home">
          <img
            src="/images/civicconnect-logo.png"
            alt="CivicConnect"
            className="portal-selection-logo"
          />
        </a>
      </header>

      <main className="portal-selection-main">
        <section className="portal-selection-hero">
          <span className="portal-selection-accent" aria-hidden="true" />
          <h1 className="portal-selection-title">Welcome to the Authority Portal</h1>
          <p className="portal-selection-subtitle">
            Manage city complaints, coordinate departments, and help build
            cleaner, safer communities.
          </p>
        </section>

        <section className="portal-selection-cards" aria-label="Select your role">
          {roles.map(({ id, title, description, buttonLabel, path, Icon }) => (
            <article
              key={id}
              className="portal-selection-card"
              aria-labelledby={`portal-selection-card-title-${id}`}
            >
              <div className="portal-selection-card-icon" aria-hidden="true">
                <Icon size={34} strokeWidth={1.8} />
              </div>
              <h2
                id={`portal-selection-card-title-${id}`}
                className="portal-selection-card-title"
              >
                {title}
              </h2>
              <p className="portal-selection-card-description">{description}</p>
              <button
                type="button"
                className="portal-selection-card-button"
                onClick={() => navigate(path)}
              >
                <span>{buttonLabel}</span>
                <ArrowRight size={18} aria-hidden="true" />
              </button>
            </article>
          ))}
        </section>
      </main>

      <footer className="portal-selection-footer">
        <span className="portal-selection-footer-name">CivicConnect</span>
        <span className="portal-selection-footer-divider" aria-hidden="true">
          •
        </span>
        <span className="portal-selection-footer-tagline">
          Report Track Transform
        </span>
      </footer>
    </div>
  );
}

export default PortalSelection;