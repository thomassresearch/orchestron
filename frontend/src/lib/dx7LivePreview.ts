import { api } from "../api/client";

// Serialize the last reset even across a quick close/reopen of the same rack.
// Whole voices replace pending slider movements, including during an in-flight write.
const queues = new Map<string, { voice: string | null; work: Promise<void> }>();
export function previewDx7(session: string, assignment: string, voice: string | null): Promise<void> {
  const id = JSON.stringify([session, assignment]);
  const pending = queues.get(id);
  if (pending) {
    pending.voice = voice;
    return pending.work;
  }
  const entry = { voice, work: Promise.resolve() };
  queues.set(id, entry);
  entry.work = (async () => {
    try {
      for (;;) {
        const current = entry.voice;
        try { await api.previewDx7(session, assignment, current); }
        catch (error) {
          if (current !== entry.voice) continue;
          if (current !== null) throw error;
          // A lost acknowledgement must not strand the previous preview.
          await api.previewDx7(session, assignment, null);
        }
        if (current === entry.voice) return;
      }
    } finally { queues.delete(id); }
  })();
  return entry.work;
}
