// The board's shapes and its pure rules: when a task reaches main, which task waits for an answer, the order, the
// text of an answer, and whose board a project's threads write to. No imports: the server, the page and the test
// share this file.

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
 * A task with an open question waits for the decision and has no time.
 */
export function estimate(task: Task, now: Date, questions: readonly Question[] = []): Estimate {
  if (task.main) return { kind: "main", hash: task.main.hash, at: new Date(task.main.at) };
  const asked = questions.filter((q) => q.task === task.id && !q.answeredAt);
  if (asked.length) return { kind: "waiting", for: asked.map((q) => q.id) };
  const current = task.steps.find((s) => s.state === "now");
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

const RANK = { late: 0, eta: 1, unknown: 2, idle: 3, waiting: 4, main: 5 } as const;
const weight = (e: Estimate) => (e.kind === "eta" ? e.minutes : e.kind === "late" ? -e.by : 0);

/** Tasks in progress first, the soonest on top, then those that wait for a decision, then those on main. */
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

/** What a thread's agent is told about the board, as short as it can be; nothing until its project has a dispatcher. */
export function briefing(thread: string, dispatcher: string | undefined): string | null {
  if (!dispatcher) return null;
  if (thread === dispatcher)
    return "This thread is the dispatcher of this project's task board. Keep the board current with `bb board` at every step change; the skill `dispatcher` is the playbook.";
  return [
    `This project has a task board, kept by its dispatcher, thread ${dispatcher}.`,
    'When you work on a task from that board, mark the step you are on: `bb board step <task> <step> --note "<what you are doing>"`. From this thread it writes to the dispatcher\'s board; the skill `board` has the commands.',
    "A question for the owner goes to the dispatcher, not to the owner directly.",
  ].join(" ");
}
