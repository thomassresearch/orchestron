// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useScoreKeyboardPreview } from "../../hooks/useScoreKeyboardPreview";
import { useScratchpad } from "../../lib/keyboardScratchpad";
import { useAppStore } from "../../store/useAppStore";
import { defaultPianoRoll } from "../../store/appStoreModel";
import { KeyboardScratchpad } from "./KeyboardScratchpad";
import { ScoreTransportContext } from "./ScoreTransportContext";

const sendManualMidi = vi.fn();
const client = { current: { prime: vi.fn(), sendManualMidi } };
const roll = { ...defaultPianoRoll(1, 6), enabled: false, autoChordEnabled: true };
const badge = { id: "one", rootLabel: "C4", notes: [60, 64, 69], velocity: 82 };
const button = () => screen.getByRole("button", { name: /Hold to audition/ });
function Harness() {
  const previewNote = useScoreKeyboardPreview(client, vi.fn());
  return <ScoreTransportContext.Provider value={{ previewNote, play: vi.fn(), queue: vi.fn() }}>
    <KeyboardScratchpad language="english" />
  </ScoreTransportContext.Provider>;
}
beforeEach(() => {
  vi.useFakeTimers();
  sendManualMidi.mockReset().mockResolvedValue(undefined);
  client.current.prime.mockReset().mockResolvedValue(undefined);
  const initial = useAppStore.getInitialState();
  useAppStore.setState({ ...initial, activeSessionId: "session", activeSessionState: "running",
    sequencer: { ...initial.sequencer, pianoRolls: [roll] } }, true);
  useScratchpad.setState({ open: true, entries: [badge], dragging: null });
});
afterEach(async () => {
  await act(async () => cleanup());
  vi.useRealTimers();
});

it("holds the actual voicing and velocity on the keyboard channel without editing or starting transport", async () => {
  render(<Harness />);
  const before = useAppStore.getState();
  fireEvent.pointerDown(button(), { pointerId: 1, button: 0 });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(button().getAttribute("aria-pressed")).toBe("true");
  expect(sendManualMidi.mock.calls.map(c => c[1])).toEqual(badge.notes.map(note =>
    expect.objectContaining({ type: "note_on", channel: 6, source_id: "scratchpad:" + roll.id, note, velocity: 82 })));
  await act(async () => { fireEvent.pointerUp(window, { pointerId: 1 }); });
  expect(sendManualMidi.mock.calls.slice(3).map(c => c[1])).toEqual(badge.notes.map(note =>
    expect.objectContaining({ type: "note_off", channel: 6, note })));
  expect(button().getAttribute("aria-pressed")).toBe("false");
  expect(useAppStore.getState().sequencer).toBe(before.sequencer);
  expect(useAppStore.getState().sequencerRuntime).toBe(before.sequencerRuntime);
});
it.each(["blur", "collapse", "channel", "cancel", "unmount"])("releases every pitch on %s", async reason => {
  const { unmount } = render(<Harness />);
  await act(async () => {
    if (reason === "cancel") {
      fireEvent.pointerDown(button(), { pointerId: 2, button: 0 });
      await vi.advanceTimersByTimeAsync(200);
    } else {
      fireEvent.keyDown(button(), { key: " " });
      fireEvent.keyDown(button(), { key: " ", repeat: true });
    }
  });
  expect(sendManualMidi).toHaveBeenCalledTimes(3);
  await act(async () => {
    if (reason === "blur") fireEvent.blur(window);
    if (reason === "collapse") useScratchpad.setState({ open: false });
    if (reason === "channel") useAppStore.setState(s => ({ sequencer: { ...s.sequencer, pianoRolls: [{ ...roll, midiChannel: 10 }] } }));
    if (reason === "cancel") fireEvent.pointerCancel(window, { pointerId: 2 });
    if (reason === "unmount") unmount();
  });
  expect(sendManualMidi.mock.calls.slice(3).map(c => [c[1].type, c[1].channel, c[1].note]).sort((a, b) => a[2] - b[2]))
    .toEqual(badge.notes.map(n => ["note_off", 6, n]));
});
it("cancels the pending audition when a badge is dragged or quickly released", async () => {
  render(<Harness />);
  fireEvent.pointerDown(button(), { pointerId: 1, button: 0 });
  fireEvent.pointerUp(window, { pointerId: 1 });
  await act(async () => vi.advanceTimersByTimeAsync(300));
  fireEvent.pointerDown(button(), { pointerId: 2, button: 0 });
  fireEvent.dragStart(button(), { dataTransfer: { setData: vi.fn() } });
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(useScratchpad.getState().dragging).toEqual(badge);
  expect(client.current.prime).not.toHaveBeenCalled();
});
