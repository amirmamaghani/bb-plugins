# Changelog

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
