import { useEffect, useRef, useSyncExternalStore } from "react";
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

// The visible turn, so it is always clear whose turn it is.
const turn: Record<Session["phase"] | "off", string> = {
  off: "",
  loading: "Loading",
  listening: "You talk",
  waiting: "Agent is working",
  speaking: "Agent talks",
  error: "",
};

function Icon({ phase }: { phase: Session["phase"] | "off" }) {
  const common = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  // Each state has its own shape: microphone (off), sound wave (listening), spinner (waiting), speaker (reading).
  if (phase === "listening")
    return (
      <svg {...common}>
        <path d="M2 10v3" />
        <path d="M6 6v11" />
        <path d="M10 3v18" />
        <path d="M14 8v7" />
        <path d="M18 5v13" />
        <path d="M22 10v3" />
      </svg>
    );
  if (phase === "waiting")
    return (
      <svg {...common} className="animate-spin">
        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
      </svg>
    );
  if (phase === "speaking")
    return (
      <svg {...common}>
        <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
        <path d="M16 9a5 5 0 0 1 0 6" />
        <path d="M19.364 18.364a9 9 0 0 0 0-12.728" />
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

// While talk mode is on, every other control in the composer (the dictation and send buttons, attachments, other plugins) is hidden
// and only this button stays. bb has no API for that, so the composer is found from this button and marked; the rule lives here.
const HIDE = "data-talk-active";
function hideOthers(button: HTMLElement): HTMLElement | null {
  let root: HTMLElement | null = button.parentElement;
  while (root && !root.querySelector("textarea, [contenteditable]")) root = root.parentElement;
  if (!root) return null;
  if (!document.getElementById("bb-talk-style")) {
    const style = document.createElement("style");
    style.id = "bb-talk-style";
    style.textContent = `[${HIDE}] button:not([data-talk]), [${HIDE}] [role="button"]:not([data-talk]) { display: none !important; }`;
    document.head.append(style);
  }
  root.setAttribute(HIDE, "");
  return root;
}

function Button() {
  const ref = useRef<HTMLButtonElement>(null);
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

  const active = current?.key === key && current.phase !== "error";
  useEffect(() => {
    const button = ref.current;
    if (!button || !active) return;
    const root = hideOthers(button); // kept, because the button is already detached when this cleanup runs on unmount
    return () => root?.removeAttribute(HIDE);
  }, [active]);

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
        speak: async (text) => (await rpc.call("speak", { text })).audio,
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
      ref={ref}
      data-talk=""
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={!!mine && phase !== "error"}
      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs hover:bg-accent hover:text-foreground ${
        phase === "off" || phase === "error" ? "w-9" : "px-2.5"
      } ${mine && phase !== "error" ? "bg-accent text-foreground" : phase === "error" ? "text-destructive" : "text-muted-foreground"}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={click}
    >
      {phase === "loading" ? null : <Icon phase={phase} />}
      {turn[phase] && (
        <span>{phase === "loading" && mine?.percent !== undefined ? `${turn[phase]} ${mine.percent}%` : turn[phase]}</span>
      )}
    </button>
  );
}

export default definePluginApp((app) => {
  app.composer.customize({ id: "talk", actions: [{ id: "talk", component: Button }] });
});
