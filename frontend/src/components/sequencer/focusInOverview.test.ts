// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { focusInOverview } from "./focusInOverview";

it("reveals a selected row in its own overview without moving the document or editor", () => {
  const pane = document.createElement("div"), button = document.createElement("button");
  pane.className = "ws-overview";
  pane.append(button);
  const focus = vi.spyOn(button, "focus");
  Object.defineProperties(pane, { clientHeight: { value: 100 }, clientWidth: { value: 200 } });
  pane.getBoundingClientRect = () => new DOMRect(20, 40, 200, 100);
  pane.scrollLeft = pane.scrollTop = 100;
  for (const [x, y, left, top] of [[22, 33, 98, 89], [40, 90, 98, 89], [210, 130, 112, 103]]) {
    button.getBoundingClientRect = () => new DOMRect(x, y, 20, 20);
    focusInOverview(button);
    expect([pane.scrollLeft, pane.scrollTop]).toEqual([left, top]);
  }
  button.remove();
  focusInOverview(button);
  expect(focus).toHaveBeenCalledTimes(4);
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
});
