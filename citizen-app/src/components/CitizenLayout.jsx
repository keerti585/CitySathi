
import Sidebar from "./Sidebar";
import { Outlet } from "react-router-dom";

function CitizenLayout() {
  return (
    <div className="dashboard-layout">
      <Sidebar />

      <main className="dashboard-main">
        <Outlet />
      </main>
    </div>
  );
}

export default CitizenLayout;
