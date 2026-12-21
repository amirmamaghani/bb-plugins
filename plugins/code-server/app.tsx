// bb-plugin-code-server frontend: a side-panel tab that embeds code-server on the folder of the thread's environment.
import { useEffect, useState } from "react";
import { definePluginApp, useRpc, useSettings, type ExperimentalThreadTabProps } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server.ts";

type Resolved = Awaited<ReturnType<ReturnType<typeof useRpc<typeof rpcContract>>["call"]>>;

const button = "rounded border border-border bg-background px-2 py-0.5 text-xs text-foreground hover:bg-accent";

function Message({ children }: { children: React.ReactNode }) {
  return <div className="p-4 text-sm text-muted-foreground">{children}</div>;
}

function CodeServerPanel({ environment }: ExperimentalThreadTabProps) {
  const rpc = useRpc<typeof rpcContract>();
  const values = useSettings().values ?? {};
  const [info, setInfo] = useState<Resolved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const environmentId = environment?.id ?? null;

  useEffect(() => {
    if (!environmentId) return;
    let live = true;
    setInfo(null);
    setError(null);
    rpc.call("resolve", { environmentId }).then(
      (result) => live && setInfo(result),
      (cause: unknown) => live && setError(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      live = false;
    };
  }, [rpc, environmentId, attempt]);

  if (!environmentId) return <Message>This thread has no environment, so there is no folder to open.</Message>;
  if (error) return <Message>Could not look up the environment: {error}</Message>;
  if (!info) return <Message>Loading…</Message>;
  if (!info.local) return <Message>This environment is on another machine; code-server here only serves this machine's folders.</Message>;

  if (info.exposedOn)
    return (
      <Message>
        code-server listens on {info.exposedOn}, beyond 127.0.0.1. Not opening it: start it with --bind-addr 127.0.0.1:{values.port || 8190} and reach it through tailscale serve.
      </Message>
    );
  if (!info.folder) return <Message>This environment has no folder yet.</Message>;

  const port = Number(values.port) || 8190;
  const configured = typeof values.url === "string" ? values.url.trim().replace(/\/$/, "") : "";
  const base = configured || `${window.location.protocol}//${window.location.hostname}:${port}`;
  const src = `${base}/?folder=${encodeURIComponent(info.folder)}`;

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title={info.folder}>
          {info.folder}
          {info.branch ? ` · ${info.branch}` : ""}
          {info.worktree ? " · worktree" : ""}
        </span>
        <button type="button" className={button} onClick={() => setAttempt(attempt + 1)}>Reload</button>
        <a className={button} href={src} target="_blank" rel="noreferrer">Open in tab</a>
      </div>
      {info.running ? (
        <iframe
          key={`${src}#${attempt}`}
          title="code-server"
          src={src}
          className="min-h-0 w-full flex-1 border-0"
          allow="clipboard-read; clipboard-write; fullscreen"
        />
      ) : (
        <Message>
          code-server does not answer on 127.0.0.1:{port}. Start it, or set the right port in this plugin's settings, then press Reload.
        </Message>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "fixed",
    id: "editor",
    title: "Code",
    icon: "Code",
    tooltip: "code-server on this thread's folder",
    layout: "flush",
    component: CodeServerPanel,
  });
});
