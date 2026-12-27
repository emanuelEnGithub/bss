/** Emisor de eventos mínimo para comunicar módulos sin imports cruzados. */
export type BusHandler = (payload?: unknown) => void;

const handlers = new Map<string, Set<BusHandler>>();

export function on(event: string, handler: BusHandler): () => void {
  let set = handlers.get(event);
  if (!set) {
    set = new Set();
    handlers.set(event, set);
  }
  set.add(handler);
  return () => off(event, handler);
}

export function off(event: string, handler: BusHandler): void {
  const set = handlers.get(event);
  if (!set) return;
  set.delete(handler);
  if (set.size === 0) handlers.delete(event);
}

export function emit(event: string, payload?: unknown): void {
  const set = handlers.get(event);
  if (!set) return;
  for (const handler of [...set]) {
    try {
      handler(payload);
    } catch (err) {
      console.error(err);
    }
  }
}
