// node --test estimate.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alarm,
  boardFor,
  briefed,
  briefing,
  estimate,
  full,
  gist,
  halted,
  holds,
  moved,
  opened,
  orders,
  ordered,
  progress,
  reply,
  resumed,
  retitled,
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
  assert.match(worker, /Before you end a turn with the step unfinished, write what you wait for/);
  assert.match(worker, /thread thr_d/);
  assert.match(worker, /goes to the dispatcher, not to the owner/);
  assert.ok(worker.length < 800);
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

test("a step whose thread ended its turn waits, one whose turn failed has failed: states of their own, no growing lateness", () => {
  const waits: Step = { name: "build", minutes: 30, state: "now", thread: "thr_w", startedAt: ago(90), stoppedAt: ago(20) };
  const e = estimate(task([waits, { name: "landing", minutes: 15, state: "todo" }]), NOW);
  assert.deepEqual(e, { kind: "paused", at: new Date(ago(20)) });
  assert.match(said(e, "en"), /^waiting since \d\d:\d\d$/);
  assert.match(said(e, "sk"), /^čaká od \d\d:\d\d$/);
  const f = estimate(task([{ ...waits, failed: true }]), NOW);
  assert.deepEqual(f, { kind: "failed", at: new Date(ago(20)) });
  assert.match(said(f, "en"), /^failed at \d\d:\d\d$/);
  assert.match(said(f, "sk"), /^zlyhalo o \d\d:\d\d$/);
  // a decision the task waits for still comes first; a step that is not happening has no such state
  assert.equal(estimate(task([waits]), NOW, [asks("7")]).kind, "waiting");
  assert.equal(estimate(task([{ ...waits, state: "todo" }]), NOW).kind, "idle");
  // a failed turn on top, work in progress next, then what waits with its thread, then what nobody is on
  const tasks = [
    task([{ name: "build", minutes: 30, state: "todo" }], { id: "idle" }),
    task([waits], { id: "waits" }),
    task([{ name: "build", minutes: 5, state: "now", startedAt: ago(60) }], { id: "late" }),
    task([{ ...waits, failed: true }], { id: "failed" }),
  ];
  assert.deepEqual(ordered({ tasks, questions: [] }, NOW).map((row) => row.task.id), ["failed", "late", "waits", "idle"]);
});

const running = (more: Partial<Step> = {}): Step => ({ name: "build", minutes: 30, state: "now", thread: "thr_w", startedAt: ago(40), ...more });
const first = (board: { tasks: Task[] }) => board.tasks[0]?.steps[0];

test("a turn ends with a note written in it: the step waits with that note, and nobody is told", () => {
  // the thread says what it waits for with the command it has; only its own word counts as said in the turn
  const own = moved(task([running()]), 0, { note: "tests green, waits for review" }, ago(12), "thr_w");
  assert.equal(own.steps[0]?.noted, true);
  assert.equal(moved(task([running()]), 0, { note: "review asked" }, ago(12), "thr_d").steps[0]?.noted, undefined);
  assert.equal(moved(task([running()]), 0, {}, ago(12), "thr_w").steps[0]?.noted, undefined);
  const after = halted({ tasks: [own], questions: [] }, "thr_w", ago(10), { words: "The tests are green. More below." });
  assert.equal(first(after.board)?.stoppedAt, ago(10));
  assert.equal(first(after.board)?.note, "tests green, waits for review");
  assert.equal(first(after.board)?.noted, undefined);
  assert.deepEqual(after.tell, []);
});

