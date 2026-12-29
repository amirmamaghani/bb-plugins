// bb-plugin-board: a thread's board as a tab of the thread's side panel: the questions to the owner with a field for
// each answer, the tasks with their steps, and what reached main and what was answered today. The thread of a project's
// dispatcher has the tab from the start; the project's other threads see the dispatcher's board, to read only.
// Nothing is styled by eye: every class set is the one a panel of bb's own gives the same role (the table: README.md).
// It lives without anyone writing to it: the clock moves the estimates, each thread a step names shows the state
// bb itself reports for it, and a step whose thread ended its turn shows as unconfirmed (the server marks it).
// The plugin never moves a step because of a thread's state.
//
// An answer is sent here and nowhere else: the owner types it and presses send, and bb's frontend client, which
// runs with the owner's own session, puts it into the asking thread as their message. The server cannot send one.
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  ThreadTitle,
  UrlLink,
  definePluginApp,
  experimental_InfoSection as InfoSection,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_VoiceInputTextarea as VoiceInputTextarea,
  experimental_useSidebarThreads as useSidebarThreads,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { ActivityMotion } from "@/components/ui/activity-motion";
import {
  type ActivityRowState,
  activityIconClass,
  activityMetaClass,
  activityRowClass,
  activityTextClass,
} from "@/components/ui/activity-row-styles";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { Progress } from "@/components/ui/progress";
import { isNonImeKey } from "@/lib/ime-keyboard";
import { cn } from "@/lib/utils";
import {
  type Board,
  type Estimate,
  type Lang,
  type Question,
  type Step,
  type Task,
  clock,
  min,
  ordered,
  progress,
  reply,
  said,
} from "./estimate";
import type { rpcContract } from "./server";

/** The words on the screen follow the browser's language: Slovak for Slovak, English for everyone else. */
const LANG: Lang = navigator.language.toLowerCase().startsWith("sk") ? "sk" : "en";
const T = {
  en: {
    tab: "Tasks",
    open: "Open questions",
    tasks: "Tasks",
    onMain: "Done today",
    answered: "Answered today",
    show: "Show",
    hide: "Hide",
    send: "Send",
    placeholder: "Type your answer…",
    answerTo: (id: string) => `Answer to question ${id}`,
    stepsDone: (done: number, of: number) => `Steps done: ${done} of ${of}`,
    step: { now: "happening now", todo: "to do", done: "done", skipped: "left out" },
    stopped: (at: string) => `its thread stopped at ${at}`,
    closed: "closed without an answer",
    empty: "No tasks and no questions.",
    unread: "The board could not be read:",
    unsent: "Not sent:",
    unrecorded: (why: string) => `Sent, but not recorded on the board: ${why} Try again; the message is not sent twice.`,
    dispatchers: "The dispatcher’s board",
  },
  sk: {
    tab: "Úlohy",
    open: "Otvorené otázky",
    tasks: "Úlohy",
    onMain: "Dnes hotové",
    answered: "Dnes zodpovedané",
    show: "Zobraziť",
    hide: "Skryť",
    send: "Odoslať",
    placeholder: "Napíšte odpoveď…",
    answerTo: (id: string) => `Odpoveď na otázku ${id}`,
    stepsDone: (done: number, of: number) => `Hotové kroky: ${done} z ${of}`,
    step: { now: "práve prebieha", todo: "čaká", done: "hotové", skipped: "vynechané" },
    stopped: (at: string) => `vlákno skončilo o ${at}`,
    closed: "zavreté bez odpovede",
    empty: "Žiadne úlohy ani otázky.",
    unread: "Tabuľu sa nepodarilo načítať:",
    unsent: "Neodoslané:",
    unrecorded: (why: string) => `Odoslané, ale nezapísané na tabuľu: ${why} Skúste znova, správa sa druhýkrát nepošle.`,
    dispatchers: "Tabuľa dispečera",
  },
}[LANG];

const told = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** A thread's board, read again on every change the server signals and twice a minute (the clock moves the estimates). */
function useBoard(thread: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [board, setBoard] = useState<(Board & { of: string; dispatcher: boolean; now: Date }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useCallback(() => {
    rpc.call("board", { thread }).then(
      (result) => {
        setBoard({ ...result, now: new Date() });
        setError(null);
      },
      (cause: unknown) => setError(told(cause)),
    );
  }, [rpc, thread]);
  useEffect(() => {
    read();
    const tick = setInterval(read, 30_000);
    return () => clearInterval(tick);
  }, [read]);
  useRealtime("board", read);
  return { board, error };
}

/** What a board has to show at a moment: open questions, tasks on the way, and what reached main or was answered that day. */
function shown(board: Board, now: Date) {
  const today = (at: string | Date) => new Date(at).toDateString() === now.toDateString();
  const rows = ordered(board, now);
  return {
    open: board.questions.filter((q) => !q.answeredAt),
    going: rows.filter((row) => row.e.kind !== "main"),
    onMain: rows.filter((row) => row.e.kind === "main" && today(row.e.at)),
    answered: board.questions.filter((q) => q.answeredAt && today(q.answeredAt)),
  };
}

/** The line between two blocks, as in the workflow run panel. */
const Seam = () => <div className="my-4 h-px bg-border-seam" />;

/** An error, in the workflow run panel's own box. */
const Trouble = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive-text">
    {children}
  </div>
);

