import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";
import { chromium } from "playwright";
import { expect } from "playwright/test";

const host = process.argv[2];
assert.match(host, /^127\.0\.0\.1:\d+$/);
const url = "http://" + host;
const quietPatch = JSON.parse(readFileSync(0, "utf8"));
const browser = await chromium.launch({
  ...(!existsSync(chromium.executablePath()) ? { channel: "chrome" } : {}),
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  baseURL: url, viewport: { width: 1600, height: 990 }, locale: "en-US", reducedMotion: "reduce",
});
context.setDefaultTimeout(12000);
const api = context.request;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const bpm = page => page.getByRole("spinbutton", { name: "BPM", exact: true });
const save = page => button(page, "Save Performance");
const pageErrors = [];

async function open() {
  const page = await context.newPage();
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto("/client/");
  return page;
}

async function json(responsePromise) {
  const response = await responsePromise;
  if (!response.ok()) throw Error(response.status() + " " + await response.text());
  return response.json();
}
const read = path => json(api.get("/api/" + path));
const recovery = async () => (await read("app-state")).state;
const project = id => read("performances/" + id);
const requestFor = (method, path) => request => request.method() === method && new URL(request.url()).pathname === "/api/" + path;
async function write(page, method, path, click) {
  const [response] = await Promise.all([
    page.waitForResponse(r => requestFor(method, path)(r.request())),
    click(),
  ]);
  return response;
}
async function setTempo(page, value) {
  await bpm(page).fill(String(value));
  await bpm(page).press("Tab");
  await expect(bpm(page)).toHaveValue(String(value));
}
async function perform() {
  const page = await open();
  await button(page, "Perform").click();
  await expect(bpm(page)).toBeVisible();
  return page;
}

const menu = page => page.locator(".ws-project > summary");
const warning = page => page.getByRole("alert");

async function rename(page, value) {
  await menu(page).click();
  await page.getByPlaceholder("Live Set A").fill(value);
  await menu(page).click();
  await expect(save(page)).toBeEnabled();
}

async function assertSaved(page, record) {
  await expect(save(page)).toBeDisabled();
  await expect.poll(async () => {
    const response = await api.get("/api/app-state");
    // The first performance save can finish before the first recovery write.
    if (response.status() === 404) return undefined;
    return (await json(response)).state?.currentPerformanceUpdatedAt;
  }).toBe(record.updated_at);
  const restored = await recovery();
  assert.equal(restored.currentPerformanceId, record.id);
  assert.equal(restored.performanceName, record.name);
  assert.equal(restored.sequencer.timing.tempoBPM, record.config.sequencer.timing.tempoBPM);
  assert.equal((await project(record.id)).updated_at, record.updated_at);
}

async function screenshot(page, name, options = {}) {
  if (process.env.ORCHESTRON_SCREENSHOTS) {
    await page.screenshot({ path: process.env.ORCHESTRON_SCREENSHOTS + "/" + name + ".png", animations: "disabled", ...options });
  }
}

async function checkMarkovWorker(page) {
  const [success, failure] = await page.evaluate(async path => {
    const worker = new Worker(path, { type: "module" });
    const recipe = {
      seed: 123, pitchLength: 4, rhythmLength: 4, restState: -1,
      pitch: [[0, 100], [100, 0], [100, 0]], rhythm: [[100], [100]],
    };
    const send = length => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Markov worker did not reply")), 5000);
      worker.onmessage = event => { clearTimeout(timer); resolve(event.data); };
      worker.onerror = event => { clearTimeout(timer); reject(Error(event.message)); };
      worker.postMessage([4, [length], recipe]);
    });
    try {
      return [await send(1), await send(3)];
    } finally {
      worker.terminate();
    }
  }, process.argv[3]);
  assert.deepEqual(success.events.map(e => [e.start, e.state]), [[0, 0], [1, 1], [2, 0], [3, 1]]);
  assert.equal(failure.error, "rhythmPath");
  console.log("Markov module worker delivered both a take and an infeasible-rhythm error.");
}

