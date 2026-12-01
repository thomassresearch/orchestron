// Run on tests/performance/clip-arranger.html?workspace.
async page => {
  await page.setViewportSize({ width: 1440, height: 840 });
  await page.reload();
  await page.waitForFunction(() => !!window.__clipTest);
  await page.evaluate(() => {
    const { store } = window.__clipTest;
    const sequencer = store.getState().sequencer;
    const model = structuredClone(sequencer.clipArrangement);
    const lane = model.lanes[0], clip = lane.clips[0];
    const phrase = lane.definitions.find(d => d.kind === "pattern");
    const group = lane.definitions.find(d => d.kind === "group");
    const section = lane.definitions.find(d => d.kind === "supergroup");
    phrase.name = "Motif";
    group.name = "Phrase";
    section.name = "Section";
    group.children = [{ id: "motif", definitionId: phrase.id }];
    section.children = [{ id: "phrase", definitionId: group.id }];
    lane.clips = [phrase, section, section].map((def, i) => ({
      ...clip, id: "clip-" + i, name: ["Intro", "Verse", "Reprise"][i], nameIsExplicit: true,
      mode: "once", start: i * 4 * 20160, length: 4 * 20160, offset: 0,
      children: [{ id: "item-" + i, definitionId: def.id }]
    }));
    model.end = 12 * 20160;
    model.revision++;
    store.setState({ sequencer: { ...sequencer, clipArrangement: model } });
  });
  const lane = page.locator("[data-clip-lane]").first();
  const clip = i => lane.locator('[data-arranger-clip="clip-' + i + '"]');
  const verifyLinked = async (i, title) => {
    const match = clip(i).locator("[data-linked-highlight=true]").filter(
      title ? { has: page.getByTitle(title, { exact: true }) } : {});
    if (await match.count() !== 1) throw Error("Missing linked occurrence in clip " + i);
    const visible = await match.evaluate(el => {
      const border = getComputedStyle(el, "::after");
      return border.borderTopStyle === "dashed" && border.top === "0px" && border.pointerEvents === "none";
    });
    if (!visible) throw Error("Expected a dashed border inside the linked occurrence");
  };
  await clip(0).getByRole("img", { name: "Motif" }).click();
  await verifyLinked(1);
  await verifyLinked(2);
  await lane.getByRole("button", { expanded: false }).first().click();
  for (const title of ["supergroup: Section", "group: Phrase", "pattern: Motif"]) {
    await clip(1).getByTitle(title, { exact: true }).click();
    await verifyLinked(2, title);
    if (title === "pattern: Motif") await verifyLinked(0, title);
    if (await clip(1).locator("[data-linked-highlight=true]").count()) throw Error("Selection marked as linked");
  }
  await page.getByRole("region", { name: "Arrange", exact: true }).screenshot({
    path: "screenshots/clip-arranger-relationships.png"
  });
}