/**
 * bb's link to a thread: the glyph bb's own thread rows draw for its live state (nothing while it is idle), then the
 * title bb gives it. A thread bb does not list shows its id.
 */
function ThreadLink({ thread }: { thread: string }) {
  const navigate = useBbNavigate();
  const live = useSidebarThreads().threads.find((listed) => listed.id === thread);
  return (
    <UrlLink
      href={navigate.experimental_threadHref(thread)}
      title={live?.indicatorLabel ?? thread}
      className="flex min-w-0 max-w-44 items-center gap-1 rounded-sm text-2xs text-subtle-foreground underline underline-offset-2 [flex-shrink:9999] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {live ? <ThreadStatusGlyph indicator={live.indicator} size="compact" /> : null}
      <span className="min-w-0 truncate">{live ? <ThreadTitle threadId={thread} /> : thread}</span>
    </UrlLink>
  );
}

/**
 * One line, as the workflow panel draws an agent's: a state icon, a name that truncates (all of it in its tooltip),
 * what follows the name, and at the right edge a mark in code type and a figure in tabular digits.
 */
function Line(props: {
  state: ActivityRowState;
  icon: string;
  iconClassName?: string;
  name: string;
  title?: string;
  children?: ReactNode;
  mark?: string;
  figure?: string;
}) {
  const { state } = props;
  return (
    <div
      className={activityRowClass(
        state,
        cn(state === "active" && "shadow-none ring-0", "flex min-h-7 w-full min-w-0 items-center gap-2 text-left text-xs"),
      )}
    >
      <ActivityMotion
        motion="spin"
        active={state === "active"}
        icon={props.icon}
        iconClassName={cn("size-3.5 shrink-0", props.iconClassName ?? activityIconClass(state))}
        aria-hidden
      />
      <span className={activityTextClass(state, "min-w-0 truncate text-xs no-underline")} title={props.title ?? props.name}>
        {props.name}
      </span>
      {props.children}
      <span className="ml-auto flex shrink-0 items-baseline gap-2">
        {props.mark === undefined ? null : (
          <span className="whitespace-nowrap font-mono text-2xs text-subtle-foreground/80">{props.mark}</span>
        )}
        {props.figure === undefined ? null : (
          <span className="min-w-9 whitespace-nowrap text-right text-xs tabular-nums text-subtle-foreground">{props.figure}</span>
        )}
      </span>
    </div>
  );
}

const STEP: Record<Step["state"], { state: ActivityRowState; icon: string }> = {
  now: { state: "active", icon: "Spinner" },
  todo: { state: "pending", icon: "Circle" },
  done: { state: "completed", icon: "Check" },
  skipped: { state: "completed", icon: "X" },
};
/** A step whose thread ended its turn while the step was happening: nobody has said what became of it. */
const UNCONFIRMED: { state: ActivityRowState; icon: string } = { state: "pending", icon: "AlertCircle" };

/**
 * What a question's field needs from the board: the typed words outlive a live update, and both places a question
 * shows in share them. Only a thread's own board is answered from; another thread's is there to read.
 */
type Answering = { board: string; own: boolean; drafts: Record<string, string>; type(id: string, words: string): void; sent: Set<string> };

