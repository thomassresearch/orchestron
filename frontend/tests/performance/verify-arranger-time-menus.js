// Run against tests/performance/clip-arranger.html?workspace=1.
async page => {
  page.setDefaultTimeout(5500);
  await page.setViewportSize({ width: 1440, height: 840 });
  await page.reload();
  await page.waitForFunction(() => window.__clipTest);
  const firstLane = await page.evaluate(() => {
    const { store, report } = window.__clipTest;
    const model = structuredClone(report.model), beat = 20160;
    model.end = 24 * beat;
    for (const lane of model.lanes) {
      lane.cycleTicks = null;
      const first = lane.clips[0];
      lane.clips = [[3, 4], [9, 3], [14, 6]].map(([start, length], i) => ({
        ...first, id: lane.id + "-" + i,
        children: [{ id: lane.id + "-phrase-" + i, definitionId: lane.definitions.find(d => d.kind === "pattern").id }],
        start: start * beat, length: length * beat, offset: 0
      }));
    }
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model },
      sequencerRuntime: { ...s.sequencerRuntime, arrangerTransportSubunit: 14 * beat } }));
    return model.lanes[0].id;
  });
  const check = (ok, msg) => { if (!ok) throw Error(msg); };
  const region = page.getByRole("region", { name: "Multitrack arranger" });
  const viewport = region.locator("[data-arranger-viewport]");
  const ruler = viewport.locator("[data-arranger-ruler]");
  const handle = viewport.locator("[data-playhead-handle]");
  const menu = page.getByRole("dialog", { name: "Playhead actions" });
  const selectedRange = page.getByRole("dialog", { name: "Selected range" });
  const undo = page.getByRole("group", { name: "Arrangement changes" }).getByRole("button", { name: "Undo" });
  const clips = () => page.evaluate(async () => {
    const { workingArrangement } = await import("/src/lib/clipArranger/editSession.ts");
    return workingArrangement(window.__clipTest.store.getState().sequencer).lanes.map(lane =>
      lane.clips.map(c => [c.start/20160, c.length/20160, c.offset/20160]));
  });
  const initial = await clips();
  check(await region.getByText("Sections", {exact:true}).count() === 0, "Old Sections panel still visible");
  await handle.click();
  check(await menu.getByText("Playhead actions · 14 master beats").isVisible(), "Incorrect playhead position");
  check(await menu.getByRole("button", {name:"Paste and insert"}).isDisabled(), "Empty clipboard enabled paste");
  await page.keyboard.press("Escape");

  const bounds = await ruler.boundingBox(), y = bounds.y + bounds.height/2;
  const width = await viewport.evaluate(node => parseFloat(node.style.getPropertyValue("--beat-width")));
  const x = beat => bounds.x + width * beat;
  await page.mouse.move(x(5), y); await page.mouse.down();
  await page.mouse.move(x(10), y, {steps:6}); await page.mouse.up();
  const range = ruler.locator("[data-ruler-range]");
  await range.click({button:"right"});
  await selectedRange.getByRole("combobox").selectOption(firstLane);
  await region.screenshot({path:"screenshots/arranger-ruler-range-menu.png"});
  await selectedRange.getByRole("button", {name:"Copy section"}).click();
  check(!await selectedRange.isVisible(), "Copy failed: " + await selectedRange.locator("[role=alert]").allTextContents());
  check(await undo.isDisabled(), "Copy modified the arrangement");
  const reset = async () => {
    await undo.click();
    check(JSON.stringify(await clips()) === JSON.stringify(initial), "One Undo did not restore the original");
  };
  for (const [name, expected] of [
    ["Paste and insert", [[3,4,0],[9,3,0],[14,2,2],[18,1,0],[19,6,0]]],
    ["Paste and overwrite", [[3,4,0],[9,3,0],[14,2,2],[18,1,0],[19,1,5]]]
  ]) {
    await handle.click();
    if (name === "Paste and insert") await region.screenshot({path:"screenshots/arranger-playhead-paste.png"});
    await menu.getByRole("button", {name}).click();
    const result = await clips();
    check(JSON.stringify(result[0]) === JSON.stringify(expected), name + " lost crop, gap or position: " + JSON.stringify(result[0]));
    check(JSON.stringify(result.slice(1)) === JSON.stringify(initial.slice(1)), "Edited an unselected track");
    await reset();
  }

  await range.focus(); await page.keyboard.press("Enter");
  await selectedRange.getByRole("button", {name:"Close time"}).click();
  await page.getByRole("dialog").getByRole("button", {name:"Cancel"}).click();
  check(await undo.isDisabled(), "Cancelled close modified time");
  await range.click({button:"right"});
  await selectedRange.getByRole("button", {name:"Close time"}).click();
  await page.getByRole("dialog").getByRole("button", {name:"Close time",exact:true}).click();
  check((await clips()).every(lane => JSON.stringify(lane) === JSON.stringify([[3,2,0],[5,2,1],[9,6,0]])),
    "Close time did not remove the selected range across all tracks");
  await reset();
}
