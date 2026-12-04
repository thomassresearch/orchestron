// Run against tests/performance/clip-arranger.html?workspace=1 in an isolated browser.
async page => {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(() => {
    const { report, store } = window.__clipTest;
    const model = structuredClone(report.model), beat = 20160;
    model.end = 36 * beat;
    model.lanes.forEach((lane, row) => {
      lane.cycleTicks = null;
      const def = lane.definitions.find(d => d.kind === "pattern");
      lane.clips = [2, 8, 27].map((start, col) => ({
        id: `window-${row}-${col}`, name: ["Bass", "Drums", "Filter", "Arp"][row % 4] + (col ? " fill" : ""),
        start: (start + row % 2) * beat, length: 3 * beat, offset: 0, mode: "once",
        children: [{ id: `use-${row}-${col}`, definitionId: def.id }]
      }));
    });
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model } }));
  });
  const region = page.getByRole("region", { name: "Multitrack arranger" });
  const changes = page.getByRole("group", { name: "Arrangement changes" });
  const clip = (row, col) => region.locator(`[data-arranger-clip="window-${row}-${col}"]`);
  const first = await clip(0, 0).boundingBox(), last = await clip(2, 1).boundingBox();
  const beat = first.width / 3;
  async function drag(x, y, dx, dy) {
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up();
  }
  await drag(last.x + last.width + 4, last.y + 12, first.x - last.x - last.width - 2, first.y - last.y);
  await clip(0, 0).locator("[data-clip-header]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Group clips", exact: true }).click();
  const frames = region.locator("[data-clip-group]");
  const handle = frames.first().getByRole("button", { name: "Move clip group · Clip Group", exact: true });
  await handle.waitFor();
  // Create a second group through the same menu while every selected placement already has a membership.
  const groupedFirst = await clip(0, 0).boundingBox(), groupedLast = await clip(2, 1).boundingBox();
  await drag(groupedLast.x + groupedLast.width + 4, groupedLast.y + 12,
    groupedFirst.x - groupedLast.x - groupedLast.width - 2, groupedFirst.y - groupedLast.y);
  await clip(0, 0).locator("[data-clip-header]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Group clips", exact: true }).click();
  check(await frames.count() === 2, "Already-grouped windows must be available for a second group");
  await changes.getByRole("button", { name: "Undo", exact: true }).click();
  check(await frames.count() === 1, "Undo should remove only the second group");
  const original = await clip(0, 0).boundingBox(), peer = await clip(1, 0).boundingBox();
  async function dragButton(button, delta, dy = 0) {
    const b = await button.boundingBox();
    await drag(b.x + b.width / 2, b.y + b.height / 2, beat * delta, dy);
  }
  await dragButton(clip(0, 0).locator("[data-clip-header]"), 1, 12);
  check(Math.abs((await clip(0, 0).boundingBox()).x - original.x - beat) < 1, "Bass must move alone");
  check((await clip(1, 0).boundingBox()).x === peer.x, "Drums moved with Bass");
  await dragButton(handle, 2, 25);
  check(Math.abs((await clip(1, 0).boundingBox()).x - peer.x - 2 * beat) < 1, "The group handle must move all members");
  await page.keyboard.down("Alt"); await dragButton(handle, 12); await page.keyboard.up("Alt");
  check(await frames.count() === 2, "Expected two independent groups with the same label");
  const beforeBlocked = await clip(0, 0).boundingBox();
  await dragButton(handle, 12);
  check((await clip(0, 0).boundingBox()).x === beforeBlocked.x, "Dropping on the copy must cancel the whole move");
  const pencil = frames.last().getByRole("button", { name: "Rename clip group · Clip Group" });
  await pencil.click();
  const input = frames.last().getByRole("textbox");
  await input.fill("Discard this"); await input.press("Escape");
  await pencil.click();
  await input.fill("Verse Variant 1"); await input.press("Enter");
  await frames.last().getByRole("button", { name: "Move clip group · Verse Variant 1" }).waitFor();
  await changes.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Reload saved performance" }).click();
  await frames.last().getByRole("button", { name: "Move clip group · Verse Variant 1" }).waitFor();
  const saved = await page.evaluate(() => window.__clipTest.store.getState().sequencer.clipArrangement.clipGroups);
  check(saved.length === 2 && saved.every(g => g.memberIds.length === 6), "Membership must survive reload");
  await handle.focus(); await handle.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Ungroup clips" }).click();
  check(await frames.count() === 1, "Ungroup removed the wrong frame");
  await changes.getByRole("button", { name: "Undo", exact: true }).click();
  check(await frames.count() === 2, "Undo did not restore the group");
  await page.getByRole("button", { name: "Reload saved performance" }).click();
  await handle.waitFor();
  await page.setViewportSize({ width: 1900, height: 900 });
  await page.evaluate(() => {
    const { store } = window.__clipTest;
    const model = structuredClone(store.getState().sequencer.clipArrangement);
    for (const lane of model.lanes) lane.clips = lane.clips.filter(c => c.id.startsWith("window-"));
    const [bass, drums, filter] = model.lanes;
    drums.clips[0].start = bass.clips[0].start;
    model.version = Math.max(model.version, 9);
    model.clipGroups = [
      { id: "section", label: "Full arrangement", memberIds: [bass.clips[0].id, bass.clips[1].id, drums.clips[0].id, filter.clips[1].id] },
      { id: "layer", label: "Pulse", memberIds: [drums.clips[0].id, bass.clips[1].id] },
      { id: "alternate", label: "Alternate take", memberIds: [bass.clips[0].id, filter.clips[1].id] }
    ];
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model } }));
  });
  const frame = id => region.locator(`[data-clip-group="${id}"]`);
  const section = frame("section"), alternate = frame("alternate"), layer = frame("layer");
  const tags = await region.locator(".arranger-group-tag").all();
  for (let i = 0; i < tags.length; i++) for (const other of tags.slice(i + 1)) {
    const a = await tags[i].boundingBox(), b = await other.boundingBox();
    check(a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x,
      "Each label needs its own hit area");
  }
  const outline = element => {
    const style = getComputedStyle(element, "::before");
    return [style.color, style.inset];
  };
  const a = await section.boundingBox(), b = await alternate.boundingBox();
  check(a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height, "Identical bounds must be exact");
  const [firstInk, secondInk] = await Promise.all([section.evaluate(outline), alternate.evaluate(outline)]);
  check(firstInk[0] !== secondInk[0] && firstInk[1] !== secondInk[1], "Coincident strokes must remain distinguishable");
  const layerHandle = layer.getByRole("button", { name: "Move clip group · Pulse" });
  await layerHandle.hover();
  check(await region.locator("[data-group-highlight]").count() === 2, "Only the two layer members should highlight");
  await page.mouse.move(0, 0);
  await layerHandle.focus();
  await page.waitForFunction(() => document.querySelectorAll("[data-group-highlight]").length === 2);
  await region.screenshot({ path: "screenshots/arranger-named-clip-groups.png" });
  const stationary = await clip(0, 0).boundingBox();
  const sharedBefore = await clip(0, 1).boundingBox();
  await layerHandle.press("ArrowRight");
  check((await clip(0, 0).boundingBox()).x === stationary.x, "Other members must stay in place");
  check(Math.abs((await clip(0, 1).boundingBox()).x - sharedBefore.x - beat / 4) < 1, "Shared clip should move once");
  await page.keyboard.down("Alt");
  await dragButton(section.getByRole("button", { name: "Move clip group · Full arrangement" }), 12);
  await page.keyboard.up("Alt");
  check(await frames.count() === 6, "Copying the containing group should copy all three complete groups");
  const zoom = region.getByRole("slider", { name: "Zoom" });
  for (const key of ["ArrowLeft", "ArrowRight"]) {
    await zoom.press(key);
    const box = await alternate.boundingBox(), left = await clip(0, 0).boundingBox(), end = await clip(2, 1).boundingBox();
    check(Math.abs(box.x - left.x) <= 1 && Math.abs(box.x + box.width - end.x - end.width) <= 1,
      "Zoom must keep the frame edges aligned to the member clips");
    check(await layerHandle.isVisible(), "Overlapping labels must remain visible at each zoom");
  }
}
