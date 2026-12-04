// Run on tests/performance/clip-arranger.html?workspace=1.
async page => {
  await page.reload();
  await page.setViewportSize({ width: 1340, height: 820 });
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(() => {
    const {store} = window.__clipTest;
    const sequencer = structuredClone(store.getState().sequencer);
    const clip = sequencer.clipArrangement.lanes[0].clips[0];
    clip.length = 4 * 20160;
    store.setState({sequencer});
  });
  await page.getByRole("slider", {name: "Zoom"}).fill("100");
  const viewport = page.locator("[data-arranger-viewport]");
  await viewport.evaluate(el => { el.scrollLeft = 0; });
  const clip = page.locator("[data-clip-lane]").first().locator("[data-arranger-clip]").first();
  const header = await clip.locator("[data-clip-header]").boundingBox();
  const width = header.width;
  const left = header.x;
  const right = await viewport.evaluate(el => el.getBoundingClientRect().left + el.clientWidth);
  const y = header.y + 7;
  const position = () => clip.evaluate(el => parseFloat(el.style.left));
  await page.mouse.move(header.x + width * 0.75, y);
  await page.mouse.down();
  const scrollAt = async x => {
    await page.mouse.move(x, y, {steps: 4});
    return viewport.evaluate(async el => {
      const start = el.scrollLeft, time = performance.now();
      await new Promise(resolve => setTimeout(resolve, 600));
      return (el.scrollLeft - start) * 1000 / (performance.now() - time);
    });
  };
  const slow = await scrollAt(right - 36);
  const fast = await scrollAt(right);
  if (!(slow > 0 && slow < fast / 2 && fast <= 425)) throw Error("Unexpected forward speeds " + [slow, fast]);
  const medium = await scrollAt(right + 60);
  const maximum = await scrollAt(right + 180);
  if (!(medium > 2 * fast && medium < 5 * fast && maximum > 8 * fast && maximum < 12 * fast))
    throw Error("Unexpected outside speeds " + [fast, medium, maximum]);
  await page.waitForFunction(() => document.querySelector("[data-arranger-viewport]").scrollLeft > 3400);
  await page.getByRole("region", {name: "Multitrack arranger"}).screenshot({path: "screenshots/arranger-move-scroll.png"});
  const before = await position();
  const reverseSlow = await scrollAt(left + 36);
  const reverseFast = await scrollAt(left - 5);
  if (!(reverseSlow < 0 && reverseSlow > reverseFast / 2 && reverseFast >= -425 && await position() < before))
    throw Error("Unexpected reverse speeds " + [reverseSlow, reverseFast]);
  const reverseMaximum = await scrollAt(left - 120);
  if (!(reverseMaximum < 8 * reverseFast && reverseMaximum > 12 * reverseFast))
    throw Error("Unexpected reverse maximum " + reverseMaximum);
  if (await scrollAt(left + 150) !== 0) throw Error("Scrolling continued away from the edge");
  const preview = await position();
  await page.mouse.up();
  if (await position() !== preview || (await clip.locator("[data-clip-header]").boundingBox()).width !== width)
    throw Error("Drop changed the previewed position or duration");
}
