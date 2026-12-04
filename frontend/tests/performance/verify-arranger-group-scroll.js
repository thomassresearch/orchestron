// Run against tests/performance/clip-arranger.html?workspace=1 in an isolated browser.
async page => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(() => {
    const { report, store } = window.__clipTest;
    const model = structuredClone(report.model);
    const beat = 20160;
    model.version = Math.max(model.version, 9);
    model.end = 80 * beat;
    model.clipGroups = [];
    model.lanes.forEach((lane, index) => {
      lane.cycleTicks = null;
      const pattern = lane.definitions.find(d => d.kind === "pattern");
      lane.clips = [2, 6, 12, 16].map((start, i) => ({
        id: `window-${index}-${i}`, name: pattern.name, start: start * beat,
        length: 3 * beat, offset: 0, mode: "once",
        children: [{ id: `use-${index}-${i}`, definitionId: pattern.id }]
      }));
      const group = (label, clips) => ({
        id: `${index}-${label}`, label, memberIds: clips.map(clip => clip.id)
      });
      model.clipGroups.push(group("Basic Pattern", lane.clips.slice(0, 2)), group("Variation", lane.clips.slice(2)));
      if (!index) model.clipGroups.push(group("Intro", lane.clips));
    });
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model } }));
  });
  const viewport = page.locator("[data-arranger-viewport]");
  await viewport.locator(".arranger-group-tag").first().waitFor();
  const scroll = async left => viewport.evaluate(async (element, x) => {
    element.scrollLeft = x;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, left);
  const header = viewport.locator("[data-clip-lane] > .sticky").first();
  const edge = await header.evaluate(el => el.getBoundingClientRect().right);
  await scroll(0);
  const tags = viewport.locator(".arranger-group-tag").filter({ hasNotText: "Variation" });
  const start = (await tags.first().boundingBox()).x - edge;
  const checkTags = async hidden => {
    for (const tag of await tags.all()) {
      await tag.evaluate(el => el.scrollIntoView({ block: "nearest", inline: "nearest" }));
      const ok = await tag.evaluate((el, { edge, hidden }) => {
        return [...el.querySelectorAll("button")].every(button => {
          const rect = button.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const hit = document.elementFromPoint(x, rect.top + rect.height / 2);
          return hidden ? x < edge && !!hit?.closest(".sticky") : x >= edge && hit === button;
        });
      }, { edge, hidden });
      if (!ok) throw Error(`Unexpected header coverage for ${await tag.textContent()} (hidden=${hidden})`);
    }
  };
  if (await tags.count() < 3) throw Error("Expected stacked labels and multiple lanes");
  await checkTags(false);
  await scroll(start + 20);
  for (const tag of await tags.all()) {
    const crossesEdge = await tag.evaluate((el, edge) => {
      const y = el.getBoundingClientRect().top + 8;
      return document.elementFromPoint(edge - 4, y)?.closest(".sticky") &&
        el.contains(document.elementFromPoint(edge + 4, y));
    }, edge);
    if (!crossesEdge) throw Error("A partially scrolled label must stop at the header edge");
  }
  await scroll(start + 165);
  await checkTags(true);
  await viewport.screenshot({ path: "screenshots/arranger-group-scroll.png" });
  await scroll(0);
  await checkTags(false);
  await viewport.locator("[data-instrument-toggle]").first().click();
  await viewport.locator("[data-folded-instrument]").first().waitFor();
  await scroll(start + 165);
  await checkTags(true);
}
