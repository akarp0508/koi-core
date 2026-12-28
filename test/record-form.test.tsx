// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { useState } from "react";
import { z } from "zod";
import { formFields, labelFromName, startingValues } from "../src/app/record-fields";
import { createKoiApp } from "../src/app/index";
import { records, single } from "../src/internals";
import { testApp, type TestApp } from "../src/testing/index";

const cardSchema = z.object({
  title: z.string().min(1, "Give it a title"),
  description: z.string().default(""),
  columnId: z.string(),
  estimate: z.number().optional(),
  urgent: z.boolean().default(false),
  size: z.enum(["small", "large"]).default("small"),
  tags: z.array(z.string()).default([]),
  position: z.string(),
});

const collections = {
  cards: records(cardSchema),
  view: single(z.object({ compact: z.boolean().default(false), pageSize: z.number().default(20) })),
};
const app = createKoiApp({ name: "board", collections });
const { RecordModal, RecordForm } = app;

const columns = [{ value: "todo", label: "To do" }, { value: "done", label: "Done" }];
const cardFields = { description: { long: true }, columnId: { label: "Column", options: columns } };

afterEach(cleanup);

/** Waits for saves started by clicks (they run after the click). */
const settle = () => act(async () => {});
const titles = (t: TestApp<typeof collections>) => t.records("cards").getSnapshot().records.map((card) => card.title);

describe("the boxes", () => {
  test("come from the schema in its order; lists and unknown kinds get none", () => {
    expect(formFields(cardSchema, cardFields).map((field) => `${field.name}:${field.kind}:${field.label}`)).toEqual([
      "title:text:Title",
      "description:long:Description",
      "columnId:choice:Column",
      "estimate:number:Estimate",
      "urgent:boolean:Urgent",
      "size:choice:Size",
      "position:text:Position",
    ]);
  });

  test("a date field gets a date box and starts unset, not as empty text", () => {
    const eventSchema = z.object({ title: z.string(), starts: z.iso.date(), ends: z.iso.date().optional() });
    const fields = formFields(eventSchema);
    expect(fields.map((field) => `${field.name}:${field.kind}`)).toEqual(["title:text", "starts:date", "ends:date"]);
    expect(startingValues(eventSchema, fields)).toEqual({ title: "" });
    expect(formFields(eventSchema, { ends: { emptyShows: "2027-01-15" } })[2]).toMatchObject({ kind: "date", emptyShows: "2027-01-15" });
  });

  test("hidden fields get no box", () => {
    expect(formFields(cardSchema, { position: { hidden: true } }).map((field) => field.name)).not.toContain("position");
  });

  test("labels come from field names", () => {
    expect(labelFromName("dueDate")).toBe("Due date");
    expect(labelFromName("due_date")).toBe("Due date");
    expect(labelFromName("title")).toBe("Title");
  });

  test("a new record starts with empty boxes, then the defaults, then initial", () => {
    const fields = formFields(cardSchema);
    expect(startingValues(cardSchema, fields, { columnId: "todo" })).toMatchObject({
      title: "", description: "", urgent: false, size: "small", tags: [], columnId: "todo",
    });
  });
});