async function concurrentSaves() {
  const first = await perform();
  await checkMarkovWorker(first);
  const record = await json(write(first, "POST", "performances", () => save(first).click()));
  await assertSaved(first, record);
  const second = await perform();
  await expect(bpm(second)).toHaveValue("120");
  await expect(save(second)).toBeDisabled();
  await setTempo(second, 137);
  const path = "performances/" + record.id;
  const winner = await json(write(second, "PUT", path, () => save(second).click()));
  await assertSaved(second, winner);
  assert.notEqual(winner.updated_at, record.updated_at);
  await second.close();

  await first.bringToFront();
  await expect(bpm(first)).toHaveValue("120");
  await rename(first, "Evening Sketch");
  const stale = await write(first, "PUT", path, () => save(first).click());
  assert.equal(stale.request().postDataJSON().expected_updated_at, record.updated_at);
  assert.equal(stale.status(), 409);
  await expect(warning(first)).toContainText("Use Clone");
  await expect(save(first)).toBeEnabled();
  assert.equal((await project(record.id)).config.sequencer.timing.tempoBPM, 137);
  await menu(first).click();
  await expect(button(first, "Clone")).toBeVisible();
  await screenshot(first, "performance-revision-conflict");
  await first.route("**/api/performances", route => route.request().method() === "GET"
    ? route.fulfill({ status: 503, json: { detail: "List unavailable" } }) : route.continue());
  const copy = await json(write(first, "POST", "performances", () => button(first, "Clone").click()));
  assert.notEqual(copy.id, record.id);
  assert.equal(copy.name, "Evening Sketch (copy)");
  assert.equal(copy.config.sequencer.timing.tempoBPM, 120);
  await assertSaved(first, copy);
  await expect(warning(first)).toContainText("Saved to the library");
  await first.unroute("**/api/performances");
  assert.equal((await project(record.id)).updated_at, winner.updated_at);
  console.log("Two-tab revision conflict and Clone passed.");
  return first;
}

async function failedRefresh(page) {
  await menu(page).click();
  await button(page, "New").click();
  await expect(page.locator(".ws-title")).toHaveText("new performance");
  const path = "**/api/performances";
  let failed = 0;
  await page.route(path, route => {
    if (route.request().method() !== "GET") return route.continue();
    failed++;
    return route.fulfill({ status: 503, json: { detail: "List unavailable" } });
  });
  const created = await json(write(page, "POST", "performances", () => save(page).click()));
  await expect(warning(page)).toContainText("Saved to the library. The list could not be refreshed.");
  await assertSaved(page, created);
  await page.unroute(path);
  assert.equal(failed, 1);
  await page.reload();
  await assertSaved(page, created);
  await rename(page, "Harbor Lights");
  const updated = await json(write(page, "PUT", "performances/" + created.id, () => save(page).click()));
  await assertSaved(page, updated);
  const list = await read("performances");
  assert.equal(list.length, 3);
  assert.equal(list.find(r => r.id === created.id).name, "Harbor Lights");
  console.log("Create, failed list refresh, reload and update of the same ID passed.");
  return updated;
}

async function playback(page, record) {
  await page.close();
  const patch = await json(api.post("/api/patches", { data: quietPatch }));
  const state = await recovery();
  state.sequencerInstruments = [{ id: "synth", patchId: patch.id, midiChannel: 1 }];
  await json(api.put("/api/app-state", { data: { state } }));
  const live = await perform();
  await expect(save(live)).toBeEnabled();
  const path = "performances/" + record.id;
  const original = await json(write(live, "PUT", path, () => save(live).click()));
  await assertSaved(live, original);
  assert.equal(original.config.instruments[0].patchId, patch.id);
  await button(live, "Loop").click();
  await button(live, "Play").click();
  await expect(button(live, "Play")).toHaveAttribute("aria-pressed", "true", { timeout: 20000 });
  await importDuringPlayback(live, patch);
  await setTempo(live, 137);
  const during = await json(write(live, "PUT", path, () => save(live).click()));
  await assertSaved(live, during);
  await expect(button(live, "Play")).toHaveAttribute("aria-pressed", "true");
  assert.equal((await project(record.id)).config.sequencer.timing.tempoBPM, 137);
  await live.reload();
  await expect(bpm(live)).toHaveValue("137");
  await expect(button(live, "Stop")).toHaveAttribute("aria-pressed", "true");
  await assertSaved(live, during);
  console.log("Explicit Save and reload during active browser-clock playback passed.");
  return live;
}

