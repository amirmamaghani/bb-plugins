// The walkie-talkie loop: listen, wait for the send word, send, then read the reply aloud and listen again.
// The microphone is ignored while the agent works or speaks, so noise around you never interrupts it.
import { languages } from "./assets";
import { capture } from "./microphone";
import { ensure } from "./store";
import { sentences, speaker } from "./speech";
import { commandIn, normalize, withoutLastSentence, withoutTrigger } from "./trigger";
import { acquire } from "./worker";

export type Phase = "loading" | "listening" | "waiting" | "speaking";
export type Config = { trigger: string; clearWord: string; undoWord: string; stopWord: string; language: string; voice: string; server: boolean };
export type Poll = { seq: number; chunks: { itemId: string; delta: string }[]; running: boolean };
export type Deps = {
  config: Config;
  text: () => string;
  setText: (text: string) => void;
  submit: () => Promise<void>;
  tail: () => Promise<number>;
  /** WAV audio (base64) for a sentence from the server voice, or null to use the browser voice. */
  speak: (text: string) => Promise<string | null>;
  poll: (after: number) => Promise<Poll>;
  phase: (phase: Phase, percent?: number) => void;
  /** Called once when the session ends, with a message if it ended because of a problem. */
  done: (message?: string) => void;
};

const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const SEND_DELAY = 600; // the send word must stay last for this long, so "davaj" inside a sentence is not lost
const LONG_SILENCE = 16000 * 540; // the recognizer stops at 10 minutes, so an empty session is restarted before that
const POLL_EVERY = 350;

