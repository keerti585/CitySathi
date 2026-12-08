import { createContext, useContext } from "react";

export const ComplaintDraftContext = createContext(null);

export function useComplaintDraft() {
  const context = useContext(ComplaintDraftContext);

  if (!context) {
    throw new Error(
      "useComplaintDraft must be used within ComplaintDraftProvider."
    );
  }

  return context;
}
