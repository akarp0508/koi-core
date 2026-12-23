// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NavItem, Modal } from "koi-ui";
import { afterEach, expect, test } from "vitest";
import { z } from "zod";
import { createKoiApp } from "../src/app/index";
import { records, single } from "../src/internals";
import { testApp } from "../src/testing/index";

// A small app, declared the way an app's data.ts does it.
const app = createKoiApp({
  name: "tasks",
  title: "Tasks",
  collections: {
    lists: records(z.object({ name: z.string() }), { seed: { inbox: { name: "Inbox" } } }),
    tasks: records(z.object({ listId: z.string(), title: z.string() })),
    view: single(z.object({ compact: z.boolean().default(false) })),
  },
  tools: { tasks: "write" },
});
const { KoiShell, useCollection } = app;

function TaskList() {
  const { records: tasks, create } = useCollection("tasks");
  return (
    <KoiShell nav={<NavItem href="#" active>Tasks</NavItem>}>
      <p>{tasks.length} tasks</p>
      <button onClick={() => void create({ listId: "inbox", title: "New" })}>Add</button>
      <Modal open title="Hello" onClose={() => {}}>A dialog</Modal>
    </KoiShell>
  );
}

afterEach(cleanup);

test("the collections are loaded with their seeds, and changes show up at once", async () => {
  const t = await testApp(app);
  expect(t.records("lists").getSnapshot().records).toEqual([{ id: "inbox", name: "Inbox" }]);
  const id = await t.records("tasks").create({ listId: "inbox", title: "Buy milk" });
  expect(t.records("tasks").getSnapshot().records).toEqual([{ id, listId: "inbox", title: "Buy milk" }]);
  expect(t.single("view").getSnapshot().value).toEqual({ compact: false });
  expect(await t.files.exists("tasks/tasks/devices/test-device.json")).toBe(true);
});

test("each test app starts with an empty vault", async () => {
  await (await testApp(app)).records("tasks").create({ listId: "inbox", title: "Only here" });
  expect((await testApp(app)).records("tasks").getSnapshot().records).toEqual([]);
});

test("a name that isn't one of the app's collections is refused", async () => {
  const t = await testApp(app);
  // @ts-expect-error: not a records collection of the app
  expect(() => t.records("view")).toThrow(/not a records collection/);
});

test("screens render inside the app's shell with the test data", async () => {
  const t = await testApp(app);
  await t.records("tasks").create({ listId: "inbox", title: "Buy milk" });
  render(<TaskList />, { wrapper: t.Wrapper });
  expect(screen.getByText("1 tasks")).toBeTruthy();
  expect(screen.getAllByText("Tasks").length).toBeGreaterThan(0); // the shell shows the app's title
  await act(async () => fireEvent.click(screen.getByText("Add")));
  expect(screen.getByText("2 tasks")).toBeTruthy();
});

test("a tool call that changes data waits until the test approves it", async () => {
  const t = await testApp(app);
  const calling = t.tools.call("tasks_create", { listId: "inbox", title: "From an agent" });
  const asked = await t.approvals.approveNext();
  expect(asked.tool).toBe("tasks_create");
  expect((await calling).ok).toBe(true);
  expect(t.records("tasks").getSnapshot().records.map((task) => task.title)).toEqual(["From an agent"]);
});

test("a rejected tool call changes nothing", async () => {
  const t = await testApp(app);
  const calling = t.tools.call("tasks_create", { listId: "inbox", title: "No" });
  await t.approvals.rejectNext();
  expect((await calling).ok).toBe(false);
  expect(t.records("tasks").getSnapshot().records).toEqual([]);
});

test("approveAll lets every later call through without asking", async () => {
  const t = await testApp(app);
  t.approvals.approveAll();
  expect((await t.tools.call("tasks_create", { listId: "inbox", title: "One" })).ok).toBe(true);
  expect((await t.tools.call("tasks_create", { listId: "inbox", title: "Two" })).ok).toBe(true);
  expect(t.approvals.pending()).toEqual([]);
});

test("approveNext fails clearly when no call asks", async () => {
  const t = await testApp(app);
  await expect(t.approvals.approveNext()).rejects.toThrow(/No tool call asked/);
});
