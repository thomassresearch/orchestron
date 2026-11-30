import { createRoot } from "react-dom/client";
import { WorkspaceDialog } from "../components/sequencer/WorkspaceDialog";
import { clipButton, clipButtonClass } from "../components/clipArranger/buttonStyles";
import { useAppStore } from "../store/useAppStore";
import { APP_COPY } from "./appUiCopy";

let open = false;

export function confirmDelete(action: string, target: string | number | undefined, apply: () => void, message?: string) {
  if (open) return;
  open = true;
  const language = useAppStore.getState().guiLanguage;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const close = () => {
    root.unmount();
    host.remove();
    open = false;
  };
  root.render(
    <WorkspaceDialog title={message ? action : `${action}${target === undefined ? "" : " · " + target}?`} onClose={close}>
      {message && <p className="break-words text-slate-300">{message}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-3 border-t border-slate-700 pt-3">
        <button type="button" autoFocus className={clipButton} onClick={close}>{APP_COPY[language].cancel}</button>
        <button type="button" className={clipButtonClass("remove")} onClick={() => { close(); apply(); }}>{action}</button>
      </div>
    </WorkspaceDialog>
  );
}
