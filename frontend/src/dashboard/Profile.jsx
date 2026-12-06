import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import api from "../utils/api";

export default function Profile() {
  const { user, updateUser, login, refreshUser } = useAuth();
  const [form, setForm] = useState({ name: user?.name || "", phone: user?.phone || "" });
  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [profileMsg, setProfileMsg] = useState(null);
  const [pwMsg, setPwMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    if (user) {
      setForm({ name: user.name || "", phone: user.phone || "" });
    }
  }, [user]);

  const initials =
    user?.name
      ?.split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "PK";

  const saveProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    setProfileMsg(null);
    try {
      const { data } = await api.put("/auth/profile", form);
      updateUser(data.user);
      setProfileMsg({ type: "success", text: "Profile updated successfully." });
    } catch (err) {
      setProfileMsg({ type: "error", text: err.response?.data?.message || "Update failed." });
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    if (pwForm.newPassword !== pwForm.confirm) {
      setPwMsg({ type: "error", text: "New passwords do not match." });
      return;
    }
    setSavingPw(true);
    setPwMsg(null);
    try {
      const { data } = await api.put("/auth/change-password", {
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      });
      if (data.token && user) {
        login(data.token, user);
      }
      setPwMsg({
        type: "success",
        text: "Password updated. Other active sessions have been signed out.",
      });
      setPwForm({ currentPassword: "", newPassword: "", confirm: "" });
    } catch (err) {
      setPwMsg({
        type: "error",
        text: err.response?.data?.message || "Failed to change password.",
      });
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <div style={{ maxWidth: 700 }}>
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 24 }}>Profile</h2>

      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-body" style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
          <div
            style={{
              width: 72,
              height: 72,
              background: "var(--zerodha-blue)",
              color: "#fff",
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 26,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {initials}
          </div>
          <div>
            <h3 style={{ fontSize: 20, fontWeight: 700 }}>{user?.name}</h3>
            <p style={{ color: "var(--text-muted)", fontSize: 14 }}>{user?.email}</p>
            <div style={{ display: "flex", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
              <span className={`badge badge-${user?.kycStatus || "pending"}`}>
                {(user?.kycStatus || "pending").toUpperCase()} DEMO VERIFICATION
              </span>
              <span className={`badge badge-${user?.isActive ? "active" : "inactive"}`}>
                {user?.isActive ? "Active" : "Inactive"}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-header">
          <span className="card-title">Edit profile</span>
        </div>
        <div className="card-body">
          {profileMsg && (
            <div className={`alert alert-${profileMsg.type}`} style={{ marginBottom: 16 }}>
              <i className={`fa fa-${profileMsg.type === "success" ? "check-circle" : "exclamation-circle"}`} />
              {profileMsg.text}
            </div>
          )}
          <form onSubmit={saveProfile}>
            <div className="profile-form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="profile-name">Full name</label>
                <input
                  id="profile-name"
                  className="form-control"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  required
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="profile-phone">Phone number</label>
                <input
                  id="profile-phone"
                  className="form-control"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="+91 XXXXXXXXXX"
                />
              </div>
            </div>
            <div className="form-group" style={{ marginTop: 16, marginBottom: 0 }}>
              <label htmlFor="profile-email">Email address</label>
              <input
                id="profile-email"
                className="form-control"
                value={user?.email || ""}
                disabled
                style={{ background: "#f5f5f5", color: "var(--text-muted)" }}
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ marginTop: 20 }} disabled={saving}>
              {saving ? "Saving..." : "Save changes"}
            </button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Change password</span>
        </div>
        <div className="card-body">
          <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 14 }}>
            Password must be 8–128 characters and include at least 1 uppercase letter, 1 lowercase letter, and 1 number.
          </p>
          {pwMsg && (
            <div className={`alert alert-${pwMsg.type}`} style={{ marginBottom: 16 }}>
              <i className={`fa fa-${pwMsg.type === "success" ? "check-circle" : "exclamation-circle"}`} />
              {pwMsg.text}
            </div>
          )}
          <form onSubmit={changePassword}>
            <div className="form-group">
              <label htmlFor="pw-current">Current password</label>
              <input
                id="pw-current"
                type="password"
                className="form-control"
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm((p) => ({ ...p, currentPassword: e.target.value }))}
                required
              />
            </div>
            <div className="profile-form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="pw-new">New password</label>
                <input
                  id="pw-new"
                  type="password"
                  className="form-control"
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm((p) => ({ ...p, newPassword: e.target.value }))}
                  required
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="pw-confirm">Confirm new password</label>
                <input
                  id="pw-confirm"
                  type="password"
                  className="form-control"
                  value={pwForm.confirm}
                  onChange={(e) => setPwForm((p) => ({ ...p, confirm: e.target.value }))}
                  required
                />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" style={{ marginTop: 20 }} disabled={savingPw}>
              {savingPw ? "Updating..." : "Update password"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
