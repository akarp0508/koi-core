import type { ReactNode } from "react";
import { ApprovalQueue, type ApprovalRequest } from "../core/approvals.js";
import type { CollectionDefinition, DocumentNames, RecordNames, SeriesNames, SingleNames, ValueOf } from "../core/collections.js";
import { InMemoryFileSystem } from "../core/in-memory-file-system.js";
import type { LiveDocuments } from "../core/live-documents.js";
import type { LiveRecords } from "../core/live-records.js";
import type { LiveSeries } from "../core/live-series.js";
import type { LiveSingle } from "../core/live-single.js";
import type { ToolBox, ToolsConfig } from "../core/tools.js";
import type { UndoLog } from "../core/undo-log.js";
import { setUpVault, Vault } from "../core/vault.js";
import { ShellContext, type ShellContextValue } from "../app/koi-shell.js";
import { APP_INTERNALS, type AppInternals } from "../react/app-internals.js";

/** The device id of the test app's files. */
export const TEST_DEVICE_ID = "test-device";

/** How long `approveNext` / `rejectNext` wait for a tool call to ask, in ms. */
const ASK_WAIT_MS = 1000;

/** Answers the tool calls that wait for the user's approval. */
export interface TestApprovals {
  /** The calls waiting now, oldest first. */
  pending(): ApprovalRequest[];
  /** Approves the oldest waiting call, waiting up to a second for one to ask. */
  approveNext(): Promise<ApprovalRequest>;
  /** Rejects the oldest waiting call, waiting up to a second for one to ask. */
  rejectNext(): Promise<ApprovalRequest>;
  /** Approves every call from now on (and those waiting), like "All tools" in the dialog. */
  approveAll(): void;
}

export interface TestApp<C extends Record<string, CollectionDefinition>> {
  /** The live records of a `records(...)` collection: getSnapshot, create, update, remove... */
  records<K extends RecordNames<C>>(name: K): LiveRecords<ValueOf<C[K]>>;
  /** The live value of a `single(...)`. */
  single<K extends SingleNames<C>>(name: K): LiveSingle<ValueOf<C[K]>>;
  /** The live documents of a `documents(...)` collection. */
  documents<K extends DocumentNames<C>>(name: K): LiveDocuments<ValueOf<C[K]>>;
  /** The live series of a `series(...)` collection: names, open, add, remove... */
  series<K extends SeriesNames<C>>(name: K): LiveSeries<ValueOf<C[K]>>;
  /** The app's tool box, as agents get it: calls that change data wait for `approvals`. */
  tools: ToolBox;
  approvals: TestApprovals;
  /** What agents changed through `tools`, to undo (as the app's Settings and chat show it). */
  undo: UndoLog;
  /** Wraps screens in the app with this data, for React Testing Library's `render(ui, { wrapper })`. */
  Wrapper: (props: { children: ReactNode }) => ReactNode;
  /** The in-memory vault, to look at the files the app wrote. */
  files: InMemoryFileSystem;
}

/**
 * An app ready for tests: an in-memory vault with every collection of `app` loaded (seeds applied), on one
 * device and without polling, so a change shows up at once and nothing waits for timers.
 * `app` is what `createKoiApp` (koi-core/app) or `createBareKoiApp` (koi-core/internals) returned.
 *
 *   const t = await testApp(app);
 *   await t.records("cards").create({ title: "Buy milk" });
 *   render(<Board />, { wrapper: t.Wrapper });
 */
export async function testApp<C extends Record<string, CollectionDefinition>, T extends ToolsConfig<C>>(app: {
  [APP_INTERNALS]: AppInternals<C, T>;
}): Promise<TestApp<C>> {
  const internals = app[APP_INTERNALS];
  fixDialogs();
  const files = new InMemoryFileSystem();
  await setUpVault(files);
  const vault = await Vault.open(files);
  const queue = new ApprovalQueue();
  const data = internals.build(vault, TEST_DEVICE_ID, queue);
  const live = [...data.records.values(), ...data.singles.values(), ...data.documents.values(), ...data.series.values()];
  await Promise.all(live.map((each) => each.start()));
  // One device: nothing else writes into the vault, so there is nothing to check for.
  for (const each of live) each.stop();

  const shell: ShellContextValue = {
    appName: internals.appName ?? internals.config.name,
    theme: { theme: "default", themes: ["default"], setTheme: () => {} },
    folder: "Test vault",
    deviceId: TEST_DEVICE_ID,
    changeFolder: () => {},
    approvals: queue,
  };
  const { DataContext } = internals;
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <ShellContext.Provider value={shell}>
      <DataContext.Provider value={data}>{children}</DataContext.Provider>
    </ShellContext.Provider>
  );

  const declared = <V,>(map: Map<string, V>, kind: string, name: string): V => {
    const found = map.get(name);
    if (!found) throw new Error(`"${name}" is not a ${kind} collection of the app`);
    return found;
  };

  return {
    records: (name) => declared(data.records, "records", name),
    single: (name) => declared(data.singles, "single", name),
    documents: (name) => declared(data.documents, "documents", name),
    series: (name) => declared(data.series, "series", name),
    tools: data.tools,
    approvals: testApprovals(queue),
    undo: data.undo,
    Wrapper,
    files,
  };
}

function testApprovals(queue: ApprovalQueue): TestApprovals {
  const answerNext = async (approved: boolean) => {
    const request = await nextRequest(queue);
    queue.answer(request.id, approved);
    return request;
  };
  return {
    pending: () => queue.getSnapshot(),
    approveNext: () => answerNext(true),
    rejectNext: () => answerNext(false),
    approveAll: () => {
      const answerAll = () => {
        for (const request of queue.getSnapshot()) queue.answer(request.id, true);
      };
      queue.subscribe(answerAll);
      answerAll();
    },
  };
}

/** The oldest waiting request, once there is one. Tool calls ask after their input check, a moment later. */
function nextRequest(queue: ApprovalQueue): Promise<ApprovalRequest> {
  const waiting = queue.getSnapshot()[0];
  if (waiting) return Promise.resolve(waiting);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error("No tool call asked for approval"));
    }, ASK_WAIT_MS);
    const stop = queue.subscribe(() => {
      const request = queue.getSnapshot()[0];
      if (!request) return;
      clearTimeout(timer);
      stop();
      resolve(request);
    });
  });
}

/** Gives jsdom (the browser stand-in tests run in) the `<dialog>` methods it lacks; koi-ui's Modal uses them. */
function fixDialogs(): void {
  if (typeof HTMLDialogElement === "undefined") return; // not a browser-like test
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
}