test("a turn ends with no note: the step waits with the first sentence of the thread's last message; with no message, with its last note, and the dispatcher is told once", () => {
  const board = {
    tasks: [
      task([running({ note: "the index query" })]),
      task([{ name: "build", state: "now", thread: "thr_other" }], { id: "u" }),
      task([{ name: "build", state: "todo", thread: "thr_w" }], { id: "v" }),
      task([{ name: "build", state: "done", thread: "thr_w" }], { id: "w", main: { hash: "0123abc", at: ago(5) } }),
    ],
    questions: [],
  };
  const spoke = halted(board, "thr_w", ago(10), { words: "## Report\n\n**The build is green.** It waits for a reader.\nMore." });
  assert.equal(first(spoke.board)?.stoppedAt, ago(10));
  assert.equal(first(spoke.board)?.note, "The build is green.");
  assert.deepEqual(spoke.tell, []);
  // only the thread's own steps that are happening now
  assert.deepEqual(spoke.board.tasks.slice(1), board.tasks.slice(1));
  assert.equal(halted(board, "thr_none", ago(10)).board, board);
  // a turn that left no words at all
  const silent = halted(board, "thr_w", ago(10), { words: null });
  assert.equal(first(silent.board)?.stoppedAt, ago(10));
  assert.equal(first(silent.board)?.note, "the index query");
  assert.deepEqual(silent.tell.map((h) => [h.task.id, h.n, h.step.name]), [["t", 1, "build"]]);
  assert.match(alarm(silent.tell[0]!, "thr_w", new Date(ago(10))), /^Task board: thread thr_w ended its turn at \d\d:\d\d on step 1 \("build"\) of task t and said nothing the board can show/);
  // a step that waits already is not stamped again; a second silent turn on the same step tells nobody
  assert.equal(halted(silent.board, "thr_w", ago(9)).board, silent.board);
  assert.deepEqual(halted(resumed(silent.board, "thr_w"), "thr_w", ago(1)).tell, []);
});

test("a turn fails: the step has failed at that time, its note stays, and the dispatcher is told once", () => {
  const board = { tasks: [task([running({ note: "the index query", noted: true })])], questions: [] };
  const failed = halted(board, "thr_w", ago(10), { failed: true });
  assert.equal(first(failed.board)?.stoppedAt, ago(10));
  assert.equal(first(failed.board)?.failed, true);
  assert.equal(first(failed.board)?.note, "the index query");
  assert.equal(failed.tell.length, 1);
  assert.match(alarm(failed.tell[0]!, "thr_w", new Date(ago(10)), true), /^Task board: the turn of thread thr_w failed at \d\d:\d\d on step 1 \("build"\) of task t; the board shows the step as failed/);
  // told of a silent turn before, the dispatcher still hears of the failure; of a second failure it does not
  const quiet = halted({ tasks: [task([running()])], questions: [] }, "thr_w", ago(20));
  assert.equal(halted(resumed(quiet.board, "thr_w"), "thr_w", ago(10), { failed: true }).tell.length, 1);
  assert.deepEqual(halted(resumed(failed.board, "thr_w"), "thr_w", ago(1), { failed: true }).tell, []);
});

test("the thread works again: its step is working again, and a note said of it by another thread changes nothing of that", () => {
  const waits = halted({ tasks: [task([running()])], questions: [] }, "thr_w", ago(10), { failed: true }).board;
  // the dispatcher writes on the waiting step: the thread has not worked, so the step still waits
  const written = { ...waits, tasks: [moved(waits.tasks[0]!, 0, { note: "review asked" }, ago(5), "thr_d")] };
  assert.equal(first(written)?.stoppedAt, ago(10));
  assert.equal(first(written)?.startedAt, ago(40));
  const again = resumed(written, "thr_w");
  assert.equal(first(again)?.stoppedAt, undefined);
  assert.equal(first(again)?.failed, undefined);
  assert.equal(estimate(again.tasks[0]!, NOW).kind, "late");
  assert.equal(resumed(again, "thr_w"), again);
  // another step begins: nothing of the old step's thread goes with it
  const next = moved(task([running({ stoppedAt: ago(10), noted: true }), { name: "landing", state: "todo", thread: "thr_l" }]), 1, {}, ago(1), "thr_l");
  assert.deepEqual(next.steps[1], { name: "landing", thread: "thr_l", minutes: undefined, state: "now", note: undefined, startedAt: ago(1) });
  assert.equal(next.steps[0]?.stoppedAt, undefined);
});

