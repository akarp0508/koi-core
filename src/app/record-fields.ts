import type { z } from "zod";

/** A choice in a Select: the stored value and what the user sees. */
export interface FieldOption {
  value: string;
  label: string;
}

/** What a form is told about one field where it is used (the schema stays about data only). */
export interface FieldSettings {
  /** Shown above the box. Default: from the field name ("dueDate" becomes "Due date"). */
  label?: string;
  /** Long text: a Textarea instead of an Input. */
  long?: boolean;
  /** Makes the field a Select with these choices, e.g. a pick from another collection. */
  options?: FieldOption[];
  /** No box for this field; its value (e.g. from `initial`) is kept and saved. */
  hidden?: boolean;
  /**
   * The field doesn't apply to the record as it is now (e.g. a quantity on a deposit): no box, and its value
   * is not saved, so a new record leaves it out and an edit clears it. Usually set from the values by a
   * `fields` function.
   */
  unused?: boolean;
  /**
   * What an empty box shows, e.g. the start date in an optional end date (`(values) => ({ ends: { emptyShows: values.starts } })`).
   * The field stays empty until the user changes it. Meant for date boxes, which can't show a placeholder.
   */
  emptyShows?: string;
}

/** The field settings of a record type, by field name. */
export type FieldsSettings<T> = { [K in keyof T]?: FieldSettings };

/**
 * A form's field settings: fixed, or worked out from the form's current values, so the fields can follow
 * one of them, e.g. `(values) => ({ quantity: { unused: values.type !== "buy" } })`.
 */
export type FieldsOption<T> = FieldsSettings<T> | ((values: Partial<T>) => FieldsSettings<T>);

/** The settings for these values. */
export function fieldsFor<T>(fields: FieldsOption<T> | undefined, values: Partial<T>): FieldsSettings<T> {
  return (typeof fields === "function" ? fields(values) : fields) ?? {};
}

/** The values without the fields the settings mark unused: what a form saves. */
export function withoutUnused(values: Record<string, unknown>, settings: Record<string, FieldSettings | undefined>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([name]) => !settings[name]?.unused));
}

/** One box of a form. */
export interface FormField {
  name: string;
  label: string;
  kind: "text" | "long" | "date" | "number" | "boolean" | "choice";
  /** For "choice". */
  options?: FieldOption[];
  /** Shown while the box is empty; see `FieldSettings.emptyShows`. */
  emptyShows?: string;
}

// Minimal view of a Zod schema's inside (Zod 4's `def`), enough to tell the field kinds apart.
interface SchemaInside {
  def: { type: string; innerType?: SchemaInside; format?: string };
  options?: unknown[];
  shape?: Record<string, SchemaInside>;
}

/** The schema under optional, nullable and default wrappers, e.g. the string of `z.string().optional()`. */
function unwrap(schema: SchemaInside): SchemaInside {
  let inner = schema;
  while (["optional", "nullable", "default"].includes(inner.def.type) && inner.def.innerType) inner = inner.def.innerType;
  return inner;
}

/** "dueDate" or "due_date" becomes "Due date". */
export function labelFromName(name: string): string {
  const words = name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The boxes of a form for an object schema, in the schema's order: text, dates (`z.iso.date()`), numbers,
 * true/false and pick-one lists (`z.enum`) get one; lists, nested objects and anything else get none, unless `options` makes them a Select.
 */
export function formFields(schema: z.ZodType, settings: Record<string, FieldSettings | undefined> = {}): FormField[] {
  const shape = (schema as unknown as SchemaInside).shape;
  if (!shape) throw new Error("A record form needs an object schema (z.object({ ... }))");
  const fields: FormField[] = [];
  for (const [name, fieldSchema] of Object.entries(shape)) {
    const own = settings[name] ?? {};
    if (own.hidden || own.unused) continue;
    const label = own.label ?? labelFromName(name);
    if (own.options) {
      fields.push({ name, label, kind: "choice", options: own.options });
      continue;
    }
    const inner = unwrap(fieldSchema);
    switch (inner.def.type) {
      case "string":
        fields.push({ name, label, kind: inner.def.format === "date" ? "date" : own.long ? "long" : "text", ...(own.emptyShows ? { emptyShows: own.emptyShows } : {}) });
        break;
      case "number":
        fields.push({ name, label, kind: "number" });
        break;
      case "boolean":
        fields.push({ name, label, kind: "boolean" });
        break;
      case "enum": {
        const options = (inner.options ?? []).map((value) => ({ value: String(value), label: String(value) }));
        fields.push({ name, label, kind: "choice", options });
        break;
      }
      // Anything else (lists, objects, ...) gets no box.
    }
  }
  return fields;
}

/**
 * The starting values of a new record: what an empty box means (text "", a checkbox false), then the
 * schema's defaults, then `initial`.
 */
export function startingValues(schema: z.ZodType, fields: FormField[], initial: Record<string, unknown> = {}): Record<string, unknown> {
  const shape = (schema as unknown as SchemaInside).shape ?? {};
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.kind === "text" || field.kind === "long") values[field.name] = "";
    if (field.kind === "boolean") values[field.name] = false;
  }
  for (const [name, fieldSchema] of Object.entries(shape)) {
    if (fieldSchema.def.type !== "default") continue;
    const parsed = (fieldSchema as unknown as z.ZodType).safeParse(undefined);
    if (parsed.success) values[name] = parsed.data;
  }
  return { ...values, ...initial };
}

/** What's wrong with `values`: the schema's first message per field (`""` for the record as a whole). */
export function fieldErrors(schema: z.ZodType, values: Record<string, unknown>): Record<string, string> {
  const parsed = schema.safeParse(values);
  const errors: Record<string, string> = {};
  if (parsed.success) return errors;
  for (const issue of parsed.error.issues) {
    const name = issue.path.length > 0 ? String(issue.path[0]) : "";
    errors[name] ??= issue.message;
  }
  return errors;
}
