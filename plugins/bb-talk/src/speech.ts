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
    if (clean) say(clean);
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

/** A queue of sentences read one after another. `idle` fires whenever the queue runs dry. */
export function speaker(language: string, voice: string, idle: () => void, busy: () => void) {
  let queued = 0;
  let stopped = false;
  return {
    say(sentence: string) {
      if (stopped) return;
      const utterance = new SpeechSynthesisUtterance(sentence);
      const chosen = pick(language, voice);
      if (chosen) utterance.voice = chosen;
      utterance.lang = chosen?.lang ?? language;
      const finish = () => {
        queued = Math.max(0, queued - 1);
        if (!stopped && queued === 0) idle();
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      if (queued++ === 0) busy();
      speechSynthesis.speak(utterance);
    },
    get pending() {
      return queued;
    },
    cancel() {
      stopped = true;
      queued = 0;
      speechSynthesis.cancel();
    },
  };
}
