// Server-side reading voice: Supertonic 3 (open-weight, on-device, 31 languages) in its own Python environment.
// Everything lives in one folder, is installed automatically the first time it is needed, and can be deleted by removing that folder.
import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const run = promisify(execFile);

type Worker = { proc: ChildProcessByStdio<Writable, Readable, null>; ready: Promise<void>; pending: Map<number, { ok: (audio: string) => void; fail: (e: Error) => void }> };
export type Status = { state: "missing" | "installing" | "ready" | "error"; message: string };

// Reads one JSON request per line on stdin, answers with one JSON line holding a base64 WAV.
const WORKER = `import sys, json, io, wave, base64
import numpy as np
import supertonic as s

tts = s.TTS(auto_download=True)
styles = {}
print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    req = json.loads(line)
    try:
        voice = req["voice"]
        if voice not in styles:
            styles[voice] = tts.get_voice_style(voice)
        wav, _ = tts.synthesize(req["text"], voice_style=styles[voice], lang=req["lang"], speed=float(req["speed"]))
        pcm = (np.clip(wav.squeeze(), -1, 1) * 32767).astype("<i2")
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(tts.sample_rate)
            w.writeframes(pcm.tobytes())
        out = {"id": req["id"], "audio": base64.b64encode(buf.getvalue()).decode()}
    except Exception as e:
        out = {"id": req["id"], "error": str(e)}
    print(json.dumps(out), flush=True)
`;

const exists = (path: string) => access(path).then(() => true, () => false);
const SPEAK_TIMEOUT = 60_000;
const INSTALL_TIMEOUT = 20 * 60_000;

export function supertonic(dir: string) {
  const windows = process.platform === "win32";
  const python = join(dir, "venv", windows ? "Scripts/python.exe" : "bin/python");
  const script = join(dir, "worker.py");
  const marker = join(dir, "installed");
  const env = { ...process.env, HF_HOME: join(dir, "models"), PYTHONUNBUFFERED: "1" };

  let status: Status = { state: "missing", message: "Not installed yet." };
  let installing: Promise<void> | undefined;
  let worker: Worker | undefined;
  let counter = 0;

  /** A Python between 3.10 and 3.13 (the range the speech runtime supports), or uv, which can fetch one. */
  async function findPython(): Promise<string[] | null> {
    for (const name of ["python3.12", "python3.13", "python3.11", "python3.10", "python3", "python"]) {
      try {
        const { stdout } = await run(name, ["-c", "import sys; print(sys.version_info[0]*100+sys.version_info[1])"]);
        const version = Number(stdout.trim());
        if (version >= 310 && version <= 313) return [name];
      } catch {}
    }
    try {
      await run("uv", ["--version"]);
      return ["uv"];
    } catch {
      return null;
    }
  }

  async function install() {
    status = { state: "installing", message: "Installing the reading voice (a few hundred MB, a few minutes)…" };
    await mkdir(dir, { recursive: true });
    await writeFile(script, WORKER);
    if (!(await exists(python))) {
      const found = await findPython();
      if (!found) throw new Error("Needs Python 3.10 to 3.13 or uv. Install one of them, or set the reading engine to browser.");
      const venv = join(dir, "venv");
      if (found[0] === "uv") await run("uv", ["venv", "--python", "3.12", venv], { timeout: INSTALL_TIMEOUT });
      else await run(found[0], ["-m", "venv", venv], { timeout: INSTALL_TIMEOUT });
    }
    await run(python, ["-m", "ensurepip", "--upgrade"], { timeout: INSTALL_TIMEOUT }).catch(() => {}); // uv venvs have no pip
    try {
      await run(python, ["-m", "pip", "install", "--quiet", "supertonic"], { timeout: INSTALL_TIMEOUT, env });
    } catch {
      await run("uv", ["pip", "install", "--quiet", "--python", python, "supertonic"], { timeout: INSTALL_TIMEOUT, env });
    }
    status = { state: "installing", message: "Downloading the voice model…" };
    const w = start();
    await w.ready; // the worker downloads the model on its first start
    await writeFile(marker, new Date().toISOString());
    status = { state: "ready", message: "Ready." };
  }

  function start(): Worker {
    const proc = spawn(python, [script], { env, stdio: ["pipe", "pipe", "ignore"] });
    const pending = new Map<number, { ok: (audio: string) => void; fail: (e: Error) => void }>();
    let markReady: () => void;
    let markFailed: (e: Error) => void;
    const ready = new Promise<void>((res, rej) => ((markReady = res), (markFailed = rej)));
    ready.catch(() => {});
    createInterface({ input: proc.stdout }).on("line", (line) => {
      try {
        const message = JSON.parse(line) as { ready?: boolean; id?: number; audio?: string; error?: string };
        if (message.ready) return markReady();
        const entry = message.id === undefined ? undefined : pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id!);
        if (message.audio) entry.ok(message.audio);
        else entry.fail(new Error(message.error ?? "no audio"));
      } catch {}
    });
    proc.on("exit", () => {
      const error = new Error("The voice process stopped.");
      markFailed(error);
      pending.forEach((p) => p.fail(error));
      if (worker?.proc === proc) worker = undefined;
    });
    const made: Worker = { proc, ready, pending };
    worker = made;
    return made;
  }

  return {
    get status() {
      return status;
    },
    /** Starts the install in the background if it has not run yet; never throws. */
    setup() {
      if (status.state === "missing") {
        installing = (async () => {
          if (await exists(marker)) {
            await writeFile(script, WORKER); // an update of the plugin may come with a newer worker script
            status = { state: "ready", message: "Ready." };
          } else await install();
        })().catch((error) => {
          status = { state: "error", message: error instanceof Error ? error.message.split("\n")[0] : String(error) };
        });
      }
      return installing;
    },
    /** WAV audio as base64, or null while the voice is not ready so the caller can fall back to the browser voice. */
    async speak(text: string, voice: string, lang: string, speed: number): Promise<string | null> {
      if (status.state !== "ready") return null;
      const clean = text.trim().slice(0, 1500);
      if (!clean || !/^[A-Za-z0-9_-]{1,20}$/.test(voice) || !/^[a-z]{2,3}$/.test(lang)) return null;
      const w = worker ?? start();
      await Promise.race([w.ready, new Promise((_, no) => setTimeout(no, 90_000, new Error("The voice did not start.")))]).catch(() => w.proc.kill());
      if (worker !== w) return null; // it did not start or has stopped; the next sentence starts a fresh one
      const id = ++counter;
      return new Promise<string>((ok, fail) => {
        const timer = setTimeout(() => (w.pending.delete(id), fail(new Error("Timed out."))), SPEAK_TIMEOUT);
        w.pending.set(id, { ok: (a) => (clearTimeout(timer), ok(a)), fail: (e) => (clearTimeout(timer), fail(e)) });
        w.proc.stdin.write(JSON.stringify({ id, text: clean, voice, lang, speed }) + "\n");
      }).catch(() => null);
    },
  };
}
