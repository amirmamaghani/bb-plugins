A live board of what your agents are working on. One thread, the dispatcher, hands tasks to worker threads; the board shows every task's steps, the step happening now, an estimate of when it reaches main, and the questions that wait for you, each with a field to answer.

## What you get

- A **Tasks** tab in the side panel of the dispatcher's thread from the start, and to read in every other thread of the same project while the board holds something.
- Open questions on top. Type an answer and press **Send**: it goes to the thread that asked as your own message, starting with the question's number. A question the dispatcher asks again shows what you already said under it.
- For each task: a progress bar, its steps with the one happening now, the live state of every thread a step names (the glyph BB's own thread list draws), and an estimate worked out from the steps' minutes.
- The step happening now always shows the state of its thread: working while the thread's turn runs, waiting once the turn has ended, with the time and with what the thread said it waits for, and failed when the turn failed.
- What was done today and what you answered today, folded; done tasks leave the board the next day.
- English and Slovak, chosen by your browser's language.

## Set up

Install the plugin, open a thread in your project and pick the skill `dispatcher` from the composer's skill menu. That thread runs `bb board dispatcher` and takes the role; there is nothing else to configure. If you want each worker thread named after the task it works on (`<area> · <task>`, the area being its title up to the first " · "), turn on **Name threads after their task** in the plugin's settings: it is off by default, and it replaces what stands after the area in those threads' titles. A thread that holds a step is then told the step's exact commands: in its instructions when its session starts, and once by a notice while it works.

## For agents

The `bb board` command: `put`, `step`, `skip`, `done`, `remove`, `ask`, `close`, `show` and `dispatcher`. From a worker thread the commands write to the dispatcher's board without a thread id. Two skills ship with the plugin: `dispatcher`, the playbook of the thread that runs the work, and `board`, the commands.

## How it works

Boards live in the plugin's own storage on the BB server, one per thread. Nothing leaves the machine: the plugin needs no account, key or external service and makes no network or model calls. An answer is sent only when you press **Send** in the panel. The plugin itself sends two notices, each as a thread's message with its sender named, never as yours: a thread is told once of the step it holds, and the dispatcher is told once of a step whose thread's turn failed or ended with no words at all. No command of the plugin sends a message, so no agent can answer in your name through it.

## Limits

The estimate is only as good as the minutes the dispatcher gives each step; a step without minutes shows no estimate. The board never moves a step by itself: it shows whether the step's thread works or waits, and an agent moves the step. What a waiting thread waits for is the note it wrote in its turn; when it wrote none, the board shows the first sentence of its last message. A thread whose background work still runs counts as working. BB cannot change the instructions of a session that is already running, which is why a working thread gets the notice.
