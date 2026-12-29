// bb-plugin-board: a thread's board of tasks, their steps, when each should reach main, and the questions to the owner.
// One store (bb.storage.kv, a key a board) serves the `bb board` command and, over RPC, the panel in app.tsx;
// every write publishes a signal so open panels read again.
//
// A project has one dispatcher, the thread that ran `bb board dispatcher`. Its board is the project's board: the
// project's other threads write to it by default and show it in their panel.
//
// The state of a step happening now comes from its thread. A thread that holds a step is told the step's exact
// commands: in its instructions when its session starts and, once a step, by a notice while it works. While the
// thread's turn runs the step is working; when the turn ends the step waits, with what the thread said: the note it
// wrote in that turn, else the first sentence of its last message. A turn that failed marks the step as failed. The
// dispatcher gets a notice only of a failed turn and of a turn that left no words at all. No step is moved by the
// plugin.
//
// Nothing here speaks as the owner. The two notices go out as a thread's message, its sender named (the dispatcher's
// thread to a worker, the worker's thread to the dispatcher). An answer reaches a thread only from the panel, where
// the owner types it and presses send (app.tsx, with the owner's own session); the server only records it.
import { PluginCliError, cliCommand, defineCli, defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  type Board,
  type Dispatchers,
  type Estimate,
  type Question,
  type Step,
  type Task,
  QUESTION_ID,
  alarm,
  boardFor,
  briefed,
  briefing,
  clock,
  full,
  halt,
  halted,
  holds,
  marks,
  min,
  moved,
  opened,
  ordered,
  orders,
  resumed,
  retitled,
  said,
  swept,
  taken,
} from "./estimate";

const THREAD = /^thr_[a-z0-9]+$/;
const A_THREAD = "a thread id, as `bb status` prints it";
const state = z.enum(["todo", "now", "done", "skipped"]);
const stepShape = {
  name: z.string().trim().min(1).max(60),
  thread: z.string().regex(THREAD, A_THREAD).optional(),
  minutes: z.number().int().min(0).max(10_080).optional(),
  note: z.string().trim().max(200).optional(),
};
/** A task as it is typed: no times, the plugin stamps them. A step with no state keeps the one it has. */
const taskIn = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][\w.-]{0,23}$/, "a short id: letters, digits, . _ -, at most 24"),
    title: z.string().trim().min(1).max(100),
    steps: z.array(z.object({ ...stepShape, state: state.optional() }).strict()).min(1).max(12),
  })
  .strict();
type TaskIn = z.infer<typeof taskIn>;
const words = (most: number) => z.string().trim().min(1).max(most);
const questionId = z.string().regex(QUESTION_ID, "a question's number, 1 to 6 digits");

export const rpcContract = defineRpcContract({
  board: {
    input: z.object({ thread: z.string().regex(THREAD) }).strict(),
    output: z.object({
      /** The thread whose board this is: the asking thread's project's dispatcher, else the asking thread. */
      of: z.string(),
      /** Whether the asking thread is its project's dispatcher. */
      dispatcher: z.boolean(),
      tasks: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          steps: z.array(
            z.object({
              ...stepShape,
              state,
              startedAt: z.string().optional(),
              endedAt: z.string().optional(),
              stoppedAt: z.string().optional(),
              failed: z.boolean().optional(),
            }),
          ),
          main: z.object({ hash: z.string(), at: z.string() }).optional(),
        }),
      ),
      questions: z.array(
        z.object({
          id: questionId,
          words: z.string(),
          task: z.string().optional(),
          thread: z.string().regex(THREAD),
          askedAt: z.string(),
          answeredAt: z.string().optional(),
          answer: z.string().optional(),
          earlier: z.array(z.object({ answer: z.string(), at: z.string() })).optional(),
        }),
      ),
    }),
  },
  /** Records the words a question was answered with. It sends nothing: the panel has sent them already. */
  answer: {
    input: z.object({ thread: z.string().regex(THREAD), id: questionId, words: words(500) }).strict(),
    output: z.object({ answered: z.boolean() }),
  },
});

