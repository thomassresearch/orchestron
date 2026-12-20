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

it("offers the active voice's controls and keeps unsupported expression on a voice change", () => {
  const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
  const vocals = prior.vocals!;
  vocals.expression!.push({ noteId: "first", tension: [[5000, 0.75]], breathiness: [[0, -0.5]] });
  const original = structuredClone(vocals);
  const save = vi.fn();
  const standard = ["pitchCents", "dynamicsDb", "vibrato"];
  const extended = [...standard, "tension", "breathiness"];
  function lane(controls: string[], left = 0, beatWidth = 64) {
    return <VocalExpression header={null} trackId="lead" controls={controls} disabled={false}
      notes={prior.notes} vocals={vocals} noteId="first" labels={links(vocals)} copy={vocalCopy("english")}
      left={left} width={700} pixels={beatWidth / 20160} beatWidth={beatWidth} secondsPerTick={1 / 40320}
      save={save}><div className="singer-strip" /></VocalExpression>;
  }
  const view = render(lane(extended));
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Tension"));
  expect(document.querySelector("circle[data-point]")?.getAttribute("cx")).toBe("128");
  view.rerender(lane(standard));
  expect(screen.queryByRole("button", { name: "Tension" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Breathiness" })).toBeNull();
  expect(button("Pitch (ct)").getAttribute("aria-pressed")).toBe("true");
  view.rerender(lane(extended, 50, 128));
  expect(button("Tension").getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector("circle[data-point]")?.getAttribute("cx")).toBe("206");
  expect(save).not.toHaveBeenCalled();
  expect(readVocals(vocals, prior.notes).vocals).toEqual(original);
  fireEvent.click(button("Breathiness"));
  fireEvent.click(button("Reset to automatic"));
  expect(save).toHaveBeenCalledWith({ noteId: "first", tension: [[5000, 0.75]] }, "breathiness");
});
