import { createContext, useContext } from "react";

const AdminComplaintDataContext = createContext(null);

export default AdminComplaintDataContext;

export function useRefreshAdminComplaintData() {
  const context = useContext(AdminComplaintDataContext);
  if (!context) {
    throw new Error(
      "useRefreshAdminComplaintData must be used within AdminComplaintDataProvider."
    );
  }
  return context.refresh;
}
