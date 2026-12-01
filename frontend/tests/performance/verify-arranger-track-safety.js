// Run on clip-arranger.html?workspace with the disposable, three-or-more-track fixture.
async page => {
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const lanes = page.locator("[data-clip-lane]");
  const up = inspector.getByRole("button", { name: "Move track up" });
  const down = inspector.getByRole("button", { name: "Move track down" });
  const remove = inspector.getByRole("button", { name: "Remove track" });
  const centers = async () => Promise.all([up, down].map(async button => {
    const box = await button.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }));
  const order = () => lanes.evaluateAll(nodes => nodes.map(node => node.dataset.clipLane));
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload();
    const initial = await lanes.nth(2).getAttribute("data-clip-lane");
    if (await inspector.isVisible() && width === 390) await inspector.getByRole("button", {name: /Close/}).click();
    await lanes.nth(2).locator("button[aria-expanded]").first().click();
    if (!await inspector.isVisible()) await page.getByRole("button", { name: "Inspector", exact: true }).click();
    await up.scrollIntoViewIfNeeded();
    const points = await centers();
    const ids = await order();
    for (const [direction, index] of [[0, 1], [0, 0], [0, 0], [1, 1], [1, 2], [0, 1]]) {
      await page.mouse.click(points[direction].x, points[direction].y);
      const current = await order();
      if (current.length !== ids.length || current[index] !== initial) throw Error("Repeated click missed the intended move at width " + width);
      const after = await centers();
      if (after.some((p, i) => Math.abs(p.x - points[i].x) > 0.5 || Math.abs(p.y - points[i].y) > 0.5)) throw Error("Move controls shifted at width " + width + ": " + JSON.stringify([points,after]));
    }
    const removeBox = await remove.boundingBox(), moveBox = await down.boundingBox();
    if (removeBox.y - moveBox.y - moveBox.height < 20) throw Error("Removal is too close to reordering");
    if (width === 1440) {
      const panel = await inspector.boundingBox();
      await page.screenshot({ path: "screenshots/arranger-track-actions.png",
        clip: { ...panel, height: Math.ceil(removeBox.y + removeBox.height - panel.y + 10) } });
    }
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const name = await inspector.getByRole("heading", {level:3}).innerText();
    const dialog = page.getByRole("dialog", {name:"Remove track", exact:true});
    await remove.click();
    if (!(await dialog.innerText()).includes(name)) throw Error("Missing track name");
    await dialog.getByRole("button", {name:"Cancel"}).click();
    if ((await order()).length !== ids.length) throw Error("Cancel did not preserve the named track");
    await remove.click();
    await dialog.getByRole("button", {name:"Remove track"}).click();
    await page.waitForFunction(id => !Array.from(document.querySelectorAll("[data-clip-lane]")).some(el => el.dataset.clipLane === id), initial);
  }
}
