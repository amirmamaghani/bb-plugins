// Domain Hunter backend. The LLM proposes candidate names (from a prompt); this plugin checks
// their availability across TLDs, keeps the free ones, and writes domains.md.
//
// Multiple HUNTS run in parallel, each with its own prompt and TLD rules. A name "qualifies" for a
// hunt when every REQUIRED TLD is free (e.g. .sk AND .cz for the same name). BONUS TLDs (e.g. .com,
// .ai) are checked and recorded for qualifying names but never required. domains.md holds one
// section per hunt.
//
// Availability: RDAP first (authoritative via rdap.org). When RDAP has no server for a TLD (e.g.
// .sk) it falls back to a DNS-over-HTTPS NS lookup — a heuristic: a registered-but-undelegated
// domain can read as free. See README.
import { randomUUID } from "node:crypto";
import { defineRpcContract, defineCli, cliCommand, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

type Status = "free" | "taken" | "unknown";
type Hunt = {
  id: string;
  label: string;
  prompt: string;
  requiredTlds: string[];
  bonusTlds: string[];
  running: boolean;
  createdAt: number;
};
type Hit = { name: string; tlds: Record<string, Status>; at: number; score: number; shortlisted: boolean };
type ShortlistItem = { name: string; huntId: string | null; tlds: Record<string, Status>; score: number; note: string | null; addedAt: number };

const DEFAULT_HUNT = {
  label: "Male names (.sk + .cz)",
  prompt:
    "Single-word male first names, Latin script, that read well as a product/brand name (e.g. albert, norbert, viktor, oliver, marek, roman, denis).",
  requiredTlds: ["sk", "cz"],
  bonusTlds: ["com", "ai"],
};

const tldSchema = z
  .array(z.string().regex(/^[a-z][a-z0-9.-]{1,24}$/, "A TLD like sk, cz, com, co.uk"))
  .max(10);
const huntInputSchema = z
  .object({
    label: z.string().min(1).max(80),
    prompt: z.string().min(1).max(2000),
    requiredTlds: tldSchema.min(1),
    bonusTlds: tldSchema,
  })
  .strict();

const statusSchema = z.enum(["free", "taken", "unknown"]);
const hitSchema = z
  .object({
    name: z.string(),
    tlds: z.record(z.string(), statusSchema),
    at: z.number(),
    score: z.number(),
    shortlisted: z.boolean(),
  })
  .strict();
const shortlistItemSchema = z
  .object({
    name: z.string(),
    huntId: z.string().nullable(),
    tlds: z.record(z.string(), statusSchema),
    score: z.number(),
    note: z.string().nullable(),
    addedAt: z.number(),
  })
  .strict();
const huntSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    prompt: z.string(),
    requiredTlds: z.array(z.string()),
    bonusTlds: z.array(z.string()),
    running: z.boolean(),
    createdAt: z.number(),
    found: z.number(),
    checked: z.number(),
    hits: z.array(hitSchema),
  })
  .strict();

export const rpcContract = defineRpcContract({
  state: {
    input: z.null(),
    output: z
      .object({
        hunts: z.array(huntSchema),
        shortlist: z.array(shortlistItemSchema),
        targetPath: z.string().nullable(),
      })
      .strict(),
  },
  setShortlist: {
    input: z.object({ name: z.string(), huntId: z.string().nullable().optional(), on: z.boolean(), note: z.string().optional() }).strict(),
    output: z.object({ ok: z.boolean() }).strict(),
  },
  createHunt: { input: huntInputSchema, output: z.object({ id: z.string() }).strict() },
  updateHunt: {
    input: huntInputSchema.extend({ id: z.string() }).strict(),
    output: z.object({ ok: z.boolean() }).strict(),
  },
  setRunning: {
    input: z.object({ id: z.string(), running: z.boolean() }).strict(),
    output: z.object({ ok: z.boolean() }).strict(),
  },
  clearHunt: { input: z.object({ id: z.string() }).strict(), output: z.object({ ok: z.boolean() }).strict() },
  deleteHunt: { input: z.object({ id: z.string() }).strict(), output: z.object({ ok: z.boolean() }).strict() },
});

