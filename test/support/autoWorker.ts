/** A stand-in for the model Web Worker that answers each request through `AutoWorker.handler`. */
type Listener = (ev: { data: Record<string, unknown> }) => void;

export class AutoWorker {
  static handler: (msg: Record<string, any>) => Record<string, unknown> | null = () => ({ ok: true });
  static posted: Record<string, any>[] = [];
  listeners: Record<string, Listener[]> = {};
  addEventListener(type: string, fn: Listener) {
    (this.listeners[type] ||= []).push(fn);
  }
  postMessage(msg: Record<string, any>) {
    AutoWorker.posted.push(msg);
    if (msg.type === "stopGenerate") return;
    const reply = AutoWorker.handler(msg);
    if (!reply) return;
    queueMicrotask(() => {
      for (const fn of this.listeners.message || []) fn({ data: { id: msg.id, ...reply } });
    });
  }
  terminate() {}
}

export function installAutoWorker(handler?: typeof AutoWorker.handler) {
  AutoWorker.posted = [];
  AutoWorker.handler = handler || (() => ({ ok: true }));
  (globalThis as Record<string, unknown>).Worker = AutoWorker;
}

/** The text of the excerpt the model was asked to read in the last "generate" request. */
export function lastGenerateExcerpt(): string {
  const gen = [...AutoWorker.posted].reverse().find((m) => m.type === "generate");
  if (!gen) throw new Error("no generate request was sent");
  const user = gen.messages.find((m: { role: string }) => m.role === "user").content as string;
  const m = user.match(/excerpt:\n"([\s\S]*?)"\n\n/);
  if (!m) throw new Error("no excerpt in prompt: " + user.slice(0, 200));
  return m[1];
}
