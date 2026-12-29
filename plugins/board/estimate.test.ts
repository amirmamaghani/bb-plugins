// node --test estimate.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alarm,
  boardFor,
  briefed,
  briefing,
  estimate,
  halted,
  holds,
  opened,
  orders,
  ordered,
  progress,
  reply,
  resumed,
  said,
  swept,
  taken,
  type Question,
  type Step,
  type Task,
} from "./estimate.ts";

const NOW = new Date("2026-12-29T14:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const task = (steps: Step[], more: Partial<Task> = {}): Task => ({ id: "t", title: "Task", steps, ...more });
const done: Step = { name: "criteria", minutes: 10, state: "done" };
const asks = (id: string, more: Partial<Question> = {}): Question => ({ id, words: "?", thread: "thr_a", askedAt: ago(9), task: "t", ...more });

test("the plain case: what is left of the step happening now and the steps still to do", () => {
  const e = estimate(
    task([
      done,
      { name: "build", minutes: 30, state: "now", startedAt: ago(10) },
      { name: "read", state: "skipped" },
      { name: "landing", minutes: 15, state: "todo" },
    ]),
    NOW,
  );
  assert.deepEqual(e, { kind: "eta", minutes: 35, at: new Date("2026-12-29T14:35:00Z") });
});

test("a step past its time says how late it is and gives no time", () => {
  const steps: Step[] = [
    { name: "build", minutes: 30, state: "now", startedAt: ago(42) },
    { name: "landing", minutes: 15, state: "todo" },
  ];
  const e = estimate(task(steps), NOW);
  assert.deepEqual(e, { kind: "late", by: 12, then: 15 });
  assert.equal(said(e, "en"), "late by 12\u00a0min · then about 15\u00a0min more");
  assert.equal(said(e, "sk"), "mešká 12\u00a0min · potom ešte asi 15\u00a0min");
  assert.equal(said(estimate(task(steps.slice(0, 1)), NOW), "en"), "late by 12\u00a0min");
});

test("a route with a step of unknown length has no estimate", () => {
  const unknownAhead = task([
    { name: "build", minutes: 30, state: "now", startedAt: ago(5) },
    { name: "landing", state: "todo" },
  ]);
  assert.deepEqual(estimate(unknownAhead, NOW), { kind: "unknown" });
  assert.deepEqual(estimate(task([{ name: "build", state: "now", startedAt: ago(5) }]), NOW), { kind: "unknown" });
  // what is done or left out no longer counts
  assert.equal(estimate(task([{ name: "old", state: "done" }, { name: "build", minutes: 5, state: "now", startedAt: ago(1) }]), NOW).kind, "eta");
});

test("a task with an open question waits for the decision and shows no time", () => {
  const building = task([{ name: "build", minutes: 30, state: "now", startedAt: ago(5) }]);
  const e = estimate(building, NOW, [asks("7"), asks("8")]);
  assert.deepEqual(e, { kind: "waiting", for: ["7", "8"] });
  assert.equal(said(e, "en"), "waits for a decision: 7, 8");
  assert.equal(said(e, "sk"), "čaká na rozhodnutie: 7, 8");
});

test("an answered question, another task's question and a question of no task hold nothing", () => {
  const building = task([{ name: "build", minutes: 30, state: "now", startedAt: ago(5) }]);
  const others = [asks("1", { answeredAt: ago(1), answer: "yes" }), asks("2", { task: "other" }), asks("3", { task: undefined })];
  assert.equal(estimate(building, NOW, others).kind, "eta");
});

test("a task on main shows its hash, whatever its steps and questions say", () => {
  const e = estimate(task([{ name: "build", state: "now" }], { main: { hash: "0123abc45", at: ago(3) } }), NOW, [asks("7")]);
  assert.deepEqual(e, { kind: "main", hash: "0123abc45", at: new Date(ago(3)) });
  assert.match(said(e, "en"), /^on main 0123abc45 · \d\d:\d\d$/);
});

test("an answer is sent as the question's number, a full stop and the words; only a number can lead it", () => {
  assert.equal(reply("7", "  yes, add it \n"), "7. yes, add it");
  assert.throws(() => reply("deploy-ok", "yes"), /not a question's number/);
  assert.throws(() => reply("1234567", "yes"), /not a question's number/);
});

test("progress counts done steps of the steps that count, so a late task is never full", () => {
  const late = task([done, { name: "build", minutes: 5, state: "now", startedAt: ago(60) }, { name: "read", state: "skipped" }]);
  assert.equal(estimate(late, NOW).kind, "late");
  assert.deepEqual(progress(late), { done: 1, of: 2 });
  assert.deepEqual(progress(task([{ name: "read", state: "skipped" }])), { done: 0, of: 0 });
});

test("no step happening: the work that is left, and no time", () => {
  assert.deepEqual(estimate(task([done, { name: "build", minutes: 30, state: "todo" }]), NOW), { kind: "idle", minutes: 30 });
  assert.deepEqual(estimate(task([done]), NOW), { kind: "idle", minutes: 0 });
});

test("the order: late, then the soonest, then no estimate, then waiting, then on main", () => {
  const now = (minutes: number, began: number): Step[] => [{ name: "build", minutes, state: "now", startedAt: ago(began) }];
  const tasks = [
    task(now(30, 0), { id: "main", main: { hash: "abcdef1", at: ago(1) } }),
    task(now(30, 0), { id: "waits" }),
    task([{ name: "build", state: "now" }], { id: "unknown" }),
    task(now(60, 0), { id: "later" }),
    task(now(20, 0), { id: "sooner" }),
    task(now(10, 30), { id: "late" }),
  ];
  const questions = [asks("7", { task: "waits" })];
  assert.deepEqual(ordered({ tasks, questions }, NOW).map((x) => x.task.id), ["late", "sooner", "later", "unknown", "waits", "main"]);
});

test("a project's dispatcher: the first thread takes the role, a repeat changes nothing, another thread moves it and says from whom", () => {
  const first = taken({}, "proj_1", "thr_a", ago(5));
  assert.deepEqual(first, { all: { proj_1: { thread: "thr_a", since: ago(5) } }, from: undefined });
  const again = taken(first.all, "proj_1", "thr_a", ago(1));
  assert.equal(again.all, first.all);
  assert.equal(again.from, undefined);
  const moved = taken(first.all, "proj_1", "thr_b", ago(0));
  assert.equal(moved.from, "thr_a");
  assert.equal(moved.all.proj_1?.thread, "thr_b");
  // another project keeps its own
  assert.equal(taken(moved.all, "proj_2", "thr_c", ago(0)).all.proj_1?.thread, "thr_b");
});

test("the default board: the one a call names, else the dispatcher's, else the caller's own", () => {
  assert.equal(boardFor("thr_x", "thr_d", "thr_w"), "thr_x");
  assert.equal(boardFor(undefined, "thr_d", "thr_w"), "thr_d");
  assert.equal(boardFor(undefined, "thr_d", "thr_d"), "thr_d");
  assert.equal(boardFor(undefined, undefined, "thr_w"), "thr_w");
  assert.equal(boardFor(undefined, undefined, undefined), undefined);
});

test("what a thread's agent is told: nothing without a dispatcher or an open step, the role in the dispatcher's thread, the exact commands of the step it holds", () => {
  const board = {
    tasks: [
      task([done, { name: "build", minutes: 30, state: "todo", thread: "thr_w" }, { name: "landing", minutes: 10, state: "todo", thread: "thr_l" }]),
    ],
    questions: [],
  };
  assert.equal(briefing("thr_w", undefined, board), null);
  assert.match(briefing("thr_d", "thr_d", board) ?? "", /This thread is the dispatcher/);
  // the thread of a later step is told nothing until the task is at its step
  assert.equal(briefing("thr_l", "thr_d", board), null);
  assert.equal(briefing("thr_x", "thr_d", board), null);
  const worker = briefing("thr_w", "thr_d", board) ?? "";
  assert.match(worker, /you hold step 2 \("build"\) of task t \("Task"\)/);
  assert.match(worker, /`bb board step t 2`/);
  assert.match(worker, /`bb board step t 2 --note "<a few words>"`/);
  assert.match(worker, /`bb board done t <hash>`/);
  assert.match(worker, /thread thr_d/);
  assert.match(worker, /goes to the dispatcher, not to the owner/);
  assert.ok(worker.length < 700);
});

test("asking an answered number opens the question again: the answer joins what was said before, and its task waits again", () => {
  const first = opened(undefined, { id: "7", words: "Add it?", task: "t" }, "thr_d", ago(30));
  assert.deepEqual(first, { id: "7", words: "Add it?", task: "t", thread: "thr_d", askedAt: ago(30) });
  // an open question in new words keeps its place in time, its task and its thread
  assert.deepEqual(opened({ ...first, thread: "thr_w" }, { id: "7", words: "Add it now?" }, "thr_d", ago(20)), {
    ...first,
    words: "Add it now?",
    thread: "thr_w",
  });
  const answered: Question = { ...first, thread: "thr_w", answeredAt: ago(10), answer: "What does it cost?" };
  assert.equal(estimate(task([{ name: "build", minutes: 5, state: "todo" }]), NOW, [answered]).kind, "idle");
  const again = opened(answered, { id: "7", words: "It costs nothing. Add it?" }, "thr_d", ago(5));
  assert.deepEqual(again, {
    id: "7",
    words: "It costs nothing. Add it?",
    task: "t",
    thread: "thr_w",
    askedAt: ago(5),
    earlier: [{ answer: "What does it cost?", at: ago(10) }],
  });
  assert.deepEqual(estimate(task([{ name: "build", minutes: 5, state: "todo" }]), NOW, [again]), { kind: "waiting", for: ["7"] });
  // a second round keeps both, oldest first; a close without words leaves nothing to keep
  const twice = opened({ ...again, answeredAt: ago(3), answer: "And who pays?" }, { id: "7", words: "Nobody. Add it?" }, "thr_d", ago(2));
  assert.deepEqual(twice.earlier?.map((e) => e.answer), ["What does it cost?", "And who pays?"]);
  assert.deepEqual(opened({ ...twice, answeredAt: ago(1) }, { id: "7", words: "Add it?" }, "thr_d", ago(0)).earlier, twice.earlier);
});

test("a step whose thread ended its turn is unconfirmed: a state of its own, on top, no growing lateness", () => {
  const stopped: Step = { name: "build", minutes: 30, state: "now", thread: "thr_w", startedAt: ago(90), stoppedAt: ago(20) };
  const e = estimate(task([stopped, { name: "landing", minutes: 15, state: "todo" }]), NOW);
  assert.deepEqual(e, { kind: "unconfirmed", at: new Date(ago(20)) });
  assert.match(said(e, "en"), /^unconfirmed · its thread stopped at \d\d:\d\d$/);
  assert.match(said(e, "sk"), /^nepotvrdené · vlákno skončilo o \d\d:\d\d$/);
  // a decision the task waits for still comes first
  assert.equal(estimate(task([stopped]), NOW, [asks("7")]).kind, "waiting");
  const late = task([{ name: "build", minutes: 5, state: "now", startedAt: ago(60) }], { id: "late" });
  assert.deepEqual(ordered({ tasks: [late, task([stopped])], questions: [] }, NOW).map((row) => row.task.id), ["t", "late"]);
});

test("a thread's turn ends: its running steps are marked, the dispatcher is told once a step; working again takes the mark off", () => {
  const board = {
    tasks: [
      task([{ name: "build", minutes: 30, state: "now", thread: "thr_w", startedAt: ago(40) }]),
      task([{ name: "build", state: "now", thread: "thr_other" }], { id: "u" }),
      task([{ name: "build", state: "todo", thread: "thr_w" }], { id: "v" }),
      task([{ name: "build", state: "done", thread: "thr_w" }], { id: "w", main: { hash: "0123abc", at: ago(5) } }),
    ],
    questions: [],
  };
  const first = halted(board, "thr_w", ago(10));
  assert.deepEqual(first.tell.map((h) => [h.task.id, h.n, h.step.name]), [["t", 1, "build"]]);
  assert.equal(first.board.tasks[0]?.steps[0]?.stoppedAt, ago(10));
  assert.deepEqual(first.board.tasks.slice(1), board.tasks.slice(1));
  // nothing of this thread runs: the same board, nobody to tell
  assert.equal(halted(board, "thr_none", ago(10)).board, board);
  assert.equal(halted(first.board, "thr_w", ago(9)).board, first.board);
  const again = resumed(first.board, "thr_w");
  assert.equal(again.tasks[0]?.steps[0]?.stoppedAt, undefined);
  assert.equal(resumed(again, "thr_w"), again);
  // it stops a second time on the same step: marked again, told no more
  const second = halted(again, "thr_w", ago(1));
  assert.equal(second.board.tasks[0]?.steps[0]?.stoppedAt, ago(1));
  assert.deepEqual(second.tell, []);
  const words = alarm(first.tell[0]!, "thr_w", new Date(ago(10)));
  assert.match(words, /^Task board: thread thr_w ended its turn at \d\d:\d\d while step 1 \("build"\) of task t is still marked as happening now/);
  assert.match(words, /`bb board done t <hash>`/);
});

test("a thread is told the commands of the step its task is at, once", () => {
  const board = {
    tasks: [
      task([done, { name: "build", state: "now", thread: "thr_w" }, { name: "landing", state: "todo", thread: "thr_l" }]),
      task([{ name: "write", state: "todo", thread: "thr_w" }, { name: "read", state: "todo", thread: "thr_w" }], { id: "u" }),
      task([{ name: "build", state: "done", thread: "thr_w" }], { id: "w", main: { hash: "0123abc", at: ago(5) } }),
    ],
    questions: [],
  };
  assert.deepEqual(holds(board, "thr_w").map((h) => [h.task.id, h.n]), [["t", 2], ["u", 1]]);
  assert.deepEqual(holds(board, "thr_l"), []);
  const told = briefed(board, "thr_w");
  assert.deepEqual(told.held.map((h) => h.task.id), ["t", "u"]);
  assert.deepEqual(briefed(told.board, "thr_w"), { board: told.board, held: [] });
  assert.equal(orders(told.held[1]!), 'Task board: you hold step 1 ("write") of task u ("Task"). When you begin it: `bb board step u 1`. What you are at, whenever it changes: `bb board step u 1 --note "<a few words>"`. When the task is on main: `bb board done u <hash>`.');
});

test("done tasks leave the board the next day", () => {
  const open = task([{ name: "build", state: "todo" }]);
  const today = task([done], { id: "a", main: { hash: "0123abc", at: ago(1) } });
  const old = task([done], { id: "b", main: { hash: "0123abd", at: ago(60 * 48) } });
  const after = swept({ tasks: [open, today, old], questions: [asks("7"), asks("8", { task: "b" })] }, NOW);
  assert.deepEqual(after.tasks.map((t) => t.id), ["t", "a"]);
  // a question of a task that left is tied to no task, so it can still be asked again
  assert.deepEqual(after.questions.map((q) => q.task), ["t", undefined]);
  const kept = { tasks: [open, today], questions: [] };
  assert.equal(swept(kept, NOW), kept);
});
