import type { Language } from "./assets";
type Mode = "refine" | "live" | "final";

export type Start = {
  type: "start";
  candidates: Record<string, Language>;
  mode: Mode;
  glossary: string;
};
export type Input = Start | { type: "audio"; data: Float32Array } | { type: "finish" };
export type Output = { type: "language" | "preview" | "result" | "error" | "load"; value: string };
type Word = { text: string; join?: boolean };
type Native = Record<string, (...args: number[]) => number> & { memory: WebAssembly.Memory };

// This closure also runs in an isolated worker. Keep imports type-only.
// The host supplies compressed model files and receives only transcript events.
export function engine(send: (event: Output) => void, load: (id: string) => Promise<ArrayBuffer>) {
  let x: Native;
  let vad: Uint8Array;
  let lid = 0,
    model = 0,
    session = 0;
  let pack = "";
  let settings: Start;
  let language = "";
  let frozen: Word[] = [],
    partial: Word[] = [];
  let frames: Float32Array[] = [];
  let length = 0,
    nextCheck = 0;

  async function inflate(id: string) {
    const stream = new Blob([await load(id)]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function withBytes<T>(bytes: Uint8Array, run: (ptr: number) => T): T {
    const ptr = x.tinyasr_alloc(bytes.length);
    try {
      new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
      return run(ptr);
    } finally {
      x.tinyasr_dealloc(ptr, bytes.length);
    }
  }
  function string<T>(value: string, fn: (p: number) => T) {
    return withBytes(new TextEncoder().encode(value + "\0"), fn);
  }
  function read(ptr: number) {
    if (!ptr) throw new Error("The decoder returned an empty response.");
    const bytes = new Uint8Array(x.memory.buffer);
    return new TextDecoder().decode(bytes.subarray(ptr, bytes.indexOf(0, ptr)));
  }
  function samples<T>(v: Float32Array, fn: (p: number, n: number) => T) {
    return withBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), (p) => fn(p, v.length));
  }
  async function init(auto: boolean) {
    if (!x) {
      const wasm = new WebAssembly.Module(await load("tinyasr"));
      x = new WebAssembly.Instance(wasm, { env: { now: () => performance.now() / 1000 } })
        .exports as Native;
      vad = await inflate("silero_vad");
    }
    if (auto && !lid) {
      const bytes = await inflate("tinylid");
      lid = withBytes(bytes, (p) => x.tinylid_load(p, bytes.length));
      if (!lid || withBytes(vad, (v) => x.tinylid_set_vad(lid, v, vad.length)) !== 0)
        throw new Error("Could not start language detection.");
    }
  }
  function identify() {
    // Limit detection to a rolling speech sample so an initial pause can expire.
    const clip = new Float32Array(Math.min(length, 6 * 16000));
    let cursor = clip.length;
    for (let i = frames.length - 1; cursor > 0; i--) {
      const f = frames[i];
      const start = Math.max(0, cursor - f.length);
      clip.set(f.subarray(Math.max(0, f.length - cursor)), start);
      cursor = start;
    }
    const keys = Object.keys(settings.candidates);
    const detectorCodes = keys.map((k) => {
      if (k === "ckb" || k === "kmr") return settings.candidates[k].decoder;
      return k === "nn" ? "no" : k;
    });
    return samples(clip, (p, n) =>
      string(detectorCodes.join(","), (codes) =>
        withBytes(new Uint8Array(64), (out) => {
          if (x.tinylid_detect(lid, p, n, codes, out, 64, 0) !== 1) return "";
          const pick = read(out);
          return keys[detectorCodes.indexOf(pick)] ?? "";
        }),
      ),
    );
  }
  function open(live: boolean) {
    const id = string(settings.candidates[language].decoder, (code) =>
      live
        ? x.tinyasr_session_new(model, code, x.tinyasr_clock(), 1, 0, 0, 0)
        : x.tinyasr_file_new(model, code, 4, 0, 0),
    );
    if (!id) throw new Error("The model could not open this language.");
    if (settings.glossary)
      string(settings.glossary, (ptr) => {
        if (live) x.tinyasr_session_set_context(id, ptr, 0, 0, 0);
        else x.tinyasr_file_set_context(id, ptr, 0, 0, 0);
      });
    return id;
  }
  async function select(key: string) {
    language = key;
    send({ type: "language", value: key });
    const name = settings.candidates[key].pack;
    if (name !== pack) {
      if (model) x.tinyasr_free(model);
      model = 0;
      pack = "";
      const bytes = await inflate(name);
      model = withBytes(bytes, (a) =>
        withBytes(vad, (v) => x.tinyasr_load(a, bytes.length, v, vad.length, 0, 0)),
      );
      if (!model) throw new Error("Could not initialize the language pack.");
      pack = name;
    }
    if (settings.mode !== "final") session = open(true);
  }
  function text(words: Word[]) {
    return words
      .map((w) => (w.join ? "" : " ") + w.text)
      .join("")
      .trim();
  }
  function update(ptr: number) {
    const events = JSON.parse(read(ptr));
    for (const e of events) {
      if (e.type === "partial") partial = [...e.open, ...e.tail];
      if (e.type === "commit" || e.type === "replace") {
        if (e.type === "replace") frozen = [];
        frozen.push(...e.words);
        partial = [];
      }
    }
    if (events.length) send({ type: "preview", value: text([...frozen, ...partial]) });
  }
  function live(frame: Float32Array) {
    samples(frame, (p, n) => update(x.tinyasr_session_push(session, p, n)));
  }
  function refine() {
    const f = open(false);
    const words: Word[] = [];
    function drain() {
      for (let ptr; (ptr = x.tinyasr_file_next(f));) words.push(...JSON.parse(read(ptr)));
    }
    try {
      for (const frame of frames) {
        samples(frame, (p, n) => x.tinyasr_file_push(f, p, n));
        drain();
      }
      x.tinyasr_file_finish(f);
      drain();
      return text(words);
    } finally {
      x.tinyasr_file_free(f);
    }
  }
  return async (event: Input) => {
    if (event.type === "start") {
      settings = event;
      const codes = Object.keys(settings.candidates);
      if (!codes.length) throw new Error("Add a language before recording.");
      length = 0;
      nextCheck = 2 * 16000;
      language = "";
      await init(codes.length > 1);
      if (codes.length === 1) await select(codes[0]);
      return;
    }
    if (event.type === "audio") {
      length += event.data.length;
      if (length > 16000 * 600) throw new Error("Recording limit reached.");
      if (!language || settings.mode !== "live") frames.push(event.data);
      if (session) live(event.data);
    }
    const last = event.type === "finish";
    if (!language && length && ((settings.mode !== "final" && length >= nextCheck) || last)) {
      // With long trailing silence, search earlier windows at stop as well.
      let choice = identify();
      if (last && !choice && length > 6 * 16000) {
        const saved = frames;
        const total = length;
        frames = [];
        length = 0;
        for (const frame of saved) {
          frames.push(frame);
          length += frame.length;
          if (length >= 5 * 16000) {
            choice = identify();
            if (choice) break;
            frames = [];
            length = 0;
          }
        }
        frames = saved;
        length = total;
      }
      nextCheck = length + 16000;
      if (choice) {
        await select(choice);
        if (session) frames.forEach(live);
        if (settings.mode === "live") frames = [];
      }
    }
    if (!last) return;
    if (session) {
      update(x.tinyasr_session_finish(session));
      x.tinyasr_session_free(session);
      session = 0;
    }
    const result = !language || !length ? "" : settings.mode === "live" ? text(frozen) : refine();
    frames = [];
    frozen = [];
    partial = [];
    settings = { type: "start", candidates: {}, glossary: "", mode: "live" };
    send({ type: "result", value: result });
  };
}
