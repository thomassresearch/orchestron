// Run on tests/performance/clip-arranger.html?workspace=1.
async page => {
  await page.reload();
  await page.setViewportSize({ width: 1340, height: 820 });
  const lane = page.locator("[data-clip-lane]").first();
  const clip = lane.locator("[data-arranger-clip]").first();
  const viewport = page.locator("[data-arranger-viewport]");
  await clip.waitFor();
  await page.getByRole("slider", {name: "Zoom"}).fill("100");
  const handle = clip.locator(':scope > [role=separator]').last();
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  const right = await viewport.evaluate(el => el.getBoundingClientRect().left + el.clientWidth);
  const y = box.y + 6;
  const offset = () => viewport.evaluate(el => el.scrollLeft);
  const width = () => clip.evaluate(el => el.getBoundingClientRect().width);
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  const measureRate = async distance => {
    await page.mouse.move(right - distance, y);
    return viewport.evaluate(async el => {
      const start = el.scrollLeft, time = performance.now();
      await new Promise(resolve => setTimeout(resolve, 700));
      return (el.scrollLeft - start) * 1000 / (performance.now() - time);
    });
  };
  const slow = await measureRate(36);
  await page.getByRole("region", {name: "Multitrack arranger"}).screenshot({path: "screenshots/arranger-extend-song.png"});
  const fast = await measureRate(0);
  // The fixture uses four beats per bar at 100 px per beat. Allow one frame of jitter.
  if (!(slow > 0 && slow < fast * 0.5 && fast <= 415)) throw Error("Unexpected edge speeds: " + [slow, fast]);
  await page.mouse.move(right - 2, y, { steps: 6 });
  const initialWidth = await width();
  const initialScroll = await offset();
  await page.waitForFunction(start => document.querySelector("[data-arranger-viewport]").scrollLeft > start + 900, initialScroll, { timeout: 10000 });
  const growth = await width() - initialWidth;
  if (Math.abs(growth - (await offset() - initialScroll)) > 50) throw Error("Clip did not follow the stationary pointer");
  await page.mouse.move(right - 100, y);
  const stopped = await offset();
  await page.waitForTimeout(250);
  if (await offset() !== stopped) throw Error("Scrolling continued outside the edge zone");
  const preview = await width();
  await page.mouse.up();
  if (await width() !== preview) throw Error("Releasing changed the previewed length");
}
