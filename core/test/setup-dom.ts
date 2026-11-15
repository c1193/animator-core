// Test preload (bunfig.toml): registers happy-dom globals for the browser-runtime tests.
// GlobalRegistrator overwrites some globals Bun already provides. The non-DOM platform APIs
// below are put back to Bun's native versions so the Node-side tests (Bun.spawn streams fed to
// Response, fetch-based TTS providers, timer-based retry backoff) behave exactly as without
// the preload. DOM classes (Event, EventTarget, ...) stay happy-dom's: its internals need them.
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const KEEP_NATIVE = [
  "fetch", "Request", "Response", "Headers", "FormData", "Blob", "File", "URL",
  "AbortController", "AbortSignal", "TransformStream", "WritableStream", "WebSocket",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask", "atob", "btoa",
] as const;

const native = new Map<string, PropertyDescriptor>();
for (const key of KEEP_NATIVE) {
  const d = Object.getOwnPropertyDescriptor(globalThis, key);
  if (d) native.set(key, d);
}

GlobalRegistrator.register();

for (const [key, d] of native) Object.defineProperty(globalThis, key, { ...d, configurable: true });
