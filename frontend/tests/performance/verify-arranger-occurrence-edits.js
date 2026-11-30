// Run on tests/performance/clip-arranger.html?workspace=1 with the production arranger panels.
async page => {
  await page.setViewportSize({ width: 1440, height: 840 });
  await page.reload();
  await page.waitForFunction(() => !!window.__clipTest);
  await page.evaluate(() => {
    const { store, report } = window.__clipTest, model = structuredClone(report.model);
    const lane = model.lanes[0];
    const patterns = lane.definitions.filter(d => d.kind === "pattern").slice(0, 4);
    patterns.forEach((pattern, i) => {
      pattern.name = ["Theme", "Answer", "Turnaround", "Pickup"][i];
      pattern.payload.lengthBeats = i === 3 ? 2 : 4;
      pattern.payload.steps.forEach((step, j) => {
        Object.assign(step, { note: j < 16 && j % 2 === 0 ? [60,64,67,69][(j / 2 + i) % 4] : null, hold: false, chord: "none" });
      });
    });
    lane.definitions = patterns;
    lane.cycleTicks = null;
    lane.clips = ["Opening", "Reprise"].map((name, i) => ({
      id: "phrase-" + i, name, start: (2 + 6 * i) * 20160, length: 4 * 20160, offset: 0, mode: "once",
      children: [{ id: "theme-" + i, definitionId: patterns[0].id,
        ...(i === 0 && { transpose: { base: { diatonicSteps: 0, chromaticSemitones: 3 }, repetitions: [] } }) }]
    }));
    model.version = 6;
    model.end = Math.max(model.end, 12 * 20160);
    store.setState(s => ({ sequencer: { ...s.sequencer, clipArrangement: model } }));
  });
  const region = page.getByRole("region", { name: "Multitrack arranger" });
  const lane = region.locator("[data-clip-lane]").first();
  const clip = lane.locator('[data-arranger-clip="phrase-0"]');
  const badge = clip.locator("[data-transpose-target]");
  const undo = page.getByRole("group", { name: "Arrangement changes" }).getByRole("button", { name: "Undo" });
  const apply = page.getByRole("menuitem", { name: "Apply transposition" });
  await lane.getByRole("button", { expanded: false }).first().click();
  await clip.locator("[data-clip-header]").click();
  await badge.click({ button: "right" });
  await apply.waitFor();
  await region.screenshot({ path: "screenshots/arranger-apply-transposition.png" });
  await apply.click();
  await clip.getByTitle("pattern: Theme trans +3", { exact: true }).waitFor();
  if (await badge.getAttribute("data-transpose-active") !== "false") throw Error("Effective offset was not reset");
  await undo.click();
  const theme = clip.getByTitle("pattern: Theme", { exact: true });
  await theme.click();
  await theme.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Replace with…" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace with…" });
  await dialog.getByRole("button", { name: "Replace · Answer" }).waitFor();
  if (await dialog.getByRole("button", { name: "Replace · Pickup" }).count()) throw Error("Offered a shorter phrase");
  await dialog.screenshot({ path: "screenshots/arranger-replace-occurrence.png" });
  await dialog.getByRole("button", { name: "Replace · Answer" }).click();
  await clip.getByTitle("pattern: Answer", { exact: true }).waitFor();
  await lane.locator('[data-arranger-clip="phrase-1"]').getByTitle("pattern: Theme", { exact: true }).waitFor();
  await undo.click();
  await theme.waitFor();
}