/** The channel app.tsx listens on; the payload names the board that changed. */
const CHANGED = "board";
/** The key of every project's dispatcher. */
const DISPATCHERS = "dispatchers";
const MAX_TASKS = 30;
const MAX_QUESTIONS = 30;

const refuse = (message: string, hint?: string): never => {
  throw new PluginCliError(message, { code: "refused", hint });
};

/** A task's definition laid over what the board holds: a step of the same name keeps its state, times and note. */
function merged(old: Task | undefined, input: TaskIn, at: string): Task {
  const names = input.steps.map((s) => s.name.toLowerCase());
  if (new Set(names).size !== names.length) refuse("Two steps of the task have the same name.");
  const steps = input.steps.map((s): Step => {
    const was = old?.steps.find((p) => p.name.toLowerCase() === s.name.toLowerCase());
    const next = s.state ?? was?.state ?? "todo";
    const same = was?.state === next;
    return {
      name: s.name,
      thread: s.thread,
      minutes: s.minutes,
      state: next,
      note: s.note ?? (same ? was?.note : undefined),
      startedAt: next === "now" ? ((same && was?.startedAt) || at) : next === "done" ? was?.startedAt : undefined,
      endedAt: next === "done" ? ((same && was?.endedAt) || at) : undefined,
      ...(same && was?.thread === s.thread ? marks(was) : {}),
    };
  });
  if (steps.filter((s) => s.state === "now").length > 1) refuse("Only one step of a task can be happening now.");
  return { id: input.id, title: input.title, steps, main: old?.main };
}

/** Which step a word names: its name, whatever the case, or its number from 1. */
function stepIndex(task: Task, word: string): number {
  const byName = task.steps.findIndex((s) => s.name.toLowerCase() === word.trim().toLowerCase());
  const i = byName >= 0 ? byName : /^\d+$/.test(word) ? Number(word) - 1 : -1;
  if (!task.steps[i])
    refuse(`Task ${task.id} has no step "${word}". Its steps: ${task.steps.map((s, k) => `${k + 1} ${s.name}`).join(", ")}.`);
  return i;
}

const MARK = { done: "✓", now: "▶", todo: "·", skipped: "–" } as const;
/** A task as plain text: its line and its steps. A step whose thread waits or failed has a mark of its own. */
function lines(task: Task, e: Estimate): string {
  const steps = task.steps.map((s) => {
    const stop = halt(s);
    const about = s.state === "now" ? [s.thread, stop && said(stop, "en"), s.note] : s.state === "todo" ? [s.minutes === undefined ? null : min(s.minutes)] : s.state === "skipped" ? ["left out"] : [];
    return `  ${stop ? (stop.kind === "failed" ? "✗" : "‖") : MARK[s.state]} ${[s.name, ...about.filter(Boolean)].join(" · ")}`;
  });
  return [`${task.id}  ${task.title} – ${said(e, "en")}`, ...(e.kind === "main" ? [] : steps)].join("\n");
}
/** A question as one line of plain text. */
const asked = (q: Question, board: string) =>
  `  ${q.id}  ${q.words}${q.task ? ` · task ${q.task}` : ""}${q.thread === board ? "" : ` · answer to ${q.thread}`}`;
