// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QUARTER_TICKS as Q } from "../../lib/clipArranger/model";
import { ClipCutSelector } from "./ClipCutSelector";

afterEach(cleanup);

it("snaps the pointer preview inside the clip and discards it on Escape", () => {
  const cut = vi.fn(), cancel = vi.fn();
  render(<ClipCutSelector start={Q} end={3 * Q} initial={Q} unit={100 / Q} language="english" onCut={cut} onCancel={cancel} />);
  const grip = screen.getByRole("slider");
  const surface = grip.parentElement!;
  const capture = vi.fn();
  surface.setPointerCapture = capture;
  surface.hasPointerCapture = id => id === 4;
  const position = () => Number(grip.getAttribute("aria-valuenow"));
  expect(document.activeElement).toBe(grip);
  expect(position()).toEqual(1.25);
  fireEvent.pointerDown(surface, { button: 2, pointerId: 5, clientX: 50 });
  expect(capture).not.toHaveBeenCalled();
  fireEvent.pointerDown(surface, { button: 0, pointerId: 4, clientX: 56 });
  expect(capture).toHaveBeenCalledWith(4);
  expect(position()).toEqual(1.5);
  fireEvent.pointerMove(surface, { pointerId: 5, clientX: 140 });
  expect(position()).toEqual(1.5);
  fireEvent.pointerMove(surface, { pointerId: 4, clientX: 245 });
  expect(position()).toEqual(2.75);
  fireEvent.keyDown(grip, { key: "Escape" });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(cut).not.toHaveBeenCalled();
});

it.each([[0, 2 * Q, Q / 4], [Q + 1, Q + 6, 1]])("supports exact keyboard cuts in [%i, %i]", (start, end, step) => {
  const cut = vi.fn();
  render(<ClipCutSelector start={start} end={end} initial={end} unit={1} language="english" onCut={cut} onCancel={vi.fn()} />);
  const grip = screen.getByRole("slider");
  const key = (key: string) => fireEvent.keyDown(grip, { key });
  const position = () => Math.round(Number(grip.getAttribute("aria-valuenow")) * Q);
  key("Home");
  expect(position()).toBe(start + step);
  key("ArrowRight");
  expect(position()).toBe(start + 2 * step);
  key("End");
  expect(position()).toBe(end - step);
  key("ArrowLeft");
  expect(cut).not.toHaveBeenCalled();
  key("Enter");
  expect(cut).toHaveBeenCalledExactlyOnceWith(end - 2 * step);
});