export function talk(deps: Deps) {
  const { trigger, clearWord, undoWord, stopWord, language, voice } = deps.config;
  const words = { send: trigger, clear: clearWord, undo: undoWord, stop: stopWord };
  if (!languages[language]) throw new Error(`Unknown language "${language}". Use a code like sk, cs or en.`);
  if (!normalize(trigger)) throw new Error("Set a send word in the plugin settings.");

  // Browsers only allow speech after a click; a silent utterance made here, in the click, unlocks it for the later replies.
  if (typeof speechSynthesis !== "undefined") speechSynthesis.speak(new SpeechSynthesisUtterance("")); // some app webviews have no browser voice
  const audio = new Audio(SILENCE); // the same element plays every reply, so the unlock carries over
  void audio.play().catch(() => {});

  const abort = new AbortController();
  let dead = false;
  let phase: Phase = "loading";
  let mic: ReturnType<typeof capture> | undefined;
  let worker: ReturnType<typeof acquire> | undefined;
  let speech: ReturnType<typeof speaker> | undefined;
  let base = "";
  let heard = "";
  let frozen = ""; // the part of the recognizer's text that is already in the draft as you left it, after you edited it by hand
  let wroteAt = 0;
  let written: string[] = []; // the last drafts this plugin wrote, to tell its own writes from your edits
  let sent = ""; // the text last sent; the composer's text can still show it for a moment after it was cleared
  let sending = false; // the send word was heard and the recognizer is finishing
  let cycling = false; // an empty session is being restarted
  let samples = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round = 0; // identifies the current wait for the agent, so a skipped one stops polling

  const set = (next: Phase, percent?: number) => {
    phase = next;
    if (!dead) deps.phase(next, percent);
  };
  function stop(message?: string) {
    if (dead) return;
    dead = true;
    round++;
    clearTimeout(timer);
    abort.abort();
    speech?.cancel();
    worker?.close(0);
    deps.done(message);
  }

  /** `start` is the draft to continue from; without it the composer is asked, whose text can still show what was just cleared. */
  function listen(start?: string) {
    if (dead) return;
    base = start ?? deps.text();
    if (start === undefined && sent && base.trim() === sent.trim()) base = "";
    if (base && !/\s$/.test(base)) base += " ";
    heard = "";
    frozen = "";
    written = [];
    sending = false;
    cycling = false;
    samples = 0;
    mic?.resume();
    worker!.send({ type: "start", candidates: { [language]: languages[language] }, mode: "live", glossary: "" });
    set("listening");
  }

  /** If you edited the draft while dictating, keep your version and only add what is said from now on. */
  function adopt(text: string) {
    if (!written.length) return;
    const now = deps.text();
    if (written.includes(now)) return; // also covers a composer that shows a slightly older draft
    // Just after a write the composer may still show an empty draft; only a pause makes an empty draft your own clearing.
    if (now === "" && Date.now() - wroteAt < 600) return;
    base = now && !/\s$/.test(now) ? now + " " : now;
    frozen = text;
    written = [];
  }
  // The recognizer can correct its earlier words, so what is already in the draft is skipped by word count, not by matching its text.
  const fresh = (text: string) => (frozen ? text.trim().split(/\s+/).slice(frozen.trim().split(/\s+/).length).join(" ") : text);
  const write = (value: string) => {
    wroteAt = Date.now();
    written = [...written.slice(-4), value];
    deps.setText(value);
  };

  function preview(text: string) {
    if (phase !== "listening" || sending || cycling) return;
    adopt(text);
    heard = text;
    write(base + fresh(text));
    clearTimeout(timer);
    if (commandIn(text, words)) {
      timer = setTimeout(() => {
        sending = true;
        worker!.send({ type: "finish" });
      }, SEND_DELAY);
    }
  }

  async function result(text: string) {
    if (cycling) return listen();
    adopt(text);
    const command = sending ? commandIn(text, words) : null;
    if (command === "clear") {
      sent = "";
      deps.setText("");
      return listen("");
    }
    if (command === "undo") {
      // Nothing dictated since the last undo: take the sentence off the draft itself, so the word can be repeated.
      const said = fresh(withoutTrigger(text, undoWord) ?? "");
      const kept = said.trim() ? base + withoutLastSentence(said) : withoutLastSentence(base);
      write(kept);
      return listen(kept);
    }
    if (command === "stop") {
      deps.setText(base.trimEnd()); // leave the draft as it was before this dictation
      return stop();
    }
    const message = fresh(withoutTrigger(text, trigger) ?? "");
    // After a hand edit, the send word alone sends the edited draft.
    if (!sending || (!message.trim() && !frozen)) {
      // Only the send word, or nothing: keep what was in the draft before and carry on listening.
      deps.setText(base.trimEnd());
      return listen();
    }
    sent = base + message;
    deps.setText(sent);
    set("waiting");
    try {
      const after = await deps.tail();
      await deps.submit();
      if (deps.text().trim() === sent.trim()) deps.setText(""); // make sure the input is empty once sent
      follow(after);
    } catch {
      listen(); // bb has already shown why the send failed, and the draft is back
    }
  }

  /** Reads the reply aloud as it streams in, then goes back to listening. */
  function follow(after: number) {
    if (dead) return; // talk mode was switched off while the message was being sent
    const mine = ++round;
    let done = false;
    const say = speaker(language, voice, () => (done ? listen() : set("waiting")), () => set("speaking"), deps.config.server ? { audio, fetch: deps.speak } : undefined);
    speech = say;
    const feed = sentences((s) => say.say(s));
    (async () => {
      const started = Date.now();
      let seq = after;
      let item = "";
      let active = false;
      let failures = 0;
      while (!dead && mine === round) {
        const next = await deps.poll(seq).catch(() => null);
        if (dead || mine !== round) return;
        if (!next) {
          if (++failures >= 10) return stop("Lost contact with the BB server.");
        } else {
          failures = 0;
          for (const chunk of next.chunks) {
            if (chunk.itemId !== item) {
              feed.flush();
              item = chunk.itemId;
            }
            feed.push(chunk.delta);
          }
          seq = next.seq;
          active ||= next.running;
          // The status can lag a moment behind the send, so an idle thread only counts as finished after a while.
          if (!next.running && !next.chunks.length && (active || Date.now() - started > 6000)) {
            feed.flush();
            done = true;
            if (!say.pending) listen();
            return;
          }
        }
        await new Promise((r) => setTimeout(r, POLL_EVERY));
      }
    })();
  }

  (async () => {
    try {
      await ensure(["tinyasr", "silero_vad", languages[language].pack], (p) => set("loading", p), abort.signal);
      if (dead) return;
      worker = acquire((event) => {
        if (dead) return;
        if (event.type === "preview") preview(event.value);
        else if (event.type === "result") void result(event.value);
        else if (event.type === "error") {
          if (/limit/i.test(event.value)) listen();
          else stop(event.value);
        }
      });
      mic = capture(
        abort.signal,
        (pcm) => {
          if (phase !== "listening" || sending || cycling) return;
          samples += pcm.length;
          if (!heard && samples > LONG_SILENCE) {
            cycling = true;
            worker!.send({ type: "finish" });
            return;
          }
          worker!.send({ type: "audio", data: pcm });
        },
        () => stop("The microphone stopped."),
        (message) => stop(message),
      );
      await mic.ready;
      listen();
    } catch (error) {
      stop(error instanceof Error && error.message ? error.message : "Could not start the microphone.");
    }
  })();

  return {
    stop: () => stop(),
    /** Stops reading the reply and listens again; the agent keeps working. */
    skip() {
      if (dead || (phase !== "speaking" && phase !== "waiting")) return;
      round++;
      speech?.cancel();
      listen();
    },
  };
}
