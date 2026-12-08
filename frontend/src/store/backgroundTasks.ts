import { create } from "zustand";
import type { GuiLanguage } from "../types";

export type TaskStatus = "queued" | "running" | "attention" | "cancelling" | "cancelled" | "completed" | "failed";
export type TaskSnapshot = {
  status: TaskStatus;
  phase: (language: GuiLanguage) => string;
  progress?: number;
  elapsed?: number;
  remaining?: number;
  speed?: number;
  position?: number;
  duration?: number;
  warnings?: string[];
  error?: string;
  expiresIn?: number;
  actions?: { label: (language: GuiLanguage) => string; run: () => Promise<unknown> }[];
};
export type TaskProvider = {
  id: string;
  type: string;
  title: string;
  subject: string;
  description: string;
  read: () => Promise<TaskSnapshot | null>;
  cancel?: () => Promise<unknown>;
  download?: () => Promise<unknown>;
  forget?: () => void;
};
export type BackgroundTask = TaskSnapshot & {
  provider: TaskProvider;
  offline?: boolean;
  actionError?: string;
  recent?: boolean;
};
export const finished = (task: TaskSnapshot) => ["completed", "failed", "cancelled"].includes(task.status);
type State = { tasks: BackgroundTask[]; selected: string | null; limit: number };
export const useTasks = create<State>(() => ({ tasks: [], selected: null, limit: 5 }));
export const selectTask = (selected: string | null) => useTasks.setState({ selected });
const timers = new Map<string, () => void>();
export function dismissTask(id: string) {
  const { tasks, selected } = useTasks.getState();
  const task = tasks.find((t) => t.provider.id === id);
  if (!task || !finished(task)) return;
  timers.get(id)?.();
  timers.delete(id);
  task.provider.forget?.();
  useTasks.setState({ tasks: tasks.filter((t) => t !== task), selected: selected === id ? null : selected });
}
function patch(id: string, changes: Partial<BackgroundTask>) {
  useTasks.setState(({ tasks }) => ({
    tasks: tasks.map((t) => (t.provider.id === id ? { ...t, ...changes } : t))
  }));
}
export async function taskAction(task: BackgroundTask, run: () => Promise<unknown>) {
  const id = task.provider.id;
  patch(id, { actionError: undefined });
  try {
    await run();
  } catch (e) {
    patch(id, { actionError: e instanceof Error ? e.message : String(e) });
  }
}

// One serial poll loop per task, independent of presentation, navigation and rotation.
export function registerTask(provider: TaskProvider, initial: TaskSnapshot, automatic = false) {
  const { id } = provider;
  if (timers.has(id)) return;
  useTasks.setState(({ tasks }) => ({ tasks: [...tasks, { provider, ...initial }] }));
  let stopped = false,
    pending = false,
    terminal = false;
  let timer: number, expiry: number;
  const schedule = () => {
    clearTimeout(timer);
    if (stopped || pending || terminal) return;
    timer = window.setTimeout(poll, document.hidden ? 10000 : useTasks.getState().selected === id ? 500 : 1000);
  };
  const unsubscribe = useTasks.subscribe((now, before) => {
    if (now.selected !== before.selected && (now.selected === id || before.selected === id)) schedule();
  });
  document.addEventListener("visibilitychange", schedule);
  const detach = () => {
    unsubscribe();
    document.removeEventListener("visibilitychange", schedule);
    clearTimeout(timer);
  };
  timers.set(id, () => {
    stopped = true;
    detach();
    clearTimeout(expiry);
  });
  async function poll() {
    pending = true;
    try {
      const snapshot = await provider.read();
      if (stopped) return;
      if (!snapshot) {
        patch(id, { status: "cancelled" });
        dismissTask(id);
        return;
      }
      terminal = finished(snapshot);
      const task = { provider, ...snapshot, recent: terminal && automatic };
      useTasks.setState(({ tasks }) => ({
        tasks: tasks.map((t) => (t.provider.id === id ? { ...task, actionError: t.actionError } : t))
      }));
      if (terminal) {
        detach();
        if (snapshot.status === "completed" && automatic && provider.download)
          void taskAction(task, provider.download);
        if (snapshot.status !== "failed") {
          timer = window.setTimeout(
            () => (snapshot.status === "cancelled" ? dismissTask(id) : patch(id, { recent: false })),
            5000
          );
        }
        if (snapshot.expiresIn != null && snapshot.status === "completed")
          expiry = window.setTimeout(() => dismissTask(id), snapshot.expiresIn * 1000);
      }
    } catch {
      if (!stopped) patch(id, { offline: true });
    } finally {
      pending = false;
      if (!terminal) schedule();
    }
  }
  void poll();
}
