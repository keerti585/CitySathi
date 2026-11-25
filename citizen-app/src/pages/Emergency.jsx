
import "./Emergency.css";

const emergencyContacts = [
  {
    id: 1,
    title: "Fire & Rescue Services",
    description: "For building fires, vehicle fires and fire-related emergencies.",
    number: "101",
    type: "Fire Emergency",
    icon: "🔥",
    color: "fire",
  },
  {
    id: 2,
    title: "Ambulance Service",
    description: "For road accidents, injuries and medical emergencies.",
    number: "108",
    type: "Accident Emergency",
    icon: "🚑",
    color: "ambulance",
  },
  {
    id: 3,
    title: "National Emergency",
    description: "For immediate assistance during any serious emergency.",
    number: "112",
    type: "All Emergencies",
    icon: "🆘",
    color: "national",
  },
  {
    id: 4,
    title: "Police Emergency",
    description: "For crimes, public safety and police assistance.",
    number: "100",
    type: "Police",
    icon: "🚔",
    color: "police",
  },
];

function Emergency() {
  return (
    <div className="emergency-page">
      <div className="emergency-header">
        <div>
          <span className="emergency-label">CIVICCONNECT SERVICES</span>
          <h1>Emergency Contacts</h1>
          <p>
            Quick access to essential emergency services.
            Get help with just one call.
          </p>
        </div>
      </div>

      <div className="emergency-warning">
        <span className="warning-icon">⚠️</span>
        <div>
          <h3>Need immediate help?</h3>
          <p>
            Select the appropriate emergency service and
            tap Call Now to contact them directly.
          </p>
        </div>
      </div>

      <div className="emergency-section">
        <h2>Emergency Helplines</h2>
        <p className="section-description">
          Choose a service to make an emergency call.
        </p>

        <div className="emergency-grid">
          {emergencyContacts.map((contact) => (
            <div
              className="emergency-card"
              key={contact.id}
            >
              <div className={`emergency-icon ${contact.color}`}>
                {contact.icon}
              </div>

              <span className="emergency-type">
                {contact.type}
              </span>

              <h3>{contact.title}</h3>

              <p className="emergency-description">
                {contact.description}
              </p>

              <div className="emergency-number">
                {contact.number}
              </div>

              <a
                href={`tel:${contact.number}`}
                className="call-button"
                aria-label={`Call ${contact.title} at ${contact.number}`}
              >
                <span>📞</span>
                Call Now
              </a>
            </div>
          ))}
        </div>
      </div>

      <div className="emergency-footer">
        <p>
          <strong>Important:</strong> Calls are placed through
          your device's calling application. Please verify the
          number and confirm the call on your device.
        </p>
      </div>
    </div>
  );
}

export default Emergency;
