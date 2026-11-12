
import React, { useEffect, useState } from "react";
import Sidebar from "../components/Sidebar";
import "./Profile.css";

const API = "http://127.0.0.1:8000";

function Profile() {
  const [profile, setProfile] = useState({
    full_name: "",
    email: "",
    phone: "",
    address: "",
  });

  const [password, setPassword] = useState({
    current_password: "",
    new_password: "",
    confirm_password: "",
  });

  const [notifications, setNotifications] = useState({
    complaint_updates: true,
    email_notifications: true,
    in_app_notifications: true,
  });

  const [language, setLanguage] = useState("English");
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");

  const token = localStorage.getItem("token");

  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };

  // Fetch citizen profile
  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const response = await fetch(`${API}/api/users/me`, {
          headers: authHeaders,
        });

        if (!response.ok) {
          throw new Error("Unable to load profile");
        }

        const data = await response.json();

        setProfile({
          full_name: data.full_name || "",
          email: data.email || "",
          phone: data.phone || "",
          address: data.address || "",
        });

        if (data.preferences) {
          setNotifications({
            complaint_updates:
              data.preferences.complaint_updates ?? true,
            email_notifications:
              data.preferences.email_notifications ?? true,
            in_app_notifications:
              data.preferences.in_app_notifications ?? true,
          });

          setLanguage(data.preferences.language || "English");
        }
      } catch (error) {
        setMessage("Unable to load profile. Please try again.");
      } finally {
        setLoading(false);
      }
    };

    if (token) {
      fetchProfile();
    } else {
      setLoading(false);
      setMessage("Please log in to view your profile.");
    }
  }, []);

  // Handle profile input changes
  const handleProfileChange = (e) => {
    const { name, value } = e.target;

    setProfile((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  // Save profile information
  const handleSaveProfile = async () => {
    setSaving(true);
    setMessage("");

    try {
      const response = await fetch(`${API}/api/users/me`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify(profile),
      });

      if (!response.ok) {
        throw new Error("Profile update failed");
      }

      setEditing(false);
      setMessage("Profile updated successfully!");
    } catch (error) {
      setMessage("Unable to update profile. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  // Handle notification settings
  const handleNotificationChange = (e) => {
    const { name, checked } = e.target;

    setNotifications((prev) => ({
      ...prev,
      [name]: checked,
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
          language,
        }),
      });

      if (!response.ok) {
        throw new Error("Preference update failed");
      }

      setMessage("Preferences saved successfully!");
    } catch (error) {
      setMessage("Unable to save preferences.");
    }
  };

  // Handle password input
  const handlePasswordChange = (e) => {
    const { name, value } = e.target;

    setPassword((prev) => ({
      ...prev,
      [name]: value,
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
          new_password: password.new_password,
        }),
      });

      if (!response.ok) {
        throw new Error("Password update failed");
      }

      setPassword({
        current_password: "",
        new_password: "",
        confirm_password: "",
      });

      setMessage("Password changed successfully!");
    } catch (error) {
      setMessage("Unable to change password. Check your current password.");
    }
  };

  if (loading) {
    return (
      <div className="dashboard-layout">
        <Sidebar />
        <main className="citizen-profile-main">
          <p>Loading profile...</p>
        </main>
      </div>
    );
  }

  return (
    <div className="dashboard-layout">
      <Sidebar />

      <main className="citizen-profile-main">

        {/* Page Header */}
        <div className="profile-page-header">
          <div>
            <h1>Profile & Settings</h1>
            <p>
              Manage your personal information and account preferences.
            </p>
          </div>
        </div>

        {message && (
          <div className="profile-message" role="status">
            {message}
            <button onClick={() => setMessage("")} aria-label="Dismiss">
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
            <h2>{profile.full_name || "Citizen"}</h2>
            <p>{profile.email || "No email available"}</p>
            <span className="profile-status">
              <span className="status-dot"></span>
              Citizen Account
            </span>
          </div>
        </section>

        {/* Personal Information */}
        <section className="profile-section">
          <div className="profile-section-header">
            <div>
              <h2>Personal Information</h2>
              <p>Update your basic account information.</p>
            </div>

            {!editing && (
              <button
                className="profile-outline-btn"
                onClick={() => setEditing(true)}
              >
                <i className="fa-solid fa-pen"></i>
                Edit Profile
              </button>
            )}
          </div>

          <div className="profile-form-grid">

            <div className="profile-field">
              <label>Full Name</label>
              <input
                type="text"
                name="full_name"
                value={profile.full_name}
                onChange={handleProfileChange}
                disabled={!editing}
                placeholder="Enter your full name"
              />
            </div>

            <div className="profile-field">
              <label>Email Address</label>
              <input
                type="email"
                value={profile.email}
                disabled
              />
              <small>Email cannot be changed here.</small>
            </div>

            <div className="profile-field">
              <label>Phone Number</label>
              <input
                type="tel"
                name="phone"
                value={profile.phone}
                onChange={handleProfileChange}
                disabled={!editing}
                placeholder="Enter phone number"
              />
            </div>

            <div className="profile-field">
              <label>Address</label>
              <input
                type="text"
                name="address"
                value={profile.address}
                onChange={handleProfileChange}
                disabled={!editing}
                placeholder="Enter your address"
              />
            </div>

          </div>

          {editing && (
            <div className="profile-actions">
              <button
                className="profile-cancel-btn"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>

              <button
                className="profile-save-btn"
                onClick={handleSaveProfile}
                disabled={saving}
              >
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          )}
        </section>

        {/* Account Security */}
        <section className="profile-section">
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
              <h2>Notification Preferences</h2>
              <p>Choose which updates you want to receive.</p>
            </div>
          </div>

          <div className="notification-settings">

            <div className="notification-setting">
              <div>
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
              </label>
            </div>

            <div className="notification-setting">
              <div>
                <h3>Email Notifications</h3>
                <p>Receive important updates through email.</p>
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
                <h3>In-App Notifications</h3>
                <p>Receive alerts inside CivicConnect.</p>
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
            Save Preferences
          </button>
        </section>

        {/* Preferences */}
        <section className="profile-section">
          <div className="profile-section-header">
            <div>
              <h2>Preferences</h2>
              <p>Customize your CivicConnect experience.</p>
            </div>
          </div>

          <div className="profile-field language-field">
            <label>Preferred Language</label>

            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="English">English</option>
              <option value="Kannada">Kannada</option>
              <option value="Hindi">Hindi</option>
            </select>
          </div>
        </section>

        {/* Account Information */}
        <section className="profile-section account-info">
          <div className="profile-section-header">
            <div>
              <h2>Account Information</h2>
              <p>Information about your CivicConnect account.</p>
            </div>
          </div>

          <div className="account-info-row">
            <span>Account Type</span>
            <strong>Citizen</strong>
          </div>

          <div className="account-info-row">
            <span>Account Status</span>
            <strong className="active-account">Active</strong>
          </div>

          <div className="account-info-row">
            <span>Platform</span>
            <strong>CivicConnect</strong>
          </div>
        </section>

      </main>
    </div>
  );
}

export default Profile;
