// Domain Hunter panel (thread right-side panel): manage several parallel hunts, each with its own
// prompt and TLD rules — add, start/stop and clear them individually, and watch free domains land.
import * as React from "react";
import { definePluginApp, useRpc, useRealtime } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import "./app.css";

type Status = "free" | "taken" | "unknown";
type Hit = { name: string; tlds: Record<string, Status>; at: number; score: number; shortlisted: boolean };
type ShortlistItem = { name: string; huntId: string | null; tlds: Record<string, Status>; score: number; note: string | null; addedAt: number };
type Hunt = {
  id: string;
  label: string;
  prompt: string;
  requiredTlds: string[];
  bonusTlds: string[];
  running: boolean;
  createdAt: number;
  found: number;
  checked: number;
  hits: Hit[];
};
type State = { hunts: Hunt[]; shortlist: ShortlistItem[]; targetPath: string | null };
const freeTlds = (tlds: Record<string, Status>) =>
  Object.entries(tlds).filter(([, v]) => v === "free").map(([k]) => "." + k).join(" ") || "—";
type Draft = { label: string; prompt: string; required: string; bonus: string };

const CELL: Record<Status, string> = { free: "✅", taken: "❌", unknown: "—" };
const splitTlds = (s: string) =>
  s.split(/[,\s]+/).map((t) => t.trim().toLowerCase().replace(/^\./, "")).filter(Boolean);
const EMPTY_DRAFT: Draft = { label: "", prompt: "", required: "sk, cz", bonus: "com, ai" };