/** Under an open question: what was answered before it was opened again. */
const before = (q: Question) => (q.earlier ?? []).map((e) => `     said before: ${e.answer} · ${clock(new Date(e.at), "en")}`);
const answered = (q: Question) =>
  `  ${q.id}  ${q.answer ?? "closed without an answer"} · ${clock(new Date(q.answeredAt ?? q.askedAt), "en")}`;

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    nameThreads: {
      type: "boolean",
      label: "Name threads after their task",
      description: "A thread that holds a running step on its dispatcher's board is titled “<area> · <task>”, any other thread of the board “<area>”. The area is the thread's own title up to the first “ · ”.",
      default: false,
    },
  });
  const key = (thread: string) => `board:${thread}`;
  /** The boards as last read or written: a session's instructions are asked for synchronously. */
  const boards = new Map<string, Board>();
  const read = async (thread: string): Promise<Board> => {
    const kept = await bb.storage.kv.get<Board | (Task & { waiting?: string })[]>(key(thread));
    // A board written before questions existed is a bare list of tasks; their typed waits are now questions.
    const board = Array.isArray(kept) ? { tasks: kept.map(({ waiting: _, ...task }) => task), questions: [] } : (kept ?? { tasks: [], questions: [] });
    // What reached main before today is not on the board any more; the next write drops it from the store.
    const today = swept(board, new Date());
    boards.set(thread, today);
    return today;
  };
  // One write at a time: two threads marking their steps on one board must not lose each other's change.
  let last: Promise<unknown> = Promise.resolve();
  const queued = <T>(job: () => Promise<T>): Promise<T> => {
    const run = last.then(job);
    last = run.catch(() => undefined);
    return run;
  };
  const write = (thread: string, change: (board: Board) => Board): Promise<Board> =>
    queued(async () => {
      const was = await read(thread);
      const board = change(was);
      await bb.storage.kv.set(key(thread), board);
      boards.set(thread, board);
      bb.realtime.publish(CHANGED, { thread });
      naming = naming.then(() => name(thread, was)).catch(unnamed);
      return board;
    });
  // Titles are set one write after another, apart from the writes: none waits for a rename or fails with it.
  let naming: Promise<void> = Promise.resolve();
  const unnamed = (cause: unknown) => bb.log.warn(`thread not named: ${cause instanceof Error ? cause.message : String(cause)}`);
  /** After a write to a dispatcher's board: the threads it names, or named before, are titled after the task they work on. */
  const name = async (of: string, was: Board) => {
    if (!(await settings.get()).nameThreads) return;
    const board = boards.get(of) ?? was;
    const threadIds = [...new Set([was, board].flatMap((b) => b.tasks.flatMap((t) => t.steps.flatMap((s) => s.thread ?? []))))];
    for (const thread of await bb.sdk.threads.list({ threadIds, limit: 200 })) {
      const title = (await home(thread)) === of ? retitled(board, of, thread) : undefined;
      if (title) await bb.sdk.threads.update({ threadId: thread.id, title }).catch(unnamed);
    }
  };

  // Every project's dispatcher, kept in memory too: the instructions below are asked for synchronously.
  let dispatchers: Dispatchers = {};
  const ready = bb.storage.kv.get<Dispatchers>(DISPATCHERS).then(async (kept) => {
    dispatchers = kept ?? {};
    await Promise.all(Object.values(dispatchers).map((d) => read(d.thread)));
  });
  bb.agents.contributeInstructions(({ threadId, projectId }) => {
    const of = dispatchers[projectId]?.thread;
    return briefing(threadId, of, of ? boards.get(of) : undefined);
  });

  /** A notice of the board: a thread's message with its sender named, joined to a live turn where the agent can take it. */
  const notify = (to: string, from: string, text: string) =>
    bb.sdk.threads
      .send({ threadId: to, senderThreadId: from, mode: "steer-if-supported", input: [{ type: "text", text, mentions: [] }] })
      .then(() => bb.log.info(`notice sent to ${to} as ${from}`))
      .catch((cause: unknown) => bb.log.warn(`notice to ${to} not sent: ${cause instanceof Error ? cause.message : String(cause)}`));
  /** The board a thread's turns matter to: its project's dispatcher's, unless the thread is that dispatcher. */
  const home = async (thread: { id: string; projectId: string }): Promise<string | undefined> => {
    await ready;
    const of = dispatchers[thread.projectId]?.thread;
    return of && of !== thread.id ? of : undefined;
  };
  /** Tells a working thread, once a step, the commands of the steps it holds on a board. */
  const brief = async (of: string, thread: string) => {
    if (!holds(boards.get(of) ?? (await read(of)), thread).some((h) => !h.step.briefed)) return;
    let told: ReturnType<typeof holds> = [];
    await write(of, (b) => {
      const next = briefed(b, thread);
      told = next.held;
      return next.board;
    });
    if (told.length) await notify(thread, of, `${told.map(orders).join("\n")}\nThis is the board's own notice, sent once for a step; no reply is needed.`);
  };
  /** After a write to a dispatcher's board: a thread that is working right now learns at once of the step it was given. */
  const briefWorking = async (of: string, board: Board) => {
    await ready;
    if (!Object.values(dispatchers).some((d) => d.thread === of)) return;
    const named = new Set(board.tasks.flatMap((t) => t.steps).flatMap((s) => (s.thread && s.thread !== of ? [s.thread] : [])));
    for (const thread of named) {
      if (!holds(board, thread).some((h) => !h.step.briefed)) continue;
      const found = await bb.sdk.threads.get({ threadId: thread }).catch(() => undefined);
      if (found?.status === "active") await brief(of, thread);
    }
  };
  type Of = { id: string; projectId: string };
  /** A thread's turn began: its steps are working again, and it learns of a step it has not been told of. */
  const worked = async (thread: Of) => {
    const of = await home(thread);
    if (!of) return;
    const board = boards.get(of) ?? (await read(of));
    if (resumed(board, thread.id) !== board) await write(of, (b) => resumed(b, thread.id));
    await brief(of, thread.id);
  };
  /** A thread's turn ended, with its last message or by failing: its steps wait from then, with what it said. */
  const stopped = async (thread: Of, end: { words?: string | null; failed?: boolean; at?: Date }) => {
    const of = await home(thread);
    if (!of) return;
    const board = boards.get(of) ?? (await read(of));
    if (halted(board, thread.id, "").board === board) return;
    // A thread whose background work still runs has not stopped: it is woken when that work ends.
    const { backgroundTasks } = await bb.sdk.threads.experimental_backgroundTasks
      .list({ threadId: thread.id })
      .catch(() => ({ backgroundTasks: [] }));
    if (!end.failed && backgroundTasks.some((t) => t.taskStatus === "running")) return;
    const at = end.at ?? new Date();
    let tell: ReturnType<typeof holds> = [];
    await write(of, (b) => {
      const next = halted(b, thread.id, at.toISOString(), end);
      tell = next.tell;
      return next.board;
    });
    for (const held of tell) await notify(of, thread.id, alarm(held, thread.id, at, end.failed));
  };
  bb.events.on("thread.active", ({ thread }) => worked(thread));
  bb.events.on("thread.idle", ({ thread, lastAssistantText }) => stopped(thread, { words: lastAssistantText }));
  bb.events.on("thread.failed", ({ thread }) => stopped(thread, { failed: true }));
  // What happened while the plugin was not loaded is not announced again: look once at the thread of every step that
  // is happening. One that does not work stopped, as far as bb knows, when its record last changed.
  void ready
    .then(async () => {
      for (const { thread: of } of Object.values(dispatchers)) {
        const steps = (boards.get(of)?.tasks ?? []).flatMap((t) => (t.main ? [] : t.steps));
        for (const id of new Set(steps.flatMap((s) => (s.state === "now" && s.thread && s.thread !== of ? [s.thread] : [])))) {
          const thread = await bb.sdk.threads.get({ threadId: id }).catch(() => undefined);
          const at = new Date(thread?.updatedAt ?? 0);
          if (thread?.status === "active") await worked(thread);
          else if (thread?.status === "error") await stopped(thread, { failed: true, at });
          else if (thread?.status === "idle")
            await stopped(thread, { words: (await bb.sdk.threads.output({ threadId: id }).catch(() => undefined))?.output, at });
        }
      }
    })
    .catch((cause: unknown) => bb.log.warn(`first look failed: ${cause instanceof Error ? cause.message : String(cause)}`));
  /** The dispatcher of the project a thread is in; none for a thread bb does not know. */
  const projects = new Map<string, string>();
  const dispatcherOf = async (thread: string): Promise<string | undefined> => {
    await ready;
    if (!projects.has(thread)) {
      const found = await bb.sdk.threads.get({ threadId: thread }).catch(() => undefined);
      if (found) projects.set(thread, found.projectId);
    }
    return dispatchers[projects.get(thread) ?? ""]?.thread;
  };
  /** A question becomes answered once; a repeat changes nothing. */
  const close = (board: Board, id: string, answer: string | undefined, at: string): Board => ({
    tasks: board.tasks,
    questions: board.questions.map((q) => (q.id === id && !q.answeredAt ? { ...q, answeredAt: at, answer } : q)),
  });

  bb.rpc.register(rpcContract, {
    board: async ({ thread }) => {
      const dispatcher = await dispatcherOf(thread);
      const of = dispatcher ?? thread;
      return { of, dispatcher: dispatcher === thread, ...(await read(of)) };
    },
    answer: async ({ thread, id, words: answer }) => {
      const board = await write(thread, (b) => close(b, id, answer, new Date().toISOString()));
      return { answered: board.questions.some((q) => q.id === id) };
    },
  });

  const board = {
    type: "string",
    description: "The thread whose board it is; default: the board of the project's dispatcher, else the calling thread's own",
    placeholder: "thread-id",
  } as const;
  const id = { name: "id", description: "The task's id", required: true } as const;
  const stepWord = { name: "step", description: "The step's name or its number from 1", required: true } as const;
  const number = { name: "id", description: "The question's number, 1 to 6 digits", required: true } as const;
  const boardOf = async (given: string | undefined, ctx: { threadId?: string; projectId?: string }): Promise<string> => {
    await ready;
    const thread = boardFor(given, dispatchers[ctx.projectId ?? ""]?.thread, ctx.threadId);
    if (!thread) return refuse("No board named.", "Add --board <thread-id>: this call comes from no thread.");
    if (!THREAD.test(thread)) return refuse(`"${thread}" is not a thread id.`, "`bb status` prints the id of a thread.");
    return thread;
  };
  const noTask = (taskId: string, thread: string, all: Task[]) =>
    refuse(
      `No task "${taskId}" on the board of ${thread}.`,
      all.length ? `Its tasks: ${all.map((t) => t.id).join(", ")}.` : "The board has no tasks: add one with `bb board put`.",
    );
  const shown = (b: Board, taskId: string, at: Date) => {
    const row = ordered(b, at).find((x) => x.task.id === taskId);
    return { exitCode: 0, stdout: row ? lines(row.task, row.e) : "" };
  };
  /** A thread that writes to the board itself knows the commands: the steps it holds need no notice. */
  const known = (b: Board, ctx: { threadId?: string }) => (ctx.threadId ? briefed(b, ctx.threadId).board : b);
  /** Changes one task of the board a call means and answers with it as text. */
  const onTask = async (
    given: string | undefined,
    ctx: { threadId?: string; projectId?: string },
    taskId: string,
    change: (task: Task, at: string) => Task,
  ) => {
    const thread = await boardOf(given, ctx);
    const at = new Date();
    const next = await write(thread, (b) => {
      const task = b.tasks.find((t) => t.id === taskId) ?? noTask(taskId, thread, b.tasks);
      const changed = change(task, at.toISOString());
      return known({ ...b, tasks: b.tasks.map((t) => (t === task ? changed : t)) }, ctx);
    });
    void briefWorking(thread, next);
    return shown(next, taskId, at);
  };

  bb.cli.register(
    defineCli({
      name: "board",
      summary: "Keep a project's task board: tasks with their steps and when each should reach main, questions to the owner, and who the dispatcher is",
      commands: {
        put: cliCommand({
          summary: "Add a task with its steps, or define it again (steps of the same name keep their state and times)",
          positionals: [{ name: "id", description: "The task's short id (with --title and --step)" }],
          options: {
            title: { type: "string", description: "The task's title, at most 100 characters" },
            step: {
              type: "string",
              repeatable: true,
              placeholder: "name[:minutes[:thread-id]]",
              description: "A step, in order; give it once per step, at most 12. Minutes is how long it should take",
            },
            task: {
              type: "string",
              stdin: true,
              placeholder: "json",
              description:
                'The whole task as JSON instead: {"id","title","steps":[{"name","minutes"?,"thread"?,"state"?,"note"?}]}; --task-stdin reads one line',
            },
            board,
          },
          async run({ positionals, options }, ctx) {
            const thread = await boardOf(options.board, ctx);
            let raw: unknown;
            if (options.task !== undefined) {
              try {
                raw = JSON.parse(options.task);
              } catch {
                refuse("--task is not JSON.", 'Such as {"id":"t1","title":"…","steps":[{"name":"build","minutes":30}]}.');
              }
            } else {
              raw = {
                id: positionals.id,
                title: options.title,
                steps: options.step.map((spec) => {
                  const [name = "", minutes = "", doer = ""] = spec.split(":");
                  return { name, ...(minutes ? { minutes: Number(minutes) } : {}), ...(doer ? { thread: doer } : {}) };
                }),
              };
            }
            const parsed = taskIn.safeParse(raw);
            if (!parsed.success)
              return refuse(
                `The task is not as it should be:\n${z.prettifyError(parsed.error)}`,
                'bb board put <id> --title "…" --step "name:minutes:thread-id" [--step …], or --task <json>.',
              );
            const at = new Date();
            const next = await write(thread, (b) => {
              const i = b.tasks.findIndex((t) => t.id === parsed.data.id);
              if (i < 0 && full(b, MAX_TASKS))
                refuse(`The board holds ${MAX_TASKS} open tasks already.`, "Finish one with `bb board done <id> <hash>` or remove one with `bb board remove <id>`.");
              const task = merged(b.tasks[i], parsed.data, at.toISOString());
              return known({ ...b, tasks: i < 0 ? [...b.tasks, task] : b.tasks.map((t, k) => (k === i ? task : t)) }, ctx);
            });
            void briefWorking(thread, next);
            return shown(next, parsed.data.id, at);
          },
        }),
        step: cliCommand({
          summary:
            "Move a task to a step: earlier steps become done, the step begins now; safe to repeat, also to change its note. The step's own thread says with the note what it is at and, before its turn ends, what it waits for",
          positionals: [id, stepWord],
          options: {
            note: { type: "string", description: "What is happening, at most 200 characters" },
            thread: { type: "string", placeholder: "thread-id", description: "The thread that does the step" },
            minutes: { type: "integer", min: 0, max: 10_080, description: "How long the step should take" },
            board,
          },
          run: ({ positionals, options }, ctx) => {
            const o = z.object(stepShape).omit({ name: true }).safeParse({
              note: options.note,
              thread: options.thread,
              minutes: options.minutes,
            });
            if (!o.success) return refuse(z.prettifyError(o.error));
            return onTask(options.board, ctx, positionals.id, (task, at) => moved(task, stepIndex(task, positionals.step), o.data, at, ctx.threadId));
          },
        }),
        skip: cliCommand({
          summary: "Mark a step of a task as left out",
          positionals: [id, stepWord],
          options: { board },
          run: ({ positionals, options }, ctx) =>
            onTask(options.board, ctx, positionals.id, (task) => {
              const i = stepIndex(task, positionals.step);
              const steps = task.steps.map((s, k): Step =>
                k === i ? { name: s.name, thread: s.thread, minutes: s.minutes, state: "skipped" } : s,
              );
              return { ...task, steps };
            }),
        }),
        done: cliCommand({
          summary: "Mark a task as on main, with the hash it reached main with",
          positionals: [id, { name: "hash", description: "The commit's hash, 7 to 40 hex digits", required: true }],
          options: { board },
          run: ({ positionals, options }, ctx) => {
            const hash = positionals.hash.toLowerCase();
            if (!/^[0-9a-f]{7,40}$/.test(hash)) return refuse(`"${positionals.hash}" is not a commit's hash.`);
            return onTask(options.board, ctx, positionals.id, (task, at) => ({
              id: task.id,
              title: task.title,
              steps: task.steps.map((s): Step => (s.state === "skipped" ? s : { ...s, state: "done", endedAt: s.endedAt ?? at })),
              main: task.main?.hash === hash ? task.main : { hash, at },
            }));
          },
        }),
        remove: cliCommand({
          summary: "Remove a task from the board; a question that named it stays, tied to no task",
          positionals: [id],
          options: { board },
          async run({ positionals, options }, ctx) {
            const thread = await boardOf(options.board, ctx);
            await write(thread, (b) => {
              if (!b.tasks.some((t) => t.id === positionals.id)) noTask(positionals.id, thread, b.tasks);
              return {
                tasks: b.tasks.filter((t) => t.id !== positionals.id),
                questions: b.questions.map((q) => (q.task === positionals.id ? { ...q, task: undefined } : q)),
              };
            });
            return { exitCode: 0, stdout: `Removed ${positionals.id}.` };
          },
        }),
        ask: cliCommand({
          summary:
            "Ask the owner a question: it shows on top of the board with a field for the answer, and the task it names waits for it; safe to repeat. An answered number opens again, with what was answered before under it",
          positionals: [number, { name: "words", description: "The question, at most 300 characters", variadic: true }],
          options: {
            task: { type: "string", placeholder: "task-id", description: "The task that waits for the answer" },
            thread: {
              type: "string",
              placeholder: "thread-id",
              description: "The thread that asks: the owner's answer is sent there; default: the board's thread",
            },
            board,
          },
          async run({ positionals, options }, ctx) {
            const thread = await boardOf(options.board, ctx);
            const parsed = z
              .object({ id: questionId, words: words(300), thread: z.string().regex(THREAD, A_THREAD).optional() })
              .safeParse({ id: positionals.id, words: positionals.words.join(" "), thread: options.thread });
            if (!parsed.success)
              return refuse(
                `The question is not as it should be:\n${z.prettifyError(parsed.error)}`,
                'bb board ask <number> <words> [--task <task-id>] [--thread <thread-id>], such as: bb board ask 7 "Add the lint layer to the checks?"',
              );
            const after = await write(thread, (b) => {
              const was = b.questions.find((q) => q.id === parsed.data.id);
              const next = opened(was, { ...parsed.data, task: options.task }, thread, new Date().toISOString());
              if (next.task !== undefined && !b.tasks.some((t) => t.id === next.task)) noTask(next.task, thread, b.tasks);
              // An open question is put in new words where it stands; an answered one leaves the answered and opens last.
              const reworded = was !== undefined && !was.answeredAt;
              const rest = b.questions.filter((q) => reworded || q !== was);
              const open = rest.filter((q) => !q.answeredAt);
              if (!reworded && open.length >= MAX_QUESTIONS)
                refuse(`The board holds ${MAX_QUESTIONS} open questions already.`, "Close one with `bb board close <number>`.");
              // The board keeps what is open and the last answered ones, oldest first.
              const kept = [...rest.filter((q) => q.answeredAt).slice(-MAX_QUESTIONS), ...open];
              return { tasks: b.tasks, questions: reworded ? kept.map((q) => (q === was ? next : q)) : [...kept, next] };
            });
            const q = after.questions.find((x) => x.id === parsed.data.id);
            return { exitCode: 0, stdout: q ? [asked(q, thread).trimStart(), ...before(q)].join("\n") : "" };
          },
        }),
        close: cliCommand({
          summary: "Mark a question as answered, with the answer's words when the owner gave them in the chat; sends nothing",
          positionals: [number, { name: "words", description: "The answer, at most 500 characters", variadic: true }],
          options: { board },
          async run({ positionals, options }, ctx) {
            const thread = await boardOf(options.board, ctx);
            const answer = positionals.words.join(" ").trim().slice(0, 500) || undefined;
            const next = await write(thread, (b) => {
              if (!b.questions.some((q) => q.id === positionals.id)) {
                const open = b.questions.filter((q) => !q.answeredAt).map((q) => q.id);
                refuse(
                  `No question "${positionals.id}" on the board of ${thread}.`,
                  open.length ? `Its open questions: ${open.join(", ")}.` : "The board has no open question.",
                );
              }
              return close(b, positionals.id, answer, new Date().toISOString());
            });
            const q = next.questions.find((x) => x.id === positionals.id);
            return { exitCode: 0, stdout: q ? answered(q).trimStart() : "" };
          },
        }),
        dispatcher: cliCommand({
          summary:
            "Make the calling thread the dispatcher of its project: its board becomes the project's board, the default for every thread of the project. Takes the role from another thread and says from which; --show only prints who holds it",
          options: { show: { type: "boolean", description: "Print the project's dispatcher and change nothing" } },
          async run({ options }, ctx) {
            await ready;
            const { threadId, projectId } = ctx;
            if (!threadId || !projectId || !THREAD.test(threadId))
              return refuse("This call comes from no thread.", "Run it in a thread of the project.");
            if (options.show) {
              const now = dispatchers[projectId]?.thread;
              const who = now === threadId ? "this thread" : now;
              return {
                exitCode: 0,
                stdout: who
                  ? `The dispatcher of this project is ${who}.`
                  : "This project has no dispatcher. `bb board dispatcher` in a thread gives that thread the role.",
              };
            }
            const next = taken(dispatchers, projectId, threadId, new Date().toISOString());
            if (next.all === dispatchers) return { exitCode: 0, stdout: "This thread is the dispatcher of this project already." };
            dispatchers = next.all;
            await queued(() => bb.storage.kv.set(DISPATCHERS, dispatchers));
            await read(threadId);
            bb.realtime.publish(CHANGED, { thread: threadId });
            return {
              exitCode: 0,
              stdout: [
                "This thread is now the dispatcher of this project: its board is the project's board.",
                ...(next.from ? [`The role moved from ${next.from}. That thread's board stays where it is: bb board show --board ${next.from}`] : []),
                "A thread that holds a step here is told its commands: when its session starts, and once by a notice while it works. Its step is working while its turn runs and waits, with its words, when the turn has ended.",
              ].join("\n"),
            };
          },
        }),
        show: cliCommand({
          summary: `Print the board as plain text: open questions first (at most ${MAX_QUESTIONS}), then the tasks (at most ${MAX_TASKS} of 12 steps) with the count of those done today, then today's answers`,
          aliases: ["print", "list"],
          options: { all: { type: "boolean", description: "List the tasks done today too, not only their count" }, board },
          async run({ options }, ctx) {
            const thread = await boardOf(options.board, ctx);
            const b = await read(thread);
            const now = new Date();
            const open = b.questions.filter((q) => !q.answeredAt);
            const today = b.questions.filter((q) => q.answeredAt && new Date(q.answeredAt).toDateString() === now.toDateString());
            const rows = ordered(b, now);
            const done = rows.filter((x) => x.e.kind === "main").length;
            const parts = [
              ...(open.length ? ["Open questions", ...open.flatMap((q) => [asked(q, thread), ...before(q)])] : []),
              ...rows.filter((x) => options.all || x.e.kind !== "main").map((x) => lines(x.task, x.e)),
              ...(done && !options.all ? [`Done today: ${done} (bb board show --all lists them)`] : []),
              ...(today.length ? ["Answered today", ...today.map(answered)] : []),
            ];
            return { exitCode: 0, stdout: [`Board of ${thread}`, ...(parts.length ? parts : ["No tasks and no questions."])].join("\n") };
          },
        }),
      },
    }),
  );
}
