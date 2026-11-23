// Keyboard helpers shared by the deck window and the presenter popup (whose events the deck window handles).

/**
 * A key's name for the deck: e.key for named keys and Latin characters (lower case); with a non-Latin layout
 * active (Thai types "ิ" on B) the physical key from e.code. The digit row is always its digit: Thai Kedmanee
 * types "/" on 2, AZERTY "é".
 */
export function keyName(e: Pick<KeyboardEvent, "key" | "code">): string {
  const row = /^Digit([0-9])$/.exec(e.code ?? "");
  if (row) return row[1]!;
  if (e.key.length !== 1) return e.key;
  if (/^[\x20-\x7e]$/.test(e.key)) return e.key.toLowerCase();
  const letter = /^Key([A-Z])$/.exec(e.code ?? "");
  return letter ? letter[1]!.toLowerCase() : e.code === "Period" ? "." : e.key;
}

const EDITABLE = 'textarea, select, [contenteditable]:not([contenteditable="false"])';
/** Input types that take no typing: a focused one leaves the deck's keys to the deck (an unknown type reads "text"). */
const CONTROLS = new Set(["checkbox", "radio", "button", "submit", "reset", "image", "range", "color", "file", "hidden"]);

/**
 * Whether a key event's target sits in a field that takes typing: an input of a text-entry type, a textarea, a select
 * or a contenteditable. Duck-typed, never instanceof: the presenter's events come from the popup, whose elements
 * belong to another window. A window or a document is never editable.
 */
export function editable(t: EventTarget | null): boolean {
  const el = t as Partial<Element> | null;
  if (!el?.closest) return false;
  if (el.closest(EDITABLE)) return true;
  const input = el.closest("input") as Partial<HTMLInputElement> | null;
  return !!input && !CONTROLS.has(String(input.type));
}