async function pendingWrites(page, record) {
  // Hold the autosave before delivery and a later library response after commit.
  const path = "performances/" + record.id;
  let oldRecovery;
  const release = Promise.withResolvers();
  let committed;
  const finish = Promise.withResolvers();
  const paused = "**/api/app-state?*";
  await page.route(paused, async route => {
    oldRecovery = route.request().postDataJSON().state;
    await release.promise;
    await route.continue();
  }, { times: 1 });
  await page.route("**/api/" + path, async route => {
    const response = await route.fetch();
    committed = await json(response);
    await finish.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await setTempo(page, 128);
    await expect.poll(() => oldRecovery?.sequencer.timing.tempoBPM).toBe(128);
    await setTempo(page, 133);
    await save(page).click();
    await expect.poll(() => committed?.id).toBe(record.id);
    const saved = committed;
    assert.equal(saved.config.sequencer.timing.tempoBPM, 133);
    await setTempo(page, 141);
    finish.resolve();
    release.resolve();
    await expect(save(page)).toBeEnabled();
    const state = await recovery();
    assert.equal(state.currentPerformanceUpdatedAt, saved.updated_at);
    assert.equal(state.sequencer.timing.tempoBPM, 141);
    await page.reload();
    await expect(bpm(page)).toHaveValue("141");
    await expect(save(page)).toBeEnabled();
    assert.equal((await project(record.id)).config.sequencer.timing.tempoBPM, 133);
    const latest = await json(write(page, "PUT", path, () => save(page).click()));
    await assertSaved(page, latest);
    console.log("An in-flight autosave, delayed Save and newer dirty edit survived reload.");
  } finally {
    release.resolve();
    finish.resolve();
  }
}

async function instrumentSave(page) {
  await page.close();
  const state = await recovery();
  state.activePage = "instrument";
  const tab = state.instrumentTabs.find(t => t.id === state.activeInstrumentTabId);
  tab.patch = { ...quietPatch, instrument_type: "melody", always_on: false, is_template: false, name: "Quiet Keys" };
  await json(api.put("/api/app-state", { data: { state } }));
  const design = await open();
  await expect(button(design, "Quiet Keys")).toBeVisible();
  const list = "**/api/patches";
  let reads = 0;
  await design.route(list, route => {
    if (route.request().method() !== "GET") return route.continue();
    reads++;
    return route.fulfill({ status: 503, json: { detail: "Catalog unavailable" } });
  });
  const stored = await json(write(design, "POST", "patches", () => button(design, "Save").click()));
  const restored = async () => (await recovery()).instrumentTabs.find(t => t.id === tab.id).patch;
  await expect.poll(async () => (await restored()).id).toBe(stored.id);
  await design.getByRole("button", { name: /Patch details/ }).click();
  await design.getByRole("textbox", { name: "Description" }).fill("Stereo draft");
  const changed = await json(write(design, "PUT", "patches/" + stored.id, () => button(design, "Save").click()));
  await expect.poll(async () => (await restored()).updated_at).toBe(changed.updated_at);
  await design.getByText("File", { exact: true }).first().click();
  const clone = await json(write(design, "POST", "patches", () => button(design, "Clone").click()));
  await expect.poll(async () => (await restored()).id).toBe(clone.id);
  assert.equal(clone.name, "Quiet Keys (copy)");
  assert.equal(reads, 0, "A successful patch save must be independent of the list endpoint");
  await design.unroute(list);
  assert.equal((await read("patches")).filter(r => r.name === stored.name).length, 1);
  assert.equal((await read("patches/" + stored.id)).description, "Stereo draft");
  await design.reload();
  await expect(button(design, clone.name)).toBeVisible();
  console.log("Compiled instrument create, update and recovery with catalog unavailable passed.");
  await delayedInstrumentImport(design, clone);
  await design.close();
}

async function analysisFile() {
  const state = await recovery();
  const tab = state.instrumentTabs.find(t => t.id === state.activeInstrumentTabId);
  tab.patch = { ...quietPatch, instrument_type: "melody", is_template: true, name: "Sine analysis",
    graph: {
      nodes: [{ id: "tone", opcode: "adsyn", params: {}, position: { x: 250, y: 180 } }],
      connections: [], ui_layout: {}
    } };
  await json(api.put("/api/app-state", { data: { state } }));
  const page = await open();
  const configure = button(page, "adsyn analysis file for tone");
  const catalogIcon = page.locator('img[src*="/static/icons/"]').first();
  await expect.poll(() => catalogIcon.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await configure.click();
  const editor = page.getByRole("dialog", { name: "adsyn analysis file for tone" });
  const release = Promise.withResolvers();
  await page.route("**/api/assets/gen-audio", async route => {
    await release.promise;
    await route.continue();
  });
  try {
    await editor.locator('input[type="file"]').setInputFiles("../backend/tests/fixtures/analysis/decaying-sine.het");
    await expect(button(editor, "Uploading...")).toBeVisible();
    await expect(button(editor, "Save")).toBeDisabled();
  } finally {
    release.resolve();
  }
  const chosen = editor.getByText("Uploaded asset: decaying-sine.het", { exact: true });
  await expect(chosen).toBeVisible();
  await expect(button(editor, "Save")).toBeEnabled();
  await screenshot(editor.locator(":scope > section"), "instrument-analysis-upload");
  await button(editor, "Save").click();
  await expect.poll(async () =>
    (await recovery()).instrumentTabs.find(t => t.id === tab.id).patch.graph.ui_layout.adsyn_nodes?.tone?.sampleAsset?.original_name
  ).toBe("decaying-sine.het");
  await page.reload();
  await configure.click();
  await expect(chosen).toBeVisible();
  await page.close();
  console.log("Analysis upload, Save guard and recovery passed.");
}

async function instrumentFile(patch) {
  const bundle = await api.post("/api/bundles/export/patch", { data: {
    sourcePatchId: patch.id, name: patch.name, description: "Imported copy", isTemplate: false,
    alwaysOn: false, instrumentType: patch.instrument_type, schema_version: patch.schema_version, graph: patch.graph,
  } });
  assert.equal(bundle.status(), 200);
  return { name: "quiet.orch.instrument.json", mimeType: "application/json", buffer: await bundle.body() };
}

async function uploadInstrument(page, file) {
  await page.getByText("File", { exact: true }).first().click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(page, "Import").click()]);
  await chooser.setFiles(file);
}

