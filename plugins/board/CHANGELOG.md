# Changelog

## 0.5.0

- New setting **Name threads after their task** (`nameThreads`), off by default. With it on, every write to a dispatcher's board names the threads its steps name: `<area> · <task>` while a thread holds a step that is happening now, `<area>` alone when it holds none. The area is the thread's own title up to the first " · ", so renaming the area by hand holds. The dispatcher's thread is never renamed.

## 0.4.1

- The limit of 30 tasks counts open tasks only: a task that is on main never blocks a new one. Finished tasks stay listed for their day and leave the next day, as before.

## 0.4.0

- The step happening now shows the state of its thread: **working** while the thread's turn runs, **waiting** once the turn has ended, with the time and what the thread said (the note it wrote in that turn, else the first sentence of its last message), and **failed** when the turn failed. The **unconfirmed** mark of 0.3.0 is gone.
- A thread that holds a step is also told to write what it waits for before it ends a turn.
- The dispatcher is told, once a step, only of a failed turn and of a turn that left no words at all, no longer of every turn that ends on a running step.
- A note another thread writes on a waiting step no longer makes the step look as if its thread worked.

## 0.3.0

- A step whose thread ended its turn while the step was still marked as running shows as **unconfirmed**, with the time the thread stopped, and the dispatcher is told once. The mark goes when the thread works again or the step moves; no step is moved by the plugin.
- A thread that holds a step is told the step's exact commands: in its instructions when its session starts and, once a step, by a notice while it works. A thread that holds no step is told nothing.
- Done tasks fold into **Done today** and leave the board the next day; `bb board show` prints their count, `--all` lists them.
- The dispatcher's skill: reconcile the board first on every report, a step is begun only when its thread confirms, what waits for the owner is a question, no umbrella tasks.

## 0.2.0

- First release: a **Tasks** tab in the side panel with each task's steps, the step happening now, a progress bar and an estimate of when it reaches main.
- Questions to the owner with a field for the answer. The answer goes to the asking thread as the owner's own message, and only from the panel.
- A project's dispatcher (`bb board dispatcher`): its board is the project's board, the default for every thread of the project, and each thread is told so in its instructions.
- `bb board ask` on an answered number opens the question again; what was answered before stays under it.
- The live state of every thread a step names, as BB's own thread list draws it.
- Skills `dispatcher` and `board`; words in English and Slovak.
