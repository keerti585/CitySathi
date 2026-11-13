import "./AIWorkerMonitoring.css";

function AIWorkerMonitoring({ workerTasks, onBack }) {
  // ==========================================
  // CURRENT LOGGED-IN OFFICER
  // Later these values will come from backend/login
  // ==========================================

  const currentOfficerId = "OFFICER-001";
  const currentOfficerName = "Officer A";
  const currentOfficerDepartment = "Waste Management";

  // ==========================================
  // IMPORTANT:
  // workerTasks now comes from App.jsx
  // AI automatically assigns workers.
  // Officers DO NOT manually assign workers.
  // ==========================================

  // ==========================================
  // SHOW ONLY TASKS ASSIGNED TO THIS OFFICER
  // ==========================================

  const officerTasks = workerTasks.filter(
    (item) => item.assignedOfficerId === currentOfficerId
  );

  // ==========================================
  // MONITORING STATISTICS
  // ==========================================

  const aiAssigned = officerTasks.length;

  const inProgress = officerTasks.filter(
    (item) => item.status === "In Progress"
  ).length;

  const completed = officerTasks.filter(
    (item) => item.status === "Completed"
  ).length;

  const pending = officerTasks.filter(
    (item) => item.status === "Pending"
  ).length;

  return (
    <div className="ai-worker-page">

      {/* =========================
          HEADER
      ========================= */}

      <div className="worker-page-header">

        <div>

          <button
            className="worker-back-btn"
            onClick={onBack}
          >
            ← Back to Dashboard
          </button>

          <h1>AI Worker Monitoring</h1>

          <p>
            Monitor work automatically assigned to workers by CivicConnect AI.
          </p>

        </div>

        <div className="ai-status-badge">
          <span>●</span>
          AI Assignment Active
        </div>

      </div>


      {/* =========================
          OFFICER INFORMATION
      ========================= */}

      <div className="worker-department-banner">

        <div className="department-icon">
          🏢
        </div>

        <div>

          <span>Monitoring Officer</span>

          <strong>
            {currentOfficerName}
          </strong>

          <small>
            {currentOfficerDepartment}
          </small>

        </div>

      </div>


      {/* =========================
          SUMMARY
      ========================= */}

      <div className="worker-summary">

        {/* AI ASSIGNED */}

        <div className="worker-stat-card">

          <div className="worker-stat-icon">
            🤖
          </div>

          <div>
            <span>AI Assigned</span>

            <strong>
              {aiAssigned}
            </strong>
          </div>

        </div>


        {/* IN PROGRESS */}

        <div className="worker-stat-card">

          <div className="worker-stat-icon">
            ◷
          </div>

          <div>

            <span>In Progress</span>

            <strong>
              {inProgress}
            </strong>

          </div>

        </div>


        {/* COMPLETED */}

        <div className="worker-stat-card">

          <div className="worker-stat-icon">
            ✓
          </div>

          <div>

            <span>Completed</span>

            <strong>
              {completed}
            </strong>

          </div>

        </div>


        {/* PENDING */}

        <div className="worker-stat-card">

          <div className="worker-stat-icon">
            !
          </div>

          <div>

            <span>Pending</span>

            <strong>
              {pending}
            </strong>

          </div>

        </div>

      </div>


      {/* =========================
          AI INFORMATION
      ========================= */}

      <div className="ai-info-banner">

        <div className="ai-info-icon">
          🤖
        </div>

        <div>

          <strong>
            Work is assigned automatically by AI
          </strong>

          <p>
            CivicConnect AI selects the appropriate worker based on complaint
            type, department, location, priority and worker availability.
            Officers do not manually assign workers. They only monitor the
            assigned work and verify completion.
          </p>

        </div>

      </div>


      {/* =========================
          WORKER TABLE
      ========================= */}

      <div className="worker-table-card">

        <div className="worker-table-header">

          <div>

            <h2>
              AI Assigned Worker Tasks
            </h2>

            <p>
              Worker tasks assigned to{" "}
              <strong>
                {currentOfficerName}
              </strong>
            </p>

          </div>

          <div className="live-indicator">

            <span></span>

            Live Monitoring

          </div>

        </div>


        <div className="worker-table-wrapper">

          <table className="worker-table">

            <thead>

              <tr>

                <th>
                  Worker
                </th>

                <th>
                  AI Assigned Work
                </th>

                <th>
                  Complaint
                </th>

                <th>
                  Location
                </th>

                <th>
                  Priority
                </th>

                <th>
                  Progress
                </th>

                <th>
                  Status
                </th>

              </tr>

            </thead>


            <tbody>

              {officerTasks.length > 0 ? (

                officerTasks.map((item) => (

                  <tr key={item.complaintId}>

                    {/* WORKER */}

                    <td>

                      <div className="worker-name">

                        <div className="worker-avatar">

                          {item.worker.charAt(
                            item.worker.length - 1
                          )}

                        </div>

                        <div>

                          <strong>
                            {item.worker}
                          </strong>

                          <small>
                            {item.department}
                          </small>

                        </div>

                      </div>

                    </td>


                    {/* AI TASK */}

                    <td>

                      <div className="task-cell">

                        <span className="ai-tag">
                          AI
                        </span>

                        <span>
                          {item.task}
                        </span>

                      </div>

                    </td>


                    {/* COMPLAINT */}

                    <td>

                      <strong className="complaint-id">
                        {item.complaintId}
                      </strong>

                      <small className="complaint-type">
                        {item.type}
                      </small>

                    </td>


                    {/* LOCATION */}

                    <td>

                      <span className="location-cell">
                        📍 {item.location}
                      </span>

                    </td>


                    {/* PRIORITY */}

                    <td>

                      <span
                        className={`worker-priority ${item.priority.toLowerCase()}`}
                      >
                        {item.priority}
                      </span>

                    </td>


                    {/* PROGRESS */}

                    <td>

                      <div className="progress-cell">

                        <div className="progress-bar">

                          <div
                            className="progress-fill"
                            style={{
                              width: `${item.progress}%`,
                            }}
                          ></div>

                        </div>

                        <span>
                          {item.progress}%
                        </span>

                      </div>

                    </td>


                    {/* STATUS */}

                    <td>

                      <span
                        className={`worker-status ${item.status
                          .toLowerCase()
                          .replace(" ", "-")}`}
                      >
                        {item.status}
                      </span>

                    </td>

                  </tr>

                ))

              ) : (

                <tr>

                  <td
                    colSpan="7"
                    className="no-results"
                  >
                    No AI worker tasks assigned to you.
                  </td>

                </tr>

              )}

            </tbody>

          </table>


          {/* NO TASKS */}

          {officerTasks.length === 0 && (

            <div className="no-worker-tasks">

              <div>
                🤖
              </div>

              <h3>
                No AI-assigned worker tasks
              </h3>

              <p>
                There are currently no worker tasks assigned to you.
              </p>

            </div>

          )}

        </div>

      </div>


      {/* =========================
          AI WORKFLOW
      ========================= */}

      <div className="ai-worker-flow">

        <div className="flow-title">

          <span>
            🤖
          </span>

          <div>

            <strong>
              How AI Worker Assignment Works
            </strong>

            <p>
              The officer monitors the process. Worker selection is handled by
              CivicConnect AI.
            </p>

          </div>

        </div>


        <div className="flow-steps">

          <div className="flow-step">

            <span>1</span>

            <strong>
              Complaint
            </strong>

            <small>
              Citizen reports issue
            </small>

          </div>


          <div className="flow-arrow">
            →
          </div>


          <div className="flow-step">

            <span>2</span>

            <strong>
              AI Analysis
            </strong>

            <small>
              AI identifies department
            </small>

          </div>


          <div className="flow-arrow">
            →
          </div>


          <div className="flow-step">

            <span>3</span>

            <strong>
              AI Officer Assignment
            </strong>

            <small>
              AI selects appropriate officer
            </small>

          </div>


          <div className="flow-arrow">
            →
          </div>


          <div className="flow-step">

            <span>4</span>

            <strong>
              AI Worker Selection
            </strong>

            <small>
              AI selects best available worker
            </small>

          </div>


          <div className="flow-arrow">
            →
          </div>


          <div className="flow-step">

            <span>5</span>

            <strong>
              Work
            </strong>

            <small>
              Worker completes task
            </small>

          </div>


          <div className="flow-arrow">
            →
          </div>


          <div className="flow-step">

            <span>6</span>

            <strong>
              Officer Verification
            </strong>

            <small>
              Officer verifies completion
            </small>

          </div>

        </div>

      </div>


      {/* =========================
          OFFICER NOTE
      ========================= */}

      <div className="worker-note">

        <span>
          🔐
        </span>

        <div>

          <strong>
            Officer Monitoring Only
          </strong>

          <p>
            Workers are assigned automatically by AI. The officer cannot
            manually assign or reassign workers. The officer monitors task
            progress and verifies completion.
          </p>

        </div>

      </div>

    </div>
  );
}

export default AIWorkerMonitoring;