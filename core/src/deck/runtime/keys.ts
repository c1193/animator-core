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

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/**
 * Whether a key event's target sits in a field that takes typing. Duck-typed, never instanceof: the presenter's
 * events come from the popup, whose elements belong to another window. A window or a document is never editable.
 */
export function editable(t: EventTarget | null): boolean {
  return !!(t as Partial<Element> | null)?.closest?.(EDITABLE);
}
