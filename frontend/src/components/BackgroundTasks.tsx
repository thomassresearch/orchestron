import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Clock3, Download, LoaderCircle, XCircle } from "lucide-react";
import {
  dismissTask,
  finished,
  selectTask,
  taskAction,
  useTasks,
  type BackgroundTask
} from "../store/backgroundTasks";
import type { GuiLanguage } from "../types";
import { ModalFrame } from "./ModalFrame";
import { exportCopy } from "./exportCopy";
import "./backgroundTasks.css";

const clock = (n: number) => Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
const button = "rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40";
const primary = button + " border-cyan-500/60 bg-cyan-500/15 text-cyan-200";
type Item = { task: BackgroundTask; language: GuiLanguage };

function TaskActions({ task, language, detail, onDetails }: Item & { detail?: boolean; onDetails?: () => void }) {
  const { provider: p, status } = task;
  const t = exportCopy(language);
  return (
    <>
      {!detail && (
        <button
          className={button}
          onClick={() => {
            onDetails?.();
            selectTask(p.id);
          }}
        >
          {t.details}
        </button>
      )}
      {detail &&
        task.actions?.map((a) => (
          <button className={button} key={a.label(language)} onClick={() => void taskAction(task, a.run)}>
            {a.label(language)}
          </button>
        ))}
      {status === "completed" && p.download && (
        <button className={primary} onClick={() => void taskAction(task, p.download!)}>
          {t.download}
        </button>
      )}
      {detail && (
        <button className={button} onClick={() => selectTask(null)}>
          {finished(task) ? t.close : t.minimize}
        </button>
      )}
      {finished(task) ? (
        <button className={button} onClick={() => dismissTask(p.id)}>
          {t.clear}
        </button>
      ) : (
        p.cancel && (
          <button
            className={button}
            disabled={status === "cancelling"}
            onClick={() => void taskAction(task, p.cancel!)}
          >
            {t.cancel}
          </button>
        )
      )}
    </>
  );
}
function phase(task: BackgroundTask, language: GuiLanguage) {
  return task.offline ? exportCopy(language).reconnect : task.phase(language);
}
function timing(task: BackgroundTask, language: GuiLanguage) {
  const t = exportCopy(language);
  return [
    task.elapsed != null && t.elapsed + " " + clock(task.elapsed),
    task.remaining != null && t.remaining + " ≈ " + clock(task.remaining),
    task.speed && task.speed.toFixed(2) + "×"
  ]
    .filter(Boolean)
    .join(" · ");
}
function Problems({ task }: { task: BackgroundTask }) {
  return (
    <>
      {(task.error || task.actionError) && (
        <p role="alert" className="break-words text-rose-300">
          {task.actionError || task.error}
        </p>
      )}
      {task.warnings?.map((w, i) => (
        <p key={i}>{w}</p>
      ))}
    </>
  );
}
export function TaskDetails({ language }: { language: GuiLanguage }) {
  const task = useTasks((s) => s.tasks.find((t) => t.provider.id === s.selected));
  if (!task) return null;
  const label = phase(task, language);
  return (
    <ModalFrame
      title={task.provider.subject}
      ariaLabel={label}
      subtitle={task.provider.description}
      onClose={() => selectTask(null)}
      closeOnEscape
      maxWidthClassName="max-w-lg"
      footerClassName="flex flex-wrap justify-end gap-2 border-t border-slate-700 px-4 py-3"
      footer={<TaskActions task={task} language={language} detail />}
    >
      <p role="status">{label}</p>
      {!finished(task) && task.status !== "attention" && (
        <progress className="mt-3 w-full accent-cyan-400" aria-label={label} value={task.progress} max={100} />
      )}
      {task.progress != null && (
        <div className="flex justify-between font-mono text-cyan-200">
          <span>
            {clock(task.position ?? 0)} / {clock(task.duration ?? 0)}
          </span>
          {Math.floor(task.progress)}%
        </div>
      )}
      <p className="mt-3 text-sm text-slate-400">{timing(task, language)}</p>
      <Problems task={task} />
    </ModalFrame>
  );
}
function Meter({ task }: { task: BackgroundTask }) {
  const value = finished(task) ? 100 : task.progress;
  return (
    <span className="bg-meter" aria-hidden="true">
      <span
        key={task.provider.id}
        className={value == null ? "indeterminate" : ""}
        style={{ width: value == null ? "35%" : value + "%" }}
      />
    </span>
  );
}
function TaskList({ language, anchor, close }: { language: GuiLanguage; anchor: HTMLElement; close: () => void }) {
  const tasks = useTasks((s) => s.tasks);
  const limit = useTasks((s) => s.limit);
  const t = exportCopy(language);
  const ref = useRef<HTMLDialogElement>(null);
  const active = tasks.filter((task) => !finished(task));
  const done = tasks.filter(finished);
  const [confirm, setConfirm] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      dialog.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - dialog.offsetWidth - 6)) + "px";
      dialog.style.top = Math.min(rect.bottom + 5, window.innerHeight * 0.35) + "px";
    };
    dialog.showModal();
    place();
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      dialog.close();
    };
  }, [anchor]);
  return createPortal(
    <dialog
      className="bg-task-list"
      aria-label={t.tasks}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <strong>
            {t.tasks} · {active.length}/{limit}
          </strong>
          <button onClick={close} aria-label={t.close}>
            ×
          </button>
        </header>
        {[active, done].map((group, i) => (
          <div key={i}>
            {!!i && !!group.length && <h3>{t.ready}</h3>}
            {group.map((task) => (
              <article key={task.provider.id} data-status={task.status}>
                <div className="flex justify-between gap-2">
                  <strong className="truncate">
                    {task.provider.title} · {task.provider.subject}
                  </strong>
                  {task.progress != null && <span>{Math.floor(task.progress)}%</span>}
                </div>
                <Meter task={task} />
                <div>
                  {phase(task, language)}
                  {task.remaining != null && " · " + t.remaining + " " + clock(task.remaining)}
                </div>
                <Problems task={task} />
                <div className="flex flex-wrap justify-end gap-2">
                  <TaskActions task={task} language={language} onDetails={close} />
                </div>
              </article>
            ))}
          </div>
        ))}
        <footer>
          {done.length > 0 && (
            <button onClick={() => done.forEach((task) => dismissTask(task.provider.id))}>{t.clearDone}</button>
          )}
          {active.length > 0 &&
            (confirm ? (
              <>
                <span>{t.confirmAll}</span>
                <button onClick={() => setConfirm(false)}>{t.close}</button>
                <button
                  onClick={() => {
                    setConfirm(false);
                    active.forEach((task) => {
                      if (task.provider.cancel) void taskAction(task, task.provider.cancel);
                    });
                  }}
                >
                  {t.cancelAll}
                </button>
              </>
            ) : (
              <button onClick={() => setConfirm(true)}>{t.cancelAll}</button>
            ))}
        </footer>
      </div>
    </dialog>,
    document.body
  );
}

