// The board's shapes and its pure rules: when a task reaches main, which task waits for an answer, the order, the
// text of an answer, whose board a project's threads write to, what a thread that holds a step is told, and what
// a thread's ended turn does to its step. No imports: the server, the page and the test share this file.

export type Step = {
  name: string;
  /** The thread that does it. */
  thread?: string;
  /** How long it is expected to take. */
  minutes?: number;
  state: "todo" | "now" | "done" | "skipped";
  /** What is happening, in a few words. */
  note?: string;
  /** Stamped by the plugin, never typed. */
  startedAt?: string;
  endedAt?: string;
  /** Its thread ended a turn while the step was happening: unconfirmed until the thread works again or the step moves. */
  stoppedAt?: string;
  /** The dispatcher was told of that, once a step. */
  told?: boolean;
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
  /** The thread of the step happening now ended its turn at `at`, and nobody has said since what became of the step. */
  | { kind: "unconfirmed"; at: Date }
  /** A step still ahead has no expected length. */
  | { kind: "unknown" }
  /** The step happening now is `by` minutes past its time; `then` minutes of steps follow it. */
  | { kind: "late"; by: number; then: number }
  /** No step is happening: `minutes` of work are left. */
  | { kind: "idle"; minutes: number }
  | { kind: "eta"; minutes: number; at: Date };

const MINUTE = 60_000;

/**
 * When a task reaches main: what is left of the step happening now, never below zero, and the steps still to do.
 * A task with an open question waits for the decision and has no time; neither has one whose thread stopped.
 */
export function estimate(task: Task, now: Date, questions: readonly Question[] = []): Estimate {
  if (task.main) return { kind: "main", hash: task.main.hash, at: new Date(task.main.at) };
  const asked = questions.filter((q) => q.task === task.id && !q.answeredAt);
  if (asked.length) return { kind: "waiting", for: asked.map((q) => q.id) };
  const current = task.steps.find((s) => s.state === "now");
  if (current?.stoppedAt) return { kind: "unconfirmed", at: new Date(current.stoppedAt) };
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
    case "unconfirmed":
      return sk ? `nepotvrdené · vlákno skončilo o ${clock(e.at, lang)}` : `unconfirmed · its thread stopped at ${clock(e.at, lang)}`;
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

const RANK = { unconfirmed: 0, late: 1, eta: 2, unknown: 3, idle: 4, waiting: 5, main: 6 } as const;
const weight = (e: Estimate) => (e.kind === "eta" ? e.minutes : e.kind === "late" ? -e.by : 0);

/** What nobody confirmed on top, then tasks in progress, the soonest first, then those that wait for a decision, then those on main. */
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

/** The steps a thread holds and was not told of yet, marked as told: a thread hears of a step once. */
export const briefed = (board: Board, thread: string) =>
  each(board, (task, step) => step.thread === thread && !step.briefed && stepAt(task) === step, (step) => ({ ...step, briefed: true }));

/**
 * A thread ended its turn: each step of it that is happening now is unconfirmed from `at`. `tell` are the steps the
 * dispatcher has not been told of. The plugin moves no step because of it: what became of the step is for a thread to say.
 */
export function halted(board: Board, thread: string, at: string): { board: Board; tell: Held[] } {
  const next = each(
    board,
    (task, step) => !task.main && step.state === "now" && step.thread === thread && !step.stoppedAt,
    (step) => ({ ...step, stoppedAt: at, told: true }),
  );
  return { board: next.board, tell: next.held.filter((h) => !h.step.told) };
}

/** A thread works again: its steps are no longer unconfirmed. */
export const resumed = (board: Board, thread: string) =>
  each(board, (_, step) => step.thread === thread && step.stoppedAt !== undefined, ({ stoppedAt: _, ...step }) => step).board;

/** What the thread of a step is told: the exact commands. The names are data an agent typed, so they are quoted. */
export const orders = ({ task, step, n }: Held) =>
  `Task board: you hold step ${n} (${JSON.stringify(step.name)}) of task ${task.id} (${JSON.stringify(task.title)}). When you begin it: \`bb board step ${task.id} ${n}\`. What you are at, whenever it changes: \`bb board step ${task.id} ${n} --note "<a few words>"\`. When the task is on main: \`bb board done ${task.id} <hash>\`.`;

/** What the dispatcher is told when a thread ended its turn on a step that is still marked as happening. */
export const alarm = ({ task, step, n }: Held, thread: string, at: Date) =>
  `Task board: thread ${thread} ended its turn at ${clock(at, "en")} while step ${n} (${JSON.stringify(step.name)}) of task ${task.id} is still marked as happening now; the board shows it as unconfirmed. If the step is finished, move the task on: \`bb board step ${task.id} <next step>\` once that step's thread has begun, or \`bb board done ${task.id} <hash>\`. If the thread only waits and works on, do nothing: the mark goes when it works again. This is the board's own notice, sent once for this step.`;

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
