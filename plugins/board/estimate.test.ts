// node --test estimate.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { boardFor, briefing, estimate, ordered, progress, reply, said, taken, type Question, type Step, type Task } from "./estimate.ts";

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

test("what a thread's agent is told: nothing without a dispatcher, the role in the dispatcher's thread, whose board it is elsewhere", () => {
  assert.equal(briefing("thr_w", undefined), null);
  assert.match(briefing("thr_d", "thr_d") ?? "", /This thread is the dispatcher/);
  const worker = briefing("thr_w", "thr_d") ?? "";
  assert.match(worker, /thread thr_d\./);
  assert.match(worker, /bb board step <task> <step> --note/);
  assert.match(worker, /goes to the dispatcher, not to the owner/);
  assert.ok(worker.length < 600);
});