function normalizeName(raw: string): string | null {
  const n = raw.trim().toLowerCase();
  return /^[a-z][a-z0-9-]{0,62}$/.test(n) ? n : null;
}
const splitTlds = (s: string) =>
  s.split(/[,\s]+/).map((t) => t.trim().toLowerCase().replace(/^\./, "")).filter(Boolean);

async function rdap(domain: string, signal: AbortSignal): Promise<Status> {
  try {
    const res = await fetch(`https://rdap.org/domain/${domain}`, { redirect: "follow", signal });
    void res.body?.cancel();
    if (res.status === 200) return "taken";
    if (res.status === 404) return new URL(res.url).host.endsWith("rdap.org") ? "unknown" : "free";
    return "unknown";
  } catch {
    return "unknown";
  }
}
async function dohNs(domain: string, signal: AbortSignal): Promise<Status> {
  try {
    const res = await fetch(`https://dns.google/resolve?name=${domain}&type=NS`, { signal });
    if (!res.ok) return "unknown";
    const j = (await res.json()) as { Status?: number; Answer?: unknown[] };
    if (j.Status === 3) return "free";
    if (j.Status === 0) return Array.isArray(j.Answer) && j.Answer.length > 0 ? "taken" : "free";
    return "unknown";
  } catch {
    return "unknown";
  }
}
async function available(domain: string, signal: AbortSignal): Promise<Status> {
  const r = await rdap(domain, signal);
  return r === "unknown" ? dohNs(domain, signal) : r;
}

// Brandability score 0-100 from common domain-naming heuristics: length (short is better),
// no hyphens/digits, pronounceability (vowel balance, no long consonant clusters), and a bonus when
// the .com is free. A transparent heuristic for ranking — not a market appraisal.
function scoreName(name: string, tlds: Record<string, Status>): number {
  let s = 70;
  const len = name.length;
  if (len <= 3) s += 6;
  else if (len <= 6) s += 20;
  else if (len <= 9) s += 10;
  else if (len <= 12) s -= 5;
  else s -= 20;
  if (/\d/.test(name)) s -= 25;
  if (name.includes("-")) s -= 25;
  const vowels = (name.match(/[aeiouy]/g) ?? []).length;
  const ratio = len ? vowels / len : 0;
  if (ratio >= 0.3 && ratio <= 0.6) s += 8;
  else if (ratio < 0.2 || ratio > 0.7) s -= 10;
  const clusters = name.match(/[bcdfghjklmnpqrstvwxz]{4,}/g);
  if (clusters) s -= clusters.length * 8;
  if (/(.)\1\1/.test(name)) s -= 8;
  if (tlds.com === "free") s += 12;
  return Math.max(0, Math.min(100, Math.round(s)));
}

const cell = (s: Status | undefined) => (s === "free" ? "✅" : s === "taken" ? "❌" : "—");
const freeTlds = (tlds: Record<string, Status>) =>
  Object.entries(tlds).filter(([, v]) => v === "free").map(([k]) => "." + k).join(" ") || "—";

function huntSection(hunt: Hunt, hits: Hit[]): string {
  const cols = [...hunt.requiredTlds, ...hunt.bonusTlds];
  const rows = hits.map(
    (h) => `| ${h.shortlisted ? "⭐ " : ""}${h.name} | ${h.score} | ${cols.map((t) => cell(h.tlds[t])).join(" | ")} |`,
  );
  return [
    `## ${hunt.label}`,
    "",
    `_${hunt.prompt}_`,
    `_Required (all free): ${hunt.requiredTlds.map((t) => "." + t).join(" ")} · Bonus: ${hunt.bonusTlds.map((t) => "." + t).join(" ") || "none"} · ${hits.length} found · ranked by brandability score_`,
    "",
    `| Name | Score | ${cols.map((t) => `.${t}`).join(" | ")} |`,
    `|${" --- |".repeat(cols.length + 2)}`,
    ...rows,
    "",
  ].join("\n");
}

