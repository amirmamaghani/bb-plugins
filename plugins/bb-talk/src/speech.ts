// Turns an agent's Markdown into short sentences to read aloud, and reads them with the browser's own voices.

/** Readable text for one line or sentence; null when there is nothing to say. */
export function flatten(text: string): string | null {
  const plain = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|>|\d+[.)])\s+/, "")
    .replace(/[`*_~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(plain) ? plain : null;
}

const MAX = 160; // a voice needs seconds per sentence, so long ones are cut: the first part can play while the rest is still being made

/** Cuts a long sentence into parts of at most MAX characters, preferring a comma or similar, else a space. */
export function chunks(text: string): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > MAX) {
    const head = rest.slice(0, MAX + 1);
    let cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "), head.lastIndexOf(" – "));
    if (cut < MAX / 3) cut = head.lastIndexOf(" ");
    if (cut < 1) cut = MAX;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Feeds text as it streams in; `say` gets each finished sentence. Code blocks are skipped. */
export function sentences(say: (sentence: string) => void) {
  let pending = "";
  let fenced = false;
  function drain(all: boolean) {
    // A sentence ends at . ! ? … followed by a space, or at a line end.
    const boundary = /[.!?…]+["')\]]*\s+|\n/g;
    let from = 0;
    for (let m = boundary.exec(pending); m; m = boundary.exec(pending)) {
      const piece = pending.slice(from, m.index + m[0].length);
      from = m.index + m[0].length;
      emit(piece);
    }
    pending = pending.slice(from);
    if (all && pending.trim()) emit(pending);
    if (all) pending = "";
  }
  function emit(piece: string) {
    if (piece.trim().startsWith("```")) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const clean = flatten(piece);
    if (clean) chunks(clean).forEach(say);
  }
  return {
    push(delta: string) {
      pending += delta;
      drain(false);
    },
    flush() {
      drain(true);
    },
  };
}

/** Some webviews, such as the mobile app, have no browser voice at all; then only the server voice can read. */
const hasBrowserVoice = () => typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";

function pick(language: string, name: string): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices();
  const wanted = name.trim().toLowerCase();
  if (wanted) {
    const named = voices.find((v) => v.name.toLowerCase().includes(wanted));
    if (named) return named;
  }
  const has = (code: string) => voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(code));
  // The voices belong to the device the browser runs on; Slovak falls back to the close Czech one, then to the device default.
  const match = has(language.toLowerCase());
  const close = match.length || language !== "sk" ? match : has("cs");
  return close.find((v) => v.localService) ?? close[0];
}

type Server = { audio: HTMLAudioElement; fetch: (text: string) => Promise<string | null> };

/**
 * Reads sentences one after another. With a server voice each sentence is requested as soon as it arrives, so the next one
 * is ready while the previous plays; a sentence the server cannot make is read by the browser voice instead.
 * `idle` fires whenever the queue runs dry, `busy` when it starts again.
 */
export function speaker(language: string, voice: string, idle: () => void, busy: () => void, server?: Server) {
  const queue: { text: string; audio: Promise<string | null> }[] = [];
  let running = false;
  let stopped = false;

  const browser = (sentence: string) =>
    new Promise<void>((done) => {
      if (!hasBrowserVoice()) return done();
      const utterance = new SpeechSynthesisUtterance(sentence);
      const chosen = pick(language, voice);
      if (chosen) utterance.voice = chosen;
      utterance.lang = chosen?.lang ?? language;
      utterance.onend = utterance.onerror = () => done();
      speechSynthesis.speak(utterance);
    });
  const play = (data: string) =>
    new Promise<void>((done, fail) => {
      const audio = server!.audio;
      audio.onended = () => done();
      audio.onerror = () => fail(new Error("playback failed"));
      audio.src = "data:audio/wav;base64," + data;
      audio.play().catch(fail);
    });

  async function loop() {
    running = true;
    busy();
    while (queue.length && !stopped) {
      const item = queue[0];
      const data = await item.audio;
      if (stopped) break;
      await (data ? play(data).catch(() => browser(item.text)) : browser(item.text));
      queue.shift();
    }
    running = false;
    if (!stopped) idle();
  }

  return {
    say(sentence: string) {
      if (stopped) return;
      queue.push({ text: sentence, audio: server ? server.fetch(sentence).catch(() => null) : Promise.resolve(null) });
      if (!running) void loop();
    },
    get pending() {
      return queue.length;
    },
    cancel() {
      stopped = true;
      queue.length = 0;
      server?.audio.pause();
      server?.audio.onended?.(new Event("ended")); // releases a sentence that is playing
      if (hasBrowserVoice()) speechSynthesis.cancel();
    },
  };
}
