import React from "react";
import {
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  Truck,
  AlertTriangle,
  Copy,
  Check,
  Share2,
} from "lucide-react";

const PROGRESS_STEPS = [
  "Pending Pickup",
  "Picked Up",
  "In Transit",
  "Out for Delivery",
  "Delivered",
];

export function statusBadgeClass(status) {
  switch (status) {
    case "Pending Pickup":
      return "status-badge status-pending";
    case "Picked Up":
      return "status-badge status-picked";
    case "In Transit":
      return "status-badge status-transit";
    case "Out for Delivery":
      return "status-badge status-out";
    case "Delivered":
      return "status-badge status-delivered";
    case "Exception":
      return "status-badge status-exception";
    case "Cancelled":
      return "status-badge status-cancelled";
    default:
      return "status-badge status-transit";
  }
}

export function formatTimestamp(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TrackingView({ parcel }) {
  const [copied, setCopied] = React.useState(false);
  const [linkCopied, setLinkCopied] = React.useState(false);

  if (!parcel) return null;

  const currentIdx = PROGRESS_STEPS.indexOf(parcel.status);
  const isSpecial = parcel.status === "Exception" || parcel.status === "Cancelled";
  const events = [...(parcel.events || [])].reverse();
  const progressPercent =
    parcel.status === "Delivered"
      ? 100
      : Math.max(0, currentIdx) * (100 / (PROGRESS_STEPS.length - 1));

  const handleCopy = () => {
    navigator.clipboard?.writeText(parcel.tracking_number);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleShareLink = () => {
    const shareUrl = `${window.location.origin}/track/${encodeURIComponent(parcel.tracking_number)}`;
    navigator.clipboard?.writeText(shareUrl);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1800);
  };

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: "14px",
          flexWrap: "wrap",
          marginBottom: "14px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span className="mono" style={{ fontSize: "1.25rem", fontWeight: 700 }}>
              {parcel.tracking_number}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleCopy}
              title="Copy tracking number"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleShareLink}
              title="Copy shareable tracking URL"
            >
              {linkCopied ? <Check size={14} /> : <Share2 size={14} />}
              {linkCopied ? "Link Copied" : "Share Link"}
            </button>
            <span className={statusBadgeClass(parcel.status)}>{parcel.status}</span>
          </div>
          <p style={{ margin: "6px 0 0", color: "var(--text-muted)", fontWeight: 500 }}>
            {parcel.description}
          </p>
        </div>

        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: "0.74rem", color: "var(--text-subtle)", fontWeight: 600 }}>
            ESTIMATED DELIVERY
          </div>
          <div style={{ fontSize: "1.05rem", fontWeight: 700 }}>
            {parcel.estimated_delivery || "TBD"}
          </div>
        </div>
      </div>

      {isSpecial ? (
        <div className="alert alert-error" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <AlertTriangle size={18} />
          <span>
            Shipment is currently marked as <strong>{parcel.status}</strong>. Check the activity log below for details.
          </span>
        </div>
      ) : (
        <div className="stepper">
          <div className="stepper-track" aria-hidden="true">
            <div className="stepper-track-fill" style={{ width: `${progressPercent}%` }} />
          </div>
          {PROGRESS_STEPS.map((step, idx) => {
            const isCompleted = currentIdx > idx || parcel.status === "Delivered";
            const isCurrent = currentIdx === idx && parcel.status !== "Delivered";
            return (
              <div
                key={step}
                className={`step-item ${isCompleted ? "completed" : ""} ${isCurrent ? "current" : ""}`}
              >
                <div className="step-dot">
                  {isCompleted ? <CheckCircle2 size={18} /> : idx + 1}
                </div>
                <span className="step-label">{step}</span>
              </div>
            );
          })}
        </div>
      )}

      <div className="info-grid">
        <div>
          <div className="info-cell-label">Origin</div>
          <div className="info-cell-value">{parcel.origin || "—"}</div>
        </div>
        <div>
          <div className="info-cell-label">Destination</div>
          <div className="info-cell-value">{parcel.destination || "—"}</div>
        </div>
        <div>
          <div className="info-cell-label">Current Location</div>
          <div className="info-cell-value" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <MapPin size={15} color="var(--primary)" />
            <span>{parcel.current_location || "—"}</span>
          </div>
        </div>
        <div>
          <div className="info-cell-label">Recipient</div>
          <div className="info-cell-value">{parcel.recipient_name || "—"}</div>
        </div>
        <div>
          <div className="info-cell-label">Courier</div>
          <div className="info-cell-value" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Truck size={15} color="var(--text-muted)" />
            <span>{parcel.courier_name || "Awaiting assignment"}</span>
          </div>
        </div>
        <div>
          <div className="info-cell-label">Weight</div>
          <div className="info-cell-value" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Package size={15} color="var(--text-muted)" />
            <span>{parcel.weight_kg ?? 1} kg</span>
          </div>
        </div>
      </div>

      <div>
        <h4 style={{ margin: "0 0 14px", fontSize: "0.95rem", display: "flex", alignItems: "center", gap: 8 }}>
          <Clock size={16} color="var(--primary)" />
          Shipment Scan History ({events.length})
        </h4>
        {events.length === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>No tracking scans recorded yet.</p>
        ) : (
          <div className="timeline">
            {events.map((ev, idx) => (
              <div key={ev.id} className={`timeline-item ${idx === 0 ? "latest" : ""}`}>
                <div className="timeline-marker" />
                <div className="timeline-card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      flexWrap: "wrap",
                      marginBottom: "4px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className={statusBadgeClass(ev.status)}>{ev.status}</span>
                      <span style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                        {ev.location || "Facility Scan"}
                      </span>
                    </div>
                    <span style={{ fontSize: "0.78rem", color: "var(--text-subtle)" }}>
                      {formatTimestamp(ev.created_at)}
                    </span>
                  </div>
                  {ev.notes && (
                    <p style={{ margin: "4px 0 0", fontSize: "0.86rem", color: "var(--text-muted)" }}>
                      {ev.notes}
                    </p>
                  )}
                  {ev.updated_by && (
                    <div style={{ marginTop: 4, fontSize: "0.76rem", color: "var(--text-subtle)" }}>
                      Updated by: {ev.updated_by}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