function shortlistSection(items: ShortlistItem[]): string {
  if (items.length === 0) return "";
  const rows = items
    .slice()
    .sort((a, b) => b.score - a.score)
    .map((i) => `| ${i.name} | ${i.score} | ${freeTlds(i.tlds)} | ${i.note ?? ""} |`);
  return ["## ⭐ Shortlist", "", "| Name | Score | Free on | Note |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
}

export default async function plugin(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    // [0] original single-hunt table (shipped in 0.1.0); MUST stay byte-identical. Dropped at [1].
    `CREATE TABLE IF NOT EXISTS names (
      name TEXT PRIMARY KEY,
      qualified INTEGER NOT NULL,
      tlds TEXT NOT NULL,
      checked_at INTEGER NOT NULL
    )`,
    `DROP TABLE IF EXISTS names`,
    `CREATE TABLE names (
      hunt_id TEXT NOT NULL, name TEXT NOT NULL, qualified INTEGER NOT NULL,
      tlds TEXT NOT NULL, checked_at INTEGER NOT NULL, PRIMARY KEY (hunt_id, name)
    )`,
    `CREATE TABLE hunts (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, prompt TEXT NOT NULL,
      required TEXT NOT NULL, bonus TEXT NOT NULL, running INTEGER NOT NULL, created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE shortlist (
      name TEXT PRIMARY KEY, hunt_id TEXT, tlds TEXT NOT NULL, note TEXT, added_at INTEGER NOT NULL
    )`,
  ]);

  const q = {
    hunts: db.prepare("SELECT * FROM hunts ORDER BY created_at ASC"),
    hunt: db.prepare("SELECT * FROM hunts WHERE id = ?"),
    insertHunt: db.prepare(
      "INSERT INTO hunts (id, label, prompt, required, bonus, running, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ),
    updateHunt: db.prepare("UPDATE hunts SET label = ?, prompt = ?, required = ?, bonus = ? WHERE id = ?"),
    setRunning: db.prepare("UPDATE hunts SET running = ? WHERE id = ?"),
    deleteHunt: db.prepare("DELETE FROM hunts WHERE id = ?"),
    seen: db.prepare("SELECT 1 FROM names WHERE hunt_id = ? AND name = ?"),
    insertName: db.prepare(
      "INSERT OR REPLACE INTO names (hunt_id, name, qualified, tlds, checked_at) VALUES (?, ?, ?, ?, ?)",
    ),
    deleteNames: db.prepare("DELETE FROM names WHERE hunt_id = ?"),
    checked: db.prepare("SELECT COUNT(*) AS n FROM names WHERE hunt_id = ?"),
    found: db.prepare("SELECT COUNT(*) AS n FROM names WHERE hunt_id = ? AND qualified = 1"),
    hits: db.prepare(
      "SELECT name, tlds, checked_at FROM names WHERE hunt_id = ? AND qualified = 1 ORDER BY checked_at ASC",
    ),
    nameAny: db.prepare("SELECT tlds, hunt_id FROM names WHERE name = ? ORDER BY checked_at DESC LIMIT 1"),
    shortlistAll: db.prepare("SELECT name, hunt_id, tlds, note, added_at FROM shortlist ORDER BY added_at DESC"),
    shortlistNames: db.prepare("SELECT name FROM shortlist"),
    shortlistSet: db.prepare(
      "INSERT OR REPLACE INTO shortlist (name, hunt_id, tlds, note, added_at) VALUES (?, ?, ?, ?, ?)",
    ),
    shortlistDel: db.prepare("DELETE FROM shortlist WHERE name = ?"),
  };

  const rowToHunt = (r: any): Hunt => ({
    id: r.id,
    label: r.label,
    prompt: r.prompt,
    requiredTlds: JSON.parse(r.required),
    bonusTlds: JSON.parse(r.bonus),
    running: !!r.running,
    createdAt: r.created_at,
  });
  const listHunts = (): Hunt[] => (q.hunts.all() as any[]).map(rowToHunt);
  const getHunt = (id: string): Hunt | null => {
    const r = q.hunt.get(id);
    return r ? rowToHunt(r) : null;
  };
  const shortlistSet = (): Set<string> =>
    new Set((q.shortlistNames.all() as { name: string }[]).map((r) => r.name));
  const hitsOf = (id: string): Hit[] => {
    const starred = shortlistSet();
    return (q.hits.all(id) as { name: string; tlds: string; checked_at: number }[])
      .map((r) => {
        const tlds = JSON.parse(r.tlds) as Record<string, Status>;
        return { name: r.name, tlds, at: r.checked_at, score: scoreName(r.name, tlds), shortlisted: starred.has(r.name) };
      })
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  };
  const listShortlist = (): ShortlistItem[] =>
    (q.shortlistAll.all() as { name: string; hunt_id: string | null; tlds: string; note: string | null; added_at: number }[]).map(
      (r) => {
        const tlds = JSON.parse(r.tlds) as Record<string, Status>;
        return { name: r.name, huntId: r.hunt_id, tlds, score: scoreName(r.name, tlds), note: r.note, addedAt: r.added_at };
      },
    );
  // Add/remove a name on the shortlist; snapshots its TLD results from whatever hunt last checked it.
  const setShortlist = (name: string, on: boolean, huntId?: string | null, note?: string): boolean => {
    const n = normalizeName(name);
    if (!n) return false;
    if (!on) {
      q.shortlistDel.run(n);
      return true;
    }
    const row = q.nameAny.get(n) as { tlds: string; hunt_id: string } | undefined;
    q.shortlistSet.run(n, huntId ?? row?.hunt_id ?? null, row?.tlds ?? "{}", note ?? null, Date.now());
    return true;
  };
  const countsOf = (id: string) => ({
    checked: (q.checked.get(id) as { n: number }).n,
    found: (q.found.get(id) as { n: number }).n,
  });

  // Seed a starter hunt so a fresh install isn't empty.
  if (listHunts().length === 0) {
    q.insertHunt.run(
      randomUUID(),
      DEFAULT_HUNT.label,
      DEFAULT_HUNT.prompt,
      JSON.stringify(DEFAULT_HUNT.requiredTlds),
      JSON.stringify(DEFAULT_HUNT.bonusTlds),
      0,
      Date.now(),
    );
  }

  async function resolveTarget(
    threadId: string | undefined,
  ): Promise<{ path: string; hostId: string | null; rootPath: string } | null> {
    if (!threadId) return (await bb.storage.kv.get("target")) ?? null;
    try {
      const thread = await bb.sdk.threads.get({ threadId, include: "environment" });
      const env = "environment" in thread ? thread.environment : null;
      if (!env) return (await bb.storage.kv.get("target")) ?? null;
      const detail = await bb.sdk.environments.get({ environmentId: env.id });
      if (!detail.path) return (await bb.storage.kv.get("target")) ?? null;
      const target = { path: `${detail.path}/domains.md`, hostId: detail.hostId ?? null, rootPath: detail.path };
      await bb.storage.kv.set("target", target);
      return target;
    } catch {
      return (await bb.storage.kv.get("target")) ?? null;
    }
  }

  async function writeMarkdown(threadId: string | undefined): Promise<string | null> {
    const target = await resolveTarget(threadId);
    if (!target) return null;
    const hunts = listHunts();
    const sections = [shortlistSection(listShortlist())].filter(Boolean);
    sections.push(hunts.length === 0 ? "_No hunts yet._\n" : hunts.map((h) => huntSection(h, hitsOf(h.id))).join("\n"));
    const content = `# Available domains\n\n_Updated ${new Date().toISOString()} · ✅ free · ❌ taken · — unknown · Score = brandability 0-100_\n\n${sections.join("\n")}`;
    try {
      await bb.sdk.files.write({ path: target.path, rootPath: target.rootPath, content });
    } catch (e) {
      bb.log.warn(`could not write ${target.path}: ${String(e)}`);
    }
    return target.path;
  }

  function huntSummary(): string {
    const hunts = listHunts();
    if (hunts.length === 0) return "No hunts. Create one in the Domains panel.";
    return hunts
      .map((h) => {
        const c = countsOf(h.id);
        return `• [${h.id}] "${h.label}" — ${h.running ? "RUNNING" : "stopped"} — ${c.found} found / ${c.checked} checked — required ${h.requiredTlds.join("+")}${h.bonusTlds.length ? ` bonus ${h.bonusTlds.join("+")}` : ""} — prompt: ${h.prompt}`;
      })
      .join("\n");
  }

  async function runCheck(huntId: string, rawNames: string[], threadId: string | undefined, signal: AbortSignal) {
    const hunt = getHunt(huntId);
    if (!hunt) return { error: `No hunt with id ${huntId}.` as const };
    const seen = new Set<string>();
    const results: { name: string; outcome: "qualified" | "rejected" | "repeat" | "invalid"; tlds: Record<string, Status> }[] = [];

    for (const raw of rawNames) {
      const name = normalizeName(raw);
      if (!name) {
        results.push({ name: raw, outcome: "invalid", tlds: {} });
        continue;
      }
      if (seen.has(name) || q.seen.get(huntId, name)) {
        results.push({ name, outcome: "repeat", tlds: {} });
        continue;
      }
      seen.add(name);
      const tlds: Record<string, Status> = {};
      for (const tld of hunt.requiredTlds) tlds[tld] = await available(`${name}.${tld}`, signal);
      const qualified = hunt.requiredTlds.every((t) => tlds[t] === "free");
      if (qualified) for (const tld of hunt.bonusTlds) tlds[tld] = await available(`${name}.${tld}`, signal);
      q.insertName.run(huntId, name, qualified ? 1 : 0, JSON.stringify(tlds), Date.now());
      results.push({ name, outcome: qualified ? "qualified" : "rejected", tlds });
    }

    const path = await writeMarkdown(threadId);
    bb.realtime.publish("update", { at: Date.now() });
    return { hunt: getHunt(huntId)!, results, path, ...countsOf(huntId) };
  }

  bb.rpc.register(rpcContract, {
    async state() {
      const target = await resolveTarget(undefined);
      return {
        hunts: listHunts().map((h) => ({ ...h, ...countsOf(h.id), hits: hitsOf(h.id) })),
        shortlist: listShortlist(),
        targetPath: target?.path ?? null,
      };
    },
    async setShortlist({ name, huntId, on, note }) {
      setShortlist(name, on, huntId, note);
      await writeMarkdown(undefined);
      bb.realtime.publish("update", { at: Date.now() });
      return { ok: true };
    },
    async createHunt(input) {
      const id = randomUUID();
      q.insertHunt.run(id, input.label, input.prompt, JSON.stringify(input.requiredTlds), JSON.stringify(input.bonusTlds), 0, Date.now());
      bb.realtime.publish("update", { at: Date.now() });
      return { id };
    },
    async updateHunt({ id, label, prompt, requiredTlds, bonusTlds }) {
      q.updateHunt.run(label, prompt, JSON.stringify(requiredTlds), JSON.stringify(bonusTlds), id);
      await writeMarkdown(undefined);
      bb.realtime.publish("update", { at: Date.now() });
      return { ok: true };
    },
    async setRunning({ id, running }) {
      q.setRunning.run(running ? 1 : 0, id);
      bb.realtime.publish("update", { at: Date.now() });
      return { ok: true };
    },
    async clearHunt({ id }) {
      q.deleteNames.run(id);
      await writeMarkdown(undefined);
      bb.realtime.publish("update", { at: Date.now() });
      return { ok: true };
    },
    async deleteHunt({ id }) {
      q.deleteNames.run(id);
      q.deleteHunt.run(id);
      await writeMarkdown(undefined);
      bb.realtime.publish("update", { at: Date.now() });
      return { ok: true };
    },
  });

  bb.agents.registerTool({
    name: "domain_hunt",
    description:
      "Check candidate domain names for one hunt, and/or list all hunts. Multiple hunts run in parallel, " +
      "each with its own prompt and TLD rules. Call with no `names` to list every hunt (id, prompt, running, counts). " +
      "Call with { huntId, names } to check a batch of bare names (no TLD) for that hunt: the plugin checks the " +
      "hunt's required TLDs (all must be free to qualify) plus bonus TLDs, records the free ones in domains.md, and " +
      "returns which qualified, which to skip as repeats, and the full hunt list. " +
      "Drive every RUNNING hunt in parallel: for each one, generate NEW names that fit ITS prompt (avoid repeats) and " +
      "call again. Keep going while a hunt is running; stop a hunt when it is no longer running or the user stops you.",
    presentation: { label: { pending: "Checking domains", completed: "Checked domains" } },
    parameters: z.object({
      huntId: z.string().optional().describe("Which hunt to check names for (from the hunt list). Required with `names`."),
      names: z.array(z.string()).min(1).max(50).optional().describe("Bare candidate names, no TLD. Omit to just list hunts."),
    }),
    async execute({ huntId, names }, { threadId, signal }) {
      if (!names) return `Hunts:\n${huntSummary()}`;
      let targetId = huntId;
      if (!targetId) {
        // No huntId given: default to the single running hunt, else the only hunt; otherwise ask.
        const hunts = listHunts();
        const running = hunts.filter((h) => h.running);
        if (running.length === 1) targetId = running[0].id;
        else if (hunts.length === 1) targetId = hunts[0].id;
        else return `Pass huntId (more than one hunt). Hunts:\n${huntSummary()}`;
      }
      const r = await runCheck(targetId, names, threadId, signal);
      if ("error" in r) return `${r.error}\n\nHunts:\n${huntSummary()}`;
      const fmt = (t: Record<string, Status>) => Object.entries(t).map(([k, v]) => `.${k} ${v}`).join(", ");
      const qualified = r.results
        .filter((x) => x.outcome === "qualified")
        .map((x) => ({ ...x, score: scoreName(x.name, x.tlds) }))
        .sort((a, b) => b.score - a.score);
      const repeats = r.results.filter((x) => x.outcome === "repeat").map((x) => x.name);
      const lines = [
        `Hunt "${r.hunt.label}" [${r.hunt.id}]: ${qualified.length} qualifying this batch (total ${r.found} found / ${r.checked} checked). Ranked by brandability score 0-100.`,
        ...qualified.map((x) => `  ✓ ${x.name} (score ${x.score}) — ${fmt(x.tlds)}`),
        repeats.length ? `Already seen (skip): ${repeats.join(", ")}` : "",
        r.path ? `domains.md: ${r.path}` : "No workspace resolved; results kept in the plugin only.",
        r.hunt.running ? "This hunt is running — generate more NEW names for it and call again." : "This hunt is stopped.",
        "To add favourites to the shortlist when the user asks, use the domain_shortlist tool.",
        "",
        "All hunts:",
        huntSummary(),
      ].filter(Boolean);
      return lines.join("\n");
    },
  });

  bb.agents.registerTool({
    name: "domain_shortlist",
    description:
      "Manage the user's domain shortlist — the curated favourites the user picks by talking to you. " +
      "When the user says to add or remove names (e.g. \"add borivoj and hodislav to the shortlist\"), call this with " +
      "`add` and/or `remove` (bare names, no TLD). An optional `note` is attached to the added names. " +
      "Call with no arguments to read the current shortlist. The shortlist and its brandability scores appear in the " +
      "Domains panel and at the top of domains.md.",
    presentation: { label: { pending: "Updating shortlist", completed: "Updated shortlist" } },
    parameters: z.object({
      add: z.array(z.string()).max(50).optional().describe("Names to add to the shortlist."),
      remove: z.array(z.string()).max(50).optional().describe("Names to remove from the shortlist."),
      note: z.string().max(200).optional().describe("Optional note attached to the added names."),
    }),
    async execute({ add, remove, note }) {
      (add ?? []).forEach((n) => setShortlist(n, true, undefined, note));
      (remove ?? []).forEach((n) => setShortlist(n, false));
      if ((add && add.length) || (remove && remove.length)) {
        await writeMarkdown(undefined);
        bb.realtime.publish("update", { at: Date.now() });
      }
      const items = listShortlist();
      if (items.length === 0) return "Shortlist is empty.";
      return [
        `Shortlist (${items.length}), by score:`,
        ...items
          .slice()
          .sort((a, b) => b.score - a.score)
          .map((i) => `  ⭐ ${i.name} (score ${i.score}) — free on ${freeTlds(i.tlds)}${i.note ? ` — ${i.note}` : ""}`),
      ].join("\n");
    },
  });

  const allOr = (id: string | undefined, fn: (h: Hunt) => void) => {
    const hunts = id ? ([getHunt(id)].filter(Boolean) as Hunt[]) : listHunts();
    hunts.forEach(fn);
    bb.realtime.publish("update", { at: Date.now() });
    return hunts.length;
  };

  bb.cli.register(
    defineCli({
      name: "domains",
      summary: "Domain Hunter: status and control of parallel domain hunts.",
      commands: {
        add: cliCommand({
          summary: "Create a new hunt.",
          options: {
            label: { type: "string", required: true, description: "Hunt name" },
            prompt: { type: "string", required: true, description: "What the LLM should generate" },
            required: { type: "string", default: "sk,cz", description: "Required TLDs (comma-separated, all must be free)" },
            bonus: { type: "string", default: "com,ai", description: "Bonus TLDs (comma-separated)" },
          },
          async run(input) {
            const req = splitTlds(input.options.required);
            if (!input.options.label.trim() || !input.options.prompt.trim() || req.length === 0)
              return { exitCode: 1, stderr: "label, prompt and at least one required TLD are needed" };
            const id = randomUUID();
            q.insertHunt.run(id, input.options.label.trim(), input.options.prompt.trim(), JSON.stringify(req), JSON.stringify(splitTlds(input.options.bonus)), 0, Date.now());
            bb.realtime.publish("update", { at: Date.now() });
            return { exitCode: 0, stdout: id };
          },
        }),
        rm: cliCommand({
          summary: "Delete a hunt by id.",
          positionals: [{ name: "id", description: "Hunt id", required: true }],
          async run(input) {
            q.deleteNames.run(input.positionals.id);
            q.deleteHunt.run(input.positionals.id);
            await writeMarkdown(undefined);
            bb.realtime.publish("update", { at: Date.now() });
            return { exitCode: 0, stdout: "deleted" };
          },
        }),
        shortlist: cliCommand({
          summary: "List the shortlisted domains by score.",
          async run() {
            const items = listShortlist().sort((a, b) => b.score - a.score);
            return {
              exitCode: 0,
              stdout: items.length
                ? items.map((i) => `⭐ ${i.name} (score ${i.score}) — free on ${freeTlds(i.tlds)}${i.note ? ` — ${i.note}` : ""}`).join("\n")
                : "shortlist is empty",
            };
          },
        }),
        status: cliCommand({
          summary: "List every hunt with its prompt and how many domains it found.",
          async run() {
            const target = await resolveTarget(undefined);
            return {
              exitCode: 0,
              stdout: `${huntSummary()}\n\ndomains.md: ${target?.path ?? "(not written yet — run from a thread)"}`,
            };
          },
        }),
        start: cliCommand({
          summary: "Mark a hunt (or all) as running.",
          positionals: [{ name: "id", description: "Hunt id; omit for all hunts" }],
          async run(input) {
            const n = allOr(input.positionals.id, (h) => q.setRunning.run(1, h.id));
            return { exitCode: 0, stdout: `started ${n} hunt(s)` };
          },
        }),
        stop: cliCommand({
          summary: "Mark a hunt (or all) as stopped.",
          positionals: [{ name: "id", description: "Hunt id; omit for all hunts" }],
          async run(input) {
            const n = allOr(input.positionals.id, (h) => q.setRunning.run(0, h.id));
            return { exitCode: 0, stdout: `stopped ${n} hunt(s)` };
          },
        }),
        clear: cliCommand({
          summary: "Forget checked names for a hunt (or all) and rewrite domains.md.",
          positionals: [{ name: "id", description: "Hunt id; omit for all hunts" }],
          async run(input) {
            const n = allOr(input.positionals.id, (h) => q.deleteNames.run(h.id));
            await writeMarkdown(undefined);
            return { exitCode: 0, stdout: `cleared ${n} hunt(s)` };
          },
        }),
      },
    }),
  );
}
