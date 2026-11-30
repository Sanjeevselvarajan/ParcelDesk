import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  Package,
  Search,
  Truck,
  CheckCircle2,
  Clock,
  Plus,
  LogOut,
  LogIn,
  ShieldCheck,
  Navigation,
  Trash2,
  Eye,
  Edit3,
  LayoutDashboard,
  Sun,
  Moon,
  RefreshCw,
  X,
  AlertCircle,
} from "lucide-react";
import { api, setToken, isAbortError } from "./api";
import TrackingView, { statusBadgeClass } from "./components/TrackingView";
import AuthModal from "./components/AuthModal";
import {
  CreateParcelModal,
  ParcelDetailModal,
  UpdateStatusModal,
} from "./components/ParcelModals";

const SAMPLE_TRACKING_CODES = ["PT-849201", "PT-512094", "PT-330715", "PT-907442"];
const STATUS_FILTERS = [
  "All",
  "Pending Pickup",
  "Picked Up",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "Exception",
  "Cancelled",
];

function getInitialTheme() {
  try {
    const saved = localStorage.getItem("parceldesk_theme");
    if (saved === "dark" || saved === "light") return saved;
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
  } catch {
    // ignore storage access issues
  }
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function getInitialTrackingCode() {
  try {
    const pathMatch = window.location.pathname.match(/^\/track\/([^/]+)\/?$/i);
    if (pathMatch?.[1]) return decodeURIComponent(pathMatch[1]);
    const param = new URLSearchParams(window.location.search).get("track");
    if (param?.trim()) return param.trim();
  } catch {
    // ignore URL parse issues
  }
  return "PT-849201";
}

export default function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState("track"); // 'track' | 'dashboard'
  const [showAuthModal, setShowAuthModal] = useState(false);

  // Public tracking state
  const [trackingQuery, setTrackingQuery] = useState(getInitialTrackingCode);
  const [trackedParcel, setTrackedParcel] = useState(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState("");

  // Dashboard state
  const [parcels, setParcels] = useState([]);
  const [stats, setStats] = useState(null);
  const [couriers, setCouriers] = useState([]);
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [hasLoadedDashboard, setHasLoadedDashboard] = useState(false);
  const [liveSync, setLiveSync] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  // Toast notifications
  const [toasts, setToasts] = useState([]);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [detailParcel, setDetailParcel] = useState(null);
  const [editingParcel, setEditingParcel] = useState(null);

  const trackAbortRef = useRef(null);
  const dashAbortRef = useRef(null);
  const searchInputRef = useRef(null);
  const couriersLoadedRef = useRef(false);

  const pushToast = useCallback((message, type = "success") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  // Apply & persist theme
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("parceldesk_theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Debounce search text cleanly (instant when cleared)
  useEffect(() => {
    if (!searchText.trim()) {
      setDebouncedSearch("");
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchText]);

  // '/' keyboard shortcut to focus dashboard search
  useEffect(() => {
    const onKeyDown = (e) => {
      if (
        e.key === "/" &&
        activeTab === "dashboard" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab]);

  const handleTrackSearch = useCallback(async (codeToSearch, { silent = false } = {}) => {
    const code = (codeToSearch ?? "").trim();
    if (!code) return;

    trackAbortRef.current?.abort();
    const controller = new AbortController();
    trackAbortRef.current = controller;

    if (!silent) {
      setTrackingLoading(true);
      setTrackingError("");
    }
    try {
      const res = await api.trackPublic(code, controller.signal);
      setTrackedParcel(res.parcel);
      setTrackingError("");
      if (!silent && res.parcel?.tracking_number) {
        const nextPath = `/track/${encodeURIComponent(res.parcel.tracking_number)}`;
        if (window.location.pathname !== nextPath) {
          window.history.replaceState(null, "", nextPath);
        }
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (!silent) {
        setTrackedParcel(null);
        setTrackingError(err.message);
      }
    } finally {
      if (trackAbortRef.current === controller) {
        setTrackingLoading(false);
      }
    }
  }, []);

  const handleLogout = useCallback(() => {
    setToken("");
    setUser(null);
    setParcels([]);
    setStats(null);
    setCouriers([]);
    couriersLoadedRef.current = false;
    setHasLoadedDashboard(false);
    setActiveTab("track");
  }, []);

  const loadDashboardData = useCallback(
    async (currentUser, { silent = false } = {}) => {
      if (!currentUser) return;

      dashAbortRef.current?.abort();
      const controller = new AbortController();
      dashAbortRef.current = controller;

      if (!silent) setDashboardLoading(true);
      try {
        const requests = [
          api.listParcels({ status: statusFilter, q: debouncedSearch }, controller.signal),
          api.getStats(controller.signal),
        ];
        if (currentUser.role === "admin" && !couriersLoadedRef.current) {
          requests.push(api.listCouriers(controller.signal));
        }

        const [parcelRes, statsRes, courierRes] = await Promise.all(requests);
        setParcels(parcelRes.parcels || []);
        setStats(statsRes);
        if (courierRes) {
          setCouriers(courierRes.couriers || []);
          couriersLoadedRef.current = true;
        }
        setHasLoadedDashboard(true);
        setLastSyncedAt(new Date());
      } catch (err) {
        if (isAbortError(err)) return;
        if (err.status === 401) {
          handleLogout();
          pushToast("Session expired. Please sign in again.", "error");
          return;
        }
        if (!silent) {
          pushToast(err.message || "Failed to load dashboard data.", "error");
        }
      } finally {
        if (dashAbortRef.current === controller) {
          setDashboardLoading(false);
        }
      }
    },
    [statusFilter, debouncedSearch, handleLogout, pushToast]
  );

  // Restore session + load initial parcel (deep-linked or default sample)
  useEffect(() => {
    const initialCode = getInitialTrackingCode();
    const hasExplicitDeepLink =
      /^\/track\/[^/]+/i.test(window.location.pathname) ||
      new URLSearchParams(window.location.search).has("track");
    handleTrackSearch(initialCode, { silent: !hasExplicitDeepLink });
    const token = localStorage.getItem("parceldesk_token");
    if (token) {
      api
        .me()
        .then((res) => {
          setUser(res.user);
          if (!hasExplicitDeepLink) {
            setActiveTab("dashboard");
          }
        })
        .catch(() => {
          setToken("");
        });
    }
    return () => {
      trackAbortRef.current?.abort();
      dashAbortRef.current?.abort();
    };
  }, [handleTrackSearch]);

  useEffect(() => {
    if (user && activeTab === "dashboard") {
      loadDashboardData(user);
    }
  }, [user, activeTab, loadDashboardData]);

  // Reactive background auto-refresh when liveSync is enabled and tab is visible
  useEffect(() => {
    if (!liveSync) return undefined;
    const interval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (activeTab === "dashboard" && user) {
        loadDashboardData(user, { silent: true });
      } else if (activeTab === "track" && trackedParcel?.tracking_number) {
        handleTrackSearch(trackedParcel.tracking_number, { silent: true });
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [liveSync, activeTab, user, trackedParcel?.tracking_number, loadDashboardData, handleTrackSearch]);

  const handleAuthSuccess = (data) => {
    setToken(data.token);
    setUser(data.user);
    setShowAuthModal(false);
    setActiveTab("dashboard");
    pushToast(`Welcome back, ${data.user.full_name || data.user.username}!`);
  };

  const handleOpenDetail = async (parcelId) => {
    try {
      const res = await api.getParcel(parcelId);
      setDetailParcel(res.parcel);
    } catch (err) {
      pushToast(err.message, "error");
    }
  };

  const handleAssignCourier = async (parcelId, courierId) => {
    const prevParcels = parcels;
    const selectedCourier = couriers.find((c) => c.id === courierId);
    // Optimistic update for instant UI feedback
    setParcels((curr) =>
      curr.map((p) =>
        p.id === parcelId
          ? {
              ...p,
              courier_id: courierId || null,
              courier_name: selectedCourier
                ? selectedCourier.full_name || selectedCourier.username
                : null,
            }
          : p
      )
    );

    try {
      const res = await api.assignCourier(parcelId, courierId);
      if (res.parcel) {
        setParcels((curr) =>
          curr.map((p) => (p.id === parcelId ? { ...p, ...res.parcel } : p))
        );
        if (trackedParcel?.id === parcelId) {
          setTrackedParcel(res.parcel);
        }
      }
      pushToast("Courier assignment updated.");
    } catch (err) {
      setParcels(prevParcels);
      pushToast(err.message, "error");
    }
  };

  const handleDeleteParcel = async (parcel) => {
    if (!window.confirm(`Delete shipment ${parcel.tracking_number}?`)) return;
    const prevParcels = parcels;
    setParcels((curr) => curr.filter((p) => p.id !== parcel.id));
    try {
      await api.deleteParcel(parcel.id);
      pushToast(`Shipment ${parcel.tracking_number} deleted.`);
      loadDashboardData(user, { silent: true });
      if (trackedParcel?.id === parcel.id) {
        setTrackedParcel(null);
      }
    } catch (err) {
      setParcels(prevParcels);
      pushToast(err.message, "error");
    }
  };

  const toggleStatusFilter = (target) => {
    setStatusFilter((prev) => (prev === target ? "All" : target));
  };

  return (
    <div>
      <header className="navbar">
        <div className="container navbar-inner">
          <button
            type="button"
            className="brand"
            onClick={() => setActiveTab("track")}
          >
            <span className="brand-badge">
              <Package size={20} color="#fff" />
            </span>
            <span>ParcelDesk</span>
          </button>

          <nav className="nav-actions">
            <button
              type="button"
              className={`nav-tab ${activeTab === "track" ? "active" : ""}`}
              onClick={() => setActiveTab("track")}
            >
              <Navigation size={16} />
              Track Parcel
            </button>

            {user && (
              <button
                type="button"
                className={`nav-tab ${activeTab === "dashboard" ? "active" : ""}`}
                onClick={() => setActiveTab("dashboard")}
              >
                <LayoutDashboard size={16} />
                Operations Console
              </button>
            )}

            <button
              type="button"
              className="theme-toggle-btn"
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            {user ? (
              <>
                <div className="user-pill">
                  <span>{user.full_name || user.username}</span>
                  <span className="role-chip">{user.role}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost-light btn-sm"
                  onClick={() => {
                    handleLogout();
                    pushToast("Signed out.");
                  }}
                >
                  <LogOut size={15} />
                  Sign Out
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAuthModal(true)}
              >
                <LogIn size={15} />
                Sign In / Demo
              </button>
            )}
          </nav>
        </div>
      </header>

      {activeTab === "track" && (
        <>
          <section className="hero">
            <div className="container hero-grid">
              <div>
                <div className="hero-eyebrow">
                  <ShieldCheck size={15} />
                  Real-time Dispatch & Milestone Visibility
                </div>
                <h1>Track every parcel from pickup scan to doorstep.</h1>
                <p>
                  Enter any tracking number to inspect live routing progress, current hub
                  location, and full courier scan history—no account required.
                </p>

                <form
                  className="track-search-bar"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleTrackSearch(trackingQuery);
                  }}
                >
                  <input
                    type="text"
                    placeholder="Enter tracking number (e.g. PT-849201)"
                    value={trackingQuery}
                    onChange={(e) => setTrackingQuery(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={trackingLoading}
                  >
                    <Search size={17} />
                    {trackingLoading ? "Searching..." : "Track"}
                  </button>
                </form>

                <div className="sample-codes">
                  <span>Try sample:</span>
                  {SAMPLE_TRACKING_CODES.map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`sample-pill mono ${
                        trackedParcel?.tracking_number === code ? "active" : ""
                      }`}
                      onClick={() => {
                        setTrackingQuery(code);
                        handleTrackSearch(code);
                      }}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hero-card">
                <div className="hero-metric">
                  <div className="hero-metric-icon">
                    <Truck size={20} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                      Role-Based Logistics Portal
                    </div>
                    <div style={{ fontSize: "0.82rem", color: "#cbd5e1" }}>
                      Customers book shipments, couriers scan hubs, admins dispatch fleets.
                    </div>
                  </div>
                </div>
                <div className="hero-metric">
                  <div className="hero-metric-icon">
                    <Clock size={20} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                      Reactive Live Tracking
                    </div>
                    <div style={{ fontSize: "0.82rem", color: "#cbd5e1" }}>
                      Instant scan updates, progress milestones, and timestamped operator logs.
                    </div>
                  </div>
                </div>
                {!user && (
                  <button
                    type="button"
                    className="btn btn-ghost-light"
                    onClick={() => setShowAuthModal(true)}
                  >
                    Open Customer / Courier / Admin Console
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className="main-section">
            <div className="container">
              {trackingError && (
                <div className="alert alert-error">{trackingError}</div>
              )}

              {trackedParcel ? (
                <div className={`card card-pad ${trackingLoading ? "is-refreshing" : ""}`}>
                  <TrackingView parcel={trackedParcel} />
                </div>
              ) : (
                !trackingLoading && (
                  <div className="card card-pad empty-state">
                    <Package size={40} style={{ opacity: 0.4, marginBottom: 10 }} />
                    <h3 style={{ margin: "0 0 6px" }}>Enter a tracking code above</h3>
                    <p style={{ margin: 0 }}>
                      Click one of the sample codes or sign in to create a new shipment.
                    </p>
                  </div>
                )
              )}
            </div>
          </section>
        </>
      )}

      {activeTab === "dashboard" && user && (
        <section className="main-section">
          <div className="container">
            <div className="dashboard-header">
              <div>
                <h2 style={{ margin: "0 0 4px", fontSize: "1.55rem" }}>
                  {user.role === "admin"
                    ? "Fleet & Dispatch Control"
                    : user.role === "courier"
                    ? "Courier Delivery Queue"
                    : "My Shipments"}
                </h2>
                <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
                  Signed in as <strong>{user.full_name || user.username}</strong> ({user.role})
                  {lastSyncedAt && (
                    <span style={{ color: "var(--text-subtle)", marginLeft: 8 }}>
                      • Synced {lastSyncedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                  )}
                </p>
              </div>

              <div className="dashboard-actions">
                <button
                  type="button"
                  className={`live-pill ${liveSync ? "active" : ""}`}
                  onClick={() => setLiveSync((v) => !v)}
                  title="Toggle 15s automatic live refresh"
                >
                  <span className="pulse-dot" />
                  {liveSync ? "Live Sync On" : "Live Sync Paused"}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => loadDashboardData(user)}
                  disabled={dashboardLoading}
                  title="Refresh shipments now"
                >
                  <RefreshCw size={15} className={dashboardLoading ? "spin" : ""} />
                  Refresh
                </button>

                {(user.role === "customer" || user.role === "admin") && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setShowCreateModal(true)}
                  >
                    <Plus size={17} />
                    New Shipment
                  </button>
                )}
              </div>
            </div>

            {stats && (
              <div className="stats-grid">
                <button
                  type="button"
                  className={`stat-card interactive ${statusFilter === "All" ? "active" : ""}`}
                  onClick={() => setStatusFilter("All")}
                >
                  <div>
                    <div className="stat-value">{stats.total}</div>
                    <div className="stat-label">Total Parcels</div>
                  </div>
                  <div className="stat-icon" style={{ background: "var(--primary-soft)", color: "var(--primary)" }}>
                    <Package size={22} />
                  </div>
                </button>
                <button
                  type="button"
                  className={`stat-card interactive ${statusFilter === "Pending Pickup" ? "active" : ""}`}
                  onClick={() => toggleStatusFilter("Pending Pickup")}
                >
                  <div>
                    <div className="stat-value">{stats.pending_pickup}</div>
                    <div className="stat-label">Pending Pickup</div>
                  </div>
                  <div className="stat-icon" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}>
                    <Clock size={22} />
                  </div>
                </button>
                <button
                  type="button"
                  className={`stat-card interactive ${statusFilter === "In Transit" ? "active" : ""}`}
                  onClick={() => toggleStatusFilter("In Transit")}
                >
                  <div>
                    <div className="stat-value">
                      {stats.in_transit + stats.out_for_delivery}
                    </div>
                    <div className="stat-label">Active in Transit</div>
                  </div>
                  <div className="stat-icon" style={{ background: "var(--info-soft)", color: "var(--info-text)" }}>
                    <Truck size={22} />
                  </div>
                </button>
                <button
                  type="button"
                  className={`stat-card interactive ${statusFilter === "Delivered" ? "active" : ""}`}
                  onClick={() => toggleStatusFilter("Delivered")}
                >
                  <div>
                    <div className="stat-value">{stats.delivered}</div>
                    <div className="stat-label">Delivered</div>
                  </div>
                  <div className="stat-icon" style={{ background: "var(--success-soft)", color: "var(--success)" }}>
                    <CheckCircle2 size={22} />
                  </div>
                </button>
              </div>
            )}

            <div className={`card card-pad ${dashboardLoading && hasLoadedDashboard ? "is-refreshing" : ""}`}>
              <div className="toolbar">
                <div className="search-input-wrap">
                  <Search size={16} className="search-icon" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Search tracking #, description, city... (press /)"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                  />
                  {searchText && (
                    <button
                      type="button"
                      className="search-clear-btn"
                      onClick={() => setSearchText("")}
                      aria-label="Clear search"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="filter-pills">
                  {STATUS_FILTERS.map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`filter-pill ${statusFilter === st ? "active" : ""}`}
                      onClick={() => setStatusFilter(st)}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {!hasLoadedDashboard && dashboardLoading ? (
                <div className="empty-state">Loading shipments...</div>
              ) : parcels.length === 0 ? (
                <div className="empty-state">
                  <Package size={36} style={{ opacity: 0.4, marginBottom: 8 }} />
                  <h4 style={{ margin: "0 0 6px" }}>No parcels match this filter</h4>
                  <p style={{ margin: "0 0 14px", fontSize: "0.9rem" }}>
                    Try clearing the search bar or resetting the status filter.
                  </p>
                  {(searchText || statusFilter !== "All") && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSearchText("");
                        setStatusFilter("All");
                      }}
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="parcel-table">
                    <thead>
                      <tr>
                        <th>Tracking #</th>
                        <th>Description & Recipient</th>
                        <th>Route</th>
                        <th>Status</th>
                        <th>Current Location</th>
                        {user.role === "admin" && <th>Courier</th>}
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parcels.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <button
                              type="button"
                              className="mono"
                              onClick={() => handleOpenDetail(p.id)}
                              style={{
                                background: "none",
                                border: "none",
                                color: "var(--primary)",
                                fontWeight: 700,
                                cursor: "pointer",
                                padding: 0,
                              }}
                            >
                              {p.tracking_number}
                            </button>
                            <div style={{ fontSize: "0.75rem", color: "var(--text-subtle)" }}>
                              ETA: {p.estimated_delivery || "TBD"}
                            </div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{p.description}</div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-subtle)" }}>
                              {p.recipient_name ? `To: ${p.recipient_name}` : `Sender: ${p.sender_name}`} •{" "}
                              {p.weight_kg} kg
                            </div>
                          </td>
                          <td>
                            <div style={{ fontSize: "0.85rem", fontWeight: 500 }}>
                              {p.origin || "—"} → {p.destination || "—"}
                            </div>
                          </td>
                          <td>
                            <span className={statusBadgeClass(p.status)}>{p.status}</span>
                          </td>
                          <td style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                            {p.current_location || "—"}
                          </td>
                          {user.role === "admin" && (
                            <td>
                              <select
                                className="courier-select"
                                value={p.courier_id || ""}
                                onChange={(e) => handleAssignCourier(p.id, e.target.value)}
                              >
                                <option value="">Unassigned</option>
                                {couriers.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.full_name || c.username}
                                  </option>
                                ))}
                              </select>
                            </td>
                          )}
                          <td>
                            <div className="row-actions">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => handleOpenDetail(p.id)}
                                title="View timeline"
                              >
                                <Eye size={14} />
                                Timeline
                              </button>
                              {(user.role === "courier" || user.role === "admin") && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => setEditingParcel(p)}
                                  title="Update status & location"
                                >
                                  <Edit3 size={14} />
                                  Scan
                                </button>
                              )}
                              {(user.role === "admin" ||
                                (user.role === "customer" &&
                                  (p.status === "Pending Pickup" || p.status === "Cancelled"))) && (
                                <button
                                  type="button"
                                  className="btn btn-danger-soft btn-sm"
                                  onClick={() => handleDeleteParcel(p)}
                                  title="Delete shipment"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.type}`}>
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                {t.type === "error" ? (
                  <AlertCircle size={17} color="var(--danger)" />
                ) : (
                  <CheckCircle2 size={17} color="var(--success)" />
                )}
                <span>{t.message}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26, border: "none" }}
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                aria-label="Dismiss notification"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onSuccess={handleAuthSuccess}
        />
      )}

      {showCreateModal && (
        <CreateParcelModal
          onClose={() => setShowCreateModal(false)}
          onCreated={(newParcel) => {
            setShowCreateModal(false);
            if (statusFilter === "All" || statusFilter === newParcel.status) {
              setParcels((curr) => [newParcel, ...curr]);
            }
            pushToast(`Shipment ${newParcel.tracking_number} created and ready for pickup.`);
            loadDashboardData(user, { silent: true });
          }}
        />
      )}

      {editingParcel && (
        <UpdateStatusModal
          parcel={editingParcel}
          onClose={() => setEditingParcel(null)}
          onUpdated={(updated) => {
            setEditingParcel(null);
            setParcels((curr) =>
              curr
                .map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
                .filter((p) => statusFilter === "All" || p.status === statusFilter)
            );
            pushToast(`${updated.tracking_number} updated to "${updated.status}".`);
            loadDashboardData(user, { silent: true });
            if (trackedParcel?.id === updated.id) {
              setTrackedParcel(updated);
            }
          }}
        />
      )}

      {detailParcel && (
        <ParcelDetailModal
          parcel={detailParcel}
          onClose={() => setDetailParcel(null)}
        />
      )}
    </div>
  );
}
