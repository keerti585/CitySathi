function CommunityFilters({
  regions,
  regionsLoading,
  category,
  setCategory,
  regionId,
  setRegionId,
  status,
  setStatus,
  priority,
  setPriority,
  search,
  setSearch,
  onClear,
}) {
  return (
    <section className="community-filters" aria-label="Community complaint filters">
      <label>
        <span>Region</span>
        <select value={regionId} onChange={(event) => setRegionId(event.target.value)}>
          <option value="">All Regions</option>
          {regions.map((region) => (
            <option key={region.region_id} value={region.region_id}>
              {region.region_name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Category</span>
        <select value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">All Categories</option>
          <option value="Garbage">Garbage</option>
          <option value="Pothole">Pothole</option>
          <option value="Street Light">Streetlight</option>
          <option value="Water Leakage">Water Leakage</option>
          <option value="Drainage">Drainage</option>
          <option value="Pollution">Pollution</option>
        </select>
      </label>
      <label>
        <span>Status</span>
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All Statuses</option>
          <option value="Pending">Pending</option>
          <option value="Assigned">Assigned</option>
          <option value="In Progress">In Progress</option>
          <option value="Resolved">Resolved</option>
        </select>
      </label>
      <label>
        <span>Priority</span>
        <select value={priority} onChange={(event) => setPriority(event.target.value)}>
          <option value="">All Priorities</option>
          <option value="Low">Low</option>
          <option value="Medium">Medium</option>
          <option value="High">High</option>
          <option value="Critical">Critical</option>
        </select>
      </label>
      <label className="community-search">
        <span>Search</span>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search issues, categories, or localities"
        />
      </label>
      <button type="button" className="community-clear" onClick={onClear}>
        Clear Filters
      </button>
      {regionsLoading && <span className="community-filter-loading">Loading regions...</span>}
    </section>
  );
}

export default CommunityFilters;
