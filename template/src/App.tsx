import { Brand, Button, Checkbox, Input } from "koi-ui";
import { useState } from "react";
import { useCollection } from "./data";

/** An example screen: a list of notes. Replace it with the app's own screens. */
export function App() {
  const { records: notes, problems, create, update, remove } = useCollection("notes");
  const [text, setText] = useState("");

  const add = async () => {
    if (text.trim() === "") return;
    await create({ text: text.trim(), done: false });
    setText("");
  };

  return (
    <main style={{ padding: "var(--space-5)", maxWidth: "40rem", margin: "0 auto" }}>
      <Brand name="__APP_TITLE__" />
      <form
        style={{ display: "flex", gap: "var(--space-2)", margin: "var(--space-4) 0" }}
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="New note" aria-label="New note" />
        <Button type="submit" variant="primary">Add</Button>
      </form>
      <ul style={{ listStyle: "none", padding: 0 }}>
        {notes.map((note) => (
          <li key={note.id} style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <Checkbox checked={note.done} onChange={(event) => void update(note.id, { done: event.target.checked })} label={note.text} />
            <Button variant="link" size="small" onClick={() => void remove(note.id)}>Delete</Button>
          </li>
        ))}
      </ul>
      {problems.length > 0 && <p style={{ color: "var(--danger)" }}>{problems.length} item(s) could not be read.</p>}
    </main>
  );
}
