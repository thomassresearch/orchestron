import { expect, it } from "vitest";
import cases from "../../../backend/tests/fixtures/sequencers/authored_formats.json";
import type { ClipHistory } from "../lib/clipArranger/model";
import { defaultSequencerState } from "./appStoreModel";
import { authoredFormatVersions, checkAuthoredVersion } from "./authoredFormats";

it.each(cases)("preserves the highest format required by $name", ({ history, performance, recovery }) => {
  const sequencer = { ...defaultSequencerState(), clipArrangement: undefined, clipHistory: history as unknown as ClipHistory };
  expect(authoredFormatVersions(sequencer, [])).toEqual({ performance, recovery });
  if (performance >= 31) {
    expect(() => checkAuthoredVersion("performance", performance - 1, sequencer)).toThrow(`version ${performance}`);
    expect(() => checkAuthoredVersion("recovery", recovery - 1, sequencer)).toThrow(`version ${recovery}`);
  }
});

it("reads the changes of each history entry once per calculation", () => {
  let reads = 0;
  const entries = Array.from({ length: 100 }, () => ({ label: "Edit", get changes() { reads++; return []; } }));
  const clipHistory: ClipHistory = { version: 2, entries, cursor: 75, basis: null };
  authoredFormatVersions({ ...defaultSequencerState(), clipHistory }, []);
  expect(reads).toBe(entries.length);
});
