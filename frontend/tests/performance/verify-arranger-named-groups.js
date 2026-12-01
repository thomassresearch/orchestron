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
  await page.setViewportSize({ width: 1900, height: 900 });
  await region.screenshot({ path: "screenshots/arranger-named-clip-groups.png" });
  const saved = await page.evaluate(() => window.__clipTest.store.getState().sequencer.clipArrangement.clipGroups);
  check(saved.length === 2 && saved.every(g => g.memberIds.length === 6), "Membership must survive reload");
  await handle.focus(); await handle.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Ungroup clips" }).click();
  check(await frames.count() === 1, "Ungroup removed the wrong frame");
  await changes.getByRole("button", { name: "Undo", exact: true }).click();
  check(await frames.count() === 2, "Undo did not restore the group");
  await page.getByRole("button", { name: "Reload saved performance" }).click();
  await handle.waitFor();
  await page.evaluate(() => {
    const { store } = window.__clipTest;
    const model = structuredClone(store.getState().sequencer.clipArrangement);
    const [bass, drums, filter] = model.lanes;
    drums.clips[0].start = bass.clips[0].start;
    model.clipGroups = [
      { id: "first-sparse-group", label: "Clip Group", memberIds: [bass.clips[0].id, filter.clips[0].id] },
      { id: "second-sparse-group", label: "Clip Group", memberIds: [bass.clips[1].id, drums.clips[0].id] }
    ];
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model } }));
  });
  const tags = region.locator(".arranger-group-tag");
  const a = await tags.first().boundingBox(), b = await tags.last().boundingBox();
  check(a.y + a.height <= b.y || b.y + b.height <= a.y, "Overlapping groups need independently accessible labels");
}