/** A question as bb's own question form sets one: its number, its words, the field, and the button that sends. */
function Ask({ q, answering }: { q: Question; answering: Answering }) {
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const coarse = usePointerCoarse();
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = (answering.drafts[q.id] ?? "").trim();
  // A question opened again is a new asking: its answer is a new message.
  const asking = `${q.id} ${q.askedAt}`;

  const send = async () => {
    if (busy || speaking || !words) return;
    setBusy(true);
    setError(null);
    try {
      // The one place an answer leaves from. A message that was sent is never sent again: a repeat only records it.
      if (!answering.sent.has(asking)) {
        await sdk.threads.send({
          threadId: q.thread,
          mode: "queue-if-active",
          input: [{ type: "text", text: reply(q.id, words), mentions: [] }],
        });
        answering.sent.add(asking);
      }
    } catch (cause) {
      setError(`${T.unsent} ${told(cause)}`);
      setBusy(false);
      return;
    }
    try {
      await rpc.call("answer", { thread: answering.board, id: q.id, words });
      answering.type(q.id, "");
    } catch (cause) {
      setError(T.unrecorded(told(cause)));
    }
    setBusy(false);
  };
  // Enter sends and Shift+Enter breaks the line, as in bb's question form; on a touch screen Enter is a line break.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (coarse || !isNonImeKey(event, "Enter") || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    void send();
  };

  const head = (
    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
      <Pill variant="outline" size="sm">
        {q.id}
      </Pill>
      <span className="min-w-0 break-words text-xs text-foreground">{q.words}</span>
    </div>
  );
  // What was answered before the question was opened again: the lines of the answered list.
  const before = q.earlier?.length ? (
    <div className="mt-2">
      <div className="-mx-2">
        <div className="flex min-w-0 flex-col">
          {q.earlier.map((e) => (
            <Line key={e.at} state="completed" icon="Check" name={e.answer} figure={clock(new Date(e.at), LANG)} />
          ))}
        </div>
      </div>
    </div>
  ) : null;
  if (!answering.own)
    return (
      <div className="min-w-0">
        {head}
        {before}
        <div className="mt-3 flex shrink-0 items-center justify-between gap-2">
          <ThreadLink thread={q.thread} />
        </div>
      </div>
    );
  return (
    <fieldset disabled={busy} className="min-w-0">
      {head}
      {before}
      <VoiceInputTextarea
        aria-label={T.answerTo(q.id)}
        value={answering.drafts[q.id] ?? ""}
        rows={1}
        autoComplete="off"
        onValueChange={(typed) => answering.type(q.id, typed)}
        onVoiceInputActiveChange={setSpeaking}
        onKeyDown={onKeyDown}
        placeholder={T.placeholder}
        className="mt-2 block w-full resize-none overflow-y-auto rounded-md border border-border bg-surface-raised px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:border-ring/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40"
        style={{ minHeight: "84px", maxHeight: "158px" }}
      />
      {error === null ? null : (
        <div className="mt-3">
          <Trouble>{error}</Trouble>
        </div>
      )}
      <div className="mt-3 flex shrink-0 items-center justify-between gap-2">
        <ThreadLink thread={q.thread} />
        <Button type="button" size="sm" disabled={speaking || !words} onClick={() => void send()}>
          {busy ? <ActivityMotion motion="spin" icon="Spinner" iconClassName="size-3" /> : <Icon name="ArrowUp" aria-hidden />}
          {T.send}
        </Button>
      </div>
    </fieldset>
  );
}

