---
name: board
description: Keep a project's task board with the bb board CLI. The board holds each task's steps, which step is happening now, when it should reach main, and the questions that wait for the owner. Use when you work on a task from the board, run several tasks for someone who wants to see their state, or need the owner's decision.
---

# Board

A board belongs to a thread. A project's board is the board of its dispatcher, the thread that ran
`bb board dispatcher`: from any other thread of that project every command below reads and writes the dispatcher's
board, with no thread id. Where no dispatcher is recorded, a thread uses its own board. `--board <thread-id>` names
another board.

The board shows as the tab **Tasks** in the side panel and follows every change live. The estimate is worked out from
the steps' minutes and the time the current step began; it is never typed. Each thread a step names shows the state
bb reports for it; the board never moves a step by itself.

The step happening now shows the state of its thread. It is **working** while the thread's turn runs and **waiting**
("waiting since 14:05") once the turn has ended, with what the thread said: the note it wrote in that turn, else the
first sentence of its last message. A turn that failed shows as **failed**. The dispatcher is told, once a step, only
of a failed turn and of a turn that left no words at all. A thread whose background work still runs counts as working.

## Commands

All are safe to repeat.

| Command | Effect |
| --- | --- |
| `bb board put <id> --title "…" --step "name:minutes:thread-id" --step …` | Add a task, or define it again. Minutes and thread are optional (`"review"`, `"build:40"`). A step of the same name keeps its state and times. |
| `bb board put --task '<json>'` | The same from JSON: `{"id","title","steps":[{"name","minutes"?,"thread"?,"state"?,"note"?}]}`. `--task-stdin` reads it as one line. |
| `bb board step <id> <step> [--note "…"] [--thread <thread-id>] [--minutes N]` | Move the task to a step (its name or number): earlier steps become done, this one begins now. Repeat it to change the note. |
| `bb board skip <id> <step>` | Mark a step as left out. |
| `bb board done <id> <hash>` | The task is on main with this commit. |
| `bb board remove <id>` | Take the task off the board. Its questions stay, tied to no task. |
| `bb board ask <number> <words> [--task <id>] [--thread <thread-id>]` | Ask the owner. The question shows on top of the board with a field for the answer; the task it names waits for it and shows no time. `--thread` is the thread the answer is sent to (default: the board's thread). Repeat it to change an open question's words. On an answered number it opens that question again. |
| `bb board close <number> [words of the answer]` | Mark a question answered, for when the owner answered in the chat. It sends nothing. |
| `bb board show [--all]` | Print the board as plain text: open questions, tasks, the count of tasks done today (`--all` lists them), today's answers. Done tasks leave the board the next day. |
| `bb board dispatcher` | Make the calling thread the dispatcher of its project. It takes the role from another thread and says from which. `--show` only prints who holds it. |

An example:

```sh
bb board put search --title "Search finds archived notes" --step "tests:20" --step "build:45" --step "review:15"
bb board step search build --note "the index query"
bb board ask 7 "Should archived notes show in the default search?" --task search
bb board done search 0123abc
```

## If you are a worker

- The board tells you the step you hold and its exact commands: in your instructions when your session starts, or
  by a notice while you work (a message from the dispatcher's thread that begins with `Task board:`). It needs no reply.
- Mark the step when you begin it, `bb board step <task> <step>`, and say what you are at whenever it changes:
  `bb board step <task> <step> --note "<a few words>"`. A step is begun only when its own thread says so.
- When the task is on main: `bb board done <task> <hash>`.
- Before you end a turn with your step unfinished, write what you wait for with the same command, such as
  `--note "tests green, waits for review"`. The board shows it as the step's state: waiting, with
  your words. If you write nothing, it shows the first sentence of your last message instead.
- A question for the owner goes to the dispatcher, not to the owner directly.
- Do not run `bb board dispatcher`: it takes the role.

## Questions and answers

- A question's id is a number of 1 to 6 digits, unique on its board.
- When the owner's answer did not decide (they asked back, or answered something else), ask the same number again:
  `bb board ask 7 "<the question, with what they asked made clear>"`. The question is open again, what was answered
  before stays under it, and its task and thread stay unless you name others. The board never judges an answer itself.
- The owner answers in the panel. The answer arrives in the asking thread as the owner's own message that begins with
  the number and a full stop: `7. yes`. The board then shows the question as answered with those words.
- No command sends an answer. Only the owner's own send in the panel does; never write a message that looks like one.
- A step that waits for the owner (a look, a try by hand, a yes) is a question, not a step: ask it.

## Rules

- Write work words only in titles, notes and questions: no secrets, no data of real people.
- Give every step its minutes; a step without them leaves the task with no estimate.
- Move the task when a step really begins, not ahead of it: the estimate counts from that moment.
- A refused call names the tasks, steps or questions that exist; use those names.
