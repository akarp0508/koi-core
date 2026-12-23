import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { DocumentCollection, InMemoryFileSystem, LiveDocuments } from "../src/internals";

const schema = z.object({ title: z.string() });

/** A file system whose clock the test moves, so a change always has a new modified time. */
function setUp() {
  let time = 1000;
  const fs = new InMemoryFileSystem(() => time++);
  const live = new LiveDocuments(new DocumentCollection(fs, "notes", schema), { intervalMs: 60_000 });
  return { fs, live };
}

const ids = (live: LiveDocuments<{ title: string }>) => live.getSnapshot().documents.map((document) => document.id);

describe("LiveDocuments", () => {
  let live: LiveDocuments<{ title: string }> | undefined;
  afterEach(() => live?.stop());

  test("start loads what is there and publishes it", async () => {
    const made = setUp();
    live = made.live;
    await made.fs.writeText("notes/A.md", "---\ntitle: a\n---\nhello");
    await live.start();
    expect(live.getSnapshot().documents).toEqual([{ id: "A", title: "a", body: "hello" }]);
  });

  test("refresh notices a new, a changed and a deleted file from elsewhere, and tells the listeners", async () => {
    const made = setUp();
    live = made.live;
    await live.start();
    const heard = vi.fn();
    live.subscribe(heard);

    await made.fs.writeText("notes/A.md", "---\ntitle: a\n---\none");
    await live.refresh();
    expect(ids(live)).toEqual(["A"]);
    expect(heard).toHaveBeenCalledTimes(1);

    await made.fs.writeText("notes/A.md", "---\ntitle: a\n---\ntwo");
    await live.refresh();
    expect(live.getSnapshot().documents[0].body).toBe("two");

    await made.fs.remove("notes/A.md");
    await live.refresh();
    expect(ids(live)).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  test("nothing changed means the same snapshot and no notice", async () => {
    const made = setUp();
    live = made.live;
    await made.fs.writeText("notes/A.md", "---\ntitle: a\n---\n");
    await live.start();
    const before = live.getSnapshot();
    const heard = vi.fn();
    live.subscribe(heard);
    await live.refresh();
    expect(live.getSnapshot()).toBe(before);
    expect(heard).not.toHaveBeenCalled();
  });

  test("the app's own changes show at once, and the next check does not announce them again", async () => {
    const made = setUp();
    live = made.live;
    await live.start();
    const heard = vi.fn();
    live.subscribe(heard);
    await live.create({ id: "A", title: "a", body: "text" });
    expect(live.getSnapshot().documents).toEqual([{ id: "A", title: "a", body: "text" }]);
    await live.update("A", { body: "more" });
    expect(live.get("A")!.body).toBe("more");
    expect(heard).toHaveBeenCalledTimes(2);
    await live.refresh(); // sees its own files' new modified times
    expect(heard).toHaveBeenCalledTimes(2);
    await live.remove("A");
    expect(ids(live)).toEqual([]);
  });

  test("a conflict copy shows up as a problem and goes away when it is deleted", async () => {
    const made = setUp();
    live = made.live;
    await live.start();
    await made.fs.writeText("notes/A.sync-conflict-20260101-120000-XYZ.md", "---\ntitle: a\n---\n");
    await live.refresh();
    expect(live.getSnapshot().problems).toHaveLength(1);
    expect(ids(live)).toEqual([]);
    await made.fs.remove("notes/A.sync-conflict-20260101-120000-XYZ.md");
    await live.refresh();
    expect(live.getSnapshot().problems).toEqual([]);
  });

  test("a broken file becomes a problem, and a fixed one a document again", async () => {
    const made = setUp();
    live = made.live;
    await live.start();
    await made.fs.writeText("notes/A.md", "---\ntitle: [oops\n---\n");
    await live.refresh();
    expect(live.getSnapshot().problems).toHaveLength(1);
    await made.fs.writeText("notes/A.md", "---\ntitle: fixed\n---\n");
    await live.refresh();
    expect(live.getSnapshot().problems).toEqual([]);
    expect(ids(live)).toEqual(["A"]);
  });

  test("it checks on its own every interval until stopped", async () => {
    vi.useFakeTimers();
    try {
      let time = 1000;
      const fs = new InMemoryFileSystem(() => time++);
      const polled = new LiveDocuments(new DocumentCollection(fs, "notes", schema), { intervalMs: 1000 });
      await polled.start();
      await fs.writeText("notes/A.md", "---\ntitle: a\n---\n");
      await vi.advanceTimersByTimeAsync(1100);
      expect(polled.getSnapshot().documents).toHaveLength(1);
      polled.stop();
      await fs.writeText("notes/B.md", "---\ntitle: b\n---\n");
      await vi.advanceTimersByTimeAsync(5000);
      expect(polled.getSnapshot().documents).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