/** A task that is not on main yet: its head as the workflow run panel's, how far it is, its steps, and the questions it waits for. */
function TaskBlock({ task, e, questions, answering }: { task: Task; e: Estimate; questions: Question[]; answering: Answering }) {
  const now = task.steps.find((step) => step.state === "now");
  const when = sentence(said(e, LANG));
  // What needs a look is said in the warning box: a step past its time, and a step whose thread stopped.
  const flagged = e.kind === "late" || e.kind === "unconfirmed";
  const { done, of } = progress(task);
  return (
    <div className="min-w-0">
      <h4 className="truncate text-sm font-medium text-foreground" title={task.title}>
        {task.title}
      </h4>
      <div className="mt-2 flex items-center gap-2 text-2xs tabular-nums text-subtle-foreground">
        {flagged ? null : <span className="min-w-0 break-words">{when}</span>}
        {now?.thread ? <ThreadLink thread={now.thread} /> : null}
        <span className="ml-auto font-mono">{task.id}</span>
      </div>
      {flagged ? (
        <div className="mt-3">
          <div role="status" className="rounded-md border border-warning/20 bg-warning/5 px-2.5 py-1.5 text-xs text-warning-text">
            {when}
          </div>
        </div>
      ) : null}
      {of === 0 ? null : (
        <div className="mt-3">
          <Progress value={(100 * done) / of} aria-label={T.stepsDone(done, of)} />
        </div>
      )}
      <div className="mt-3">
        <div className="-mx-2">
          <div className="flex min-w-0 flex-col">
            {task.steps.map((step) => {
              // A step whose thread stopped is not running: no spinner, and the line under it says when the thread stopped.
              const stopped = step.state === "now" && step.stoppedAt ? T.stopped(clock(new Date(step.stoppedAt), LANG)) : null;
              const look = stopped ? UNCONFIRMED : STEP[step.state];
              const under = [stopped, step.state === "now" ? step.note : null].filter(Boolean).join(" · ");
              return (
                <div key={step.name} className="min-w-0">
                  <Line
                    state={look.state}
                    icon={look.icon}
                    name={step.name}
                    title={`${step.name} · ${stopped ?? T.step[step.state]}`}
                    figure={step.state === "todo" && step.minutes !== undefined ? min(step.minutes) : undefined}
                  >
                    {step.thread ? <ThreadLink thread={step.thread} /> : null}
                  </Line>
                  {under ? (
                    <div className={activityRowClass("pending", "flex min-w-0 items-center gap-2 text-xs")}>
                      <span className="size-3.5 shrink-0" aria-hidden />
                      <span className={activityMetaClass("active", "min-w-0 break-words text-xs")}>{under}</span>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {questions.map((q) => (
        <div key={q.id} className="mt-3">
          <Ask q={q} answering={answering} />
        </div>
      ))}
    </div>
  );
}

/** A section closed until asked for; the control is the workflow panel's own, at the heading's edge. */
function Folded({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <InfoSection
      label={label}
      count={count}
      trailing={
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon
            name="ChevronDown"
            className={cn("size-3 shrink-0 text-subtle-foreground transition-transform duration-200", !open && "-rotate-90")}
            aria-hidden
          />
          {open ? T.hide : T.show}
        </Button>
      }
    >
      {open ? (
        <div className="-mx-2">
          <div className="flex min-w-0 flex-col">{children}</div>
        </div>
      ) : null}
    </InfoSection>
  );
}

function BoardPanel({ thread }: { thread: string }) {
  const { board, error } = useBoard(thread);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const sent = useRef(new Set<string>()).current;
  const trouble = error === null ? null : (
    <Trouble>
      {T.unread} {error}
    </Trouble>
  );
  // A read that fails keeps what was read before: the answer being typed stays where it is.
  if (board === null) return trouble;

  const own = board.of === thread;
  const answering: Answering = { board: board.of, own, drafts, sent, type: (id, words) => setDrafts((all) => ({ ...all, [id]: words })) };
  const { open, going, onMain, answered } = shown(board, board.now);
  const sections = [
    open.length === 0 ? null : (
      <InfoSection key="open" label={T.open} count={open.length}>
        {open.map((q, i) => (
          <div key={q.id} className={i === 0 ? undefined : "mt-3"}>
            <Ask q={q} answering={answering} />
          </div>
        ))}
      </InfoSection>
    ),
    going.length === 0 ? null : (
      <InfoSection key="going" label={T.tasks} count={going.length}>
        {going.map((row, i) => (
          <div key={row.task.id}>
            {i === 0 ? null : <Seam />}
            <TaskBlock
              task={row.task}
              e={row.e}
              questions={open.filter((q) => q.task === row.task.id)}
              answering={answering}
            />
          </div>
        ))}
      </InfoSection>
    ),
    onMain.length === 0 ? null : (
      <Folded key="main" label={T.onMain} count={onMain.length}>
        {onMain.map((row) => (
          <Line
            key={row.task.id}
            state="completed"
            icon="CircleCheck"
            iconClassName="text-success/70"
            name={row.task.title}
            mark={row.e.kind === "main" ? row.e.hash.slice(0, 9) : undefined}
            figure={row.e.kind === "main" ? clock(row.e.at, LANG) : undefined}
          />
        ))}
      </Folded>
    ),
    answered.length === 0 ? null : (
      <Folded key="answered" label={T.answered} count={answered.length}>
        {answered.map((q) => (
          <Line
            key={q.id}
            state="completed"
            icon="Check"
            name={`${q.id}. ${q.answer ?? T.closed}`}
            title={`${q.words} – ${q.answer ?? T.closed}`}
            figure={clock(new Date(q.answeredAt ?? q.askedAt), LANG)}
          />
        ))}
      </Folded>
    ),
  ].filter((section) => section !== null);
  if (sections.length === 0) return trouble ?? <EmptyState message={T.empty} icon="ListTodo" />;
  return (
    <>
      {own ? null : (
        <>
          <div className="flex items-center gap-2 text-2xs tabular-nums text-subtle-foreground">
            <span className="min-w-0 break-words">{T.dispatchers}</span>
            <ThreadLink thread={board.of} />
          </div>
          <Seam />
        </>
      )}
      {sections.map((section, i) => (
        <div key={section.key}>
          {i === 0 ? null : <Seam />}
          {section}
        </div>
      ))}
      {trouble === null ? null : (
        <>
          <Seam />
          {trouble}
        </>
      )}
    </>
  );
}

export default definePluginApp((app) => {
  // A tab of the thread's side panel: always in the thread of a project's dispatcher, elsewhere only while the board
  // the thread sees (the dispatcher's, else its own) has something to show.
  app.slots.experimental_tab({
    id: "board",
    title: T.tab,
    icon: "ListTodo",
    layout: "padded",
    context: { kind: "thread" },
    availability: "fixed",
    useVisible: ({ threadId }) => {
      const { board } = useBoard(threadId);
      return board !== null && (board.dispatcher || Object.values(shown(board, board.now)).some((part) => part.length > 0));
    },
    component: ({ threadId }) => <BoardPanel thread={threadId} />,
  });
});
