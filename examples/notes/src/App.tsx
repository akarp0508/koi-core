import { Button, Checkbox, Field, Input, Modal, NavGroup, NavItem, Select } from "koi-ui";
import { useState, type FormEvent } from "react";
import { KoiShell, useCollection, useSingle } from "./data";

/**
 * The example: note lists in the navigation, the notes of the chosen list in the middle, and the
 * sort order as the app's own setting. Lists, notes and the setting all sync: open the same vault
 * on two devices and change things on each.
 */
export function App() {
  const { records: lists, create: createList } = useCollection("lists");
  const [chosenId, setChosenId] = useState<string | undefined>();
  const [adding, setAdding] = useState(false);
  const sorted = [...lists].sort((a, b) => a.name.localeCompare(b.name));
  // The chosen list, or the first one (also after the chosen one was deleted on another device).
  const current = sorted.find((list) => list.id === chosenId) ?? sorted[0];

  const addList = async (name: string) => {
    setChosenId(await createList({ name }));
    setAdding(false);
  };

  return (
    <KoiShell
      nav={
        <NavGroup title="Lists">
          {sorted.map((list) => (
            <NavItem
              key={list.id}
              href={`#${list.id}`}
              active={list.id === current?.id}
              onClick={(event) => {
                event.preventDefault();
                setChosenId(list.id);
              }}
            >
              {list.name}
            </NavItem>
          ))}
          <NavItem
            href="#new-list"
            onClick={(event) => {
              event.preventDefault();
              setAdding(true);
            }}
          >
            + New list
          </NavItem>
        </NavGroup>
      }
      settings={<SortSetting />}
    >
      {/* Keyed by the name too, so a rename from another device refreshes the name field. */}
      {current ? (
        <ListPage key={`${current.id}:${current.name}`} listId={current.id} name={current.name} />
      ) : (
        <p style={{ color: "var(--muted)" }}>No lists yet. Add one with “+ New list”.</p>
      )}
      <NewListModal open={adding} onAdd={addList} onClose={() => setAdding(false)} />
    </KoiShell>
  );
}

/** The app's own setting, shown in its group of the settings popup. */
function SortSetting() {
  const { value: view, update } = useSingle("view");
  return (
    <Field label="Sort notes">
      <Select value={view.sort} onChange={(event) => void update({ sort: event.target.value as typeof view.sort })}>
        <option value="open-first">Open first</option>
        <option value="text">A to Z</option>
      </Select>
    </Field>
  );
}

function NewListModal({ open, onAdd, onClose }: { open: boolean; onAdd(name: string): void; onClose(): void }) {
  const [name, setName] = useState("");
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (name.trim() === "") return;
    onAdd(name.trim());
    setName("");
  };
  return (
    <Modal
      open={open}
      title="New list"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => submit()}>Add</Button>
        </>
      }
    >
      <form onSubmit={submit}>
        <Field label="Name">
          <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
        </Field>
      </form>
    </Modal>
  );
}

function ListPage({ listId, name }: { listId: string; name: string }) {
  const { records: allNotes, problems, create, update, remove } = useCollection("notes");
  const { update: updateList, remove: removeList } = useCollection("lists");
  const { value: view } = useSingle("view");
  const [text, setText] = useState("");

  const notes = allNotes
    .filter((note) => note.listId === listId)
    .sort((a, b) => (view.sort === "open-first" ? Number(a.done) - Number(b.done) : 0) || a.text.localeCompare(b.text));

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return;
    await create({ listId, text: text.trim(), done: false });
    setText("");
  };

  const deleteList = async () => {
    for (const note of notes) await remove(note.id);
    await removeList(listId);
  };

  return (
    <>
      <header style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
        <Input
          aria-label="List name"
          defaultValue={name}
          onBlur={(event) => event.target.value.trim() && event.target.value !== name && void updateList(listId, { name: event.target.value.trim() })}
          style={{ fontSize: "var(--font-l)", fontWeight: 600 }}
        />
        <Button variant="danger" size="small" onClick={() => void deleteList()}>Delete list</Button>
      </header>

      <form style={{ display: "flex", gap: "var(--space-2)", margin: "var(--space-4) 0" }} onSubmit={add}>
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
      {notes.length === 0 && <p style={{ color: "var(--muted)" }}>No notes in this list.</p>}

      {problems.length > 0 && (
        <section style={{ color: "var(--danger)" }}>
          <p>Some data could not be read:</p>
          <ul>
            {problems.map((problem) => (
              <li key={`${problem.file ?? ""}${problem.id ?? ""}`}>
                {problem.file ?? `note ${problem.id}`}: {problem.reason}{" "}
                {/* A broken record can still be removed, e.g. one saved by an older version of the app. */}
                {problem.id && <Button variant="link" size="small" onClick={() => void remove(problem.id!)}>Remove</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
