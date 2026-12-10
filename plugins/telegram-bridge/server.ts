// bb-plugin-telegram-bridge: agents post to one paired Telegram group and ask people there; the owner can give
// tasks by mentioning the bot. Long polling only, so nothing on this machine is exposed.
import { randomBytes } from "node:crypto";
import { PluginCliError, cliCommand, defineCli, type BbPluginApi } from "@get-bb/plugin-sdk";
import { answerPrompt, parseIds, pickProject, redact, route, taskPrompt, type Link, type Pairing, type TelegramMessage } from "./core.ts";

const DEFAULT_GUARD =
  "Nikdy nezdieľaj heslá, API kľúče, tokeny ani iné tajomstvá.\nNeprezrádzaj cesty k súborom ani štruktúru filesystému tohto počítača.";
const MAX_TEXT = 3500; // Telegram's limit is 4096

/** A thread started or steered from Telegram; `awaiting` means its next final reply is owed to that chat. */
type Origin = { chat: number; awaiting: boolean };

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    botToken: { type: "string", label: "Bot token (from @BotFather)", secret: true },
    guardPrompt: {
      type: "string",
      label: "Protection rules for the agent",
      experimental_multiline: true,
      default: DEFAULT_GUARD,
    },
    defaultProject: { type: "project", label: "Project for tasks that name none" },
    privateUserIds: {
      type: "string",
      label: "Telegram user IDs that may use the bot in private messages (comma separated)",
      default: "",
    },
    notifyAll: { type: "boolean", label: "Report failures and waiting agents of every thread", default: false },
  });
  const kv = bb.storage.kv;

  async function telegram<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
    const { botToken } = await settings.get();
    if (!botToken) throw new Error("No bot token. Set it in Settings → Plugins → Telegram Bridge.");
    let payload: { ok: boolean; result: T; description?: string };
    try {
      const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      payload = (await response.json()) as typeof payload;
    } catch (error) {
      // The URL holds the token; never let it reach a log or an agent.
      throw new Error(`Telegram ${method} failed: ${String(error).split(botToken).join("…")}`);
    }
    if (!payload.ok) throw new Error(`Telegram ${method} failed: ${payload.description ?? "unknown error"}`);
    return payload.result;
  }

  /** Where a thread's messages go: the chat it came from, otherwise the paired group. */
  async function chatFor(threadId: string): Promise<number> {
    const origin = await kv.get<Origin>(`thread:${threadId}`);
    if (origin) return origin.chat;
    return groupChat();
  }
  async function groupChat(): Promise<number> {
    const pairing = await kv.get<Pairing>("pairing");
    if (!pairing) throw new Error("No Telegram group is paired. Run `bb telegram-bridge pair`.");
    return pairing.chatId;
  }

  /** The only way text reaches Telegram, so redaction cannot be skipped. */
  async function post(chat: number, text: string, link: Link | null, replyTo?: number): Promise<void> {
    const { botToken } = await settings.get();
    const clean = redact(text, [botToken ?? ""]);
    const sent = await telegram<{ message_id: number }>("sendMessage", {
      chat_id: chat,
      text: clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean,
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
    if (link) await kv.set(`msg:${chat}:${sent.message_id}`, link);
  }

  const note = (threadId: string): Link => ({ threadId, kind: "note", to: null, question: "" });

  async function handle(message: TelegramMessage, botUsername: string): Promise<void> {
    const pairing = (await kv.get<Pairing>("pairing")) ?? null;
    const replied = message.reply_to_message?.message_id;
    const chat = message.chat.id;
    const link = replied ? ((await kv.get<Link>(`msg:${chat}:${replied}`)) ?? null) : null;
    const { guardPrompt, defaultProject, privateUserIds } = await settings.get();
    const action = route(message, pairing, botUsername, link, parseIds(privateUserIds));
    const from = message.from!;
    if (action.kind === "ignore") {
      // Remembered so the owner can read the ID in `status` and allow it.
      if (message.chat.type === "private" && from) {
        await kv.set("lastStranger", `${from.id} (${from.username ? `@${from.username}` : (from.first_name ?? "?")})`);
      }
      return;
    }
    const sender = from.username ? `@${from.username}` : (from.first_name ?? "someone");

    if (action.kind === "pair") {
      const expected = await kv.get<{ code: string; expires: number }>("pairCode");
      if (!expected || expected.code !== action.code || Date.now() > expected.expires) return;
      await kv.delete("pairCode");
      const owners = pairing?.chatId === message.chat.id ? [...new Set([...pairing.owners, from.id])] : [from.id];
      await kv.set("pairing", { chatId: message.chat.id, owners } satisfies Pairing);
      await post(chat, `Spárované. ${sender} môže zadávať úlohy.`, null, message.message_id);
      return;
    }
    if (action.kind === "refused") {
      await post(chat, "Toto môže len majiteľ alebo ten, koho sa agent pýtal.", null, message.message_id);
      return;
    }
    if (action.kind === "answer") {
      await bb.sdk.threads.send({
        threadId: action.link.threadId,
        mode: "auto",
        input: [{ type: "text", text: answerPrompt(sender, action.link, action.owner, action.text, guardPrompt), mentions: [] }],
      });
      // Only the owner's follow-up gets the final reply posted back.
      if (action.owner) await kv.set(`thread:${action.link.threadId}`, { chat, awaiting: true } satisfies Origin);
      await post(chat, "Odovzdal som agentovi.", null, message.message_id);
      return;
    }
    const projects = await bb.sdk.projects.list({ includePersonal: true });
    const projectId = pickProject(action.text, projects) ?? (defaultProject || "proj_personal");
    const thread = await bb.sdk.threads.spawn({
      projectId,
      environment: { type: "project-default" },
      prompt: taskPrompt(sender, action.text, guardPrompt),
      title: `Telegram: ${action.text.slice(0, 60)}`,
    });
    await kv.set(`thread:${thread.id}`, { chat, awaiting: true } satisfies Origin);
    const name = projects.find((p) => p.id === projectId)?.name ?? "projekt";
    await post(chat, `▶️ Začal som v projekte ${name}.`, note(thread.id), message.message_id);
  }

  bb.background.service("poll", {
    async start(signal) {
      let token = "";
      let username = "";
      while (!signal.aborted) {
        try {
          const { botToken } = await settings.get();
          if (!botToken) {
            await sleep(5_000, signal);
            continue;
          }
          if (token !== botToken) {
            username = (await telegram<{ username: string }>("getMe", {}, signal)).username;
            token = botToken;
          }
          const offset = (await kv.get<number>("offset")) ?? 0;
          const updates = await telegram<{ update_id: number; message?: TelegramMessage }[]>(
            "getUpdates",
            { offset, timeout: 30, allowed_updates: ["message"] },
            signal,
          );
          for (const update of updates) {
            // Advance first: a message that fails must not be replayed forever or start two tasks.
            await kv.set("offset", update.update_id + 1);
            if (update.message) {
              await handle(update.message, username).catch((error) => bb.log.warn(`message failed: ${String(error)}`));
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          bb.log.warn(String(error));
          await sleep(10_000, signal);
        }
      }
    },
  });

  /** Events only matter for threads started or steered from Telegram, unless the owner asked for all of them. */
  async function report(threadId: string, text: string, always: boolean): Promise<void> {
    if (!always && !(await kv.get(`thread:${threadId}`))) return;
    await chatFor(threadId)
      .then((chat) => post(chat, text, note(threadId)))
      .catch((error) => bb.log.warn(String(error)));
  }

  bb.events.on("thread.idle", async ({ thread, lastAssistantText }) => {
    const origin = await kv.get<Origin>(`thread:${thread.id}`);
    if (!origin?.awaiting || !lastAssistantText) return;
    await kv.set(`thread:${thread.id}`, { ...origin, awaiting: false }); // one result per Telegram request
    await report(thread.id, `✅ ${thread.title ?? "Vlákno"}\n\n${lastAssistantText}`, false);
  });
  bb.events.on("thread.failed", async ({ thread, error }) => {
    const { notifyAll } = await settings.get();
    await report(thread.id, `❌ ${thread.title ?? "Vlákno"} zlyhalo: ${(error ?? "bez detailu").slice(0, 300)}`, notifyAll);
  });
  bb.events.on("interaction.pending", async ({ thread }) => {
    const { notifyAll } = await settings.get();
    await report(thread.id, `❓ ${thread.title ?? "Vlákno"}: agent na teba čaká v BB.`, notifyAll);
  });

  const requireThread = (threadId: string | null | undefined): string => {
    if (!threadId) throw new PluginCliError("run this from a bb thread", { code: "thread_required" });
    return threadId;
  };

  bb.cli.register(
    defineCli({
      name: "telegram-bridge",
      summary: "Post to the owner's Telegram group and ask people there",
      commands: {
        send: cliCommand({
          summary: "Post a message to the Telegram group",
          positionals: [{ name: "text", description: "Message (quote it)", required: true }],
          async run(input, ctx) {
            const threadId = requireThread(ctx.threadId);
            await post(await chatFor(threadId), input.positionals.text, note(threadId));
            return { exitCode: 0, stdout: "Sent.\n" };
          },
        }),
        ask: cliCommand({
          summary: "Ask a question in the group; the answer arrives later as a new message in this thread",
          positionals: [{ name: "question", description: "Question (quote it)", required: true }],
          options: { to: { type: "string", description: "Telegram username who should answer" } },
          async run(input, ctx) {
            const threadId = requireThread(ctx.threadId);
            const to = input.options.to?.replace(/^@/, "") || null;
            const question = input.positionals.question;
            // A question for a named person goes to the group; otherwise back where the thread came from.
            const chat = to ? await groupChat() : await chatFor(threadId);
            const text = `${to ? `@${to} ` : ""}${question}\n\n(Odpovedz cez „Reply“ na túto správu.)`;
            await post(chat, text, { threadId, kind: "ask", to, question });
            return { exitCode: 0, stdout: "Asked. End your turn; the answer will arrive in this thread. Do not wait or poll.\n" };
          },
        }),
        pair: cliCommand({
          summary: "Create a one-time code that pairs a Telegram group and its owner",
          async run() {
            const code = randomBytes(6).toString("hex");
            await kv.set("pairCode", { code, expires: Date.now() + 10 * 60_000 });
            const { username } = await telegram<{ username: string }>("getMe", {});
            return { exitCode: 0, stdout: `Within 10 minutes, send this in the Telegram group:\n/pair@${username} ${code}\n` };
          },
        }),
        status: cliCommand({
          summary: "Show whether the bot and the group are set up",
          async run() {
            const { botToken } = await settings.get();
            const pairing = await kv.get<Pairing>("pairing");
            const bot = botToken ? `@${(await telegram<{ username: string }>("getMe", {})).username}` : "no token";
            const { privateUserIds } = await settings.get();
            const stranger = await kv.get<string>("lastStranger");
            const lines = [
              `bot: ${bot}`,
              `group: ${pairing ? `paired, ${pairing.owners.length} owner(s)` : "not paired"}`,
              `private messages allowed for: owner${parseIds(privateUserIds).map((id) => `, ${id}`).join("")}`,
              ...(stranger ? [`last ignored private sender: ${stranger}`] : []),
            ];
            return { exitCode: 0, stdout: `${lines.join("\n")}\n` };
          },
        }),
      },
    }),
  );
}
