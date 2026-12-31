// Run with a Singer Score open in the English workspace harness and Vocals expanded.
async page => {
  const outer = page.getByRole("separator", { name: "Resize editor", exact: true });
  const inner = page.getByRole("separator", { name: "Resize piano roll and vocals" });
  const editor = page.locator(".ws-pattern-editor");
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const measure = async () => {
    await settle();
    return page.evaluate(() => {
      const height = selector => document.querySelector(selector).getBoundingClientRect().height;
      return { total: height(".ws-panes"), overview: height(".ws-overview"), dock: height(".ws-dock"),
        roll: height(".ws-score-grid"), vocals: height(".singer-panel"), overflow: document.documentElement.scrollWidth - innerWidth };
    });
  };
  const drag = async (divider, dy, cancel = false) => {
    const box = await divider.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 6 });
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  await page.setViewportSize({ width: 1520, height: 1150 });
  await outer.waitFor();
  const lyrics = page.getByRole("textbox", { name: "Lyrics", exact: true });
  check(await lyrics.count() === 0, "Lyrics should be closed before clicking the pencil");
  await page.locator(".singer-panel [data-edit-line]").click();
  await lyrics.waitFor();
  await page.evaluate(() => {
    const h = window.__workspaceTest, s = h.store.getState();
    h.beforeSplit = [s.clipDrafts, s.sequencer, s.sequencerEditRevision, document.querySelector(".singer-panel textarea")];
  });
  await outer.press("Home");
  await drag(outer, -820);
  const initial = await measure();
  check(initial.dock > initial.total * 0.6 && initial.overview >= 245, "Incorrect upper split limit");
  await drag(inner, -40, true);
  check((await measure()).vocals === initial.vocals, "Escape did not restore the vocal split");
  await drag(inner, 80);
  const larger = await measure();
  check(larger.dock === initial.dock && larger.roll === initial.roll + 80 && larger.vocals === initial.vocals - 80,
    "Inner resize affected the dock or failed to redistribute height");
  await editor.getByRole("button", { name: "Expand" }).click();
  check((await measure()).roll > 360, "Expanded piano roll was capped");
  await editor.getByRole("button", { name: "Restore split" }).click();
  check((await measure()).vocals === larger.vocals, "Lost the preferred vocal height");
  await inner.press("End");
  check((await measure()).roll >= 96, "Lost the piano roll");
  await inner.press("Home");
  check((await measure()).vocals === 96, "Lost the lyrics");
  for (const [width, height] of [[390, 844], [1280, 720], [1520, 1150]]) {
    await page.setViewportSize({ width, height });
    const current = await measure();
    check(current.overflow <= 0 && current.roll >= 96 && current.vocals >= 96, "Unusable Score at " + width);
  }
  const stable = await page.evaluate(() => {
    const h = window.__workspaceTest, s = h.store.getState();
    return [s.clipDrafts, s.sequencer, s.sequencerEditRevision, document.querySelector(".singer-panel textarea")]
      .every((entry, i) => entry === h.beforeSplit[i]);
  });
  check(stable, "Resizing remounted the editor or changed the music");
  await lyrics.press("Escape");
  check(await lyrics.count() === 0, "Closing the draft left a second lyrics field");
  return { initial, larger };
}
