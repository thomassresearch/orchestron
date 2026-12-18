// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { song } from "../../../tests/songMaterialFixture";
import { QUARTER_TICKS as Q } from "../../lib/clipArranger/model";
import { captureClips, selectedClipSection } from "../../lib/clipArranger/clipboard";
import { arrangementHistoryStep, cancelArrangementEdits } from "../../store/arrangementEdits";
import { useAppStore } from "../../store/useAppStore";
import { freezeCapture, mime, SongMaterials } from "./SongMaterials";

const get = useAppStore.getState;
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

function setup() {
  const { state, material } = song();
  useAppStore.setState(state, true);
  const model = get().sequencer.clipArrangement!;
  const item = { ...material, id: "source", revision: 3, tags: ["calm"], notes: "Draft", source: "Lake",
    bpm: 122, tracks: 1, sounds: ["Sub"], preview: [[[0, Q]]], patchDefinitions: [{sourcePatchId: "sub", name: "Sub"}] };
  let matches = { sub: ["sub"] };
  const requests: { path: string; method: string; body: unknown }[] = [];
  let validate = () => {};
  let reject = false;
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url, "http://app.local");
    const path = pathname.replace(/^\/api/, "");
    const method = init.method ?? "GET";
    requests.push({ path: path + search, method, body: init.body ? JSON.parse(String(init.body)) : null });
    if (path === "/song-materials" && method === "GET") return Response.json([item]);
    if (path === "/song-materials/source" && method === "GET") return Response.json(item);
    if (path === "/song-materials/source/resolve") return Response.json(matches);
    if (path === "/performances/validate") validate();
    if (reject) return Response.json({ detail: "Rejected edit" }, { status: 409 });
    return Response.json({});
  });
  vi.stubGlobal("fetch", request);
  const clear = vi.fn(), selected = vi.fn(), drag = vi.fn();
  const props = { language: "english" as const, position: 32 * Q, clear, selected, drag };
  return { props, item, model, requests, request, reject: (value = true) => { reject = value; },
    changeMatch: () => { matches = { sub: ["different"] }; },
    onValidate: (callback: () => void) => { validate = callback; } };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  cancelArrangementEdits();
  useAppStore.setState(useAppStore.getInitialState(), true);
});

async function openLibrary() {
  fireEvent.click(button("Song Materials"));
  await screen.findByText("Groove");
}

it.each(["insert", "changed", "conflict", "rejected", "started"])("rechecks the reviewed material before placement on %s", async mode => {
  const flow = setup();
  const { props, model, requests } = flow;
  render(<SongMaterials {...props} />);
  await openLibrary();
  const history = get().sequencer.clipHistory;
  fireEvent.click(button("Insert at playhead"));
  const dialog = within(await screen.findByRole("dialog"));
  const insert = dialog.getByRole<HTMLButtonElement>("button", { name: "Insert" });
  expect(insert.disabled).toBe(false);
  if (mode === "changed") flow.onValidate(() => get().setSequencerBpm(153));
  if (mode === "started") flow.onValidate(() => useAppStore.setState({ activeSessionState: "running" }));
  if (mode === "conflict") flow.changeMatch();
  if (mode === "rejected") flow.reject();
  fireEvent.click(insert);
  if (mode !== "insert") {
    const message = mode === "rejected" ? "Rejected edit" : mode === "started" ? "Stop the engine" : "destination changed";
    expect((await dialog.findByRole("alert")).textContent).toContain(message);
    expect(get().sequencer.clipArrangement).toEqual(model);
    expect(get().sequencer.clipHistory).toBe(history);
    expect(props.selected).not.toHaveBeenCalled();
    expect(requests.some(r => r.path === "/performances/validate")).toBe(mode !== "conflict");
    if (mode === "changed") expect(get().sequencer.timing.tempoBPM).toBe(153);
    return;
  }
  await waitFor(() => expect(props.selected).toHaveBeenCalledOnce());
  const placed = get().sequencer.clipArrangement!;
  expect(placed.lanes[0].clips.length).toBeGreaterThan(model.lanes[0].clips.length);
  expect(requests.filter(r => r.path.endsWith("/resolve"))).toHaveLength(3);
  expect(requests.find(r => r.path === "/performances/validate")?.body).toMatchObject({
    config: { sequencer: { clipArrangement: { end: placed.end } } },
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => arrangementHistoryStep(false));
  expect(get().sequencer.clipArrangement).toEqual(model);
  act(() => arrangementHistoryStep(true));
  expect(get().sequencer.clipArrangement).toEqual(placed);
});

it("uses a revision for metadata and deletion, retaining a rejected edit and canceling stale search results", async () => {
  const { props, request, requests, item, reject } = setup();
  render(<SongMaterials {...props} />);
  await openLibrary();
  const article = screen.getByRole("article");
  const transfer = { setData: vi.fn() };
  fireEvent.dragStart(article, { dataTransfer: transfer });
  expect(transfer.setData).toHaveBeenCalledWith(mime, "source");
  expect(props.drag).toHaveBeenCalledWith(expect.objectContaining({ revision: 3 }));
  fireEvent.dragEnd(article);
  expect(props.drag).toHaveBeenLastCalledWith();
  let finish!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "g" } });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "gr" } });
  await act(async () => finish(Response.json([{ ...item, name: "Older result" }])));
  expect(screen.queryByText("Older result")).toBeNull();
  fireEvent.click(button("Edit"));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "   Shore   " } });
  fireEvent.change(dialog.getByLabelText("Tags"), { target: { value: " calm, , A " } });
  reject();
  fireEvent.click(button("Save"));
  expect((await dialog.findByRole("alert")).textContent).toContain("Rejected edit");
  expect(dialog.getByDisplayValue(/Shore/)).toBeTruthy();
  expect(requests.find(r => r.method === "PATCH")).toEqual({ method: "PATCH", path: "/song-materials/source?revision=3",
    body: { name: "Shore", tags: ["calm", "A"], notes: "Draft" } });
  reject(false);
  fireEvent.click(button("Save"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(button("Edit"));
  fireEvent.click(button("Delete"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(requests.find(r => r.method === "DELETE")?.path).toBe("/song-materials/source?revision=3");
});

it("retains one operation ID when retrying an independent patterns-only capture", async () => {
  const { model, props, requests, reject } = setup();
  const range = selectedClipSection(model, new Set(model.lanes[0].clips.map(c => c.id)));
  const capture = freezeCapture(get(), model, captureClips(model, get().sequencer, range), undefined, "v1");
  render(<SongMaterials {...props} action={{ capture }} />);
  fireEvent.click(screen.getByLabelText("Patterns only"));
  reject();
  fireEvent.click(button("Save"));
  await screen.findByRole("alert");
  reject(false);
  fireEvent.click(button("Save"));
  await waitFor(() => expect(props.clear).toHaveBeenCalledOnce());
  const writes = requests.filter(r => r.path === "/song-materials" && r.method === "POST");
  expect(writes).toHaveLength(2);
  expect(writes[0].body).toEqual(writes[1].body);
  expect(writes[0].body).toMatchObject({ operationId: expect.any(String), checkpoint: "v1", patterns: true, racks: [] });
  expect(get().sequencer.clipArrangement).toEqual(model);
});
