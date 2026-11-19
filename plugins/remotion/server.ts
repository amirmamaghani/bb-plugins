// Remotion: agents (tools) and people (`bb remotion`) create Remotion video projects, render them to MP4 or PNG and open Remotion Studio on
// loopback. The plugin carries a small engine (engine/render.mjs, an example project); `bb remotion setup` copies it to a folder you own and
// installs Remotion there, because Remotion is a large dependency with its own licence and must not be pulled in by installing a plugin.
import * as cp from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { cliCommand, defineCli, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const MAX_RENDERS = 2;
const MAX_STUDIOS = 2;
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{1,47}$/;
const HOME = path.join(os.homedir(), ".bb-plugins", "remotion");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const portOpen = (port: number) => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

/** The engine that ships inside the plugin: next to server.ts when loaded from source, one level up when loaded from dist/. */
const bundledEngine = () => [new URL("./engine", import.meta.url), new URL("../engine", import.meta.url)].map((u) => fileURLToPath(u)).find((d) => fs.existsSync(path.join(d, "render.mjs")));

type Render = { kind: "render" | "still"; dir: string; out: string; work: string; pid: number; startedAt: number; name: string };
type Studio = { pid: number; port: number };

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enginePath: { type: "string", label: "Engine folder", description: `Where \`bb remotion setup\` installs the engine. Empty = ${HOME}/engine.`, default: "" },
    projectsDir: { type: "string", label: "Projects folder", description: `One sub-folder per Remotion project. Empty = ${HOME}/projects.`, default: "" },
    outputDir: { type: "string", label: "Renders folder", description: "Where finished videos and stills are saved. Empty = ~/Downloads/bb-remotion.", default: "" },
  });
  const kv = bb.storage.kv;
  const enginePath = async () => (await settings.get()).enginePath.trim() || path.join(HOME, "engine");
  const projectsRoot = async () => (await settings.get()).projectsDir.trim() || path.join(HOME, "projects");
  const outputRoot = async () => (await settings.get()).outputDir.trim() || path.join(os.homedir(), "Downloads", "bb-remotion");
  const engineReady = async () => { const e = await enginePath(); return fs.existsSync(path.join(e, "render.mjs")) && fs.existsSync(path.join(e, "node_modules", "remotion")); };
  const engine = async () => {
    if (!(await engineReady())) throw new Error("The Remotion engine is not installed: run `bb remotion setup` (it downloads about 200 MB; Remotion has its own licence, see the plugin README)");
    return enginePath();
  };
  /** A project is a folder under the projects folder; the name is validated so nothing can leave it. */
  const projectDir = async (name: string) => {
    if (!PROJECT_ID.test(name)) throw new Error(`Invalid project name "${name}" (lowercase letters, digits and -, 2-48 characters)`);
    return path.join(await projectsRoot(), name);
  };
  const isProject = (dir: string) => fs.existsSync(path.join(dir, "index.ts"));

  const run = async (args: string[]): Promise<string> => {
    const root = await engine();
    return new Promise((resolve, reject) => {
      const child = cp.spawn(process.execPath, [path.join(root, "render.mjs"), ...args], { stdio: ["ignore", "pipe", "pipe"], cwd: root });
      let out = "", err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error((err || out).trim().slice(0, 400) || `engine exited with ${code}`))));
    });
  };
  /** Starts a long engine command that outlives the caller, in its own process group; its output goes to `logFile`. */
  const runDetached = async (args: string[], logFile: string) => {
    const root = await engine();
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const fd = fs.openSync(logFile, "a");
    const child = cp.spawn(process.execPath, [path.join(root, "render.mjs"), ...args], { cwd: root, detached: true, stdio: ["ignore", fd, fd] });
    child.unref();
    return child.pid ?? 0;
  };

  async function setup() {
    const src = bundledEngine();
    if (!src) throw new Error("The engine files are missing from the plugin install");
    const dest = await enginePath();
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(src, dest, { recursive: true, filter: (s) => !s.includes(`${path.sep}node_modules`) });
    const log = path.join(HOME, "setup.log");
    fs.mkdirSync(HOME, { recursive: true });
    const fd = fs.openSync(log, "a");
    const child = cp.spawn("npm", ["install", "--no-audit", "--no-fund"], { cwd: dest, detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` } });
    child.unref();
    await kv.set("setup", { pid: child.pid ?? 0, startedAt: Date.now() });
    return { dest, log };
  }
  async function status() {
    const s = await kv.get<{ pid: number; startedAt: number }>("setup");
    const ready = await engineReady();
    return [
      `engine: ${await enginePath()}`,
      `installed: ${ready ? "yes" : s && alive(s.pid) ? "installing (npm install is running; see " + path.join(HOME, "setup.log") + ")" : "no, run `bb remotion setup`"}`,
      `projects: ${await projectsRoot()}`,
      `renders: ${await outputRoot()}`,
    ].join("\n");
  }

  async function listProjects() {
    const root = await projectsRoot();
    return fs.existsSync(root) ? fs.readdirSync(root).filter((n) => isProject(path.join(root, n))) : [];
  }
  async function newProject(name: string) {
    const dir = await projectDir(name);
    if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new Error(`${dir} already exists and is not empty`);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await run(["seed", "--dir", dir]);
    return dir;
  }
  async function compositions(name: string) {
    const dir = await projectDir(name);
    if (!isProject(dir)) throw new Error(`No project "${name}" (create one with: bb remotion new ${name})`);
    return JSON.parse(await run(["compositions", "--dir", dir])) as { id: string; width: number; height: number; fps: number; durationInFrames: number; defaultProps: Record<string, unknown> }[];
  }

  async function startRender(a: { project: string; kind: "render" | "still"; props?: Record<string, unknown>; composition?: string; frame?: number; name?: string }) {
    const dir = await projectDir(a.project);
    if (!isProject(dir)) throw new Error(`No project "${a.project}" (create one with: bb remotion new ${a.project})`);
    let running = 0;
    for (const key of await kv.list("render:")) {
      const j = await kv.get<Render & { done?: boolean }>(key);
      if (j && !j.done && alive(j.pid) && Date.now() - j.startedAt < 30 * 60_000) running += 1;
    }
    if (running >= MAX_RENDERS) throw new Error(`${running} renders are already running (limit ${MAX_RENDERS}); collect or wait for one to finish`);
    const id = `rem_${randomUUID().slice(0, 8)}`;
    const work = path.join(os.tmpdir(), "bb-remotion", id);
    fs.mkdirSync(work, { recursive: true });
    const out = path.join(work, a.kind === "still" ? "frame.png" : "video.mp4");
    fs.writeFileSync(path.join(work, "props.json"), JSON.stringify(a.props ?? {}));
    const pid = await runDetached(
      [a.kind, "--dir", dir, "--props-file", path.join(work, "props.json"), "--out", out, "--status-file", path.join(work, "status.json"),
        ...(a.frame !== undefined ? ["--frame", String(a.frame)] : []), ...(a.composition ? ["--composition", a.composition] : [])],
      path.join(work, "engine.log"),
    );
    await kv.set(`render:${id}`, { kind: a.kind, dir, out, work, pid, startedAt: Date.now(), name: (a.name ?? a.project).replace(/[^\w.-]/g, "_") } satisfies Render);
    return id;
  }

  /** Looks at a render for up to `waitSeconds`; copies the result to the renders folder when it is done. */
  async function collect(jobId: string, waitSeconds: number): Promise<{ state: "done" | "pending"; file?: string; progress: number }> {
    const job = await kv.get<Render & { done?: string }>(`render:${jobId}`);
    if (!job) throw new Error(`Unknown render job ${jobId}`);
    if (job.done) return { state: "done", file: job.done, progress: 1 };
    const statusPath = path.join(job.work, "status.json");
    const deadline = Date.now() + waitSeconds * 1000;
    for (;;) {
      const st = fs.existsSync(statusPath) ? JSON.parse(fs.readFileSync(statusPath, "utf8")) : null;
      if (st?.state === "failed") throw new Error(`Render failed: ${st.error}`);
      if (st?.state === "done") {
        const dir = await outputRoot();
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${job.name}-${jobId}${job.kind === "still" ? ".png" : ".mp4"}`);
        fs.copyFileSync(job.out, file);
        await kv.set(`render:${jobId}`, { ...job, done: file });
        return { state: "done", file, progress: 1 };
      }
      if (st === null && !alive(job.pid) && Date.now() - job.startedAt > 5000) throw new Error(`Render process ended without a result, see ${path.join(job.work, "engine.log")}`);
      if (Date.now() + 1500 > deadline) return { state: "pending", progress: Number(st?.progress ?? 0) };
      await sleep(1500);
    }
  }
  const report = (jobId: string, r: { state: string; file?: string; progress: number }) =>
    r.state === "done" ? `Done: ${r.file}` : `Still rendering (${Math.round(r.progress * 100)} %), job ${jobId}. Finish with the collect tool or \`bb remotion collect ${jobId}\`.`;

  async function studio(name: string, action: "start" | "status" | "stop") {
    const dir = await projectDir(name);
    const key = `studio:${name}`;
    let cur: Studio | null | undefined = await kv.get<Studio>(key);
    if (cur && !alive(cur.pid)) { await kv.delete(key); cur = null; }
    if (action === "stop") {
      if (cur) { try { process.kill(-cur.pid, "SIGTERM"); } catch { /* already gone */ } await kv.delete(key); } // the engine leads its process group: Studio is its child
      return { running: false, ready: false, url: null };
    }
    if (!cur && action === "start") {
      if (!isProject(dir)) throw new Error(`No project "${name}" (create one with: bb remotion new ${name})`);
      const others: Studio[] = [];
      for (const k of await kv.list("studio:")) { const o = await kv.get<Studio>(k); if (o && alive(o.pid)) others.push(o); }
      if (others.length >= MAX_STUDIOS) throw new Error(`${others.length} Studios are already running (limit ${MAX_STUDIOS}); stop one first`);
      let port = 3100;
      while (others.some((o) => o.port === port) || (await portOpen(port))) port += 1;
      cur = { pid: await runDetached(["studio", "--dir", dir, "--port", String(port)], path.join(os.tmpdir(), "bb-remotion", `studio-${port}.log`)), port };
      await kv.set(key, cur);
    }
    if (!cur) return { running: false, ready: false, url: null };
    for (let i = 0; i < 10 && !(await portOpen(cur.port)); i++) await sleep(1000); // Studio takes a few seconds to come up
    return { running: true, ready: await portOpen(cur.port), url: `http://127.0.0.1:${cur.port}` };
  }

  const name = z.string().describe("Project name (lowercase letters, digits, -)");
  bb.agents.registerTool({
    name: "remotion_projects",
    description: "List the Remotion projects, or create a new one from the example project (pass `create` with a name). A project is a normal Remotion folder: edit src/Root.tsx and the components in it with your file tools.",
    presentation: { label: { pending: "Remotion projects", completed: "Remotion projects" } },
    parameters: z.object({ create: z.string().optional().describe("Create a project with this name") }),
    async execute({ create }) {
      if (create) return `Created ${await newProject(create)}`;
      const ps = await listProjects();
      return ps.length ? `${await projectsRoot()}:\n${ps.join("\n")}` : "No projects yet.";
    },
  });
  bb.agents.registerTool({
    name: "remotion_compositions",
    description: "List the compositions of a project with size, fps, duration and default props. Also proves that the project builds.",
    presentation: { label: { pending: "Reading compositions", completed: "Read compositions" } },
    parameters: z.object({ project: name }),
    async execute({ project }) {
      const cs = await compositions(project);
      return cs.map((c) => `${c.id}: ${c.width}x${c.height}, ${c.fps} fps, ${c.durationInFrames} frames; props ${JSON.stringify(c.defaultProps)}`).join("\n");
    },
  });
  bb.agents.registerTool({
    name: "remotion_render",
    description: "Render a composition to MP4 (kind render) or one PNG frame (kind still, use it to look at the result). Waits up to ~18 seconds; a longer render returns its job id: finish it with remotion_collect. Props override the composition's defaultProps by name and type.",
    presentation: { label: { pending: "Rendering", completed: "Rendered" } },
    parameters: z.object({
      project: name, kind: z.enum(["render", "still"]).default("render"), composition: z.string().optional().describe("Needed when the project has several"),
      props: z.record(z.string(), z.unknown()).optional(), frame: z.number().int().min(0).optional().describe("Frame of a still"), name: z.string().optional().describe("File name"),
    }),
    async execute(a) { const id = await startRender(a); return report(id, await collect(id, 18)); },
  });
  bb.agents.registerTool({
    name: "remotion_collect",
    description: "Finish a render that was still running: waits up to ~18 seconds and returns the file when it is done.",
    presentation: { label: { pending: "Collecting render", completed: "Collected render" } },
    parameters: z.object({ jobId: z.string() }),
    async execute({ jobId }) { return report(jobId, await collect(jobId, 18)); },
  });
  bb.agents.registerTool({
    name: "remotion_studio",
    description: "Start Remotion Studio for a project on loopback (127.0.0.1) and return its address for the user to open, or stop it. Studio is for the person; to look at the result yourself, render a still.",
    presentation: { label: { pending: "Remotion Studio", completed: "Remotion Studio" } },
    parameters: z.object({ project: name, action: z.enum(["start", "stop"]).default("start") }),
    async execute({ project, action }) {
      const s = await studio(project, action);
      return s.running ? `Studio ${s.ready ? "is ready" : "is starting"} at ${s.url}` : "Studio is stopped.";
    },
  });

  const fail = (e: unknown): never => { throw new PluginCliError(message(e), { code: "remotion_failed", hint: "Run `bb remotion status` to check the engine." }); };
  const waitOpt = { "wait-seconds": { type: "integer", min: 0, max: 20, default: 18, description: "How long to wait for the result" } } as const;
  const projectArg = [{ name: "project", description: "Project name", required: true }];
  const renderOptions = {
    composition: { type: "string", description: "Composition id (needed when the project has several)" },
    props: { type: "string", description: "JSON object with props that override the defaults" },
    name: { type: "string", description: "File name" },
    ...waitOpt,
  } as const;
  const props = (s?: string): Record<string, unknown> | undefined => {
    if (!s) return undefined;
    try { const v = JSON.parse(s); if (typeof v === "object" && v !== null && !Array.isArray(v)) return v; } catch { /* below */ }
    throw new PluginCliError("--props must be a JSON object", { code: "bad_props" });
  };
  bb.cli.register(
    defineCli({
      name: "remotion",
      summary: "Create, render and preview Remotion video projects.",
      commands: {
        setup: cliCommand({
          summary: "Install the engine (copies it to the engine folder and runs npm install there, about 200 MB, in the background).",
          async run() { const r = await setup().catch(fail) as { dest: string; log: string }; return { exitCode: 0, stdout: `Installing into ${r.dest}; progress in ${r.log}. Check with \`bb remotion status\`.` }; },
        }),
        status: cliCommand({ summary: "Is the engine installed; where projects and renders go.", async run() { return { exitCode: 0, stdout: await status() }; } }),
        projects: cliCommand({ summary: "List the projects.", async run() { return { exitCode: 0, stdout: (await listProjects()).join("\n") || "No projects yet." }; } }),
        new: cliCommand({
          summary: "Create a project from the example project.",
          positionals: projectArg,
          async run(input) { return { exitCode: 0, stdout: `Created ${await newProject(String(input.positionals.project)).catch(fail) as string}` }; },
        }),
        compositions: cliCommand({
          summary: "List the compositions of a project.",
          positionals: projectArg,
          async run(input) {
            const cs = await compositions(String(input.positionals.project)).catch(fail) as Awaited<ReturnType<typeof compositions>>;
            return { exitCode: 0, stdout: cs.map((c) => `${c.id}: ${c.width}x${c.height}, ${c.fps} fps, ${c.durationInFrames} frames; props ${JSON.stringify(c.defaultProps)}`).join("\n") };
          },
        }),
        render: cliCommand({
          summary: "Render a composition to MP4.",
          positionals: projectArg,
          options: renderOptions,
          async run(input) {
            const o = input.options;
            const id = await startRender({ project: String(input.positionals.project), kind: "render", composition: o.composition, props: props(o.props), name: o.name }).catch(fail) as string;
            return { exitCode: 0, stdout: report(id, await collect(id, o["wait-seconds"]).catch(fail) as Awaited<ReturnType<typeof collect>>) };
          },
        }),
        still: cliCommand({
          summary: "Render one frame to PNG.",
          positionals: projectArg,
          options: { ...renderOptions, frame: { type: "integer", min: 0, max: 100000, default: 0, description: "Frame number" } },
          async run(input) {
            const o = input.options;
            const id = await startRender({ project: String(input.positionals.project), kind: "still", composition: o.composition, props: props(o.props), name: o.name, frame: o.frame }).catch(fail) as string;
            return { exitCode: 0, stdout: report(id, await collect(id, o["wait-seconds"]).catch(fail) as Awaited<ReturnType<typeof collect>>) };
          },
        }),
        collect: cliCommand({
          summary: "Finish a render that was still running.",
          positionals: [{ name: "job", description: "Job id", required: true }],
          options: waitOpt,
          async run(input) { return { exitCode: 0, stdout: report(String(input.positionals.job), await collect(String(input.positionals.job), input.options["wait-seconds"]).catch(fail) as Awaited<ReturnType<typeof collect>>) }; },
        }),
        studio: cliCommand({
          summary: "Start Remotion Studio for a project on 127.0.0.1, or stop it.",
          positionals: projectArg,
          options: { stop: { type: "boolean", description: "Stop Studio instead of starting it" } },
          async run(input) {
            const s = await studio(String(input.positionals.project), input.options.stop ? "stop" : "start").catch(fail) as Awaited<ReturnType<typeof studio>>;
            return { exitCode: 0, stdout: s.running ? `Studio ${s.ready ? "ready" : "starting"}: ${s.url}` : "Studio stopped." };
          },
        }),
      },
    }),
  );
}
