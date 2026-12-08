import { useState } from "react";

const SIDEBAR_PREFERENCE_KEY = "civicconnect.admin.sidebar-open.v1";

export function useAdminSidebar() {
  const [isOpen, setIsOpen] = useState(() => {
    try {
      const savedPreference = window.localStorage.getItem(SIDEBAR_PREFERENCE_KEY);
      if (savedPreference === "open") return true;
      if (savedPreference === "closed") return false;
    } catch (error) {
      console.warn("Unable to read the administrator sidebar preference.", error);
    }

    return window.matchMedia("(min-width: 901px)").matches;
  });

  function updateIsOpen(nextIsOpen) {
    setIsOpen(nextIsOpen);
    try {
      window.localStorage.setItem(SIDEBAR_PREFERENCE_KEY, nextIsOpen ? "open" : "closed");
    } catch (error) {
      console.warn("Unable to save the administrator sidebar preference.", error);
    }
  }

  return [isOpen, updateIsOpen];
}
