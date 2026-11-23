// A deck's own browser module (meta.runtime) for the tests: it records each attach on the deck window and puts a text
// field in a presenter panel, counting the panel's draws and disposals. Its types come from the deck entry, as a
// deck author's would.
import type { DeckData, DeckHandle, PresenterPanel } from "../../../../src/deck/index.ts";

export interface RuntimeProbe {
  __attached?: { title: string; slides: number; started: boolean }[];
  __panel?: { draws: number; disposals: number; popup: boolean };
}

export function attach(h: DeckHandle, data: DeckData): () => void {
  const w = window as unknown as RuntimeProbe;
  let started = true;
  try {
    h.audit(); // throws before the deck has started
  } catch {
    started = false;
  }
  (w.__attached ??= []).push({ title: data.title, slides: h.slides.length, started });
  const count = (w.__panel ??= { draws: 0, disposals: 0, popup: false });
  const panel: PresenterPanel = (slot, { doc, win }) => {
    count.draws++;
    count.popup = win !== window && doc === win.document;
    const field = slot.appendChild(doc.createElement("input"));
    field.className = "t-field";
    return () => { count.disposals++; };
  };
  return h.presenterPanel(panel);
}
