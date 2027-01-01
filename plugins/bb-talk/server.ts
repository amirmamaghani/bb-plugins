// bb-talk backend: the settings, and the two things the browser cannot do alone: read the agent's reply as it streams.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { join } from "node:path";
import { z } from "zod";
import { supertonic } from "./src/tts.ts";

export const rpcContract = defineRpcContract({
  config: {
    input: z.object({}).strict(),
    output: z.object({ trigger: z.string(), clearWord: z.string(), undoWord: z.string(), stopWord: z.string(), language: z.string(), voice: z.string(), server: z.boolean() }).strict(),
  },
  speak: {
    input: z.object({ text: z.string().max(3000) }).strict(),
    output: z.object({ audio: z.string().nullable() }).strict(),
  },
  send: {
    input: z.object({ threadId: z.string().min(1), text: z.string().min(1).max(20000) }).strict(),
    output: z.object({}).strict(),
  },
  ttsStatus: {
    input: z.object({}).strict(),
    output: z.object({ state: z.enum(["missing", "installing", "ready", "error"]), message: z.string() }).strict(),
  },
  tail: {
    input: z.object({ threadId: z.string().min(1) }).strict(),
    output: z.object({ seq: z.number() }).strict(),
  },
  poll: {
    input: z.object({ threadId: z.string().min(1), after: z.number() }).strict(),
    output: z
      .object({
        seq: z.number(),
        chunks: z.array(z.object({ itemId: z.string(), delta: z.string() }).strict()),
        running: z.boolean(),
      })
      .strict(),
  },
});

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    trigger: { type: "string", label: "Send word: say it at the end to send what you dictated", default: "davaj" },
    clearWord: { type: "string", label: "Clear word: say it at the end to empty the input (leave empty to turn it off)", default: "zmaž" },
    undoWord: { type: "string", label: "Undo word: say it at the end to remove the last sentence you dictated (leave empty to turn it off)", default: "dubel" },
    stopWord: { type: "string", label: "Stop word: say it at the end to leave talk mode (leave empty to turn it off)", default: "koniec" },
    language: { type: "string", label: "Speech language code (for example sk, cs, en)", default: "sk" },
    voice: { type: "string", label: "Browser voice name, used when the reading engine is browser (optional, part of a name is enough)", default: "" },
    engine: {
      type: "select",
      label: "Reading engine",
      description: "supertonic: a natural voice made on this server and installed automatically. browser: your device's own voice.",
      options: ["supertonic", "browser"],
      default: "supertonic",
    },
    supertonicVoice: {
      type: "select",
      label: "Supertonic voice",
      description: "F is a female voice, M a male one.",
      options: ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"],
      default: "F3",
    },
    speed: { type: "number", label: "Reading speed for the Supertonic voice (0.7 slow, 1.05 normal, 1.6 fast)", default: 1.05 },
  });
  const tts = supertonic(join(bb.server.experimental_dataDir, "plugins", "bb-talk", "supertonic"));

  bb.rpc.register(rpcContract, {
    async config() {
      const { trigger, clearWord, undoWord, stopWord, language, voice, engine } = await settings.get();
      const server = (engine ?? "supertonic").trim().toLowerCase() !== "browser";
      if (server) void tts.setup(); // installs in the background the first time; replies use the browser voice until it is ready
      return { trigger: trigger ?? "davaj", clearWord: clearWord ?? "", undoWord: undoWord ?? "", stopWord: stopWord ?? "", language: (language ?? "sk").trim().toLowerCase(), voice: voice ?? "", server };
    },
    async speak({ text }) {
      const { language, supertonicVoice, speed } = await settings.get();
      const rate = Math.min(2, Math.max(0.5, Number.isFinite(speed) ? speed : 1.05));
      return { audio: await tts.speak(text, (supertonicVoice ?? "F3").trim(), (language ?? "sk").trim().toLowerCase(), rate) };
    },
    async send({ threadId, text }) {
      await bb.sdk.threads.send({ threadId, mode: "auto", input: [{ type: "text", text, mentions: [] }] });
      return {};
    },
    async ttsStatus() {
      return tts.status;
    },
    async tail({ threadId }) {
      const [last] = await bb.sdk.threads.events.list({ threadId, order: "desc", limit: "1" });
      return { seq: last?.seq ?? 0 };
    },
    async poll({ threadId, after }) {
      const events = await bb.sdk.threads.events.list({
        threadId,
        types: ["item/agentMessage/delta"],
        afterSeq: String(after),
        order: "asc",
        limit: "100",
      });
      const thread = await bb.sdk.threads.get({ threadId });
      return {
        seq: events.at(-1)?.seq ?? after,
        chunks: events.map((event) => {
          const { itemId, delta } = event.data as { itemId: string; delta: string };
          return { itemId, delta };
        }),
        running: thread.status === "active",
      };
    },
  });
}
