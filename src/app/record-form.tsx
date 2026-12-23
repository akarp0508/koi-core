import { Button, Checkbox, Field, Input, Modal, Select, Textarea } from "koi-ui";
import { useState } from "react";
import type { z } from "zod";
import { fieldErrors, formFields, startingValues, type FieldSettings, type FieldsSettings, type FormField } from "./record-fields.js";

type Values = Record<string, unknown>;

export interface RecordFormProps<T> {
  /** The record's fields as they are now in the form. */
  values: Partial<T>;
  onChange: (values: Partial<T>) => void;
  /** Labels, long text, choices and hidden fields, by field name. */
  fields?: FieldsSettings<T>;
}

/**
 * The boxes for a record's fields, without a dialog: the app keeps the values and saves them, e.g. on a
 * settings page. A box shows the schema's message under it once the user has been in it.
 */
export function RecordFormView<T>({ schema, values, onChange, fields }: RecordFormProps<T> & { schema: z.ZodType }) {
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const boxes = formFields(schema, fields as Record<string, never>);
  const errors = fieldErrors(schema, values as Values);
  const touch = (name: string) => setTouched((before) => (before.has(name) ? before : new Set(before).add(name)));
  const set = (name: string, value: unknown) => {
    touch(name);
    onChange({ ...values, [name]: value });
  };
  // Problems in fields without a box can't be fixed by the user; they show once, under the form.
  const boxNames = new Set(boxes.map((box) => box.name));
  const others = Object.entries(errors).filter(([name]) => !boxNames.has(name));

  return (
    <>
      {boxes.map((box) => (
        <FieldBox
          key={box.name}
          box={box}
          value={(values as Values)[box.name]}
          error={touched.has(box.name) ? errors[box.name] : undefined}
          onChange={(value) => set(box.name, value)}
          onBlur={() => touch(box.name)}
        />
      ))}
      {others.map(([name, message]) => (
        <p key={name} className="koi-field-error">{name ? `${name}: ${message}` : message}</p>
      ))}
    </>
  );
}

function FieldBox({ box, value, error, onChange, onBlur }: { box: FormField; value: unknown; error?: string; onChange: (value: unknown) => void; onBlur: () => void }) {
  if (box.kind === "boolean") {
    return <Checkbox label={box.label} checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
  }
  const text = value === undefined || value === null ? "" : String(value);
  return (
    <Field label={box.label} error={error}>
      {box.kind === "long" ? (
        <Textarea rows={5} value={text} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} />
      ) : box.kind === "number" ? (
        // An empty box is "no number" (undefined), so an optional number can be cleared.
        <Input type="number" value={text} onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))} onBlur={onBlur} />
      ) : box.kind === "choice" ? (
        <Select value={text} onChange={(event) => onChange(event.target.value)} onBlur={onBlur}>
          {!box.options?.some((option) => option.value === text) && <option value="">Choose…</option>}
          {box.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      ) : (
        <Input value={text} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} />
      )}
    </Field>
  );
}

export interface RecordModalProps<T> {
  title: string;
  /** The record to edit; without it the modal makes a new one. */
  record?: { id: string } & T;
  fields?: FieldsSettings<T>;
  /** Starting values of a new record (after the schema's defaults), also for fields without a box. */
  initial?: Partial<T>;
  /** How editing saves: when the modal closes, any way (default), or only with a Save button. */
  save?: "close" | "button";
  /** Replaces saving through the collection: gets the checked values, and for an edit the changed fields. */
  onSave?: (values: T, changes: Partial<T>) => unknown;
  /** Replaces deleting through the collection. */
  onDelete?: (id: string) => unknown;
  onClose: () => void;
}

/** The collection's actions a RecordModal saves with (from useCollection). */
export interface RecordActions<T> {
  create: (fields: T) => Promise<unknown>;
  update: (id: string, changes: Partial<T>) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}

/** The same settings with no field hidden: for the starting values, which hidden fields need too. */
function unhidden(settings: Record<string, FieldSettings | undefined> = {}): Record<string, FieldSettings> {
  const all: Record<string, FieldSettings> = {};
  for (const [name, own] of Object.entries(settings)) if (own) all[name] = { ...own, hidden: false };
  return all;
}

/** Runs a save started by a click or a close without leaving its failure unseen. */
const report = (saving: unknown) => void Promise.resolve(saving).catch((error) => console.error("Saving the record failed:", error));

/**
 * A dialog that adds a record (Cancel / Add) or edits one (Delete, and saving on close or with Save / Cancel).
 * Edits save only the fields that changed and are valid, so other devices' changes to other fields stay.
 */
export function RecordModalView<T>({ schema, actions, title, record, fields, initial, save = "close", onSave, onDelete, onClose }: RecordModalProps<T> & { schema: z.ZodType; actions: RecordActions<T> }) {
  const [values, setValues] = useState<Values>(() => {
    // Hidden fields start empty like the others (text "", false), so they don't block Add for want of a value.
    if (!record) return startingValues(schema, formFields(schema, unhidden(fields as Record<string, FieldSettings>)), initial as Values);
    const { id: _id, ...stored } = record as Values;
    return stored;
  });
  const errors = fieldErrors(schema, values);
  const valid = Object.keys(errors).length === 0;
  const form = <RecordFormView<T> schema={schema} values={values as Partial<T>} onChange={(next) => setValues(next as Values)} fields={fields} />;

  if (!record) {
    const add = () => {
      const parsed = schema.safeParse(values);
      if (!parsed.success) return;
      report(onSave ? onSave(parsed.data as T, parsed.data as Partial<T>) : actions.create(parsed.data as T));
      onClose();
    };
    return (
      <Modal open title={title} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={add}>Add</Button></>}>
        {/* Enter in a box adds, like the Add button (a Textarea keeps Enter for new lines). */}
        <form onSubmit={(event) => { event.preventDefault(); add(); }}>
          {form}
          <button type="submit" hidden />
        </form>
      </Modal>
    );
  }

  // The changed fields, leaving out any the user left wrong (those keep their stored value).
  const changes = (): Partial<T> => {
    const changed: Values = {};
    for (const [name, value] of Object.entries(values)) {
      if (errors[name] === undefined && JSON.stringify(value) !== JSON.stringify((record as Values)[name])) changed[name] = value;
    }
    return changed as Partial<T>;
  };
  const saveChanges = () => {
    const changed = changes();
    if (Object.keys(changed).length === 0) return;
    report(onSave ? onSave({ ...(record as Values), ...changed } as T, changed) : actions.update(record.id, changed));
  };
  const remove = () => {
    report(onDelete ? onDelete(record.id) : actions.remove(record.id));
    onClose();
  };
  const remover = <Button variant="danger" onClick={remove}>Delete</Button>;

  if (save === "button") {
    const saveAndClose = () => {
      saveChanges();
      onClose();
    };
    return (
      <Modal open title={title} onClose={onClose} actions={<>{remover}<Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={saveAndClose}>Save</Button></>}>
        {form}
      </Modal>
    );
  }
  const close = () => {
    saveChanges();
    onClose();
  };
  return (
    <Modal open title={title} onClose={close} actions={<>{remover}<Button onClick={close}>Close</Button></>}>
      {form}
    </Modal>
  );
}
