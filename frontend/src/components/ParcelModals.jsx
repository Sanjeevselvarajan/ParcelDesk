import React, { useEffect, useState } from "react";
import { X, Zap } from "lucide-react";
import { api } from "../api";
import TrackingView from "./TrackingView";

const ALL_STATUSES = [
  "Pending Pickup",
  "Picked Up",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "Exception",
  "Cancelled",
];

const NEXT_STATUS_SUGGESTIONS = {
  "Pending Pickup": ["Picked Up", "In Transit"],
  "Picked Up": ["In Transit", "Out for Delivery"],
  "In Transit": ["Out for Delivery", "Delivered", "Exception"],
  "Out for Delivery": ["Delivered", "Exception"],
};

function useEscapeClose(onClose) {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
}

export function CreateParcelModal({ onClose, onCreated }) {
  useEscapeClose(onClose);
  const [description, setDescription] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [weightKg, setWeightKg] = useState("1.5");
  const [estimatedDelivery, setEstimatedDelivery] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.createParcel({
        description,
        origin,
        destination,
        recipient_name: recipientName,
        recipient_phone: recipientPhone,
        weight_kg: Number(weightKg) || 1.0,
        estimated_delivery: estimatedDelivery,
        notes,
      });
      onCreated(res.parcel);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Create New Shipment</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          {error && <div className="alert alert-error">{error}</div>}
          <form className="form-grid" onSubmit={handleSubmit}>
            <div className="field">
              <label>Parcel Description *</label>
              <input
                type="text"
                required
                placeholder="e.g., Wireless Monitor & USB-C Dock"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="form-row-2">
              <div className="field">
                <label>Origin City / Hub *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., San Jose, CA"
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Destination City *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Seattle, WA"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                />
              </div>
            </div>

            <div className="form-row-2">
              <div className="field">
                <label>Recipient Name</label>
                <input
                  type="text"
                  placeholder="e.g., Jordan Lee"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Recipient Phone</label>
                <input
                  type="text"
                  placeholder="+1 (555) 019-2834"
                  value={recipientPhone}
                  onChange={(e) => setRecipientPhone(e.target.value)}
                />
              </div>
            </div>

            <div className="form-row-2">
              <div className="field">
                <label>Weight (kg)</label>
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Estimated Delivery Date</label>
                <input
                  type="date"
                  value={estimatedDelivery}
                  onChange={(e) => setEstimatedDelivery(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label>Handling Notes</label>
              <textarea
                rows={2}
                placeholder="Optional pickup instructions or fragile warnings..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? "Creating..." : "Create Shipment"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export function UpdateStatusModal({ parcel, onClose, onUpdated }) {
  useEscapeClose(onClose);
  const suggestions = NEXT_STATUS_SUGGESTIONS[parcel.status] || [];
  const [status, setStatus] = useState(suggestions[0] || parcel.status);
  const [location, setLocation] = useState(parcel.current_location || "");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.updateParcelStatus(parcel.id, {
        status,
        location,
        notes,
      });
      onUpdated(res.parcel);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>
            Update Scan — <span className="mono">{parcel.tracking_number}</span>
          </h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          {error && <div className="alert alert-error">{error}</div>}
          <form className="form-grid" onSubmit={handleSubmit}>
            {suggestions.length > 0 && (
              <div className="field">
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Zap size={13} color="var(--primary)" />
                  Quick Milestone
                </label>
                <div className="filter-pills">
                  {suggestions.map((nextStatus) => (
                    <button
                      key={nextStatus}
                      type="button"
                      className={`filter-pill ${status === nextStatus ? "active" : ""}`}
                      onClick={() => setStatus(nextStatus)}
                    >
                      {nextStatus}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="field">
              <label>New Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                {ALL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Current Location / Hub *</label>
              <input
                type="text"
                required
                placeholder="e.g., Portland Distribution Hub"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Scan Notes</label>
              <textarea
                rows={3}
                placeholder="Describe scan event, vehicle dispatch, or delivery confirmation..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? "Saving..." : "Save Scan Event"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export function ParcelDetailModal({ parcel, onClose }) {
  useEscapeClose(onClose);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Shipment Details & Timeline</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <TrackingView parcel={parcel} />
        </div>
      </div>
    </div>
  );
}
