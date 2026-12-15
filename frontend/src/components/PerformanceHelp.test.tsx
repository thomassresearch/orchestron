// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { migrateClipArrangement } from "../lib/clipArranger/migration";
import { clipCopy } from "./clipArranger/copy";
import { documentationUiCopy } from "../lib/documentationUi";
import type { GuiLanguage, HelpDocId } from "../types";
import { INITIAL_PANEL_COLLAPSE_STATE } from "./CollapsiblePanel";
import { HelpDocumentationModal } from "./HelpDocumentationModal";
import { SequencerPage } from "./SequencerPage";
import type { SequencerPageProps } from "./sequencer/sequencerPageContracts";

function actions<T>(): T { return new Proxy({}, { get: () => vi.fn() }) as T; }
function Page({ language, workspace = false }: { language: GuiLanguage; workspace?: boolean }) {
  const sequencer = useAppStore(s => s.sequencer);
  const [help, setHelp] = useState<HelpDocId | null>(null);
  return <>
    <SequencerPage performWorkspace={workspace} onHelpRequest={setHelp} collapsedPanels={INITIAL_PANEL_COLLAPSE_STATE} onPanelCollapsedChange={() => {}}
      instrumentActions={actions()} transportActions={actions()} melodicTrackActions={actions()}
      drummerTrackActions={actions()} pianoRollActions={actions()} midiControllerActions={actions()}
      controllerSequencerActions={actions()} arpeggiatorActions={actions()} performanceActions={actions()}
      data={{ guiLanguage: language, patches: [], performances: [], instrumentBindings: [], sequencer,
        sequencerTransportSubunit: 0, currentPerformanceId: null, performanceName: "Help test", performanceDescription: "",
        instrumentsRunning: false, sessionState: "stopped", midiInputName: null, transportError: null } as SequencerPageProps["data"]} />
    {help && <HelpDocumentationModal helpDocId={help} guiLanguage={language} onClose={() => setHelp(null)} />}
  </>;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  useAppStore.setState(useAppStore.getInitialState(), true);
  const sequencer = structuredClone(useAppStore.getState().sequencer);
  sequencer.tracks[0].padLoopEnabled = true;
  sequencer.tracks[0].padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  sequencer.clipArrangement = migrateClipArrangement(sequencer).model!;
  useAppStore.setState({ sequencer });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const cases = [
  ["english", "Mixer", "Multitrack Arranger", "Create a track and clip", "Feedback loops"],
  ["german", "Mischpult", "Mehrspur-Arranger", "Spur und Clip anlegen", "Rückkopplungsschleifen"],
  ["french", "Mixeur", "Arrangeur multipiste", "Créer une piste et un clip", "Boucles audio"],
  ["spanish", "Mezclador", "Arreglador multipista", "Crear una pista y un clip", "Bucles de audio"]
] as const;

const workspaceTopics = [
  ["english", "Project and song transport", "Load and save a performance", ["Arrange", "Live", "Mix"], ["Mixer", "Rack", "Routing"]],
  ["german", "Projekt und Songtransport", "Performance laden und speichern", ["Arrangement", "Live", "Mix"], ["Mischpult", "Rack", "Routing"]],
  ["french", "Projet et lecture du morceau", "Charger et enregistrer une performance", ["Arrangement", "Live", "Mixage"], ["Mixeur", "Rack", "Routage"]],
  ["spanish", "Proyecto y reproducción de la canción", "Cargar y guardar una interpretación", ["Arreglo", "En vivo", "Mezcla"], ["Mezclador", "Rack", "Rutas"]]
] as const;

it.each(workspaceTopics)("opens the project, view and Mix page topics from their own rows in %s", async (language, project, loadAndSave, views, pages) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  useAppStore.setState({ guiLanguage: language });
  const { container } = render(<Page language={language} workspace />);
  const help = documentationUiCopy(language).help;
  const viewNavigation = await screen.findByRole("navigation");
  const song = useAppStore.getState().sequencer;

  function openTopic(row: HTMLElement, title: string, section?: string) {
    fireEvent.click(within(row).getByRole("button", { name: new RegExp(`^${help} · `) }));
    const dialog = screen.getByRole("dialog", { name: help });
    expect(within(dialog).getByRole("heading", { level: 2, name: title })).toBeTruthy();
    if (section) expect(within(dialog).getByRole("heading", { name: section })).toBeTruthy();
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  }

  for (const view of views) {
    const tab = within(viewNavigation).getByRole("button", { name: view });
    fireEvent.click(tab);
    openTopic(container.querySelector(".ws-control-band")!, project, loadAndSave);
    openTopic(viewNavigation, view);
    expect(tab.getAttribute("aria-pressed")).toBe("true");
  }
  const pageNavigation = screen.getAllByRole("navigation")[1];
  for (const page of pages) {
    const tab = within(pageNavigation).getByRole("button", { name: page });
    fireEvent.click(tab);
    openTopic(pageNavigation, page);
    openTopic(viewNavigation, views[2]);
    expect(tab.getAttribute("aria-pressed")).toBe("true");
  }
  const keyboard = container.querySelector<HTMLButtonElement>("[data-keyboard-toggle]")!;
  if (keyboard.getAttribute("aria-pressed") !== "true") fireEvent.click(keyboard);
  const chordHeading = { english: "Autochord", german: "Autoakkord", french: "Accord automatique", spanish: "Acorde automático" };
  openTopic(container.querySelector(".ws-keyboard")!, "Piano Rolls", chordHeading[language]);
  expect(useAppStore.getState().sequencer).toBe(song);
});

