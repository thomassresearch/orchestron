// Run against tests/performance/clip-arranger.html?workspace=1.
async page => {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.reload();
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(() => {
    const { store, report } = window.__clipTest;
    const model = structuredClone(report.model), beat = 20160;
    model.end = 32 * beat;
    for (const [row, lane] of model.lanes.entries()) {
      lane.cycleTicks = null;
      lane.clips = ["Intro", "Verse", "Chorus"].map((name, column) => ({
        ...lane.clips[0], id: `clip-${row}-${column}`, name, nameIsExplicit: true,
        start: ([3, 13, row === 2 ? 23 : 26][column] + row % 2) * beat, length: 5 * beat,
        children: [{ id: `phrase-${row}-${column}`, definitionId: lane.definitions.find(d => d.kind === "pattern").id }]
      }));
    }
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model } }));
  });
  const clip = (row, col) => page.locator(`[data-arranger-clip="clip-${row}-${col}"]`);
  const count = () => page.locator('[data-selected-window=true]').count();
  const first = await clip(0, 0).boundingBox(), last = await clip(2, 1).boundingBox();
  const beat = first.width / 5;
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
  };
  // Sweep left and up from a gap. The box only partially covers the outer clips.
  const x = last.x + last.width + beat / 2, y = last.y + last.height / 2;
  const rectangle = () => drag(x, y, first.x + beat - x, first.y + 8 - y);
  const instrument = page.locator("[data-instrument-row]").first();
  const row = await instrument.boundingBox();
  const startX = first.x - beat / 2, startY = row.y + row.height / 2;
  await drag(startX, startY, x - startX, y - startY);
  check(await count() === 6, "A rectangle starting on the instrument header must reach all six clips");
  await page.getByRole("region", { name: "Multitrack arranger" }).screenshot({ path: "screenshots/arranger-rectangle-selection.png" });
  await page.mouse.up();
  check(await count() === 6, "Mouse release cleared the rectangle selection");
  await clip(0, 0).locator("[data-clip-header]").click({ button: "right" });
  const group = page.getByRole("menuitem", { name: "Group clips", exact: true });
  check(await group.isEnabled(), "The header-origin selection must support Group clips");
  await group.press("Escape");
  const name = await instrument.locator("strong").boundingBox();
  await drag(name.x + 3, name.y + 3, first.x + beat - name.x - 3, first.y + 10 - name.y - 3);
  await page.mouse.up();
  check(await count() === 1, "The instrument name must also be a selection origin");
  const viewport = await page.locator("[data-arranger-viewport]").boundingBox();
  const below = viewport.y + viewport.height - 8;
  const bottomClip = await clip(3, 0).boundingBox();
  check(below > bottomClip.y + bottomClip.height, "The fixture needs blank space below the last track");
  await drag(first.x + 2 * beat, below, beat / 2, first.y + 8 - below);
  await page.mouse.up();
  check(await count() === 4, "Dragging up from below the tracks must select clips on all four tracks");
  const pane = page.locator("[data-arranger-viewport]");
  await pane.evaluate((el, offset) => { el.scrollLeft = offset; }, 9 * beat);
  const verse = await clip(2, 1).boundingBox();
  await drag(name.x + 3, name.y + 3, verse.x + 2 * beat - name.x - 3, verse.y + 8 - name.y - 3);
  await page.mouse.up();
  check(await count() === 3 && await clip(0, 1).getAttribute("data-selected-window") === "true",
    "Starting in a pinned header must skip clips scrolled behind the track names");
  await pane.evaluate(el => { el.scrollLeft = 0; el.style.maxHeight = "210px"; });
  const shortPane = await pane.boundingBox();
  const edge = shortPane.y + shortPane.height + 4;
  await drag(startX, startY, first.x + 2 * beat - startX, edge - startY);
  await page.waitForFunction(() => document.querySelector('[data-arranger-clip="clip-3-0"]')?.dataset.selectedWindow === "true");
  await page.getByRole("region", { name: "Multitrack arranger" }).screenshot({ path: "screenshots/arranger-rectangle-scroll.png" });
  await page.mouse.up();
  check(await count() === 4, "Holding below the viewport must extend the selection through the last lane");
  const stopped = await pane.evaluate(el => el.scrollTop);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  check(await pane.evaluate(el => el.scrollTop) === stopped, "Release must stop edge scrolling");
  await pane.evaluate(el => { el.style.maxHeight = ""; el.scrollTop = 0; });
  await rectangle();
  await page.mouse.up();
  check(await count() === 6, "A drag from a lane gap must still work");
  const bounds = () => Promise.all([clip(0, 0), clip(2, 1), clip(0, 2)].map(c => c.boundingBox()));
  const [original, peer, neighbor] = await bounds();
  const header = await clip(0, 0).locator("[data-clip-header]").boundingBox();
  const toolbar = page.getByRole("group", { name: "Arrangement changes" });
  const timeline = page.getByRole("region", { name: "Multitrack arranger" });
  const total = () => timeline.locator("[data-arranger-clip]").count();
  const initialCount = await total();
  await page.keyboard.down("Alt");
  await drag(header.x + header.width / 2, header.y + header.height / 2, beat * 5, 0);
  check(await timeline.locator('.arranger-clip-drop[data-blocked=false]').count() === 6, "Expected six copy previews");
  await timeline.screenshot({ path: "screenshots/arranger-selection-copy.png" });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  check(await total() === initialCount + 6 && await count() === 6, "Expected six selected copies");
  check((await clip(2, 1).boundingBox()).x === peer.x, "The original moved during copy");
  await toolbar.getByRole("button", { name: "Undo" }).click();
  check(await total() === initialCount, "One Undo must remove all six copies");
  const line = await timeline.locator("[data-arranger-playhead]").first().boundingBox();
  await page.mouse.move(line.x + 2, line.y + 10);
  check((await timeline.locator("[data-arranger-playhead]").first().boundingBox()).width === 3, "Playhead did not highlight");
  await page.mouse.click(line.x + 2, line.y + 10, { button: "right" });
  const insert = page.getByRole("dialog", { name: "Playhead actions" });
  await insert.getByRole("spinbutton").fill("2");
  await timeline.screenshot({ path: "screenshots/arranger-playhead-insert.png" });
  await insert.getByRole("button", { name: "Insert time" }).click();
  check(Math.abs((await clip(2, 1).boundingBox()).x - peer.x - 2*beat) < 1, "Insert time did not shift other tracks");
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await page.mouse.click(line.x + 2, line.y + 10, { button: "right" });
  await insert.getByRole("checkbox").uncheck();
  await insert.getByRole("spinbutton").fill("1");
  await insert.getByRole("button", { name: "Insert time" }).click();
  check(Math.abs((await clip(0, 0).boundingBox()).x - original.x - beat) < 1 &&
    (await clip(2, 1).boundingBox()).x === peer.x, "Track-only insertion affected the wrong lanes");
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await rectangle();
  await page.mouse.up();
  await drag(header.x + header.width / 2, header.y + header.height / 2, beat, 0);
  await page.mouse.up();
  const [moved, movedPeer, unmoved] = await bounds();
  check(Math.abs(moved.x - original.x - beat) < 1 && Math.abs(movedPeer.x - peer.x - beat) < 1 && unmoved.x === neighbor.x,
    "Group move must preserve spacing and leave the next section in place");
  check(await count() === 6, "Group move dropped the selection");
  await drag(movedPeer.x + movedPeer.width - 3, movedPeer.y + 12, beat, 0);
  await page.mouse.up();
  const [grown, grownPeer] = await bounds();
  check(Math.abs(grown.width - original.width - beat) < 1 && Math.abs(grownPeer.width - peer.width - beat) < 1,
    "Dragging the edge of a secondary clip must resize the selection");
  // A collision on just one track rejects the gesture everywhere.
  await drag(grown.x + grown.width - 3, grown.y + 12, 4 * beat, 0);
  await page.mouse.up();
  const [blocked, blockedPeer] = await bounds();
  check(blocked.width === grown.width && blockedPeer.width === grownPeer.width && await count() === 6,
    "A rejected resize must keep the previous layout and selection");
  await page.keyboard.press("Delete");
  await page.getByRole("dialog").getByRole("button", { name: "Delete selected clips", exact: true }).click();
  check(await clip(0, 0).count() === 0 && await clip(2, 1).count() === 0 && await clip(0, 2).count() === 1,
    "Delete must remove all selected clips and preserve the neighbor");
  const edits = page.getByRole("group", { name: "Arrangement changes" });
  const undo = edits.getByRole("button", { name: "Undo" });
  await undo.click();
  check((await clip(0, 0).boundingBox()).width === grown.width && (await clip(2, 1).boundingBox()).width === grownPeer.width,
    "One Undo must restore every deleted clip");
  await undo.click();
  check((await clip(2, 1).boundingBox()).width === peer.width, "One Undo must restore every resized edge");
  await undo.click();
  check((await clip(2, 1).boundingBox()).x === peer.x, "One Undo must restore the group move");
  await rectangle();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  check(await count() < 2, "Escape must discard an unfinished rectangle");
  await rectangle();
  await page.mouse.up();
  await clip(2, 1).locator("[data-clip-header]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete selected clips" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete selected clips", exact: true }).click();
  check(await clip(0, 0).count() === 0 && await clip(2, 1).count() === 0, "Context delete lost the selection");
  await edits.getByRole("button", { name: "Save", exact: true }).click();
  const counts = () => page.evaluate(() => window.__clipTest.store.getState().sequencer.clipArrangement.lanes.map(l => l.clips.length));
  check((await counts()).slice(0, 3).join() === "1,1,1", "Save must commit the selection as a batch");
  await undo.click();
  check((await counts()).every(n => n === 3), "Committed Undo must restore all three tracks");
  await page.mouse.dblclick(first.x + beat * 6, first.y + 8);
  check(await total() === initialCount + 1, "A double-click on an empty lane must still create a clip");
}