describe("RecordModal", () => {
  test("New: Add is greyed out until the record is valid, then creates it", async () => {
    const t = await testApp(app);
    const onClose = vi.fn();
    render(<RecordModal collection="cards" title="New card" fields={{ ...cardFields, position: { hidden: true } }} initial={{ columnId: "todo", position: "a" }} onClose={onClose} />, { wrapper: t.Wrapper });
    const add = screen.getByText("Add") as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Buy milk" } });
    fireEvent.change(screen.getByLabelText("Estimate"), { target: { value: "3" } });
    fireEvent.click(screen.getByLabelText("Urgent"));
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await settle();
    expect(onClose).toHaveBeenCalled();
    expect(t.records("cards").getSnapshot().records).toEqual([
      expect.objectContaining({ title: "Buy milk", columnId: "todo", estimate: 3, urgent: true, position: "a" }),
    ]);
  });

  test("a hidden field starts empty like a box, so it needs no initial value; onSave may return a value", async () => {
    const t = await testApp(app);
    const saved: string[] = [];
    // A save that returns something (like a tool run through useAction) can be passed straight in.
    const addCard = async ({ title }: { title: string }) => {
      saved.push(title);
      return { id: "new" };
    };
    render(<RecordModal collection="cards" title="New card" fields={{ ...cardFields, position: { hidden: true } }} initial={{ columnId: "todo" }} onSave={addCard} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "No position given" } });
    const add = screen.getByText("Add") as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    expect(screen.queryByText(/position:/)).toBeNull();
    fireEvent.click(add);
    await settle();
    expect(saved).toEqual(["No position given"]);
  });

  // Only a large card gets an estimate: the fields follow the size.
  const bySize = (values: { size?: string }) => ({ ...cardFields, position: { hidden: true }, estimate: { unused: values.size !== "large" } });

  test("fields can follow the values: an unused field has no box and is not saved", async () => {
    const t = await testApp(app);
    render(<RecordModal collection="cards" title="New card" fields={bySize} initial={{ columnId: "todo", position: "a" }} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Big" } });
    expect(screen.queryByLabelText("Estimate")).toBeNull();
    fireEvent.change(screen.getByLabelText("Size"), { target: { value: "large" } });
    fireEvent.change(screen.getByLabelText("Estimate"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Size"), { target: { value: "small" } }); // the estimate no longer applies
    fireEvent.click(screen.getByText("Add"));
    await settle();
    const [card] = t.records("cards").getSnapshot().records;
    expect(card).toMatchObject({ title: "Big", size: "small", position: "a" });
    expect(card.estimate).toBeUndefined();
  });

  test("an edit clears a stored value in a field that no longer applies", async () => {
    const t = await testApp(app);
    await t.records("cards").create({ title: "Big", description: "", columnId: "todo", estimate: 5, urgent: false, size: "large", tags: [], position: "a" });
    const card = t.records("cards").getSnapshot().records[0];
    render(<RecordModal collection="cards" title="Edit card" record={card} fields={bySize} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Size"), { target: { value: "small" } });
    fireEvent.click(screen.getByText("Close"));
    await settle();
    const [saved] = t.records("cards").getSnapshot().records;
    expect(saved.size).toBe("small");
    expect(saved.estimate).toBeUndefined();
  });

  test("Enter in a box adds the record", async () => {
    const t = await testApp(app);
    render(<RecordModal collection="cards" title="New card" fields={cardFields} initial={{ columnId: "todo", position: "a" }} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Quick" } });
    fireEvent.submit(screen.getByLabelText("Title"));
    await settle();
    expect(titles(t)).toEqual(["Quick"]);
  });

  test("the schema's message shows under a box once it has been touched", async () => {
    const t = await testApp(app);
    render(<RecordModal collection="cards" title="New card" fields={cardFields} initial={{ columnId: "todo", position: "a" }} onClose={() => {}} />, { wrapper: t.Wrapper });
    expect(screen.queryByText("Give it a title")).toBeNull();
    fireEvent.blur(screen.getByLabelText("Title"));
    expect(screen.getByText("Give it a title")).toBeTruthy();
  });

  test("Cancel adds nothing", async () => {
    const t = await testApp(app);
    render(<RecordModal collection="cards" title="New card" fields={cardFields} initial={{ columnId: "todo", position: "a" }} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Not this" } });
    fireEvent.click(screen.getByText("Cancel"));
    await settle();
    expect(t.records("cards").getSnapshot().records).toEqual([]);
  });

  test("Edit saves on close, only the fields that changed and are valid", async () => {
    const t = await testApp(app);
    const id = await t.records("cards").create({ title: "Old", description: "notes", columnId: "todo", urgent: false, size: "small", tags: [], position: "a" });
    const card = t.records("cards").getSnapshot().records[0];
    const update = vi.spyOn(t.records("cards"), "update");
    render(<RecordModal collection="cards" title="Card" record={card} fields={cardFields} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "new notes" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "" } }); // wrong: keeps "Old"
    fireEvent.click(screen.getByText("Close"));
    await settle();
    expect(update).toHaveBeenCalledWith(id, { description: "new notes" });
    expect(t.records("cards").getSnapshot().records[0]).toMatchObject({ title: "Old", description: "new notes" });
  });

  test("Edit with save=\"button\": Cancel throws the edits away, Save keeps them", async () => {
    const t = await testApp(app);
    await t.records("cards").create({ title: "Card", description: "", columnId: "todo", urgent: false, size: "small", tags: [], position: "a" });
    const card = () => t.records("cards").getSnapshot().records[0];
    const { unmount } = render(<RecordModal collection="cards" title="Card" record={card()} save="button" fields={cardFields} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Column"), { target: { value: "done" } });
    fireEvent.click(screen.getByText("Cancel"));
    await settle();
    expect(card().columnId).toBe("todo");
    unmount();
    render(<RecordModal collection="cards" title="Card" record={card()} save="button" fields={cardFields} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Column"), { target: { value: "done" } });
    fireEvent.click(screen.getByText("Save"));
    await settle();
    expect(card().columnId).toBe("done");
  });

  test("Delete removes the record", async () => {
    const t = await testApp(app);
    await t.records("cards").create({ title: "Gone", description: "", columnId: "todo", urgent: false, size: "small", tags: [], position: "a" });
    render(<RecordModal collection="cards" title="Card" record={t.records("cards").getSnapshot().records[0]} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.click(screen.getByText("Delete"));
    await settle();
    expect(titles(t)).toEqual([]);
  });

  test("onSave and onDelete replace saving through the collection", async () => {
    const t = await testApp(app);
    await t.records("cards").create({ title: "Card", description: "", columnId: "todo", urgent: false, size: "small", tags: [], position: "a" });
    const card = t.records("cards").getSnapshot().records[0];
    const onSave = vi.fn();
    const onDelete = vi.fn();
    render(<RecordModal collection="cards" title="Card" record={card} fields={cardFields} onSave={onSave} onDelete={onDelete} onClose={() => {}} />, { wrapper: t.Wrapper });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByText("Close"));
    await settle();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: "Renamed", columnId: "todo" }), { title: "Renamed" });
    expect(card.title).toBe("Card");
    expect(titles(t)).toEqual(["Card"]);
  });
});

test("RecordForm gives a single's boxes for a settings page; the app saves", async () => {
  const t = await testApp(app);
  function ViewSettings() {
    const [values, setValues] = useState(t.single("view").getSnapshot().value);
    return <RecordForm collection="view" values={values} onChange={(next) => { setValues({ ...values, ...next }); void t.single("view").update(next); }} />;
  }
  render(<ViewSettings />, { wrapper: t.Wrapper });
  fireEvent.click(screen.getByLabelText("Compact"));
  fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "50" } });
  await settle();
  expect(t.single("view").getSnapshot().value).toEqual({ compact: true, pageSize: 50 });
});
