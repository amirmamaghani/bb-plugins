// The board's shapes and its pure rules: when a task reaches main, which task waits for an answer, the order, the
// text of an answer, whose board a project's threads write to, what a thread that holds a step is told, and what
// a thread's turns do to its step: it works while a turn runs, and waits, with the thread's own words, once the turn
// has ended. No imports: the server, the page and the test share this file.

export type Step = {
  name: string;
  /** The thread that does it. */
  thread?: string;
  /** How long it is expected to take. */
  minutes?: number;
  state: "todo" | "now" | "done" | "skipped";
  /** What is happening, in a few words: typed, or the first sentence of its thread's last message when the thread ended a turn without typing any. */
  note?: string;
  /** Stamped by the plugin, never typed. */
  startedAt?: string;
  endedAt?: string;
  /** Its thread ended a turn at this time while the step was happening: the step waits until the thread works again. */
  stoppedAt?: string;
  /** That turn failed. */
  failed?: boolean;
  /** Its own thread wrote the note in the turn that runs now. */
  noted?: boolean;
  /** What the dispatcher was told of the step, once each: that its thread's turn left no words, or that it failed. */
  told?: boolean | "failed";
  /** The step's thread was told its commands, once a step. */
  briefed?: boolean;
};
export type Task = {
  id: string;
  title: string;
  steps: Step[];
  main?: { hash: string; at: string };
};
/** A question to the owner. It is open until it has `answeredAt`. */
export type Question = {
  /** A number: the owner's answer begins with it. */
  id: string;
  words: string;
  /** The task that waits for the answer. */
  task?: string;
  /** The thread that asks; the answer goes there. */
  thread: string;
  askedAt: string;
  answeredAt?: string;
  /** The answer's words; none when the question was closed without them. */
  answer?: string;
  /** What was answered before the question was opened again, oldest first. */
  earlier?: { answer: string; at: string }[];
};
export type Board = { tasks: Task[]; questions: Question[] };

export type Estimate =
  | { kind: "main"; hash: string; at: Date }
  /** The numbers of the open questions the task waits for. */
  | { kind: "waiting"; for: string[] }
  /** The turn of the thread of the step happening now failed at `at`. */
  | { kind: "failed"; at: Date }
  /** The thread of the step happening now ended its turn at `at` and waits; the step's note says for what. */
  | { kind: "paused"; at: Date }
  /** A step still ahead has no expected length. */
  | { kind: "unknown" }
  /** The step happening now is `by` minutes past its time; `then` minutes of steps follow it. */
  | { kind: "late"; by: number; then: number }
  /** No step is happening: `minutes` of work are left. */
  | { kind: "idle"; minutes: number }
  | { kind: "eta"; minutes: number; at: Date };

const MINUTE = 60_000;

/** What a step happening now is at when its thread does not work: it waits, or the thread's turn failed. */
export const halt = (step: Step | undefined): Extract<Estimate, { kind: "paused" | "failed" }> | undefined =>
  step?.state === "now" && step.stoppedAt ? { kind: step.failed ? "failed" : "paused", at: new Date(step.stoppedAt) } : undefined;

/**
 * When a task reaches main: what is left of the step happening now, never below zero, and the steps still to do.
 * A task with an open question waits for the decision and has no time; neither has one whose thread waits or failed.
 */
export function estimate(task: Task, now: Date, questions: readonly Question[] = []): Estimate {
  if (task.main) return { kind: "main", hash: task.main.hash, at: new Date(task.main.at) };
  const asked = questions.filter((q) => q.task === task.id && !q.answeredAt);
  if (asked.length) return { kind: "waiting", for: asked.map((q) => q.id) };
  const current = task.steps.find((s) => s.state === "now");
  const stop = halt(current);
  if (stop) return stop;
  const ahead = task.steps.filter((s) => s.state === "todo");
  if ((current && current.minutes === undefined) || ahead.some((s) => s.minutes === undefined))
    return { kind: "unknown" };
  const then = ahead.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
  if (!current) return { kind: "idle", minutes: then };
  const began = current.startedAt ? Date.parse(current.startedAt) : now.getTime();
  const left = (current.minutes ?? 0) - Math.floor((now.getTime() - began) / MINUTE);
  if (left < 0) return { kind: "late", by: -left, then };
  return { kind: "eta", minutes: left + then, at: new Date(now.getTime() + (left + then) * MINUTE) };
}

