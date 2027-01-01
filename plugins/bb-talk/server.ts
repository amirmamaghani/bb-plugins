// bb-talk backend: the settings, and the two things the browser cannot do alone: read the agent's reply as it streams.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const rpcContract = defineRpcContract({
  config: {
    input: z.object({}).strict(),
    output: z.object({ trigger: z.string(), language: z.string(), voice: z.string() }).strict(),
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
    language: { type: "string", label: "Speech language code (for example sk, cs, en)", default: "sk" },
    voice: { type: "string", label: "Voice name to read replies with (optional, part of a name is enough)", default: "" },
  });

  bb.rpc.register(rpcContract, {
    async config() {
      const { trigger, language, voice } = await settings.get();
      return { trigger: trigger ?? "davaj", language: (language ?? "sk").trim().toLowerCase(), voice: voice ?? "" };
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
