// bb-plugin-code-server backend: tells the panel which folder the thread's environment lives in, and whether code-server can open it.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const rpcContract = defineRpcContract({
  resolve: {
    input: z.object({ environmentId: z.string().min(1) }).strict(),
    output: z
      .object({
        folder: z.string().nullable(),
        branch: z.string().nullable(),
        worktree: z.boolean(),
        /** The environment is on the machine this server runs on, the one code-server serves. */
        local: z.boolean(),
        /** code-server answered its health check on loopback. */
        running: z.boolean(),
        /** The non-loopback address the port listens on: code-server is bound beyond 127.0.0.1 and the panel refuses to embed it. */
        exposedOn: z.string().nullable(),
      })
      .strict(),
  },
});

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    port: {
      type: "number",
      label: "code-server port",
      description: "The port code-server listens on, always on 127.0.0.1. Unless a URL is set, the panel opens it on the host name BB is open on, so the browser must be able to reach that port (see the tailnet option below).",
      experimental_schema: z.number().int().min(1).max(65535),
      default: 8190,
    },
    url: {
      type: "string",
      label: "code-server URL",
      description: "Optional full address the browser should use, e.g. https://studio.example.ts.net:8190. Empty means the BB host name with the port above.",
      experimental_schema: z.string().refine((v) => v === "" || /^https?:\/\/[^/\s]+$/.test(v), "Use scheme and host only, without a path"),
      default: "",
    },
    autoStart: {
      type: "boolean",
      label: "Start code-server for me",
      description: "BB runs code-server while this plugin is loaded and restarts it if it stops. It always binds to 127.0.0.1 and always asks for the password below. Off: you run code-server yourself, and the panel only embeds it. An instance already answering on the port is used as it is.",
      default: false,
    },
    password: {
      type: "string",
      label: "code-server password",
      description: "Required for Start code-server for me. Stored in a private file on the server, never sent to the browser; you type it once into code-server's sign-in page in the panel.",
      secret: true,
    },
    binary: {
      type: "string",
      label: "code-server command",
      description: "The code-server executable BB starts: a name on PATH or a full path.",
      default: "code-server",
    },
    tailscaleServe: {
      type: "boolean",
      label: "Expose the port on my tailnet",
      description: "Runs `tailscale serve --bg --https=<port> http://127.0.0.1:<port>` for you, which makes code-server reachable by your tailnet's devices (still behind the password; never Funnel). Off: expose it yourself, or set the URL above.",
      default: false,
    },
  });

  async function healthy(port: number): Promise<boolean> {
    try {
      return (await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2000) })).ok;
    } catch {
      return false;
    }
  }

  /** The first address the port listens on that is not loopback (`*:8190`, a LAN or tailnet IP), or null. Asking the address itself would not work: a firewall may drop a machine's own LAN traffic. */
  async function listensBeyondLoopback(port: number): Promise<string | null> {
    const { stdout } = await promisify(execFile)("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fn"]).catch(() => ({ stdout: "" }));
    const bad = stdout.split("\n").filter((l) => l.startsWith("n")).map((l) => l.slice(1)).find((n) => !/^(127\.0\.0\.1|\[::1\]):/.test(n));
    return bad ?? null;
  }

  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    });

  let child: ChildProcess | null = null;
  settings.onChange(() => child?.kill("SIGTERM")); // the supervisor starts it again with the new values

  /** Runs code-server once; resolves when it exits. The bind address is not a setting: it is loopback or nothing. */
  function runOnce(binary: string, port: number, password: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const { HASHED_PASSWORD: _hashed, ...env } = process.env;
      const proc = spawn(binary, ["--bind-addr", `127.0.0.1:${port}`, "--auth", "password", "--disable-telemetry", "--disable-update-check"], {
        env: { ...env, PASSWORD: password },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = proc;
      const log = (chunk: Buffer) => bb.log.info(chunk.toString().trimEnd().slice(0, 500));
      proc.stdout?.on("data", log);
      proc.stderr?.on("data", log);
      const stop = () => proc.kill("SIGTERM");
      signal.addEventListener("abort", stop, { once: true });
      const done = (note: string) => { signal.removeEventListener("abort", stop); child = null; bb.log.warn(note); resolve(); };
      proc.once("error", (e) => done(`could not start ${binary}: ${e.message}`));
      proc.once("exit", (code, sig) => done(`code-server exited (${sig ?? code})`));
    });
  }

  async function exposeOnTailnet(port: number) {
    await promisify(execFile)("tailscale", ["serve", "--bg", `--https=${port}`, `http://127.0.0.1:${port}`], { timeout: 30_000 }).then(
      () => bb.log.info(`tailscale serve: https port ${port} now reaches code-server`),
      (e: Error) => bb.log.error(`tailscale serve failed: ${e.message}`),
    );
  }

  bb.background.service("code-server", {
    async start(signal) {
      let served = "";
      while (!signal.aborted) {
        const { autoStart, password, binary, port, tailscaleServe } = await settings.get();
        if (autoStart && !(await healthy(port))) {
          if (!password) bb.log.warn("Start code-server for me is on, but no password is set; not starting");
          else await runOnce(binary, port, password, signal);
        }
        const wanted = tailscaleServe ? String(port) : "";
        if (wanted && wanted !== served && (await healthy(port))) await exposeOnTailnet(port);
        if (wanted !== served && (!wanted || (await healthy(port)))) served = wanted;
        await sleep(5000, signal);
      }
    },
  });

  bb.rpc.register(rpcContract, {
    async resolve({ environmentId }) {
      const [environment, config, { port }] = await Promise.all([
        bb.sdk.environments.get({ environmentId }),
        bb.sdk.system.config(),
        settings.get(),
      ]);
      const local = environment.hostId === config.primaryHostId;
      const exposed = local ? await listensBeyondLoopback(port) : null;
      return {
        folder: environment.path,
        branch: environment.branchName ?? null,
        worktree: environment.isWorktree,
        local,
        running: local && (await healthy(port)),
        exposedOn: exposed,
      };
    },
  });
}