// Measure the vacant second row without letting the indicator participate in flex wrapping.
function placeIndicator(el: HTMLElement) {
  const band = el.parentElement!;
  const project = band.querySelector("summary")!;
  const row = band.getBoundingClientRect(),
    p = project.getBoundingClientRect();
  const y = row.bottom - 26;
  let right = row.right - 8;
  for (const sibling of Array.from(band.children)) {
    if (sibling === el) continue;
    const box = sibling.getBoundingClientRect();
    if (box.bottom > y && box.top < y + 22) right = Math.min(right, box.left - 8);
  }
  const small = right - p.left < 130 || y < p.bottom;
  el.dataset.compact = String(small);
  el.style.left = p.left - row.left + "px";
  el.style.top = (small ? p.bottom - 3 : y) - row.top + "px";
  el.style.width = (small ? p.width : Math.min(330, right - p.left)) + "px";
}

export function TaskIndicator({ language, project = false }: { language: GuiLanguage; project?: boolean }) {
  const tasks = useTasks((s) => s.tasks);
  if (!tasks.length) return null;
  return <Indicator tasks={tasks} language={language} project={project} />;
}
function Indicator({
  tasks,
  language,
  project
}: {
  tasks: BackgroundTask[];
  language: GuiLanguage;
  project: boolean;
}) {
  const t = exportCopy(language);
  const ref = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [index, setIndex] = useState(0);
  const running = tasks.filter((task) => !finished(task));
  const active = running.length ? running : tasks.filter((task) => task.recent || task.status === "failed");
  const rotation = active.length ? active : [tasks[tasks.length - 1]];
  const attention = rotation.findIndex((task) => task.status === "attention");
  const key = rotation.map((task) => task.provider.id).join(",");
  useEffect(() => {
    setIndex(Math.max(0, attention));
  }, [attention, key]);
  useEffect(() => {
    if (hover || focus || anchor || rotation.length < 2) return;
    const interval = setInterval(() => setIndex((i) => (i + 1) % rotation.length), 1000);
    return () => clearInterval(interval);
  }, [hover, focus, anchor, rotation.length, key, attention]);
  useLayoutEffect(() => {
    if (!project) return;
    const el = ref.current!,
      band = el.parentElement!;
    const resize = () => placeIndicator(el);
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    for (const item of [band, ...Array.from(band.children), band.querySelector("summary")!])
      if (item !== el) observer.observe(item);
    return () => observer.disconnect();
  }, [project]);
  const i = index % rotation.length,
    task = rotation[i];
  const Icon =
    task.offline || task.status === "attention"
      ? AlertTriangle
      : task.status === "failed"
        ? XCircle
        : task.status === "completed"
          ? Check
          : task.status === "queued"
            ? Clock3
            : task.progress == null
              ? LoaderCircle
              : Download;
  const title = [
    task.provider.subject,
    task.provider.description,
    phase(task, language),
    task.progress != null && Math.floor(task.progress) + "%",
    timing(task, language)
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={"bg-indicator " + (project ? "bg-project" : "bg-global")}
        data-status={task.offline ? "attention" : task.status}
        title={title}
        aria-label={t.tasks + " · " + title}
        aria-haspopup="dialog"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={(event) => setFocus(event.currentTarget.matches(":focus-visible"))}
        onBlur={() => setFocus(false)}
        onClick={(event) => (tasks.length === 1 ? selectTask(task.provider.id) : setAnchor(event.currentTarget))}
      >
        <span className="bg-caption">
          <Icon size={12} />
          <span className="bg-subject">
            {active.length ? task.provider.title + " · " + task.provider.subject : t.ready}
            {active.length > 0 &&
              (task.status !== "running" || task.offline || task.progress == null) &&
              " · " + (task.status === "attention" ? t.attention : phase(task, language))}
          </span>
          {task.progress != null && <span>{Math.floor(task.progress)}%</span>}
          {attention >= 0 && i !== attention && <AlertTriangle size={12} className="text-amber-300" />}
          {rotation.length > 1 ? (
            <span>
              {i + 1}/{rotation.length}
            </span>
          ) : (
            tasks.length > 1 && <span>({tasks.length})</span>
          )}
        </span>
        <Meter task={task} />
        <span className="bg-count">{attention >= 0 ? "!" : running.length || tasks.length}</span>
      </button>
      {anchor && <TaskList language={language} anchor={anchor} close={() => setAnchor(null)} />}
    </>
  );
}
