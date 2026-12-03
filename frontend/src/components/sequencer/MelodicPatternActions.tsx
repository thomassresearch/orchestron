import { useState } from "react";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "./ArrangerContextMenu";
import { clipButton } from "../clipArranger/buttonStyles";
import type { SequencerUiCopy } from "./sequencerUiCopy";

type Props = {
  ui: Pick<SequencerUiCopy, "patternActions" | "clearSteps">;
  generatorLabel: string;
  onGenerate: () => void;
  onClear: () => void;
};

export function MelodicPatternActions({ ui, generatorLabel, onGenerate, onClear }: Props) {
  const [menu, setMenu] = useState<ArrangerMenuTarget | null>(null);
  const run = (action: () => void) => {
    menu?.anchor.focus({ preventScroll: true });
    setMenu(null);
    action();
  };
  const item = "block w-full rounded px-3 py-2 text-left hover:bg-slate-800 focus-visible:bg-slate-800";
  return <>
    <button type="button" className={clipButton} aria-haspopup="menu" aria-expanded={!!menu}
      onClick={event => {
        const anchor = event.currentTarget;
        const bounds = anchor.getBoundingClientRect();
        setMenu(menu ? null : { anchor, x: bounds.right, y: bounds.bottom + 4, align: "end" });
      }}>
      {ui.patternActions} <span aria-hidden="true">{menu ? "▴" : "▾"}</span>
    </button>
    {menu && <ArrangerContextMenu target={menu} title={ui.patternActions} dismissOnFocusLeave
      onClose={outside => {
        if (!(outside instanceof Node && menu.anchor.contains(outside))) setMenu(null);
      }}>
      <button type="button" role="menuitem" className={item} onClick={() => run(onGenerate)}>{generatorLabel}</button>
      <hr className="my-1 border-slate-700" />
      <button type="button" role="menuitem" className={item + " text-rose-300"} onClick={() => run(onClear)}>{ui.clearSteps}</button>
    </ArrangerContextMenu>}
  </>;
}
