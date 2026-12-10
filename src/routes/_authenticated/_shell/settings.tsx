import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { checkMatchEngine } from "@/lib/match.functions";
import { appHead, requireAdminRoute } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/settings")({
  beforeLoad: requireAdminRoute,
  head: () => appHead("Settings", "Check the MatchQA matching engine."),
  component: SettingsAdmin,
});

function SettingsAdmin() {
  const [status, setStatus] = useState("");
  const [statusColor, setStatusColor] = useState("");
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>The matching engine is built into this app and is always connected. Single Match and Excel Bulk Match both use the same engine.</p>
        </div>
      </div>
      <div className="card" style={{ maxWidth: 560 }}>
        <div className="field">
          <label>Matching backend</label>
          <input type="text" value="Built-in matching engine" disabled />
          <div className="field-hint">
            The product matching engine runs on the app's server. It fetches both product pages, extracts
            structured data (name, brand, UPC, model, size, etc.), and compares them against each project's
            matching instructions.
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button
            className="btn btn-primary"
            onClick={async () => {
              setStatus("Checking…");
              setStatusColor("var(--text-dim)");
              try {
                const data = await checkMatchEngine();
                if (data.ok) {
                  setStatus("Connected — matching engine is online and ready.");
                  setStatusColor("var(--good)");
                } else {
                  setStatus("Reached the service, but it didn't respond as expected.");
                  setStatusColor("var(--bad)");
                }
              } catch (e) {
                setStatus("Could not reach the matching service: " + (e instanceof Error ? e.message : "network error"));
                setStatusColor("var(--bad)");
              }
            }}
          >
            Test connection
          </button>
        </div>
        {status && <div style={{ marginTop: "12px", fontSize: "13px", color: statusColor }}>{status}</div>}
      </div>
    </>
  );
}
