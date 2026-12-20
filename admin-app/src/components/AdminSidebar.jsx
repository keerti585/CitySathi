
import "../pages/admin/AdministratorDashboard.css";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  endAdminSession,
  markAdminSessionStarted,
} from "../data/settingsStore";
import { clearAuthoritySession } from "../services/auth";
import {
  LayoutDashboard,
  ClipboardList,
  Users,
  Building2,
  MapPin,
  Map as MapIcon,
  TrendingUp,
  Settings,
  Bell,
  LogOut,
  X,
} from "lucide-react";

/* Items without a path show a "Soon" tag and call onUnavailable instead. */
const NAV_ITEMS = [
  {
    key: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    path: "/admin/dashboard",
  },
  {
    key: "complaints",
    label: "All Complaints",
    icon: ClipboardList,
    path: "/admin/complaints",
  },
  {
    key: "officers",
    label: "Region & Officer Management",
    icon: Users,
    path: "/admin/officers",
  },
  {
    key: "departments",
    label: "Department Management",
    icon: Building2,
    path: "/admin/departments",
  },
  {
    key: "regions",
    label: "Region Management",
    icon: MapPin,
    path: "/admin/regions",
  },
  {
    key: "map",
    label: "Map View",
    icon: MapIcon,
    path: "/admin/map",
  },
  {
    key: "reports",
    label: "Reports & Analytics",
    icon: TrendingUp,
    path: "/admin/reports",
  },
  {
    key: "notifications",
    label: "Notifications",
    icon: Bell,
    path: "/admin/notifications",
  },
  {
    key: "settings",
    label: "Settings",
    icon: Settings,
    path: "/admin/settings",
  },
];

function AdminSidebar({ activeKey, isOpen, onClose, onUnavailable }) {
  const navigate = useNavigate();
  const [logoFailed, setLogoFailed] = useState(false);

  /* Being on any admin page means the login session has started. */
  useEffect(() => {
    markAdminSessionStarted();
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;

    function handleKey(event) {
      if (event.key === "Escape") onClose();
    }

    document.addEventListener("keydown", handleKey);

    return () => document.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !window.matchMedia("(max-width: 767.98px)").matches) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  function handleNavClick(item) {
    if (item.path) {
      navigate(item.path);
    } else {
      onUnavailable(item.label);
    }

    if (window.matchMedia("(max-width: 767.98px)").matches) {
      onClose();
    }
  }

  function handleLogout() {
    onClose();

    // Clear administrator authentication credentials.
    for (const storage of [window.localStorage, window.sessionStorage]) {
      storage.removeItem("adminAccessToken");
      storage.removeItem("adminTokenType");
    }

    // Clear both administrator and authority sessions.
    clearAuthoritySession();
    endAdminSession();

  for (const storage of [window.localStorage, window.sessionStorage]) {
    storage.removeItem("adminAccessToken");
    storage.removeItem("adminTokenType");
  }

  clearAuthoritySession();
  endAdminSession();

  navigate("/admin/login", { replace: true });
}

  return (
    <>
      {isOpen && (
        <div
          className="ad-overlay"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="admin-navigation-sidebar"
        className={`ad-sidebar ${isOpen ? "ad-sidebar-open" : ""}`}
        aria-label="Administrator navigation"
        aria-hidden={!isOpen}
        inert={!isOpen}
      >
        <div className="ad-sidebar-top">
          <div className="ad-brand">
            {logoFailed ? (
              <span className="ad-brand-text">CitySathi</span>
            ) : (
              <img
                src="/images/civicconnect-logo.png"
                alt="CitySathi"
                className="ad-brand-logo"
                height="44"
                onError={() => setLogoFailed(true)}
              />
            )}
          </div>

          <button
            type="button"
            className="ad-icon-btn ad-sidebar-close"
            onClick={onClose}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="ad-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.key === activeKey;

            return (
              <button
                key={item.key}
                type="button"
                className={`ad-nav-item ${
                  isActive ? "ad-nav-active" : ""
                }`}
                onClick={() => handleNavClick(item)}
                aria-current={isActive ? "page" : undefined}
                title={
                  item.path
                    ? item.label
                    : `${item.label} (not implemented yet)`
                }
              >
                <Icon size={17} />
                <span className="ad-nav-label">{item.label}</span>

                {!item.path && (
                  <span className="ad-soon">Soon</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="ad-sidebar-bottom">
          <button
            type="button"
            className="ad-nav-item"
            onClick={handleLogout}
          >
            <LogOut size={17} />
            <span className="ad-nav-label">Logout</span>
          </button>
        </div>
      </aside>
    </>
  );
}

export default AdminSidebar;