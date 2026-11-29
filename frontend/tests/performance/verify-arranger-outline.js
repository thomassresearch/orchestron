// Run against clip-arranger.html?workspace.
async page => {
  await page.setViewportSize({ width: 1360, height: 840 });
  await page.getByRole("button", { expanded: false, name: /Warm Lead/ }).first().click();
  const clip = page.locator("[data-arranger-clip]").first();
  const header = clip.locator(":scope > [data-clip-header]");
  const contentColours = () => clip.locator("[data-structure-node]").evaluateAll(nodes =>
    nodes.map(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).borderColor]));
  const before = JSON.stringify(await contentColours());
  if (before === "[]") throw Error("Expected expanded clip contents");
  await header.click({ button: "right" });
  await page.getByLabel("Outline colour").fill("#fb923c");
  await page.getByRole("menuitem", { name: "Apply colour" }).click();
  const border = () => clip.evaluate(node => getComputedStyle(node).borderColor);
  if (await border() !== "rgb(251, 146, 60)" || JSON.stringify(await contentColours()) !== before)
    throw Error("Colour must affect the outer clip border only");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await header.click({ button: "right", position: { x: 90, y: 8 } });
  await page.getByRole("menuitem", { name: "Reset" }).waitFor();
  const box = await clip.boundingBox();
  await page.screenshot({ path: "screenshots/arranger-clip-outline.png",
    clip: { x: 0, y: Math.max(0, box.y - 96), width: 1040, height: 430 } });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reload saved performance" }).click();
  await header.waitFor();
  if (await border() !== "rgb(251, 146, 60)") throw Error("Saved clip lost its colour");
  await header.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Reset" }).click();
  if (await border() === "rgb(251, 146, 60)") throw Error("Reset retained the custom colour");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  if (await border() !== "rgb(251, 146, 60)") throw Error("Undo did not restore the colour");
}
