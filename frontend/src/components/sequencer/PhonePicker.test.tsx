// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Profile } from "../../api/singer";
import { phoneExamples } from "../../lib/singerPhones";
import { SingerPronunciation } from "./SingerPronunciation";
import { vocalCopy } from "./vocalCopy";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("matches the lyric alphabet and limits the menu to the voice inventory", () => {
  const en = phoneExamples("arpabet-1", { ih: 1, s: 2, t: 3, other: 4 });
  expect(en.map((e) => e.token)).toEqual(["ih", "other", "s", "t"]);
  expect(en[0]).toMatchObject({ word: "sit", highlight: ["s", "i", "t"], sounds: "s ih t" });
  expect(en[1]).toMatchObject({ group: "otherPhones", sounds: undefined });
  expect(phoneExamples("marzipan-1").find((e) => e.token === "ih")).toMatchObject({
    word: "Lied",
    highlight: ["L", "ie", "d"],
  });
  for (const alphabet of ["arpabet-1", "marzipan-1"]) {
    const list = phoneExamples(alphabet);
    for (const { highlight, sounds, token } of list) {
      expect(highlight?.[1]).toBeTruthy();
      expect(sounds?.split(/[ /]/)).toContain(token);
      expect(sounds?.split(/[ /]/).every((p) => list.some((e) => e.token === p))).toBe(true);
    }
  }
});

const voice: Profile = {
  bankId: "test",
  digest: "voice",
  version: "1",
  adapterRevision: "1",
  credit: "test",
  languages: { en: "arpabet-1" },
  controls: [],
  lexicon: "lexicon",
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
function editor(profile?: Profile) {
  const save = vi.fn();
  const overrides = [{ alphabet: "arpabet-1", phones: ["d", "aw", "n"], weights: [1, 2, 3], onsetMs: -20 }];
  const part = { id: "s", text: "down", noteIds: ["held"], startPosition: 5000, overrides };
  const word = { id: "w", text: part.text, syllables: [part] };
  render(
    <SingerPronunciation
      part={part}
      word={word}
      copy={vocalCopy("english")}
      language="en"
      alphabet="arpabet-1"
      patch="singer"
      voice={profile}
      save={save}
    />,
  );
  fireEvent.click(screen.getByText(/^Pronunciation · down/));
  click("Choose sound · 2 · aw · now");
  return save;
}

it("relinks a spelling correction only when its dictionary syllables fit the held notes exactly", async () => {
  const save = vi.fn();
  const part = { id: "s", text: "Goin", noteIds: ["first", "second"], startPosition: 750 };
  const word = { id: "word", text: part.text, syllables: [part], breakBefore: true };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    syllables: [{ word: 0, phones: ["g", "ow"] }, { word: 0, phones: ["ih", "ng"] }],
  })));
  render(<SingerPronunciation word={word} part={part} voice={voice} save={save}
    copy={vocalCopy("english")} language="en" alphabet="arpabet-1" />);
  fireEvent.change(screen.getByRole("textbox", { name: "Spelling" }), { target: { value: "Going" } });
  click("Apply");
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const next = save.mock.calls[0][0];
  expect(next).toMatchObject({ id: "word", text: "Going", breakBefore: true, syllables: [
    { id: "s", text: "Go", noteIds: ["first"], startPosition: 750 },
    { text: "ing", noteIds: ["second"] },
  ] });
  expect(next.syllables[1].startPosition).toBeUndefined();
  expect(part.noteIds).toEqual(["first", "second"]);
});

it("searches by word, edits the right sound, and keeps the weights, onset and note position", () => {
  const save = editor();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "SEE" } });
  expect(screen.queryByRole("button", { name: "aw · now" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Hear example/ })).toBeNull();
  click("iy · see");
  expect(screen.getByDisplayValue("d iy n")).toBeTruthy();
  click("Add sound");
  click("z · zoo");
  expect(screen.getByDisplayValue("1 2 3 1")).toBeTruthy();
  click("Choose sound · 3 · n · no");
  click("Remove sound");
  expect(save).not.toHaveBeenCalled();
  click("Apply · Phones");
  expect(save.mock.calls[0][0].syllables[0]).toMatchObject({
    startPosition: 5000,
    noteIds: ["held"],
    overrides: [{ phones: ["d", "iy", "z"], weights: [1, 2, 1], onsetMs: -20 }],
  });
});

it("auditions only the pinned example and stops it when the picker closes", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ phrases: [{ selection: { inputKey: "key", digest: "take" } }] }));
  vi.stubGlobal("fetch", fetch);
  const pause = vi.fn(),
    play = vi.fn();
  vi.stubGlobal(
    "Audio",
    class {
      src = "";
      pause = pause;
      play() {
        play(this.src);
      }
    },
  );
  const save = editor(voice);
  click("Hear example · iy · see");
  await waitFor(() => expect(play).toHaveBeenCalledWith("/api/singer/takes/key/take"));
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe("/api/singer/prepare");
  const request = JSON.parse(options.body);
  expect(request.singer.voices).toMatchObject([{ digest: "voice" }]);
  expect(request.track.pads[0].vocals.words).toMatchObject([
    { text: "see", syllables: [{ overrides: [{ phones: ["s", "iy"] }] }] },
  ]);
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  expect(pause).toHaveBeenCalled();
  expect(options.signal.aborted).toBe(true);
  expect(screen.getByDisplayValue("d aw n")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});
