import { useEffect, useSyncExternalStore } from "react";
import { definePluginApp, useComposer, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server.ts";
import { talk, type Phase } from "./src/talk.ts";

type Session = { key: string; phase: Phase | "error"; percent?: number; error?: string; stop: () => void; skip: () => void };
type Handle = ReturnType<typeof useComposer>;

// One talk session at a time, shared by every composer in this tab.
let session: Session | undefined;
const listeners = new Set<() => void>();
const change = (next: Session | undefined) => {
  session = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const handles = new Map<string, Handle>(); // the latest composer handle per key
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

const titles: Record<Session["phase"] | "off", string> = {
  off: "Talk to this thread",
  loading: "Downloading the speech model",
  listening: "Listening. Say the send word to send. Click to stop.",
  waiting: "Waiting for the reply. Click to stop talking.",
  speaking: "Reading the reply. Click to skip it.",
  error: "Talk stopped. Click to try again.",
};

function Icon({ phase }: { phase: Session["phase"] | "off" }) {
  const common = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (phase === "speaking")
    return (
      <svg {...common}>
        <path d="M11 5 6 9H2v6h4l5 4V5Z" />
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M19 5a9 9 0 0 1 0 14" />
      </svg>
    );
  if (phase === "waiting")
    return (
      <svg {...common} fill="currentColor" stroke="none">
        <circle cx="5" cy="12" r="2" />
        <circle cx="12" cy="12" r="2" />
        <circle cx="19" cy="12" r="2" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v3" />
    </svg>
  );
}

function Button() {
  const c = useComposer();
  const rpc = useRpc<typeof rpcContract>();
  const current = useSyncExternalStore(subscribe, () => session);
  const key = c.key;
  handles.set(key, c);

  // The composer can remount (layout change), so leaving only ends the session if it stays gone.
  useEffect(() => {
    clearTimeout(leaving.get(key));
    return () => {
      leaving.set(
        key,
        setTimeout(() => {
          leaving.delete(key);
          if (session?.key === key) session.stop();
        }, 1500),
      );
    };
  }, [key]);

  if (c.scope.kind !== "thread") return null;
  const threadId = c.scope.threadId;
  const mine = current?.key === key ? current : undefined;
  const phase = mine?.phase ?? "off";

  async function start() {
    session?.stop();
    let controller: ReturnType<typeof talk> | undefined;
    const stop = () => controller?.stop();
    const skip = () => controller?.skip();
    change({ key, phase: "loading", stop, skip });
    try {
      const config = await rpc.call("config", {});
      const handle = () => handles.get(key) ?? c;
      controller = talk({
        config,
        text: () => handle().text,
        setText: (text) => handle().replace((draft) => ({ ...draft, text })),
        submit: () => handle().submit(),
        tail: async () => (await rpc.call("tail", { threadId })).seq,
        poll: (after) => rpc.call("poll", { threadId, after }),
        phase: (next, percent) => change({ key, phase: next, percent, stop, skip }),
        done: (error) => change(error ? { key, phase: "error", error, stop, skip } : undefined),
      });
    } catch (error) {
      change({ key, phase: "error", error: error instanceof Error ? error.message : String(error), stop, skip });
    }
  }

  function click() {
    if (!mine || phase === "error") return void start();
    if (phase === "speaking") return mine.skip();
    mine.stop();
  }

  const label = mine?.error ? `${titles.error} ${mine.error}` : titles[phase];
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={!!mine && phase !== "error"}
      className={`inline-flex size-8 items-center justify-center rounded-lg text-xs hover:bg-accent hover:text-foreground ${
        mine && phase !== "error" ? "bg-accent text-foreground" : phase === "error" ? "text-destructive" : "text-muted-foreground"
      }`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={click}
    >
      {phase === "loading" && mine?.percent !== undefined ? `${mine.percent}%` : <Icon phase={phase} />}
    </button>
  );
}

export default definePluginApp((app) => {
  app.composer.customize({ id: "talk", actions: [{ id: "talk", component: Button }] });
});
