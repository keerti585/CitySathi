
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  CheckCircle,
  UserCheck,
  FileCheck,
  Clock,
  AlertCircle,
  Trash2,
  Check,
  ArrowRight,
  Inbox
} from "lucide-react";

import Sidebar from "../components/Sidebar";
import "./Notifications.css";

function Notifications() {
  const navigate = useNavigate();

  // Sample notification data
  const [notifications, setNotifications] = useState([
    {
      id: 1,
      title: "Complaint Resolved",
      message:
        "Your garbage collection complaint has been successfully resolved.",
      type: "resolved",
      complaintId: "CC1024",
      time: "2 minutes ago",
      isRead: false
    },
    {
      id: 2,
      title: "Officer Assigned",
      message:
        "Your pothole complaint has been assigned to the Road Maintenance Department.",
      type: "assigned",
      complaintId: "CC1025",
      time: "1 hour ago",
      isRead: false
    },
    {
      id: 3,
      title: "Complaint Submitted",
      message:
        "Your complaint has been received and is waiting for review.",
      type: "submitted",
      complaintId: "CC1026",
      time: "Yesterday",
      isRead: true
    },
    {
      id: 4,
      title: "Complaint In Progress",
      message:
        "The assigned officer has started working on your streetlight complaint.",
      type: "progress",
      complaintId: "CC1027",
      time: "Yesterday",
      isRead: false
    },
    {
      id: 5,
      title: "Complaint Received",
      message:
        "Your road damage complaint has been successfully registered.",
      type: "received",
      complaintId: "CC1028",
      time: "2 days ago",
      isRead: true
    }
  ]);

  // Selected filter
  const [activeFilter, setActiveFilter] = useState("All");

  // Calculate unread count
  const unreadCount = notifications.filter(
    (notification) => !notification.isRead
  ).length;

  // Filter notifications
  const filteredNotifications = notifications.filter((notification) => {
    if (activeFilter === "Unread") {
      return !notification.isRead;
    }

    if (activeFilter === "Read") {
      return notification.isRead;
    }

    return true;
  });

  // Mark one notification as read
  const markAsRead = (id) => {
    setNotifications((previous) =>
      previous.map((notification) =>
        notification.id === id
          ? { ...notification, isRead: true }
          : notification
      )
    );
  };

  // Mark all notifications as read
  const markAllAsRead = () => {
    setNotifications((previous) =>
      previous.map((notification) => ({
        ...notification,
        isRead: true
      }))
    );
  };

  // Delete notification
  const deleteNotification = (id) => {
    setNotifications((previous) =>
      previous.filter((notification) => notification.id !== id)
    );
  };

  // Select notification icon
  const getIcon = (type) => {
    switch (type) {
      case "resolved":
        return <CheckCircle />;

      case "assigned":
        return <UserCheck />;

      case "submitted":
        return <FileCheck />;

      case "progress":
        return <Clock />;

      case "received":
        return <Bell />;

      default:
        return <AlertCircle />;
    }
  };

  // Open complaint tracking page
  const viewComplaint = (notification) => {
    markAsRead(notification.id);

    navigate("/track-complaint", {
      state: { complaintId: notification.complaintId }
    });
  };

  return (
    <div className="dashboard-layout">

      {/* Existing Dashboard Sidebar */}
      <Sidebar />

      {/* Notification Main Content */}
      <main className="notifications-page">

        {/* Page Header */}
        <div className="notification-header">
          <div>
            <h1>Notifications</h1>
            <p>
              Stay updated on your complaints and their progress.
            </p>
          </div>

          <button
            className="mark-all-btn"
            onClick={markAllAsRead}
            disabled={unreadCount === 0}
          >
            <Check size={17} />
            Mark all as read
          </button>
        </div>

        {/* Notification Statistics */}
        <div className="notification-stats">
          <div className="stat-card">
            <span>Total Notifications</span>
            <h2>{notifications.length}</h2>
          </div>

          <div className="stat-card">
            <span>Unread Notifications</span>
            <h2>{unreadCount}</h2>
          </div>

          <div className="stat-card">
            <span>Read Notifications</span>
            <h2>{notifications.length - unreadCount}</h2>
          </div>
        </div>

        {/* Filter Buttons */}
        <div className="notification-filters">
          {["All", "Unread", "Read"].map((filter) => (
            <button
              key={filter}
              className={
                activeFilter === filter
                  ? "filter-btn active"
                  : "filter-btn"
              }
              onClick={() => setActiveFilter(filter)}
            >
              {filter}

              {filter === "Unread" && (
                <span className="filter-count">{unreadCount}</span>
              )}
            </button>
          ))}
        </div>

        {/* Notification List */}
        <div className="notification-list">

          {filteredNotifications.length === 0 ? (
            <div className="empty-notifications">
              <Inbox size={48} />
              <h3>No notifications found</h3>
              <p>
                {activeFilter === "Unread"
                  ? "You have no unread notifications."
                  : activeFilter === "Read"
                  ? "You have no read notifications."
                  : "You're all caught up! No notifications yet."}
              </p>
            </div>
          ) : (
            filteredNotifications.map((notification) => (
              <div
                className={`notification-card ${
                  !notification.isRead ? "unread" : ""
                }`}
                key={notification.id}
              >

                {/* Icon */}
                <div className={`notification-icon ${notification.type}`}>
                  {getIcon(notification.type)}
                </div>

                {/* Notification Details */}
                <div className="notification-content">

                  <div className="notification-title-row">
                    <h3>{notification.title}</h3>

                    {!notification.isRead && (
                      <span className="unread-label">New</span>
                    )}
                  </div>

                  <p>{notification.message}</p>

                  <div className="notification-meta">
                    <span>
                      Complaint ID: {notification.complaintId}
                    </span>

                    <span className="notification-time">
                      <Clock size={13} />
                      {notification.time}
                    </span>
                  </div>

                  <div className="notification-actions">

                    <button
                      className="view-btn"
                      onClick={() => viewComplaint(notification)}
                    >
                      View Complaint
                      <ArrowRight size={15} />
                    </button>

                    {!notification.isRead && (
                      <button
                        className="read-btn"
                        onClick={() => markAsRead(notification.id)}
                      >
                        Mark as read
                      </button>
                    )}

                    <button
                      className="delete-btn"
                      onClick={() => deleteNotification(notification.id)}
                      title="Delete notification"
                    >
                      <Trash2 size={16} />
                    </button>

                  </div>
                </div>

              </div>
            ))
          )}

        </div>

      </main>
    </div>
  );
}

export default Notifications;
