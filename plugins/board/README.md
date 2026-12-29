# Board

A live board of the tasks your agents run: steps, estimates to main, and questions you answer in the side panel. See [PLUGIN_OVERVIEW.md](PLUGIN_OVERVIEW.md) for what it does and how to set it up.

```sh
bb plugin install git:https://github.com/amirmamaghani/bb-plugins.git@main --plugin board
```

## Files

| File | Is |
| --- | --- |
| `estimate.ts` | the pure rules: the estimate and its words, the order of tasks, a task's progress, an answer's text, a project's dispatcher and the default board, what a thread that holds a step is told, what a thread's turns do to its step (working, waiting with the thread's words, failed), and which done tasks leave the board |
| `estimate.test.ts` | their test: `npm test` |
| `server.ts` | the store (`bb.storage.kv`, one key a board), the `bb board` command, the RPC the page reads and records an answer with, the lines agents are told, and the handlers of a thread's turn beginning and ending. Its two notices go out as a thread's message with the sender named, never as the owner's |
| `app.tsx` | the tab of a thread's side panel. The one place an answer is sent from: the owner's send, through BB's frontend client |
| `components/ui`, `lib` | BB's own components, copied from its registry unchanged |
| `skills/dispatcher`, `skills/board` | the dispatcher's playbook, and the commands |

One setting, off by default: `bb plugin config board set nameThreads true` names each worker thread after the task it works on, `<area> · <task>`; the area is the thread's title up to the first " · ".

After a change: `npm test`, `npm run typecheck`, `bb plugin build`, `bb plugin reload board`.

## Where each look comes from

Nothing in `app.tsx` is styled by eye. Every role takes the component or the class set BB gives the same role.

| Role | Used | Copied from |
| --- | --- | --- |
| Section heading and its count | host `experimental_InfoSection` | the Info tab |
| Task title, its line of estimate and id | `truncate text-sm font-medium text-foreground`; `mt-2 flex items-center gap-2 text-2xs tabular-nums text-subtle-foreground`, the id in `ml-auto font-mono` | the workflow run panel's head |
| Late task | `rounded-md border border-warning/20 bg-warning/5 px-2.5 py-1.5 text-xs text-warning-text`, `role="status"` | the workflow run panel's warning |
| Task whose thread's turn failed | the error's box, below | the workflow run panel's error |
| A task's progress | vendored `Progress` | BB's registry |
| Step, its state icon, its minutes | vendored `activity-row-styles` and `ActivityMotion`; icons Spinner, Circle, Check, X at `size-3.5`; figure `min-w-9 whitespace-nowrap text-right text-xs tabular-nums text-subtle-foreground` | the workflow panel's agent line |
| The current step's note: what its thread is at, or waits for | `activityMetaClass("active")`, `text-xs`, under the name | the workflow panel's agent line |
| Waiting step (its thread's turn ended) | the step's line in its `pending` state, icon Circle, no spinner | the workflow panel's agent that waits for its turn (queued). BB draws nothing of its own for a thread whose turn ended, as the thread link beside the step shows |
| Failed step (its thread's turn failed) | the step's line in its `failed` state, icon X in `text-destructive/80` | the workflow panel's failed agent |
| Thread link and its live state | host `UrlLink`, `ThreadTitle` and `experimental_ThreadStatusGlyph`; `min-w-0 max-w-44 text-2xs text-subtle-foreground [flex-shrink:9999]`; `rounded-sm underline underline-offset-2 hover:text-foreground` with its focus ring | the Info row's context; the underline from `expandable-text` |
| Question: number, words, field, button | vendored `Pill` (outline, sm); `min-w-0 break-words text-xs text-foreground`; host `experimental_VoiceInputTextarea` with the form's class set and heights; vendored `Button` (sm) | BB's question form |
| Task on main, answered question, what was answered before a question was opened again | the step's line; `CircleCheck` in `text-success/70`; hash in `whitespace-nowrap font-mono text-2xs text-subtle-foreground/80` | the workflow panel's completed phase and agent line |
| Fold control | vendored `Button` (ghost, sm, `h-7 px-2 text-xs`), `ChevronDown` in `size-3 shrink-0 text-subtle-foreground transition-transform duration-200` | the workflow panel's "open" control and phase chevron |
| Line between blocks | `my-4 h-px bg-border-seam` | the workflow run panel |
| Empty state | vendored `EmptyState` | BB's registry |
| Error | `rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive-text`, `role="alert"` | the workflow run panel's error |