async function chooseInstrumentFile(page, file) {
  const conflict = page.getByRole("dialog", { name: "Name Conflicts" });
  await uploadInstrument(page, file);
  await expect(conflict).toBeVisible();
  return conflict;
}

async function delayedInstrumentImport(page, stored) {
  const file = await instrumentFile({ ...stored, name: "Spare keys" });
  const release = Promise.withResolvers();
  const stage = "bundles/import/stage";
  await page.route("**/api/" + stage, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  });
  const details = page.getByRole("button", { name: /Patch details/ });
  const description = page.getByRole("textbox", { name: "Description" });
  try {
    await Promise.all([page.waitForRequest(requestFor("POST", stage)), uploadInstrument(page, file)]);
    await details.click();
    await description.fill("Protect this newer draft");
    const discarded = await write(page, "DELETE", stage, () => release.resolve());
    assert.ok(discarded.ok());
  } finally {
    release.resolve();
  }
  await expect(description).toHaveValue("Protect this newer draft");
  assert.ok(!(await read("patches")).some(p => p.name === "Spare keys"));
  await page.unroute("**/api/" + stage);
  await details.click();

  // A successful write followed by a failed catalog refresh must be distinguishable from rejection.
  await page.route("**/api/patches", route => route.fulfill({ status: 503, json: { detail: "Offline" } }));
  await json(write(page, "POST", stage + "/commit", () => uploadInstrument(page, file)));
  const message = page.getByText("Import saved. The instrument list could not be refreshed.");
  await expect(message).toBeVisible();
  assert.equal((await read("patches")).filter(p => p.name === "Spare keys").length, 1);
  await expect(button(page, stored.name)).toBeVisible();
  const banner = await page.getByRole("alert").boundingBox();
  await screenshot(page, "instrument-import-refresh", { clip: { ...banner, height: banner.height + 118 } });
  await page.unroute("**/api/patches");
  const response = await write(page, "GET", "patches", () => button(page, "Refresh list").click());
  assert.ok(response.ok());
  await expect(message).toHaveCount(0);
  await expect(button(page, stored.name)).toBeVisible();
  await details.click();
  await expect(description).toHaveValue("Protect this newer draft");
  assert.equal((await read("patches")).filter(p => p.name === "Spare keys").length, 1);
  console.log("Late instrument import preserved the draft and a committed import survived refresh failure.");
}

