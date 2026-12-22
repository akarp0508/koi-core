import { Button, Checkbox, Field, Input, NavItem, Select } from "koi-ui";
import { useState, type MouseEvent } from "react";
import { KoiShell, useCollection, useSingle } from "./data";

type Page = "open" | "all";

/**
 * The example: notes (a records collection) in the app's shell, shown the way the `view` single
 * says. Both sync: open the same vault on two devices and change things on each.
 */
export function App() {
  const [page, setPage] = useState<Page>("open");
  const go = (next: Page) => (event: MouseEvent) => {
    event.preventDefault();
    setPage(next);
  };

  return (
    <KoiShell
      nav={
        <>
          <NavItem href="#open" active={page === "open"} onClick={go("open")}>Open</NavItem>
          <NavItem href="#all" active={page === "all"} onClick={go("all")}>All notes</NavItem>
        </>
      }
      settings={<ViewSettings />}
    >
      <Notes onlyOpen={page === "open"} />
    </KoiShell>
  );
}

/** The app's own settings, shown in the shell's settings popup above the standard ones. */
function ViewSettings() {
  const { value: view, update } = useSingle("view");
  return (
    <Field label="Sort">
      <Select value={view.sort} onChange={(event) => void update({ sort: event.target.value as typeof view.sort })}>
        <option value="open-first">Open first</option>
        <option value="text">A to Z</option>
      </Select>
    </Field>
  );
}

function Notes({ onlyOpen }: { onlyOpen: boolean }) {
  const { records: notes, problems, create, update, remove } = useCollection("notes");
  const { value: view } = useSingle("view");
  const [text, setText] = useState("");

  const add = async () => {
    if (text.trim() === "") return;
    await create({ text: text.trim(), done: false });
    setText("");
  };

  const shown = notes
    .filter((note) => !(onlyOpen && note.done))
    .sort((a, b) => (view.sort === "open-first" ? Number(a.done) - Number(b.done) : 0) || a.text.localeCompare(b.text));

  return (
    <>
      <form
        style={{ display: "flex", gap: "var(--space-2)", marginBottom: "var(--space-4)" }}
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="New note" aria-label="New note" />
        <Button type="submit" variant="primary">Add</Button>
      </form>

      <ul style={{ listStyle: "none", padding: 0 }}>
        {shown.map((note) => (
          <li key={note.id} style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <Checkbox checked={note.done} onChange={(event) => void update(note.id, { done: event.target.checked })} label={note.text} />
            <Button variant="link" size="small" onClick={() => void remove(note.id)}>Delete</Button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p style={{ color: "var(--muted)" }}>{onlyOpen ? "Nothing open." : "No notes yet."}</p>}

      {problems.length > 0 && (
        <section style={{ color: "var(--danger)" }}>
          <p>Some data could not be read:</p>
          <ul>
            {problems.map((problem) => (
              <li key={`${problem.file ?? ""}${problem.id ?? ""}`}>{problem.file ?? `note ${problem.id}`}: {problem.reason}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