function Editor({
  draft,
  onSave,
  onCancel,
}: {
  draft: Draft;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}) {
  const [d, setD] = React.useState(draft);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const valid = d.label.trim() && d.prompt.trim() && splitTlds(d.required).length > 0;
  return (
    <div className="dh-editor">
      <input className="dh-input" placeholder="Hunt name (e.g. Male names)" value={d.label} onChange={(e) => set({ label: e.target.value })} />
      <textarea className="dh-input" rows={3} placeholder="What to generate, e.g. single-word male first names" value={d.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      <label className="dh-field"><span>Required TLDs (all must be free)</span>
        <input className="dh-input" value={d.required} onChange={(e) => set({ required: e.target.value })} placeholder="sk, cz" />
      </label>
      <label className="dh-field"><span>Bonus TLDs (checked, not required)</span>
        <input className="dh-input" value={d.bonus} onChange={(e) => set({ bonus: e.target.value })} placeholder="com, ai" />
      </label>
      <div className="dh-srow">
        <button type="button" className="dh-btn dh-primary" disabled={!valid} onClick={() => onSave(d)}>Save</button>
        <button type="button" className="dh-btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function HuntCard({ hunt, onChange }: { hunt: Hunt; onChange: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [editing, setEditing] = React.useState(false);
  const cols = [...hunt.requiredTlds, ...hunt.bonusTlds];
  const call = (p: Promise<unknown>) => p.then(onChange, () => {});

  if (editing)
    return (
      <div className="dh-card">
        <Editor
          draft={{ label: hunt.label, prompt: hunt.prompt, required: hunt.requiredTlds.join(", "), bonus: hunt.bonusTlds.join(", ") }}
          onSave={(d) =>
            call(
              rpc.call("updateHunt", { id: hunt.id, label: d.label.trim(), prompt: d.prompt.trim(), requiredTlds: splitTlds(d.required), bonusTlds: splitTlds(d.bonus) }),
            ).then(() => setEditing(false))
          }
          onCancel={() => setEditing(false)}
        />
      </div>
    );

  return (
    <div className="dh-card">
      <div className="dh-srow">
        <span className="dh-dot" data-on={hunt.running} />
        <span className="dh-cardname">{hunt.label}</span>
        <span className="dh-stat"><b>{hunt.found}</b> / {hunt.checked}</span>
      </div>
      <div className="dh-prompt">{hunt.prompt}</div>
      <div className="dh-rules">
        Required {hunt.requiredTlds.map((t) => "." + t).join(" ")} · Bonus {hunt.bonusTlds.map((t) => "." + t).join(" ") || "none"}
      </div>
      <div className="dh-actions">
        <button type="button" className="dh-btn dh-primary" onClick={() => call(rpc.call("setRunning", { id: hunt.id, running: !hunt.running }))}>
          {hunt.running ? "Stop" : "Start"}
        </button>
        <button type="button" className="dh-btn" onClick={() => setEditing(true)}>Edit</button>
        <button type="button" className="dh-btn" onClick={() => { if (confirm(`Clear results for “${hunt.label}”?`)) call(rpc.call("clearHunt", { id: hunt.id })); }}>Clear</button>
        <button type="button" className="dh-btn" onClick={() => { if (confirm(`Delete hunt “${hunt.label}”?`)) call(rpc.call("deleteHunt", { id: hunt.id })); }}>Delete</button>
      </div>
      {hunt.hits.length > 0 && (
        <div className="dh-tablewrap">
          <table className="dh-table">
            <thead><tr><th></th><th>Name</th><th>Score</th>{cols.map((t) => <th key={t}>.{t}</th>)}</tr></thead>
            <tbody>
              {hunt.hits.map((h) => (
                <tr key={h.name} className="dh-hitrow" data-star={h.shortlisted || undefined}>
                  <td className="dh-cell">
                    <button type="button" className="dh-star" data-on={h.shortlisted}
                      title={h.shortlisted ? "Remove from shortlist" : "Add to shortlist"}
                      onClick={() => call(rpc.call("setShortlist", { name: h.name, huntId: hunt.id, on: !h.shortlisted }))}>
                      {h.shortlisted ? "★" : "☆"}
                    </button>
                  </td>
                  <td className="dh-name">{h.name}</td>
                  <td className="dh-cell dh-score">{h.score}</td>
                  {cols.map((t) => <td key={t} className="dh-cell">{CELL[h.tlds[t] ?? "unknown"]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Panel() {
  const rpc = useRpc<typeof rpcContract>();
  const [state, setState] = React.useState<State | null>(null);
  const [adding, setAdding] = React.useState(false);

  const refresh = React.useCallback(() => {
    rpc.call("state", null).then(setState, () => {});
  }, [rpc]);
  React.useEffect(refresh, [refresh]);
  useRealtime("update", refresh);

  if (!state) return <div className="dh-panel">Loading…</div>;
  const runningCount = state.hunts.filter((h) => h.running).length;

  return (
    <div className="dh-panel">
      <div className="dh-head">
        <span className="dh-title">Domain hunts</span>
        <span className="dh-stat">{runningCount} running</span>
        <button type="button" className="dh-btn" onClick={() => setAdding((v) => !v)}>{adding ? "Close" : "+ Add hunt"}</button>
      </div>
      <div className="dh-note">
        {runningCount > 0
          ? "Running — tell the agent to keep calling domain_hunt for each running hunt."
          : "Start a hunt, then tell the agent to hunt. The agent proposes names; the plugin checks them."}
      </div>

      {adding && (
        <div className="dh-card">
          <Editor
            draft={EMPTY_DRAFT}
            onSave={(d) =>
              rpc.call("createHunt", { label: d.label.trim(), prompt: d.prompt.trim(), requiredTlds: splitTlds(d.required), bonusTlds: splitTlds(d.bonus) }).then(() => { setAdding(false); refresh(); }, () => {})
            }
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {state.shortlist.length > 0 && (
        <div className="dh-card">
          <div className="dh-srow"><span className="dh-cardname">⭐ Shortlist</span><span className="dh-stat">{state.shortlist.length}</span></div>
          <table className="dh-table">
            <thead><tr><th></th><th>Name</th><th>Score</th><th>Free on</th></tr></thead>
            <tbody>
              {[...state.shortlist].sort((a, b) => b.score - a.score).map((i) => (
                <tr key={i.name}>
                  <td className="dh-cell">
                    <button type="button" className="dh-star" data-on title="Remove from shortlist"
                      onClick={() => rpc.call("setShortlist", { name: i.name, on: false }).then(refresh, () => {})}>★</button>
                  </td>
                  <td className="dh-name">{i.name}</td>
                  <td className="dh-cell dh-score">{i.score}</td>
                  <td className="dh-free">{freeTlds(i.tlds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {state.hunts.length === 0 && !adding && <div className="dh-empty">No hunts yet. Add one to start.</div>}
      {state.hunts.map((h) => <HuntCard key={h.id} hunt={h} onChange={refresh} />)}

      {state.targetPath && (
        <div className="dh-foot"><span className="dh-path" title={state.targetPath}>{state.targetPath}</span></div>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "fixed",
    id: "domains",
    title: "Domains",
    icon: "Globe",
    component: Panel,
  });
});
