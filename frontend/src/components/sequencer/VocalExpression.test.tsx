// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { links } from "../../lib/singerLyrics";
import { readVocals } from "../../lib/singer";
import { defaultScoreTrack } from "../../lib/scoreSequencer";
import { defaultSequencerState } from "../../store/appStoreModel";
import { singerRepairFixture } from "../../../tests/singerRepairFixture";
import { VocalExpression } from "./VocalExpression";
import { vocalCopy } from "./vocalCopy";

afterEach(cleanup);

it("offers an explicit reduction for a full curve without changing the other controls", () => {
  const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
  const vocals = prior.vocals!;
  const row = vocals.expression![0];
  row.dynamicsDb = Array.from({ length: 64 }, (_, i) => [i * 100, -3]);
  row.pitchCents = [[10, 2]];
  const save = vi.fn();
  const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
  render(<VocalExpression header={null} trackId="lead" disabled={false}
    notes={prior.notes} vocals={vocals} noteId="middle" labels={links(vocals)} copy={vocalCopy("english")}
    left={0} width={900} pixels={64 / 20160} secondsPerTick={1 / 40320} selectNote={vi.fn()}
    roll={{ layer, top: 1300, height: 360, row: 24, editing: true, toggle: vi.fn() }}
    save={save}><div className="singer-strip" /></VocalExpression>);
  fireEvent.click(screen.getByRole("button", { name: "Dynamics (dB)" }));
  expect(layer.querySelectorAll("[data-point]")).toHaveLength(64);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Simplify.*64.*2/ }));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    noteId: "middle", dynamicsDb: [[0, -3], [6300, -3]], splines: ["dynamicsDb"], pitchCents: [[10, 2]],
  }, "dynamicsDb");
  expect(row.dynamicsDb).toHaveLength(64);
});

it("offers the active voice's controls and keeps unsupported expression on a voice change", () => {
  const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
  const vocals = prior.vocals!;
  vocals.expression!.push({ noteId: "first", tension: [[5000, 0.75]], breathiness: [[0, -0.5]] });
  const original = structuredClone(vocals);
  const save = vi.fn();
  const standard = ["pitchCents", "dynamicsDb", "vibrato"];
  const extended = [...standard, "tension", "breathiness"];
  const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
  const roll = { layer, top: 1300, height: 360, row: 24, editing: true, toggle: vi.fn() };
  function lane(controls: string[], left = 0, beatWidth = 64, top = roll.top) {
    return <VocalExpression header={null} trackId="lead" controls={controls} disabled={false}
      notes={prior.notes} vocals={vocals} noteId="first" labels={links(vocals)} copy={vocalCopy("english")}
      left={left} width={700} pixels={beatWidth / 20160} roll={{ ...roll, top }} secondsPerTick={1 / 40320}
      save={save} selectNote={vi.fn()}><div className="singer-strip" /></VocalExpression>;
  }
  const view = render(lane(extended));
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Tension"));
  expect(layer.querySelectorAll('[data-reference-note="breathiness"]')).toHaveLength(1);
  expect(layer.querySelectorAll('[data-reference-note="tension"]')).toHaveLength(0);
  expect(layer.querySelector("circle[data-point]")?.getAttribute("cx")).toBe("128");
  view.rerender(lane(standard));
  expect(screen.queryByRole("button", { name: "Tension" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Breathiness" })).toBeNull();
  expect(layer.querySelector('[data-reference-note="breathiness"], [data-reference-note="tension"]')).toBeNull();
  expect(button("Pitch (ct)").getAttribute("aria-pressed")).toBe("true");
  view.rerender(lane(extended, 50, 128));
  expect(button("Tension").getAttribute("aria-pressed")).toBe("true");
  expect(layer.querySelector("circle[data-point]")?.getAttribute("cx")).toBe("206");
  const pointY = () => Number(layer.querySelector("circle[data-point]")!.getAttribute("cy"));
  const tensionY = pointY();
  view.rerender(lane(extended, 50, 128, roll.top + 15));
  expect(pointY()).toBe(tensionY - 15);
  fireEvent.click(button("Breathiness"));
  const breathY = pointY();
  view.rerender(lane(extended, 50, 128));
  expect(pointY()).toBe(breathY + 15);
  expect(save).not.toHaveBeenCalled();
  expect(readVocals(vocals, prior.notes).vocals).toEqual(original);
  fireEvent.click(button("Reset to automatic"));
  expect(save).toHaveBeenCalledWith({ noteId: "first", tension: [[5000, 0.75]] }, "breathiness");
});

it("reports partial support, edits only the chosen part and restores inheritance", () => {
  const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
  const vocals = prior.vocals!;
  vocals.expression!.push({noteId:"first",tension:[[5000,0.6]]});
  const save = vi.fn(), saveVocals = vi.fn<(next: typeof vocals) => boolean>(() => true);
  const layout = {lineupId:"lead", parts:["A","B"].map((bank, ordinal) => ({
    partId:bank, ordinal, label:bank, color:undefined, slots:[{memberId:bank,bank,controls:ordinal ? ["tension"] : ["vibrato"]}],
  }))};
  function editor(v = vocals) {
    return <VocalExpression header={null} trackId="lead" disabled={false} layout={layout}
      notes={prior.notes} vocals={v} noteId="first" labels={links(v)} copy={vocalCopy("english")}
      left={0} width={900} pixels={64/20160} secondsPerTick={1/40320} selectNote={vi.fn()}
      roll={{layer:null, top:1300, height:360, row:24, editing:true, toggle:vi.fn()}}
      save={save} saveVocals={saveVocals}>{null}</VocalExpression>;
  }
  const view = render(editor());
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button",{name}));
  click(/Tension\s*1\/2/);
  const choose = (id: string) => fireEvent.change(screen.getByRole("combobox",{name:"Expression for"}),{target:{value:id}});
  choose("A");
  expect(screen.getByText(/Inactive/)).toBeTruthy();
  choose("B");
  click("Override");
  expect(saveVocals).toHaveBeenCalledWith(expect.objectContaining({expressionOverrides:expect.objectContaining({
    layers:[{target:{kind:"part",partId:"B"},notes:[{noteId:"first",controls:{
      tension:{mode:"override",points:[[5000,0.6]],interpolation:"linear"},
    }}]}],
  })}));
  click("Off");
  const off = saveVocals.mock.lastCall!;
  view.rerender(editor(off[0]));
  click("Inherited");
  expect(saveVocals).toHaveBeenLastCalledWith(vocals);
  expect(save).not.toHaveBeenCalled();
});
