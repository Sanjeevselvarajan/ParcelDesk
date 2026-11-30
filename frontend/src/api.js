const API_BASE = "/api";

function getToken() {
  return localStorage.getItem("parceldesk_token") || "";
}

export function setToken(token) {
  if (token) {
    localStorage.setItem("parceldesk_token", token);
  } else {
    localStorage.removeItem("parceldesk_token");
  }
}

export function isAbortError(err) {
  return err?.name === "AbortError";
}

async function request(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const api = {
  health: (signal) => request("/health", { signal }),
  trackPublic: (code, signal) =>
    request(`/track/${encodeURIComponent(code.trim())}`, { signal }),
  login: (payload) =>
    request("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  register: (payload) =>
    request("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  me: (signal) => request("/auth/me", { signal }),
  getStats: (signal) => request("/stats", { signal }),
  listParcels: ({ status = "", q = "" } = {}, signal) => {
    const params = new URLSearchParams();
    if (status && status !== "All") params.set("status", status);
    if (q.trim()) params.set("q", q.trim());
    const qs = params.toString();
    return request(`/parcels${qs ? `?${qs}` : ""}`, { signal });
  },
  getParcel: (id, signal) => request(`/parcels/${encodeURIComponent(id)}`, { signal }),
  createParcel: (payload) =>
    request("/parcels", { method: "POST", body: JSON.stringify(payload) }),
  updateParcelStatus: (id, payload) =>
    request(`/parcels/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  assignCourier: (id, courierId) =>
    request(`/parcels/${encodeURIComponent(id)}/assign`, {
      method: "PATCH",
      body: JSON.stringify({ courier_id: courierId || null }),
    }),
  deleteParcel: (id) =>
    request(`/parcels/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listCouriers: (signal) => request("/users/couriers", { signal }),
};
