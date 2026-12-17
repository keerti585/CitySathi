
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  changeCitizenLanguage,
  getCitizenLanguageName,
  translateKnownMessage,
} from "../i18n";
import { API_BASE_URL } from "../config/api";
import "./Profile.css";

const API = API_BASE_URL;
const USER_UPDATED_EVENT = "citysathi:user-updated";
const EMPTY_PROFILE = {
  full_name: "",
  email: "",
  phone: "",
  address: ""
};

function mapProfile(data) {
  return {
    full_name: data.full_name || data.name || "",
    email: data.email || "",
    phone: data.phone || "",
    address: data.address || ""
  };
}

function syncStoredUserName(name) {
  try {
    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const user =
      storedUser && typeof storedUser === "object" && !Array.isArray(storedUser)
        ? storedUser
        : {};
    localStorage.setItem(
      "user",
      JSON.stringify({ ...user, name, full_name: name })
    );
  } catch (error) {
    console.error("Unable to update the stored citizen name:", error);
  }

  window.dispatchEvent(new Event(USER_UPDATED_EVENT));
}

function Profile() {
  const { t } = useTranslation();
  const token =
    localStorage.getItem("access_token") ||
    localStorage.getItem("token");

  const [profile, setProfile] = useState({ ...EMPTY_PROFILE });
  const [savedProfile, setSavedProfile] = useState({ ...EMPTY_PROFILE });

  const [password, setPassword] = useState({
    current_password: "",
    new_password: "",
    confirm_password: ""
  });

  const [notifications, setNotifications] = useState({
    complaint_updates: true,
    email_notifications: true,
    in_app_notifications: true
  });

  const [language, setLanguage] = useState(getCitizenLanguageName);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(Boolean(token));
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState(
    token ? "" : "Please log in to view your profile."
  );

  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`
  };

  // Fetch citizen profile
  useEffect(() => {
    if (!token) return undefined;

    const controller = new AbortController();

    const fetchProfile = async () => {
      try {
        const response = await fetch(`${API}/api/users/me`, {
          headers: {
            Authorization: `Bearer ${token}`
          },
          signal: controller.signal
        });
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.detail || "Unable to load profile.");
        }

        const loadedProfile = mapProfile(data);
        setProfile(loadedProfile);
        setSavedProfile(loadedProfile);
        syncStoredUserName(loadedProfile.full_name);

        if (data.preferences) {
          setNotifications({
            complaint_updates:
              data.preferences.complaint_updates ?? true,
            email_notifications:
              data.preferences.email_notifications ?? true,
            in_app_notifications:
              data.preferences.in_app_notifications ?? true
          });

        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Profile loading error:", error);
          setMessage("Unable to load profile. Please try again.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    fetchProfile();
    return () => controller.abort();
  }, [token]);

  // Handle profile input changes
  const handleProfileChange = (e) => {
    const { name, value } = e.target;

    setProfile((prev) => ({
      ...prev,
      [name]: value
    }));
  };

  // Save profile information
  const handleSaveProfile = async () => {
    const fullName = profile.full_name.trim();
    const phone = profile.phone.trim();
    const address = profile.address.trim();

    if (!fullName) {
      setMessage("Full name is required.");
      return;
    }

    if (fullName.length > 100) {
      setMessage("Full name must be 100 characters or fewer.");
      return;
    }

    if (phone && !/^[0-9]{10}$/.test(phone)) {
      setMessage("Phone number must contain exactly 10 digits.");
      return;
    }

    if (address.length > 300) {
      setMessage("Address must be 300 characters or fewer.");
      return;
    }

    setSaving(true);
    setMessage("");

    try {
      const response = await fetch(`${API}/api/users/me`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          full_name: fullName,
          phone,
          address
        })
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Profile update failed.");
      }

      const updatedProfile = mapProfile(data);
      setProfile(updatedProfile);
      setSavedProfile(updatedProfile);
      syncStoredUserName(updatedProfile.full_name);
      setEditing(false);
      setMessage("Profile updated successfully!");
    } catch (error) {
      console.error("Profile update error:", error);
      setMessage(
        error.message === "Failed to fetch"
          ? "Unable to update profile. Please try again."
          : error.message || "Unable to update profile. Please try again."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCancelProfileEdit = () => {
    setProfile(savedProfile);
    setEditing(false);
  };

  // Handle notification settings
  const handleNotificationChange = (e) => {
    const { name, checked } = e.target;

    setNotifications((prev) => ({
      ...prev,
      [name]: checked
    }));
  };

  // Save preferences
  const handleSavePreferences = async () => {
    try {
      const response = await fetch(`${API}/api/users/preferences`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          ...notifications,
          language
        })
      });

      if (!response.ok) {
        throw new Error("Preference update failed");
      }

      setMessage("Preferences saved successfully!");
    } catch (error) {
      console.error("Preference update error:", error);
      setMessage("Unable to save preferences.");
    }
  };

  const handleLanguageChange = (event) => {
    const selectedLanguage = event.target.value;
    setLanguage(selectedLanguage);
    changeCitizenLanguage(selectedLanguage);
  };

  // Handle password input
  const handlePasswordChange = (e) => {
    const { name, value } = e.target;

    setPassword((prev) => ({
      ...prev,
      [name]: value
    }));
  };

  // Change password
  const handleChangePassword = async (e) => {
    e.preventDefault();

    if (password.new_password !== password.confirm_password) {
      setMessage("New passwords do not match.");
      return;
    }

    if (password.new_password.length < 8) {
      setMessage("Password must contain at least 8 characters.");
      return;
    }

    try {
      const response = await fetch(`${API}/api/users/change-password`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          current_password: password.current_password,
          new_password: password.new_password
        })
      });

      if (!response.ok) {
        throw new Error("Password update failed");
      }

      setPassword({
        current_password: "",
        new_password: "",
        confirm_password: ""
      });

      setMessage("Password changed successfully!");
    } catch (error) {
      console.error("Password update error:", error);
      setMessage("Unable to change password. Check your current password.");
    }
  };

  // Loading screen
  if (loading) {
    return (
      <div className="citizen-profile-main">
        <p>{t("profile.loading")}</p>
      </div>
    );
  }

  return (
    <div className="citizen-profile-main">

      {/* Page Header */}
      <div className="profile-page-header">
        <div>
          <h1>{t("profile.title")}</h1>
          <p>
            {t("profile.subtitle")}
          </p>
        </div>
      </div>

      {/* Status Message */}
      {message && (
        <div className="profile-message" role="status">
          {translateKnownMessage(message, t)}
          <button
            onClick={() => setMessage("")}
            aria-label={t("common.dismiss")}
          >
            ×
          </button>
        </div>
      )}

      {/* Profile Overview */}
      <section className="profile-overview">
        <div className="profile-avatar">
          <span>
            {profile.full_name
              ? profile.full_name.charAt(0).toUpperCase()
              : "U"}
          </span>
        </div>

        <div className="profile-overview-info">
          <h2>{profile.full_name || t("profile.citizen")}</h2>
          <p>{profile.email || t("profile.noEmail")}</p>
          <span className="profile-status">
            <span className="status-dot"></span>
            {t("profile.citizenAccount")}
          </span>
        </div>
      </section>

      {/* Personal Information */}
      <section className="profile-section">
        <div className="profile-section-header">
          <div>
            <h2>{t("profile.personalInformation")}</h2>
            <p>{t("profile.updateBasicInfo")}</p>
          </div>

          {!editing && (
            <button
              className="profile-outline-btn"
              onClick={() => setEditing(true)}
            >
              <i className="fa-solid fa-pen"></i>
              {t("profile.editProfile")}
            </button>
          )}
        </div>

        <div className="profile-form-grid">
          <div className="profile-field">
            <label>{t("profile.fullName")}</label>
            <input
              type="text"
              name="full_name"
              value={profile.full_name}
              onChange={handleProfileChange}
              disabled={!editing}
              maxLength={100}
              placeholder={t("profile.enterFullName")}
            />
          </div>

          <div className="profile-field">
            <label>{t("profile.emailAddress")}</label>
            <input
              type="email"
              value={profile.email}
              disabled
            />
            <small>{t("profile.emailCannotChange")}</small>
          </div>

          <div className="profile-field">
            <label>{t("profile.phoneNumber")}</label>
            <input
              type="tel"
              name="phone"
              value={profile.phone}
              onChange={handleProfileChange}
              disabled={!editing}
              maxLength={10}
              inputMode="numeric"
              placeholder={t("profile.enterPhone")}
            />
          </div>

          <div className="profile-field">
            <label>{t("profile.address")}</label>
            <input
              type="text"
              name="address"
              value={profile.address}
              onChange={handleProfileChange}
              disabled={!editing}
              maxLength={300}
              placeholder={t("profile.enterAddress")}
            />
          </div>
        </div>

        {editing && (
          <div className="profile-actions">
            <button
              className="profile-cancel-btn"
              onClick={handleCancelProfileEdit}
              disabled={saving}
            >
              {t("profile.cancel")}
            </button>

            <button
              className="profile-save-btn"
              onClick={handleSaveProfile}
              disabled={saving}
            >
              {saving ? t("profile.saving") : t("profile.saveChanges")}
            </button>
          </div>
        )}
      </section>

      {/* Account Security */}
      {/*<section className="profile-section">
        <div className="profile-section-header">
          <div>
            <h2>Account Security</h2>
            <p>Keep your account safe and secure.</p>
          </div>
        </div>

        <form
          className="password-form"
          onSubmit={handleChangePassword}
        >
          <div className="profile-field">
            <label>Current Password</label>
            <input
              type={showPassword ? "text" : "password"}
              name="current_password"
              value={password.current_password}
              onChange={handlePasswordChange}
              placeholder="Enter current password"
              required
            />
          </div>

          <div className="profile-field">
            <label>New Password</label>
            <input
              type={showPassword ? "text" : "password"}
              name="new_password"
              value={password.new_password}
              onChange={handlePasswordChange}
              placeholder="Enter new password"
              required
            />
          </div>

          <div className="profile-field">
            <label>Confirm New Password</label>
            <input
              type={showPassword ? "text" : "password"}
              name="confirm_password"
              value={password.confirm_password}
              onChange={handlePasswordChange}
              placeholder="Confirm new password"
              required
            />
          </div>

          <label className="password-toggle">
            <input
              type="checkbox"
              checked={showPassword}
              onChange={(e) => setShowPassword(e.target.checked)}
            />
            Show passwords
          </label>

          <button type="submit" className="profile-save-btn">
            Update Password
          </button>
        </form>
      </section>

      {/* Notification Preferences */}
      <section className="profile-section">
        <div className="profile-section-header">
          <div>
            <h2>{t("profile.notificationPreferences")}</h2>
            <p>{t("profile.notificationInstructions")}</p>
          </div>
        </div>

        <div className="notification-settings">
          <div className="notification-setting">
            {/*<div>
              <h3>Complaint Status Updates</h3>
              <p>Get notified when your complaint status changes.</p>
            </div>

            <label className="profile-switch">
              <input
                type="checkbox"
                name="complaint_updates"
                checked={notifications.complaint_updates}
                onChange={handleNotificationChange}
              />
              <span></span>
            </label>*/}
          </div>

          <div className="notification-setting">
            <div>
              <h3>{t("profile.emailNotifications")}</h3>
              <p>{t("profile.emailUpdates")}</p>
            </div>

            <label className="profile-switch">
              <input
                type="checkbox"
                name="email_notifications"
                checked={notifications.email_notifications}
                onChange={handleNotificationChange}
              />
              <span></span>
            </label>
          </div>

          <div className="notification-setting">
            <div>
              <h3>{t("profile.inAppNotifications")}</h3>
              <p>{t("profile.inAppAlerts")}</p>
            </div>

            <label className="profile-switch">
              <input
                type="checkbox"
                name="in_app_notifications"
                checked={notifications.in_app_notifications}
                onChange={handleNotificationChange}
              />
              <span></span>
            </label>
          </div>
        </div>

        <button
          className="profile-save-btn preference-save"
          onClick={handleSavePreferences}
        >
          {t("profile.savePreferences")}
        </button>
      </section>

      {/* Preferences */}
      <section className="profile-section">
        <div className="profile-section-header">
          <div>
            <h2>{t("profile.preferences")}</h2>
            <p>{t("profile.customizeExperience")}</p>
          </div>
        </div>

        <div className="profile-field language-field">
          <label>{t("profile.preferredLanguage")}</label>

          <select
            value={language}
            onChange={handleLanguageChange}
          >
            <option value="English">{t("profile.english")}</option>
            <option value="Kannada">{t("profile.kannadaOption")}</option>
          </select>
        </div>
      </section>

      
    </div>
  );
}

export default Profile;