async function ambiguousInstrument() {
  const patch = await json(api.post("/api/patches", { data: { ...quietPatch, name: "Quiet Keys" } }));
  const page = await open();
  const conflict = await chooseInstrumentFile(page, await instrumentFile(patch));
  await expect(conflict).toContainText("Several entries match");
  await expect(button(conflict, "Import")).toBeDisabled();
  await screenshot(conflict.locator(":scope > section"), "instrument-import-ambiguous");
  await conflict.getByLabel("overwrite").uncheck();
  await expect(button(conflict, "Import")).toBeEnabled();
  const commit = await write(page, "POST", "bundles/import/stage/commit", () => button(conflict, "Import").click());
  const [created] = (await json(commit)).patches;
  await expect(button(page, "Quiet Keys Copy")).toBeVisible();
  const catalog = await read("patches");
  assert.equal(catalog.filter(p => p.name === "Quiet Keys").length, 2);
  assert.equal(catalog.find(p => p.id === created.id).name, "Quiet Keys Copy");
  await page.close();
  console.log("Ambiguous library names blocked overwrite and allowed import as a copy.");
}

async function importDuringPlayback(page, patch) {
  const file = await instrumentFile(patch);
  await button(page, "Instrument Design").click();
  const conflict = await chooseInstrumentFile(page, file);
  await conflict.getByLabel("skip").check();
  await expect(conflict.getByLabel("overwrite")).toBeDisabled();
  const canceled = await write(page, "DELETE", "bundles/import/stage", () => button(conflict, "Cancel").click());
  assert.ok(canceled.ok());
  assert.equal((await read("patches")).length, 1);
  await chooseInstrumentFile(page, file);
  await conflict.getByLabel("overwrite").uncheck();
  await conflict.getByLabel("New Name").fill(patch.name);
  await expect(button(conflict, "Import")).toBeDisabled();
  await conflict.getByLabel("New Name").fill("Quiet Copy");
  const [list] = await Promise.all([
    page.waitForResponse(r => requestFor("GET", "patches")(r.request())), button(conflict, "Import").click()
  ]);
  assert.equal((await json(list)).length, 2);
  await expect(button(page, "Quiet Copy")).toBeVisible();
  assert.equal((await read("patches/" + patch.id)).updated_at, patch.updated_at);
  await button(page, "Perform").click();
  await expect(button(page, "Play")).toHaveAttribute("aria-pressed", "true");
  await expect(warning(page)).toHaveCount(0);
  console.log("Staged cancel, duplicate rejection, renamed import and catalog refresh during playback passed.");
}

