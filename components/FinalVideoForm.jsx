"use client";

import { useState } from "react";
import { Send } from "lucide-react";

export default function FinalVideoForm({ task, onSubmit }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit(task);
    } catch (err) {
      setError(err.message || "Could not send the approved video.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="script-form" onSubmit={send}>
      {error && <p style={{ color: "#dc2626", fontSize: "12px", margin: "4px 0" }} role="alert">{error}</p>}
      <div className="script-actions">
        <button className="button primary" type="submit" disabled={busy}>
          <Send size={15} />
          {busy ? "Sending…" : "Send to Performance Team"}
        </button>
      </div>
    </form>
  );
}
