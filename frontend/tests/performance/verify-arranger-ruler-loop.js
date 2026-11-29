// Run on tests/performance/clip-arranger.html?workspace.
async page => {
  await page.setViewportSize({ width: 1440, height: 840 });
  await page.reload();
  const viewport = page.locator("[data-arranger-viewport]");
  const ruler = viewport.locator("[data-arranger-ruler]");
  const loop = page.getByRole("group", { name: "Song transport" }).getByRole("button", { name: "Loop", exact: true });
  const range = () => page.evaluate(() => window.__clipTest.store.getState().sequencer.arrangerLoopSelection);
  const zoom = page.getByRole("slider", { name: "Zoom" });
  await zoom.focus();
  await zoom.press("End");
  await viewport.evaluate(node => { node.scrollLeft = 143; });
  const bounds = await ruler.boundingBox();
  const y = bounds.y + bounds.height / 2;
  const pxPerBeat = await viewport.evaluate(node => parseFloat(node.style.getPropertyValue("--beat-width")));
  const x = beat => Math.round(bounds.x + beat * pxPerBeat);
  const step = px => Math.round((px - bounds.x) / pxPerBeat * 20160) / 2520;
  const start = x(2.37), end = x(6.81);

  for (const [from, to] of [[start, end], [end, start]]) {
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(to, y, { steps: 6 });
    if (await range()) throw Error("Preview committed before release");
    await ruler.locator("span.border-amber-300").waitFor();
    await page.mouse.up();
    const result = await range();
    if (result?.startStep !== step(start) || result.endStep !== step(end)) throw Error("Incorrect ruler loop boundaries");
    if (await loop.getAttribute("aria-pressed") !== "true") throw Error("Ruler did not enable Loop");
    if (from === start) {
      await page.mouse.move(0, 0);
      await page.getByRole("region", { name: "Arrange", exact: true }).screenshot({ path: "screenshots/arranger-ruler-loop.png" });
    }
    await loop.click();
    if (await range() || await ruler.locator("span.border-amber-300").count()) throw Error("Disabling Loop left a range");
  }
  // The click following a drag preserves the clip selection as the next loop target.
  if (await loop.getAttribute("title") !== "Loop selected clip") throw Error("Ruler drag deselected the clip");
  await loop.click();
  const clipRange = await range();
  if (!clipRange || clipRange.startStep === step(start)) throw Error("Selection-based looping was lost");

  // Canceling a replacement restores the existing range. A completed replacement can span song boundaries.
  await page.mouse.move(start, y);
  await page.mouse.down();
  await page.mouse.move(end, y);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  const retained = await range();
  if (retained?.startStep !== clipRange.startStep || retained.endStep !== clipRange.endStep) throw Error("Escape replaced the loop");
  await page.mouse.move(end, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 30, y);
  await page.mouse.up();
  const replaced = await range();
  if (replaced?.startStep !== 0 || replaced.endStep !== step(end)) throw Error("Drag beyond song start escaped the ruler bounds");
}