test("the words of a thread's last message: its first sentence, on one line, no longer than a note", () => {
  assert.equal(gist("The tests are green. The rest follows."), "The tests are green.");
  assert.equal(gist("\n\n## Done\n\n```\n- more"), "more");
  assert.equal(gist("## Done"), "Done");
  assert.equal(gist("| Check | Result |\n| --- | --- |\n| build | green |\n\nAll of it waits for a reader."), "All of it waits for a reader.");
  assert.equal(gist("- **Waits** for review, version 1.2.0 is built\nsecond line"), "Waits for review, version 1.2.0 is built");
  assert.equal(gist("Is it right? Yes."), "Is it right?");
  assert.equal(gist(null), undefined);
  assert.equal(gist(" \n---\n "), undefined);
  const long = gist("word ".repeat(80)) ?? "";
  assert.equal(long.length, 200);
  assert.ok(long.endsWith("…"));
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
  assert.equal(orders(told.held[1]!), 'Task board: you hold step 1 ("write") of task u ("Task"). When you begin it: `bb board step u 1`. What you are at, whenever it changes: `bb board step u 1 --note "<a few words>"`. Before you end a turn with the step unfinished, write what you wait for with that same command: the board shows it as the step\'s state. When the task is on main: `bb board done u <hash>`.');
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

test("the board is full by its open tasks only: a finished task never blocks a new one", () => {
  const open = (n: number) => Array.from({ length: n }, (_, i) => task([{ name: "build", state: "todo" }], { id: `o${i}` }));
  const finished = (n: number) => Array.from({ length: n }, (_, i) => task([done], { id: `f${i}`, main: { hash: "0123abc", at: ago(i) } }));
  assert.equal(full({ tasks: [...open(1), ...finished(29)], questions: [] }, 30), false);
  assert.equal(full({ tasks: [...open(29), ...finished(40)], questions: [] }, 30), false);
  assert.equal(full({ tasks: open(30), questions: [] }, 30), true);
  assert.equal(full({ tasks: [...open(30), ...finished(2)], questions: [] }, 30), true);
});

test("a thread is named after the task of the step it holds that is happening now", () => {
  const mine = (id: string, title: string, state: Step["state"], more: Partial<Task> = {}) =>
    task([{ name: "build", thread: "thr_w", state }], { id, title, ...more });
  const board = (...tasks: Task[]) => ({ tasks, questions: [] });
  const named = (b: ReturnType<typeof board>, title: string | null, id = "thr_w") => retitled(b, "thr_d", { id, title });
  const search = board(mine("a", "Later", "todo"), mine("b", "Search", "now"), mine("c", "Export", "now"));

  assert.equal(named(search, "API"), "API · Search"); // the first of several that run, in the order they were added
  assert.equal(named(search, "API · Export"), "API · Search");
  assert.equal(named(search, "Server · Search"), undefined); // right already, whatever a person calls the area
  // none runs: a step still to do, one that is done, a task on main, no step at all
  for (const b of [board(mine("a", "Later", "todo")), board(mine("a", "Old", "done")), board(mine("a", "Old", "now", { main: { hash: "0123abc", at: ago(1) } })), board()]) {
    assert.equal(named(b, "API · Old"), "API");
    assert.equal(named(b, "API"), undefined);
  }
  // a task's own " · " stays out of the area
  assert.equal(named(board(mine("a", "Search · part 2", "now")), "API · Search · part 1"), "API · Search · part 2");
  // never the dispatcher's thread, nor one that has no title yet
  assert.equal(retitled(search, "thr_w", { id: "thr_w", title: "API" }), undefined);
  assert.equal(named(search, null), undefined);
});
