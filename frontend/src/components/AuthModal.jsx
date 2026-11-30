import React, { useEffect, useState } from "react";
import { X, LogIn, UserPlus } from "lucide-react";
import { api } from "../api";

export default function AuthModal({ initialMode = "login", onClose, onSuccess }) {
  const [mode, setMode] = useState(initialMode);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("customer");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data =
        mode === "login"
          ? await api.login({ username, password })
          : await api.register({
              username,
              password,
              role,
              full_name: fullName,
              email,
            });
      onSuccess(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const quickDemoLogin = async (demoUser, demoPass) => {
    setError("");
    setLoading(true);
    try {
      const data = await api.login({ username: demoUser, password: demoPass });
      onSuccess(data);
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
          <h3>{mode === "login" ? "Sign in to ParcelDesk" : "Create an Account"}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
            <button
              type="button"
              className={`btn ${mode === "login" ? "btn-primary" : "btn-secondary"}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode("login");
                setError("");
              }}
            >
              <LogIn size={16} />
              Sign In
            </button>
            <button
              type="button"
              className={`btn ${mode === "register" ? "btn-primary" : "btn-secondary"}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode("register");
                setError("");
              }}
            >
              <UserPlus size={16} />
              Register
            </button>
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          <form className="form-grid" onSubmit={handleSubmit}>
            {mode === "register" && (
              <>
                <div className="form-row-2">
                  <div className="field">
                    <label>Full Name</label>
                    <input
                      type="text"
                      placeholder="Alex Rivera"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>Account Role</label>
                    <select value={role} onChange={(e) => setRole(e.target.value)}>
                      <option value="customer">Customer (Sender)</option>
                      <option value="courier">Courier (Driver)</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>Email</label>
                  <input
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="field">
              <label>Username</label>
              <input
                type="text"
                required
                placeholder="Enter username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>

            <div className="field">
              <label>Password</label>
              <input
                type="password"
                required
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading
                ? "Please wait..."
                : mode === "login"
                ? "Sign In"
                : "Create Account"}
            </button>
          </form>

          <div className="demo-box">
            <div style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-subtle)" }}>
              INSTANT DEMO ACCOUNTS (1-CLICK LOGIN)
            </div>
            <div className="demo-buttons">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => quickDemoLogin("customer", "customer123")}
              >
                Customer
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => quickDemoLogin("courier", "courier123")}
              >
                Courier
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => quickDemoLogin("admin", "admin123")}
              >
                Admin
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
