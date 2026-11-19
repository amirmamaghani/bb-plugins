// Higgsfield Generate: agents (tools) and people (`bb higgsfield`) generate images and videos with the Higgsfield CLI. Every generation is
// priced first and refused when it is above the per-generation ceiling or would push the day's spend over the daily budget; every started
// job is written to a ledger (failed ones count, they cost credits too), and finished results are saved to a folder.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { cliCommand, defineCli, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { downloadResult, higgsfield, isFailed, type Config, type GenSpec } from "./higgsfield.ts";

const MEDIA_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov", ".webm", ".mp3", ".wav", ".m4a"]);
const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The provider uploads whatever path it is given, so only media files (or ids of already uploaded ones) are passed on. */
const mediaFile = (v: string) => {
  if (UPLOAD_ID.test(v)) return v;
  const f = path.resolve(v);
  if (!MEDIA_EXT.has(path.extname(f).toLowerCase()) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) throw new Error(`Not an image, video or audio file: ${v}`);
  return f;
};

const specSchema = z.object({
  prompt: z.string().min(1).max(2000).describe("What to generate. Speech in a video goes in quotes with the language named."),
  model: z.string().regex(/^[a-z0-9_.-]{2,64}$/).default("nano_banana_pro").describe("Model id; list them with higgsfield_models."),
  aspect: z.string().optional().describe("e.g. 4:5, 9:16, 16:9"),
  resolution: z.string().optional().describe("e.g. 1k, 2k"),
  refs: z.array(z.string()).optional().describe("Reference image files (image models, Seedance)"),
  startImage: z.string().optional().describe("First frame of a video (Veo, Kling)"),
  endImage: z.string().optional(),
  videoRefs: z.array(z.string()).optional(),
  audioRefs: z.array(z.string()).optional(),
  params: z.record(z.string(), z.string()).optional().describe("Other model parameters by name: duration, sound, mode, quality..."),
  maxCredits: z.number().positive().optional().describe("Refuse if the price is above this (can only lower the configured ceiling)"),
});
type SpecInput = z.input<typeof specSchema>;
const toSpec = (s: SpecInput): GenSpec => ({
  model: s.model ?? "nano_banana_pro", prompt: s.prompt, aspect: s.aspect, resolution: s.resolution,
  refs: s.refs?.map(mediaFile), startImage: s.startImage && mediaFile(s.startImage), endImage: s.endImage && mediaFile(s.endImage),
  videoRefs: s.videoRefs?.map(mediaFile), audioRefs: s.audioRefs?.map(mediaFile), params: s.params,
});

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    bin: { type: "string", label: "Higgsfield CLI", description: "Path of the higgsfield executable. Empty = `higgsfield` from PATH.", default: "" },
    profile: { type: "string", label: "Account profile", description: "Empty = the account signed in on this machine. A name keeps a separate Higgsfield login (lowercase letters, digits, - and _).", default: "" },
    workspaceId: { type: "string", label: "Workspace id", description: "Billing workspace (from `higgsfield workspace list`). Empty = the one the CLI has selected.", default: "" },
    maxPerGeneration: { type: "number", label: "Max credits per generation", description: "Hard ceiling for one image or video. Callers can only ask for less.", default: 5, experimental_schema: z.number().positive() },
    dailyBudget: { type: "number", label: "Daily budget (credits)", description: "Generation is refused for the rest of the day once the ledger shows this much spent today.", default: 40, experimental_schema: z.number().min(0) },
    outputDir: { type: "string", label: "Results folder", description: "Where finished images and videos are saved. Empty = ~/Downloads/bb-higgsfield.", default: "" },
  });
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    `CREATE TABLE IF NOT EXISTS generation (job_id TEXT PRIMARY KEY, model TEXT NOT NULL, prompt TEXT NOT NULL, credits REAL NOT NULL, status TEXT NOT NULL, file TEXT, created_at INTEGER NOT NULL)`,
  ]);

  const config = async (): Promise<Config> => {
    const s = await settings.get();
    return { bin: s.bin.trim(), profile: s.profile.trim(), workspaceId: s.workspaceId.trim(), profilesDir: path.join(os.homedir(), ".bb-plugins", "higgsfield-generate", "profiles") };
  };
  const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const spentToday = () => (db.prepare("SELECT COALESCE(SUM(credits), 0) AS n FROM generation WHERE created_at >= ?").get(startOfDay()) as { n: number }).n;

  /** Price, then the two limits. Returns the credits, or throws with the reason. */
  async function priced(spec: GenSpec, maxCredits?: number) {
    const s = await settings.get();
    const credits = await higgsfield.estimate(await config(), spec);
    const cap = Math.min(s.maxPerGeneration, maxCredits ?? Infinity);
    const spent = spentToday();
    return { credits, cap, spent, limit: s.dailyBudget, within: credits <= cap && spent + credits <= s.dailyBudget };
  }
  const refusal = (k: { credits: number; cap: number; spent: number; limit: number }) =>
    k.credits > k.cap ? `Refused: ${k.credits} credits is above the ceiling of ${k.cap} per generation.` : `Refused: ${k.credits} credits would exceed today's budget (${k.spent} of ${k.limit} used).`;

  async function save(jobId: string, url: string): Promise<string> {
    const { bytes, contentType } = await downloadResult(url);
    const ext = path.extname(new URL(url).pathname).toLowerCase() || (contentType.includes("mp4") ? ".mp4" : contentType.includes("png") ? ".png" : contentType.includes("webp") ? ".webp" : ".jpg");
    const dir = (await settings.get()).outputDir.trim() || path.join(os.homedir(), "Downloads", "bb-higgsfield");
    fs.mkdirSync(dir, { recursive: true });
    const row = db.prepare("SELECT model FROM generation WHERE job_id = ?").get(jobId) as { model: string } | undefined;
    const file = path.join(dir, `${(row?.model ?? "higgsfield").replace(/[^\w.-]/g, "_")}-${jobId.slice(0, 8)}${ext}`);
    fs.writeFileSync(file, bytes);
    return file;
  }

  /** Looks at a job for up to `waitSeconds`; saves the result when it is done. */
  async function collect(jobId: string, waitSeconds: number) {
    const cfg = await config();
    const deadline = Date.now() + waitSeconds * 1000;
    for (;;) {
      const job = await higgsfield.get(cfg, jobId);
      db.prepare("UPDATE generation SET status = ? WHERE job_id = ?").run(job.status, jobId);
      if (isFailed(job.status)) return { state: "failed" as const, status: job.status, file: null };
      if (job.status.toLowerCase() === "completed" && job.resultUrl) {
        const known = db.prepare("SELECT file FROM generation WHERE job_id = ?").get(jobId) as { file: string | null } | undefined;
        const file = known?.file && fs.existsSync(known.file) ? known.file : await save(jobId, job.resultUrl);
        db.prepare("UPDATE generation SET file = ? WHERE job_id = ?").run(file, jobId);
        return { state: "done" as const, status: job.status, file };
      }
      if (Date.now() + 2500 > deadline) return { state: "pending" as const, status: job.status, file: null };
      await sleep(2500);
    }
  }

  async function generate(input: SpecInput, waitSeconds: number) {
    const spec = toSpec(input);
    const k = await priced(spec, input.maxCredits);
    if (!k.within) throw new Error(refusal(k));
    const job = await higgsfield.start(await config(), spec);
    db.prepare("INSERT OR IGNORE INTO generation (job_id, model, prompt, credits, status, file, created_at) VALUES (?,?,?,?,?,?,?)")
      .run(job.id, spec.model, spec.prompt, k.credits, job.status, null, Date.now());
    return { jobId: job.id, credits: k.credits, ...(await collect(job.id, waitSeconds)) };
  }
  const report = (r: { jobId: string; credits?: number; state: string; status: string; file: string | null }) =>
    r.state === "done" ? `Done: ${r.file}${r.credits !== undefined ? ` (~${r.credits} credits)` : ""}`
    : r.state === "failed" ? `The job ${r.jobId} ended as "${r.status}". It may have cost credits (the ledger counts it).`
    : `Still running (status ${r.status}), job ${r.jobId}. Collect it with the collect tool or \`bb higgsfield collect ${r.jobId}\`.`;

  bb.agents.registerTool({
    name: "higgsfield_models",
    description: "List Higgsfield models (optionally only image or video ones), or show the parameters and the media one model takes. Check this before generating with a model you have not used.",
    presentation: { label: { pending: "Looking up models", completed: "Looked up models" } },
    parameters: z.object({ kind: z.enum(["image", "video"]).optional(), model: z.string().optional().describe("Show this one model's parameters") }),
    async execute({ kind, model }) { return (await higgsfield.models(await config(), { kind, model })).trimEnd(); },
  });
  bb.agents.registerTool({
    name: "higgsfield_cost",
    description: "Price a generation in credits and say whether it is within the per-generation ceiling and today's budget. Spends nothing.",
    presentation: { label: { pending: "Pricing generation", completed: "Priced generation" } },
    parameters: specSchema,
    async execute(input) {
      const k = await priced(toSpec(input), input.maxCredits);
      return `${k.credits} credits (ceiling ${k.cap} per generation; ${k.spent} of ${k.limit} used today) — ${k.within ? "within the limits" : refusal(k)}`;
    },
  });
  bb.agents.registerTool({
    name: "higgsfield_generate",
    description: "Generate an image or video. It is priced first and refused above the limits. It waits up to ~18 seconds; a longer job returns its id: finish it with higgsfield_collect. Saves the result to a file and returns its path. This spends credits.",
    presentation: { label: { pending: "Generating", completed: "Generated" } },
    parameters: specSchema,
    async execute(input) { return report(await generate(input, 18)); },
  });
  bb.agents.registerTool({
    name: "higgsfield_collect",
    description: "Finish a generation that was still running: waits up to ~18 seconds, saves the result when it is done and returns its path.",
    presentation: { label: { pending: "Collecting result", completed: "Collected result" } },
    parameters: z.object({ jobId: z.string().min(1) }),
    async execute({ jobId }) { return report({ jobId, ...(await collect(jobId, 18)) }); },
  });

  const fail = (e: unknown): never => { throw new PluginCliError(message(e), { code: "higgsfield_failed", hint: "Run `bb higgsfield status` to check the sign-in." }); };
  const specOptions = {
    prompt: { type: "string", required: true, description: "What to generate" },
    model: { type: "string", default: "nano_banana_pro", description: "Model id (`bb higgsfield models`)" },
    aspect: { type: "string", description: "e.g. 4:5, 9:16, 16:9" },
    resolution: { type: "string", description: "e.g. 1k, 2k" },
    ref: { type: "string", repeatable: true, description: "Reference image file (image models, Seedance); repeat for several" },
    "start-image": { type: "string", description: "First frame of a video (Veo, Kling)" },
    "end-image": { type: "string", description: "Last frame of a video" },
    param: { type: "string", repeatable: true, description: "Other model parameter as name=value (duration=5, sound=on...); repeat for several" },
    "max-credits": { type: "integer", min: 1, max: 1000, description: "Refuse above this price (can only lower the configured ceiling)" },
  } as const;
  const specFromCli = (o: Record<string, any>): SpecInput => ({
    prompt: o.prompt, model: o.model, aspect: o.aspect, resolution: o.resolution, refs: o.ref, startImage: o["start-image"], endImage: o["end-image"],
    params: Object.fromEntries((o.param ?? []).map((kv: string) => { const i = kv.indexOf("="); if (i < 1) throw new PluginCliError(`--param takes name=value, got "${kv}"`, { code: "bad_param" }); return [kv.slice(0, i), kv.slice(i + 1)]; })),
    maxCredits: o["max-credits"],
  });
  bb.cli.register(
    defineCli({
      name: "higgsfield",
      summary: "Generate images and videos with Higgsfield, with a price check and credit limits.",
      commands: {
        status: cliCommand({
          summary: "Is the Higgsfield account signed in; prints the sign-in command when it is not.",
          async run() {
            const cfg = await config();
            const r = await higgsfield.status(cfg);
            return { exitCode: r.ok ? 0 : 1, stdout: r.ok ? r.detail : `${r.detail}\nSign in with: ${higgsfield.loginHint(cfg)}` };
          },
        }),
        models: cliCommand({
          summary: "List models, or show the parameters of one.",
          positionals: [{ name: "model", description: "Show this model's parameters" }],
          options: { video: { type: "boolean", description: "Only video models" }, image: { type: "boolean", description: "Only image models" } },
          async run(input) {
            const kind = input.options.video ? "video" : input.options.image ? "image" : undefined;
            return { exitCode: 0, stdout: (await higgsfield.models(await config(), { kind, model: input.positionals.model }).catch(fail) as string).trimEnd() };
          },
        }),
        cost: cliCommand({
          summary: "Price a generation. Spends nothing.",
          options: specOptions,
          async run(input) {
            const spec = specFromCli(input.options);
            const k = await priced(toSpec(spec), spec.maxCredits).catch(fail) as Awaited<ReturnType<typeof priced>>;
            return { exitCode: 0, stdout: `${k.credits} credits (ceiling ${k.cap} per generation; ${k.spent} of ${k.limit} used today) — ${k.within ? "within the limits" : refusal(k)}` };
          },
        }),
        generate: cliCommand({
          summary: "Generate an image or video (spends credits; refused above the limits).",
          options: { ...specOptions, "wait-seconds": { type: "integer", min: 0, max: 20, default: 18, description: "How long to wait for the result" } },
          async run(input) {
            const r = await generate(specFromCli(input.options), input.options["wait-seconds"]).catch(fail) as Awaited<ReturnType<typeof generate>>;
            return { exitCode: 0, stdout: report(r) };
          },
        }),
        collect: cliCommand({
          summary: "Finish a generation that was still running.",
          positionals: [{ name: "job", description: "Job id", required: true }],
          options: { "wait-seconds": { type: "integer", min: 0, max: 20, default: 18, description: "How long to wait" } },
          async run(input) {
            const r = await collect(input.positionals.job, input.options["wait-seconds"]).catch(fail) as Awaited<ReturnType<typeof collect>>;
            return { exitCode: 0, stdout: report({ jobId: input.positionals.job, ...r }) };
          },
        }),
        ledger: cliCommand({
          summary: "Recent generations and what today has cost.",
          options: { limit: { type: "integer", min: 1, max: 200, default: 20, description: "How many rows" } },
          async run(input) {
            const rows = db.prepare("SELECT job_id, model, credits, status, file, created_at FROM generation ORDER BY created_at DESC LIMIT ?").all(input.options.limit) as { job_id: string; model: string; credits: number; status: string; file: string | null; created_at: number }[];
            const s = await settings.get();
            return { exitCode: 0, stdout: `today: ${spentToday()} of ${s.dailyBudget} credits\n` + rows.map((r) => `${new Date(r.created_at).toISOString()}  ${String(r.credits).padStart(5)}  ${r.status.padEnd(10)} ${r.model.padEnd(18)} ${r.file ?? r.job_id}`).join("\n") };
          },
        }),
      },
    }),
  );
}
