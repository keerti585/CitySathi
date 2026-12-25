import { useCallback, useEffect, useState } from "react";
import CommunityFilters from "../components/CommunityFilters";
import CommunityComplaintCard from "../components/CommunityComplaintCard";
import {
  getCommunityComplaints,
  getCommunityRegions,
  supportCommunityComplaint,
  withdrawCommunitySupport,
} from "../services/communityService";
import "./CommunityIssues.css";

function CommunityIssues() {
  const [regions, setRegions] = useState([]);
  const [regionsLoading, setRegionsLoading] = useState(true);
  const [regionId, setRegionId] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ items: [], total: 0, total_pages: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [supportingId, setSupportingId] = useState("");

  useEffect(() => {
    getCommunityRegions()
      .then(setRegions)
      .catch((requestError) => setError(requestError.message))
      .finally(() => setRegionsLoading(false));
  }, []);

  const loadComplaints = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const data = await getCommunityComplaints({
        region_id: regionId,
        category,
        status,
        priority,
        search,
        page,
        limit: 12,
      }, signal);
      if (signal.aborted) return;
      setResult(data);
    } catch (requestError) {
      if (requestError.name !== "AbortError" && !signal.aborted) {
        setError(requestError.message || "Unable to load community complaints.");
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [regionId, category, status, priority, search, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => loadComplaints(controller.signal),
      search ? 300 : 0
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadComplaints, search]);

  const clearFilters = () => {
    if (regionId || category || status || priority || search) {
      setLoading(true);
      setError("");
    }
    setPage(1);
    setRegionId("");
    setCategory("");
    setStatus("");
    setPriority("");
    setSearch("");
  };

  const updateFilter = (setter, currentValue) => (value) => {
    if (value === currentValue) return;
    setPage(1);
    setLoading(true);
    setError("");
    setter(value);
  };

  const handleSupport = async (complaint) => {
    setSupportingId(complaint.mongo_id);
    setNotice("");
    setError("");
    try {
      const data = complaint.has_voted
        ? await withdrawCommunitySupport(complaint.mongo_id)
        : await supportCommunityComplaint(complaint.mongo_id);
      setResult((current) => ({
        ...current,
        items: current.items.map((item) =>
          item.mongo_id === complaint.mongo_id
            ? { ...item, support_count: data.support_count, has_voted: data.has_voted }
            : item
        ),
      }));
      setNotice(data.has_voted ? "You now support this issue." : "Your support was removed.");
    } catch (requestError) {
      setError(requestError.message || "Unable to update support.");
    } finally {
      setSupportingId("");
    }
  };

  return (
    <section className="community-page">
      <header className="community-page-header">
        <div>
          <p className="community-eyebrow">CITY COMMUNITY</p>
          <h1>Community Issues</h1>
          <p>Explore civic problems reported across the city and support issues affecting your community.</p>
        </div>
      </header>

      <CommunityFilters
        regions={regions}
        regionsLoading={regionsLoading}
        regionId={regionId}
        setRegionId={updateFilter(setRegionId, regionId)}
        category={category}
        setCategory={updateFilter(setCategory, category)}
        status={status}
        setStatus={updateFilter(setStatus, status)}
        priority={priority}
        setPriority={updateFilter(setPriority, priority)}
        search={search}
        setSearch={updateFilter(setSearch, search)}
        onClear={clearFilters}
      />

      {notice && <p className="community-notice" role="status">{notice}</p>}
      {error && <p className="community-error" role="alert">{error}</p>}
      {loading ? (
        <p className="community-loading" role="status">Loading community complaints...</p>
      ) : result.items.length === 0 ? (
        <div className="community-empty">
          <h2>No community complaints found</h2>
          <p>Try changing the filters or search terms.</p>
        </div>
      ) : (
        <div className="community-grid">
          {result.items.map((complaint) => (
            <CommunityComplaintCard
              key={complaint.mongo_id}
              complaint={complaint}
              supporting={supportingId === complaint.mongo_id}
              onSupport={handleSupport}
            />
          ))}
        </div>
      )}

      {result.total_pages > 1 && (
        <nav className="community-pagination" aria-label="Community complaint pagination">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
            Previous
          </button>
          <span>Page {page} of {result.total_pages}</span>
          <button type="button" disabled={page >= result.total_pages} onClick={() => setPage((value) => value + 1)}>
            Next
          </button>
        </nav>
      )}
    </section>
  );
}

export default CommunityIssues;
