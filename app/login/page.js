"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const [mode, setMode] = useState("signin"); // "signin" | "signup"
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [phone, setPhone] = useState("");
  const [teamRole, setTeamRole] = useState("content");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  // Errors from expired or invalid invite / reset links (see app/auth/confirm).
  useEffect(() => {
    const linkError = new URLSearchParams(window.location.search).get("error");
    if (linkError) setMessage(linkError);
  }, []);
  const router = useRouter();

  async function handleLogin(e) {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Login failed");
      }

      router.push("/");
      router.refresh();
    } catch (err) {
      setMessage(err.message || "Could not sign in");
      setLoading(false);
    }
  }

  async function handleSignUp(e) {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    if (!/^[^@\s]+@plixlife\.com$/i.test(email.trim())) {
      setMessage("Only @plixlife.com email addresses can register.");
      setLoading(false);
      return;
    }

    const isVideoManager = teamRole === "video_manager";
    const team = isVideoManager ? "edit" : teamRole;

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          email,
          password,
          phone,
          team,
          isTeamLead: isVideoManager,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sign up failed");
      }

      router.push("/");
      router.refresh();
    } catch (err) {
      setMessage(err.message || "Could not create account");
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-content">
        <div className="login-content-inner">
          <div className="brand-logo-large login-logo">
            <img src="/plix-ops-logo.png" alt="Plix Ops" />
          </div>

          <div className="login-intro">
            <span className="login-eyebrow">Your creative workspace</span>
            <h1>{mode === "signin" ? <>Welcome back<span> to Plix Ops.</span></> : <>Make great work<span> together.</span></>}</h1>
            <p>{mode === "signin" ? "Sign in to keep your team, tasks, and ideas moving." : "Create your account and join the team workspace."}</p>
          </div>

          <form className="login-card" onSubmit={mode === "signin" ? handleLogin : handleSignUp}>
        <div className="queue-tabs login-tabs">
          <button
            type="button"
            className={mode === "signin" ? "active" : ""}
            onClick={() => { setMode("signin"); setMessage(""); }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={mode === "signup" ? "active" : ""}
            onClick={() => { setMode("signup"); setMessage(""); }}
          >
            Create Account
          </button>
        </div>

        {mode === "signup" && (
          <label>
            <span>Full name</span>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full name"
            />
          </label>
        )}

        <label>
          <span>Email</span>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={mode === "signup" ? "you@plixlife.com" : "you@plix.com"}
          />
        </label>

        <label>
          <span>Password</span>
          <div className="login-password-field">
            <input
              type={showPassword ? "text" : "password"}
              required
              minLength={mode === "signup" ? 8 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="login-password-input"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="login-password-toggle"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </label>

        {mode === "signup" && (
          <>
            <label>
              <span>Team Role</span>
              <select
                value={teamRole}
                onChange={(e) => setTeamRole(e.target.value)}
              >
                <option value="brand">Brand Team</option>
                <option value="content">Content Team</option>
                <option value="edit">Video Editor</option>
                <option value="video_manager">Editing Manager</option>
                <option value="performance">Performance Team</option>
              </select>
            </label>

            <label>
              <span>Phone</span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 ..."
              />
            </label>
          </>
        )}

        <button type="submit" className="button primary" disabled={loading}>
          {loading
            ? (mode === "signin" ? "Signing in…" : "Creating account…")
            : (mode === "signin" ? "Sign In" : "Create Account")}
        </button>

        {message && <p className="login-message" role="alert">{message}</p>}
          </form>
        </div>
      </section>
      <aside className="login-art" aria-label="Plix Ops creative team collaborating">
        <div className="login-art-caption">
          <span className="login-art-rule" />
          <p>One team. Every idea in motion.</p>
        </div>
      </aside>
    </main>
  );
}