/** How far a task is: its done steps of the steps it has, the left-out ones aside. A late task is never full. */
export function progress(task: Task): { done: number; of: number } {
  const counted = task.steps.filter((s) => s.state !== "skipped");
  return { done: counted.filter((s) => s.state === "done").length, of: counted.length };
}

/** The languages the estimate is said in; English wherever an agent reads it. */
export type Lang = "en" | "sk";

/** A time of the machine's zone, 24 h. */
export const clock = (at: Date, lang: Lang) =>
  at.toLocaleTimeString(lang === "sk" ? "sk-SK" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

/** Minutes as they are written: a no-break space keeps the number with its unit. */
export const min = (minutes: number) => `${minutes}\u00a0min`;

/** The estimate in words. */
export function said(e: Estimate, lang: Lang): string {
  const sk = lang === "sk";
  switch (e.kind) {
    case "main":
      return `${sk ? "na maine" : "on main"} ${e.hash} · ${clock(e.at, lang)}`;
    case "waiting":
      return `${sk ? "čaká na rozhodnutie" : "waits for a decision"}: ${e.for.join(", ")}`;
    case "failed":
      return sk ? `zlyhalo o ${clock(e.at, lang)}` : `failed at ${clock(e.at, lang)}`;
    case "paused":
      return sk ? `čaká od ${clock(e.at, lang)}` : `waiting since ${clock(e.at, lang)}`;
    case "unknown":
      return sk ? "bez odhadu" : "no estimate";
    case "late":
      if (sk) return `mešká ${min(e.by)}${e.then ? ` · potom ešte asi ${min(e.then)}` : ""}`;
      return `late by ${min(e.by)}${e.then ? ` · then about ${min(e.then)} more` : ""}`;
    case "idle":
      if (!e.minutes) return sk ? "kroky sú hotové" : "the steps are done";
      return sk ? `nikto na tom nerobí · zostáva asi ${min(e.minutes)}` : `nobody is on it · about ${min(e.minutes)} left`;
    case "eta":
      return sk ? `okolo ${clock(e.at, lang)} · asi o ${min(e.minutes)}` : `around ${clock(e.at, lang)} · in about ${min(e.minutes)}`;
  }
}

const RANK = { failed: 0, late: 1, eta: 2, unknown: 3, paused: 4, idle: 5, waiting: 6, main: 7 } as const;
const weight = (e: Estimate) => (e.kind === "eta" ? e.minutes : e.kind === "late" ? -e.by : 0);

/**
 * A failed turn on top, then tasks in progress, the soonest first, then those whose thread waits, those nobody is on,
 * those that wait for a decision, and those on main.
 */
export const ordered = (board: Board, now: Date) =>
  board.tasks
    .map((task) => ({ task, e: estimate(task, now, board.questions) }))
    .sort((a, b) => RANK[a.e.kind] - RANK[b.e.kind] || weight(a.e) - weight(b.e));

/** A question's number. Digits only: it is the one thing an agent writes that the owner's answer carries. */
export const QUESTION_ID = /^\d{1,6}$/;

/** The message an answer is sent as: the question's number, a full stop, the owner's words. */
export function reply(id: string, words: string): string {
  if (!QUESTION_ID.test(id)) throw new Error(`"${id}" is not a question's number.`);
  return `${id}. ${words.trim()}`;
}

/**
 * A question asked under a number: a new one, an open one in new words, or an answered one opened again, whose answer
 * joins what was said before (the last five). The asking side decides that an answer did not decide; the task and
 * the thread stay as they were unless the call names others.
 */
export function opened(
  was: Question | undefined,
  ask: { id: string; words: string; task?: string; thread?: string },
  board: string,
  at: string,
): Question {
  const answer = was?.answeredAt && was.answer ? [{ answer: was.answer, at: was.answeredAt }] : [];
  const earlier = [...(was?.earlier ?? []), ...answer].slice(-5);
  return {
    id: ask.id,
    words: ask.words,
    task: ask.task ?? was?.task,
    thread: ask.thread ?? was?.thread ?? board,
    askedAt: was && !was.answeredAt ? was.askedAt : at,
    ...(earlier.length ? { earlier } : {}),
  };
}

/** Each project's dispatcher: the thread whose board the project's other threads write to. */
export type Dispatchers = Record<string, { thread: string; since: string }>;

/** A thread takes its project's dispatcher role. `from` is the thread that held it, when another one did. */
export function taken(all: Dispatchers, project: string, thread: string, at: string): { all: Dispatchers; from?: string } {
  const was = all[project]?.thread;
  if (was === thread) return { all };
  return { all: { ...all, [project]: { thread, since: at } }, from: was };
}

/** Whose board a call means: the one it names, else the board of its project's dispatcher, else the caller's own. */
export const boardFor = (named: string | undefined, dispatcher: string | undefined, caller: string | undefined) =>
  named ?? dispatcher ?? caller;

/** Done tasks leave the board the next day: those that reached main before today are dropped, their questions tied to no task. */
export function swept(board: Board, now: Date): Board {
  const tasks = board.tasks.filter((t) => !t.main || new Date(t.main.at).toDateString() === now.toDateString());
  if (tasks.length === board.tasks.length) return board;
  const kept = new Set(tasks.map((t) => t.id));
  return { tasks, questions: board.questions.map((q) => (q.task === undefined || kept.has(q.task) ? q : { ...q, task: undefined })) };
}

/**
 * Whether a board takes no new task: only tasks that are not on main count, so a finished one never blocks a new one.
 * ponytail: a day's finished tasks have no limit of their own, they leave the next day; cap them here if a board ever grows by them.
 */
export const full = (board: Board, most: number) => board.tasks.filter((t) => !t.main).length >= most;

/** A step on the board: its task and its number from 1. */
export type Held = { task: Task; step: Step; n: number };

/** Changes the steps `pick` chooses and says which they were; the same board when there are none. */
function each(board: Board, pick: (task: Task, step: Step) => boolean, change: (step: Step) => Step): { board: Board; held: Held[] } {
  const held: Held[] = [];
  const tasks = board.tasks.map((task) => {
    const steps = task.steps.map((step, i) => {
      if (!pick(task, step)) return step;
      held.push({ task, step, n: i + 1 });
      return change(step);
    });
    return steps.some((step, i) => step !== task.steps[i]) ? { ...task, steps } : task;
  });
  return { board: held.length ? { ...board, tasks } : board, held };
}

/** The step a task is at: the one happening now, else the first still to do; none once it is on main. */
const stepAt = (task: Task) =>
  task.main ? undefined : (task.steps.find((s) => s.state === "now") ?? task.steps.find((s) => s.state === "todo"));

/** The steps a thread holds: of each task, the step it is at, when that step is the thread's. */
export const holds = (board: Board, thread: string) => each(board, (task, step) => step.thread === thread && stepAt(task) === step, (step) => step).held;

/**
 * The title a thread of the board should have: its area, which is the title it has up to the first " · ", and after it
 * the task of the step it holds that is happening now, the first in the order the tasks were added. None when the
 * title is right already, when the thread has no title yet, and for the dispatcher's own thread.
 */
export function retitled(board: Board, dispatcher: string, thread: { id: string; title: string | null }): string | undefined {
  const area = thread.title?.split(" · ")[0];
  if (!area || thread.id === dispatcher) return undefined;
  const now = holds(board, thread.id).find((h) => h.step.state === "now");
  const title = now ? `${area} · ${now.task.title}` : area;
  return title === thread.title ? undefined : title;
}

/** The steps a thread holds and was not told of yet, marked as told: a thread hears of a step once. */
export const briefed = (board: Board, thread: string) =>
  each(board, (task, step) => step.thread === thread && !step.briefed && stepAt(task) === step, (step) => ({ ...step, briefed: true }));

/**
 * A thread's last message as the words of its step: the first sentence of its first line of prose (of a heading or
 * a table's row when it has no other), without the marks of its markup, no longer than a note.
 */
export function gist(text: string | null | undefined): string | undefined {
  const lines = (text ?? "").split("\n").map((l) => l.trim()).filter((l) => l.replace(/[\s#>*|`-]/g, ""));
  const line = (lines.find((l) => !/^[#|]/.test(l)) ?? lines[0])?.replace(/\*\*|^[\s#>*|-]+/g, "").trim();
  const first = line?.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? line;
  return first && first.length > 200 ? `${first.slice(0, 199)}…` : first;
}

/** What a step keeps while it stays the step happening now with the same thread. */
export const marks = ({ stoppedAt, failed, noted, told, briefed }: Step) => ({ stoppedAt, failed, noted, told, briefed });

/**
 * The task at a step: earlier steps are done, the step begins now (once), later steps are to do again. `by` is the
 * thread that says so: a note counts as said by the step's thread only when that thread wrote it. Said again of the
 * step happening now, it changes nothing of whether its thread works: only the thread's own turns do.
 */
export function moved(task: Task, i: number, o: { note?: string; thread?: string; minutes?: number }, at: string, by?: string): Task {
  const steps = task.steps.map((s, k): Step => {
    if (k !== i && s.state === "skipped") return s;
    if (k < i) return { name: s.name, thread: s.thread, minutes: s.minutes, note: s.note, startedAt: s.startedAt, state: "done", endedAt: s.endedAt ?? at };
    if (k > i) return { name: s.name, thread: s.thread, minutes: s.minutes, state: "todo" };
    const thread = o.thread ?? s.thread;
    const on = s.state === "now" && thread === s.thread;
    return {
      name: s.name,
      thread,
      minutes: o.minutes ?? s.minutes,
      state: "now",
      note: o.note ?? (on ? s.note : undefined),
      startedAt: (on && s.startedAt) || at,
      ...(on ? marks(s) : {}),
      ...(o.note !== undefined && by !== undefined && by === thread ? { noted: true } : {}),
    };
  });
  return { id: task.id, title: task.title, steps };
}

/**
 * A thread's turn ended: each step of it that is happening now waits from `at`, with what the thread said: the note
 * it wrote in that turn, else the first sentence of its last message, else the note the step had. A failed turn
 * marks the step as failed. `tell` are the steps the dispatcher hears of, once each: those of a failed turn, and
 * those of a turn that left no words at all. The plugin moves no step because of it.
 */
export function halted(board: Board, thread: string, at: string, end: { words?: string | null; failed?: boolean } = {}): { board: Board; tell: Held[] } {
  const words = gist(end.words);
  const news = (step: Step) => (end.failed ? step.told !== "failed" : !step.noted && !words && !step.told);
  const next = each(
    board,
    (task, step) => !task.main && step.state === "now" && step.thread === thread && !step.stoppedAt,
    (step) => {
      const { noted, ...rest } = step;
      return {
        ...rest,
        stoppedAt: at,
        ...(end.failed ? { failed: true } : !noted && words ? { note: words } : {}),
        ...(news(step) ? { told: end.failed ? ("failed" as const) : true } : {}),
      };
    },
  );
  return { board: next.board, tell: next.held.filter((h) => news(h.step)) };
}

/** A thread works again: its steps are working again. */
export const resumed = (board: Board, thread: string) =>
  each(board, (_, step) => step.thread === thread && step.stoppedAt !== undefined, ({ stoppedAt: _, failed: __, ...step }) => step).board;

/** What the thread of a step is told: the exact commands. The names are data an agent typed, so they are quoted. */
export const orders = ({ task, step, n }: Held) =>
  `Task board: you hold step ${n} (${JSON.stringify(step.name)}) of task ${task.id} (${JSON.stringify(task.title)}). When you begin it: \`bb board step ${task.id} ${n}\`. What you are at, whenever it changes: \`bb board step ${task.id} ${n} --note "<a few words>"\`. Before you end a turn with the step unfinished, write what you wait for with that same command: the board shows it as the step's state. When the task is on main: \`bb board done ${task.id} <hash>\`.`;

/** What the dispatcher is told of a step whose thread's turn failed, or ended with no words the board can show. */
export const alarm = ({ task, step, n }: Held, thread: string, at: Date, failed?: boolean) =>
  `Task board: ${failed ? `the turn of thread ${thread} failed` : `thread ${thread} ended its turn`} at ${clock(at, "en")} on step ${n} (${JSON.stringify(step.name)}) of task ${task.id}${failed ? "; the board shows the step as failed" : " and said nothing the board can show; the step shows as waiting since then"}. This is the board's own notice, sent once for this step.`;

/**
 * What a thread's agent is told when its session starts, as short as it can be: the dispatcher its role, a thread
 * that holds a step the commands of that step, every other thread nothing.
 */
export function briefing(thread: string, dispatcher: string | undefined, board: Board | undefined): string | null {
  if (!dispatcher) return null;
  if (thread === dispatcher)
    return "This thread is the dispatcher of this project's task board. Keep the board current with `bb board` at every step change; the skill `dispatcher` is the playbook.";
  const held = board ? holds(board, thread) : [];
  if (!held.length) return null;
  return [
    ...held.map(orders),
    `The board is kept by the dispatcher, thread ${dispatcher}; the skill \`board\` has the commands. A question for the owner goes to the dispatcher, not to the owner directly.`,
  ].join(" ");
}