it.each(cases)("offers explicit conversion in %s by default and hides it for the legacy override", language => {
  vi.stubEnv("VITE_CLIP_ARRANGER", undefined);
  useAppStore.setState(state => ({ sequencer: { ...state.sequencer, clipArrangement: undefined } }));
  const view = render(<Page language={language} />);
  const name = clipCopy(language).convertToClips;
  expect(screen.getByRole("button", { name })).toBeTruthy();
  expect(useAppStore.getState().sequencer.clipArrangement).toBeUndefined();
  vi.stubEnv("VITE_CLIP_ARRANGER", "0");
  view.rerender(<Page language={language} />);
  expect(screen.queryByRole("button", { name })).toBeNull();
});

it.each([undefined, "0"])("shows the clip arranger for saved clips with VITE_CLIP_ARRANGER=%s", flag => {
  vi.stubEnv("VITE_CLIP_ARRANGER", flag);
  render(<Page language="english" />);
  expect(screen.getByRole("region", { name: /Multitrack arranger/i })).toBeTruthy();
  expect(screen.getByRole("button", { name: "＋ Add track…" })).toBeTruthy();
});

it.each(cases)("opens Mixer help in %s while expanded and collapsed without toggling or changing the mix", (language, title, _arranger, _intro, feedback) => {
  useAppStore.setState({ guiLanguage: language });
  render(<Page language={language} />);
  const ui = documentationUiCopy(language), summary = screen.getByText(title, { selector: "summary" });
  const details = summary.closest("details")!;
  const button = within(details.parentElement!).getByRole("button", { name: ui.showDocumentation });
  const before = useAppStore.getState().sequencer;
  for (const open of [true, false]) {
    act(() => { details.open = open; fireEvent(details, new Event("toggle")); });
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: title })).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: feedback })).toBeTruthy();
    expect(details.open).toBe(open);
    fireEvent.click(within(dialog).getByRole("button", { name: ui.close }));
    expect(screen.queryByRole("dialog")).toBeNull();
  }
  expect(useAppStore.getState().sequencer).toBe(before);
});

it.each(cases)("opens clip-specific Arranger help in %s and dismisses it with Escape", (language, _mixer, title, intro) => {
  useAppStore.setState({ guiLanguage: language });
  render(<Page language={language} />);
  const ui = documentationUiCopy(language);
  const arranger = screen.getByRole("region", { name: new RegExp(title, "i") });
  const before = useAppStore.getState().sequencer;
  fireEvent.click(within(arranger).getByRole("button", { name: ui.showDocumentation }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: title })).toBeTruthy();
  expect(within(dialog).getByRole("heading", { name: intro })).toBeTruthy();
  const tabs = within(dialog).getAllByRole("tab");
  const last = tabs[tabs.length - 1];
  fireEvent.keyDown(tabs[0], { key: "End" });
  expect(document.activeElement).toBe(last);
  expect(last.getAttribute("aria-selected")).toBe("true");
  expect(within(dialog).getByRole("tabpanel", { name: last.textContent! }).querySelector("p")).toBeTruthy();
  fireEvent.change(within(dialog).getByRole("combobox", { name: ui.topics }), { target: { value: "0" } });
  expect(within(dialog).getByRole("tabpanel", { name: intro })).toBeTruthy();
  expect(dialog.textContent).not.toContain("Playback source");
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(useAppStore.getState().sequencer).toBe(before);
});

it.each(cases)("keeps every legacy arranger topic reachable in %s", (language) => {
  render(<HelpDocumentationModal helpDocId="sequencer_multitrack_arranger" guiLanguage={language} onClose={() => {}} />);
  const dialog = within(screen.getByRole("dialog"));
  const tabs = dialog.getAllByRole("tab");
  for (const tab of tabs) {
    fireEvent.click(tab);
    const panel = dialog.getByRole("tabpanel", { name: tab.textContent! });
    expect(panel.querySelector("p")).toBeTruthy();
  }
  fireEvent.keyDown(tabs[tabs.length - 1], { key: "ArrowDown" });
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
});

const rackHelpCases = [
  ["english", "Instrument Rack", "Performance Controllers", "Requires restart", /both CSD exports reproduce sequenced CC changes/],
  ["german", "Instrument-Rack", "Performance-Regler", "Neustart erforderlich", /CSD-Exporte geben sequenzierte CC-Änderungen wieder/],
  ["french", "Rack instrument", "Réglages de performance", "Redémarrage requis", /exports CSD reproduisent les mouvements CC/],
  ["spanish", "Rack de instrumentos", "Controles de interpretación", "Requiere reiniciar", /exportaciones CSD reproducen los cambios CC/]
] as const;

it.each(rackHelpCases)("explains how to use continuous controls in %s rack help", (language, title, controllerTitle, restart, exportTiming) => {
  useAppStore.setState({ guiLanguage: language });
  render(<Page language={language} />);
  const rack = screen.getByRole("button", { name: title }).closest("section")!;
  const ui = documentationUiCopy(language);
  fireEvent.click(within(rack).getByRole("button", { name: ui.showDocumentation }));
  const dialog = within(screen.getByRole("dialog"));
  const heading = dialog.getByRole("heading", { name: controllerTitle });
  expect(dialog.getByText(restart, { selector: "strong" })).toBeTruthy();
  expect(dialog.getByText(exportTiming)).toBeTruthy();
  for (let block = heading.nextElementSibling; block && block.tagName !== "H3"; block = block.nextElementSibling) {
    expect(block.textContent).not.toMatch(/9007199254740991|[IK]-rate/i);
  }
  expect(dialog.queryByRole("heading", { name: /^(perf_controller|Autopanner)$/ })).toBeNull();
});