async function recoveryPending(page, record) {
  const path = "**/api/app-state?*";
  await page.route(path, route => route.fulfill({ status: 503, json: { detail: "Recovery unavailable" } }));
  await setTempo(page, 144);
  const saved = await json(write(page, "PUT", "performances/" + record.id, () => save(page).click()));
  await expect(warning(page)).toContainText("Workspace recovery is pending");
  assert.equal((await project(record.id)).updated_at, saved.updated_at);
  assert.notEqual((await recovery()).currentPerformanceUpdatedAt, saved.updated_at);
  await page.unroute(path);
  await expect(warning(page)).toHaveCount(0, { timeout: 12000 });
  await assertSaved(page, saved);
  console.log("Recovery warning cleared after a successful background retry.");
}

async function liveMidiControls() {
  const data = JSON.parse(readFileSync("../backend/tests/fixtures/patches/performance_controller_midi.patch.json", "utf8"));
  const patch = await json(api.post("/api/patches", { data: { ...data, name: "Automation keys" } }));
  const state = {
    version: 21, guiLanguage: "english", performanceName: "Live values",
    sequencerInstruments: [{ id: "keys", patchId: patch.id, midiChannel: 1,
      performanceControllerValues: { setting: 0.25 }, performanceControllerMidiCCs: { setting: 21 } }],
    audioGraph: { masterId: "$master", insertOwners: {}, routes: ["left", "right"].map(side => ({
      id: side, sourceId: "keys", sourcePort: "$direct." + side, targetId: "$master", targetPort: side,
      sourceStage: "strip", targetStage: "input", kind: "main",
    })) },
    mixer: { strips: { keys: { gainDb: -18, gainCC: 21, balance: 0, mute: false, solo: false } }, sends: {} },
    sequencer: { tracks: [], controllerSequencers: [{ id: "fade", controllerMode: "step",
      noStartupReset: true, controllerNumber: 21, targetChannels: [1], pads: [{ lengthBeats: 4, steps: [null, 106] }] }] },
  };
  await json(api.put("/api/app-state", { data: { state } }));
  const page = await perform();
  await page.locator('[data-perform-view="mix"]').click();
  const strip = page.locator('[data-mixer-strip="keys"]');
  const gain = strip.getByRole("slider", { name: "Gain", exact: true }).first();
  await expect(gain).toHaveValue("-18");
  const session = await json(write(page, "POST", "sessions", () => button(page, "Start Instruments").click()));
  await expect(button(page, "Stop Instruments")).toBeVisible();
  await json(api.post("/api/sessions/" + session.session_id + "/midi-event",
    { data: { type: "control_change", channel: 1, controller: 21, value: 106 } }));
  await expect(gain).toHaveValue("0");
  await gain.press("Shift+F10");
  await expect(page.getByRole("menuitem")).toContainText("Use current value as initial value");
  await page.getByRole("menuitem").press("Escape");
  const saved = await json(write(page, "POST", "performances", () => save(page).click()));
  assert.equal(saved.config.version, 39);
  assert.equal(saved.config.mixer.strips.keys.gainDb, -18);
  assert.equal(saved.config.instruments[0].performanceControllerValues.setting, 0.25);
  assert.equal(saved.config.sequencer.controllerSequencers[0].noStartupReset, true);
  await page.locator('[data-mix-page="rack"]').click();
  const amount = page.getByRole("slider", { name: "Amount", exact: true });
  await expect(amount).toHaveAttribute("aria-valuenow", String(106 / 127));
  await amount.click({ button: "right" });
  await page.getByRole("menuitem").click();
  await expect.poll(async () => (await recovery()).sequencerInstruments[0].performanceControllerValues.setting)
    .toBe(106 / 127);
  await button(page, "Stop Instruments").click();
  await page.reload();
  await page.locator('[data-perform-view="mix"]').click();
  await page.locator('[data-mix-page="mixer"]').click();
  await expect(gain).toHaveValue("-18");
  await page.close();
  console.log("Shared live CC, initial values, capture and reload passed.");
}

try {
  const page = await concurrentSaves();
  const record = await failedRefresh(page);
  const live = await playback(page, record);
  await pendingWrites(live, record);
  await recoveryPending(live, record);
  await instrumentSave(live);
  await analysisFile();
  await ambiguousInstrument();
  await liveMidiControls();
  assert.deepEqual(pageErrors, []);
} finally {
  await context.close();
  await browser.close();
}
