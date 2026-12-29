A live board of what your agents are working on. One thread, the dispatcher, hands tasks to worker threads; the board shows every task's steps, the step happening now, an estimate of when it reaches main, and the questions that wait for you, each with a field to answer.

## What you get

- A **Tasks** tab in the side panel of the dispatcher's thread from the start, and to read in every other thread of the same project while the board holds something.
- Open questions on top. Type an answer and press **Send**: it goes to the thread that asked as your own message, starting with the question's number. A question the dispatcher asks again shows what you already said under it.
- For each task: a progress bar, its steps with the one happening now, the live state of every thread a step names (the glyph BB's own thread list draws), and an estimate worked out from the steps' minutes.
- A step whose thread stopped while the step was still marked as running shows as unconfirmed, with the time the thread stopped, until an agent says what became of it.
- What was done today and what you answered today, folded; done tasks leave the board the next day.
- English and Slovak, chosen by your browser's language.

## Set up

Install the plugin, open a thread in your project and pick the skill `dispatcher` from the composer's skill menu. That thread runs `bb board dispatcher` and takes the role; there is nothing else to configure. A thread that holds a step is then told the step's exact commands: in its instructions when its session starts, and once by a notice while it works.

## For agents

The `bb board` command: `put`, `step`, `skip`, `done`, `remove`, `ask`, `close`, `show` and `dispatcher`. From a worker thread the commands write to the dispatcher's board without a thread id. Two skills ship with the plugin: `dispatcher`, the playbook of the thread that runs the work, and `board`, the commands.

## How it works

Boards live in the plugin's own storage on the BB server, one per thread. Nothing leaves the machine: the plugin needs no account, key or external service and makes no network or model calls. An answer is sent only when you press **Send** in the panel. The plugin itself sends two notices, each as a thread's message with its sender named, never as yours: a thread is told once of the step it holds, and the dispatcher is told once when a thread's turn ends on a step still marked as running. No command of the plugin sends a message, so no agent can answer in your name through it.

## Limits

The estimate is only as good as the minutes the dispatcher gives each step; a step without minutes shows no estimate. The board never moves a step by itself: it marks a step as unconfirmed when its thread stops, and an agent moves it. A thread whose background work still runs counts as working. BB cannot change the instructions of a session that is already running, which is why a working thread gets the notice.
