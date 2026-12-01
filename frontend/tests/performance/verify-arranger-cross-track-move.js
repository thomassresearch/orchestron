// Run against tests/performance/clip-arranger.html?workspace=1.
async page => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.reload();
  await page.waitForFunction(() => window.__clipTest);
  await page.evaluate(async () => {
    const { defaultScoreTrack } = await import("/src/lib/scoreSequencer.ts");
    const { migrateClipArrangement } = await import("/src/lib/clipArranger/migration.ts");
    const { store } = window.__clipTest;
    const state = structuredClone(store.getState().sequencer);
    state.scoreTracks = ["Piano score", "Strings score"].map((name, i) => {
      const track = defaultScoreTrack(i + 1, state.timing);
      Object.assign(track, { id: "score-" + i, name, midiChannel: i + 1, padLoopEnabled: true, padLoopRepeat: false });
      track.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
      const pad = track.pads[0];
      pad.lengthBeats = 4;
      pad.stepCount = 4 * track.timing.stepsPerBeat;
      pad.notes = [60, 64, 67, 64].map((pitch, beat) => ({
        id: "note-" + beat, pitch, velocity: 96, startTicks: beat * 20160, durationTicks: 15120
      }));
      return track;
    });
    state.tracks = state.tracks.slice(0, 1);
    state.drummerTracks = []; state.controllerSequencers = []; state.arpeggiators = [];
    const model = migrateClipArrangement(state).model;
    model.lanes.sort((a, b) => Number(b.source === "score") - Number(a.source === "score"));
    const [piano, strings, melodic] = model.lanes;
    Object.assign(piano.clips[0], { id: "theme", name: "Opening phrase", nameIsExplicit: true, start: 4 * 20160 });
    Object.assign(strings.clips[0], { name: "Response", nameIsExplicit: true, start: 11 * 20160 });
    melodic.clips = [];
    model.end = 16 * 20160;
    const [instrument] = store.getState().sequencerInstruments;
    store.setState({
      sequencer: { ...state, clipArrangement: model },
      sequencerInstruments: [instrument, { ...instrument, id: "strings-rack", midiChannel: 2 }]
    });
  });
  const region = page.getByRole("region", { name: "Multitrack arranger" });
  const source = region.locator('[data-clip-lane="score-0"]'), target = region.locator('[data-clip-lane="score-1"]');
  const melodic = region.locator('[data-clip-lane]:not([data-clip-lane="score-0"]):not([data-clip-lane="score-1"])');
  const clip = region.locator('[data-arranger-clip="theme"]');
  const header = clip.locator("[data-clip-header]");
  const controls = page.getByRole("group", { name: "Arrangement changes" });
  const undo = controls.getByRole("button", { name: "Undo" });
  const redo = controls.getByRole("button", { name: "Redo" });
  const beatWidth = (await clip.boundingBox()).width / 4;
  const location = () => clip.evaluate(el => ({ lane: el.closest("[data-clip-lane]").dataset.clipLane, left: el.style.left }));
  const original = await location();
  async function dragTo(row, beats = 0) {
    const frame = await header.boundingBox();
    const box = await row.locator("[data-clip-timeline]").boundingBox();
    const x = frame.x + frame.width / 2;
    await page.mouse.move(x, frame.y + frame.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + beats * beatWidth, box.y + 18, { steps: 6 });
    await row.locator(".arranger-clip-drop").waitFor();
  }
  const checkOriginal = async () => {
    const at = await location();
    if (at.lane !== original.lane || at.left !== original.left) throw Error("Expected the original track and beat");
  };
  for (const [row, offset] of [[source, 4], [target, 0]]) {
    await page.keyboard.down("Alt");
    await dragTo(row, offset);
    await checkOriginal();
    if (row === target) await region.screenshot({ path: "screenshots/arranger-drag-copy.png" });
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await checkOriginal();
    const copy = row.locator('[data-arranger-clip]:not([data-arranger-clip="theme"])').filter({ hasText: "Opening phrase" });
    await copy.waitFor();
    const left = await copy.evaluate(el => parseFloat(el.style.left));
    if (Math.abs(left - parseFloat(original.left) - offset * beatWidth) > 1) throw Error("Incorrect copy position");
    await undo.click();
    await copy.waitFor({ state: "detached" });
    if (await undo.isEnabled()) throw Error("The copy took more than one undo step");
  }
  await dragTo(melodic);
  await melodic.getByText("Choose a track of the same sequencer type.").waitFor();
  await page.mouse.up();
  await checkOriginal();
  await dragTo(target, 7);
  await target.getByText("Another clip occupies this space.").waitFor();
  await page.mouse.up();
  await checkOriginal();
  if (await undo.isEnabled()) throw Error("Rejected drops added undo history");
  await dragTo(target);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await checkOriginal();
  await dragTo(target);
  await region.screenshot({ path: "screenshots/arranger-cross-track-move.png" });
  await page.mouse.up();
  let at = await location();
  if (at.lane !== "score-1" || at.left !== original.left) throw Error("Vertical drop changed the beat");
  if (await source.locator('[data-arranger-clip="theme"]').count()) throw Error("The source still contains the clip");
  await undo.click();
  await checkOriginal();
  if (await undo.isEnabled()) throw Error("The move took more than one undo step");
  await redo.click();
  await controls.getByRole("button", { name: "Save", exact: true }).click();
  await undo.click();
  await checkOriginal();
  await dragTo(target, 1.25);
  await page.mouse.up();
  at = await location();
  if (at.lane !== "score-1" || Math.abs(parseFloat(at.left) - parseFloat(original.left) - 1.25 * beatWidth) > 1)
    throw Error("Diagonal move lost its snapped beat");
}
