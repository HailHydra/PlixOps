"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, KeyRound, User } from "lucide-react";

function greetingForNow() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default function ProfileClient({ user }) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not reset password.");
      }
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Your password has been updated. Use the new password on your next sign-in.");
    } catch (err) {
      setError(err.message || "Could not reset password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "24px", background: "radial-gradient(circle at top left, #e5eee9, transparent 42%), #f4f5f3" }}>
      <div className="login-card" style={{ width: "min(480px, 100%)", gap: "20px", margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
          <Link href="/" className="button" style={{ textDecoration: "none" }}>
            <ArrowLeft size={15} /> Back to Dashboard
          </Link>
          <span className="status" style={{ background: "#eef5f0", color: "#1f5135", padding: "4px 10px", borderRadius: "4px", fontSize: "11px", fontWeight: 700 }}>
            {user?.teamName || user?.role || "Team Member"}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "14px", padding: "14px", background: "#f8faf8", border: "1px solid #e7ebe8", borderRadius: "8px" }}>
          <span className={`avatar ${user?.tone || "slate"}`} style={{ width: "48px", height: "48px", fontSize: "16px", flexShrink: 0 }}>
            {user?.initials || <User size={20} />}
          </span>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: "0 0 4px", fontSize: "22px", lineHeight: 1.25 }}>
              {greetingForNow()}, {user?.name || "Team Member"}
            </h1>
            <p style={{ margin: 0, fontSize: "13px", color: "#64748b", overflow: "hidden", textOverflow: "ellipsis" }}>
              {user?.email}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "14px", borderTop: "1px solid #edf0ed", paddingTop: "16px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 700, fontSize: "14px", color: "#151716" }}>
            <KeyRound size={16} />
            <span>Reset Password</span>
          </div>

          <label>
            <span>New Password</span>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              autoComplete="new-password"
            />
          </label>

          <label>
            <span>Confirm New Password</span>
            <input
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              autoComplete="new-password"
            />
          </label>

          {error && (
            <p style={{ color: "#b91c1c", background: "#fef2f2", padding: "10px 12px", borderRadius: "8px", fontSize: "13px" }} role="alert">
              {error}
            </p>
          )}
          {success && (
            <p className="login-message" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Check size={15} /> {success}
            </p>
          )}

          <button className="button primary" type="submit" disabled={submitting} style={{ marginTop: "4px" }}>
            {submitting ? "Updating..." : "Update Password"}
          </button>
        </form>
      </div>
    </div>
  );
}
