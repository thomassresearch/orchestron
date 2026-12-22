// Run on tests/performance/clip-arranger.html?workspace=1. Native diagonal scrolling requires a browser.
async (page, capture = false) => {
  await page.setViewportSize({ width: 1440, height: 713 });
  await page.reload();
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(() => {
    const { store } = window.__clipTest;
    const sequencer = structuredClone(store.getState().sequencer);
    const model = sequencer.clipArrangement;
    const lead = model.lanes.find(lane => lane.source === "sequencer");
    const names = ["Bass", "Keys", "Harp", "Violins I", "Violins II", "Violas", "Cellos", "Double bass", "Flute", "Oboe", "Horns"];
    for (const name of names) {
      const id = "tracks-" + (sequencer.tracks.length + 1);
      sequencer.tracks.push({ ...structuredClone(sequencer.tracks[0]), id, name });
      const lane = structuredClone(lead);
      lane.id = id;
      lane.clips[0].id = "clip-" + id;
      model.lanes.push(lane);
    }
    model.end = 96 * 20160;
    for (const lane of model.lanes) {
      lane.cycleTicks = null;
      lane.clips[0].mode = "loop";
      lane.clips[0].length = model.end;
    }
    store.setState({ sequencer });
  });
  const viewport = page.locator("[data-arranger-viewport]");
  const follow = page.getByRole("checkbox", { name: "Follow playhead" });
  const tick = beat => page.evaluate(beat => window.__clipTest.store.setState(s => ({
    sequencerRuntime: { ...s.sequencerRuntime, isPlaying: true, arrangerActive: true, arrangerTransportSubunit: beat * 20160 }
  })), beat);
  const position = () => viewport.evaluate(el => ({
    x: el.getBoundingClientRect().left - el.querySelector("[data-arranger-canvas]").getBoundingClientRect().left,
    y: el.scrollTop
  }));
  await follow.check();
  // A native smooth scroll exposes interruptions that single wheel events cannot.
  const motion = await viewport.evaluate(async el => {
    const { store } = window.__clipTest;
    const ruler = el.querySelector("[data-arranger-ruler]");
    const header = el.querySelector("[data-clip-lane] > .sticky");
    const playhead = el.querySelector("[data-arranger-playhead]");
    const center = (el.clientWidth + header.offsetWidth) / 2 + el.getBoundingClientRect().left;
    const headerX = header.getBoundingClientRect().left;
    const beatWidth = parseFloat(el.style.getPropertyValue("--beat-width"));
    const middle = (el.clientWidth - header.offsetWidth) / (2 * beatWidth);
    const frames = [];
    for (let i = -2; i <= 32; i++) {
      store.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime, isPlaying: true, arrangerActive: true,
        arrangerTransportSubunit: Math.round((middle + i / 8) * 20160) } }));
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (i === -2) el.scrollTo({ top: 320, behavior: "smooth" });
      if (i >= 0) frames.push({ top: el.scrollTop, left: el.scrollLeft,
        drift: Math.abs(playhead.getBoundingClientRect().left - center),
        headerDrift: Math.abs(header.getBoundingClientRect().left - headerX),
        rulerDrift: Math.abs(ruler.getBoundingClientRect().top - el.getBoundingClientRect().top) });
    }
    return frames;
  });
  if (motion.some((f, i) => f.left || f.drift > 1 || f.headerDrift > 1 || f.rulerDrift > 1 || (i && f.top < motion[i - 1].top))
      || motion.at(-1).top !== 320) throw Error("Playback interrupted vertical motion or moved a pinned control: " + JSON.stringify(motion));
  await viewport.evaluate(el => { el.scrollTop = 0; });
  await tick(40);
  const initial = await position();
  if (!initial.x) throw Error("Expected playback in the scrolling portion of the song");
  const box = await viewport.boundingBox();
  let previous = initial;
  for (const [beat, dx, dy] of [[41, 7, 240], [42, -7, 240], [43, 7, -84]]) {
    await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2);
    await page.mouse.wheel(dx, dy);
    await page.waitForFunction(y => document.querySelector("[data-arranger-viewport]").scrollTop !== y, previous.y, { timeout: 2000 });
    const moved = await position();
    if (moved.x !== previous.x || (moved.y - previous.y) * dy <= 0) throw Error("Swipe moved the wrong axis");
    await tick(beat);
    previous = await position();
    if (previous.y !== moved.y || previous.x <= moved.x) throw Error("Follow interrupted vertical scrolling");
  }
  const rulerZoom = async dy => {
    const ruler = await viewport.locator("[data-arranger-ruler]").boundingBox();
    const scale = () => viewport.evaluate(el => parseFloat(el.style.getPropertyValue("--beat-width")));
    const x = Math.round(box.x + box.width * .7);
    const offset = x - box.x - await viewport.locator("[data-clip-lane] > .sticky").first().evaluate(el => el.offsetWidth);
    const start = await position(), before = await scale();
    await page.mouse.move(x, ruler.y + ruler.height / 2);
    await page.mouse.wheel(0, dy);
    await page.waitForFunction(zoom => parseFloat(document.querySelector("[data-arranger-viewport]").style.getPropertyValue("--beat-width")) !== zoom, before, { timeout: 2000 });
    const end = await position(), after = await scale();
    if ((after - before) * dy >= 0 || end.y !== start.y ||
        Math.abs((start.x + offset) * after / before - end.x - offset) > 1)
      throw Error("Ruler zoom moved the beat under the pointer or scrolled the tracks");
  };
  await rulerZoom(-100);
  await rulerZoom(100);
  await page.mouse.move(0, 0);
  if (capture) await page.getByRole("region", { name: "Multitrack arranger" }).screenshot({ path: "screenshots/arranger-follow-playhead.png" });
  await follow.uncheck();
  if (Math.abs((await position()).x - previous.x) > 1) throw Error("Disabling Follow moved the timeline");
  await rulerZoom(-100);
  await rulerZoom(100);
  await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(y => document.querySelector("[data-arranger-viewport]").scrollTop < y, previous.y, { timeout: 2000 });
  if (Math.abs((await position()).x - previous.x) > 1) throw Error("Wheel over tracks moved the timeline");
  await page.mouse.wheel(80, 0);
  await page.waitForFunction(x => document.querySelector("[data-arranger-viewport]").scrollLeft > x + 1, previous.x, { timeout: 2000 });
  return { vertical: motion.map(frame => frame.top), initial, following: previous, manual: await position() };
}
