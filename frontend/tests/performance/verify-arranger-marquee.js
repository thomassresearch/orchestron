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
  await rectangle();
  check(await count() === 6, "Rectangle preview must include exactly six windows across three tracks");
  await page.getByRole("region", { name: "Multitrack arranger" }).screenshot({ path: "screenshots/arranger-rectangle-selection.png" });
  await page.mouse.up();
  check(await count() === 6, "Mouse release cleared the rectangle selection");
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
}
