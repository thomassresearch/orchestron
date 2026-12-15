# Saving, Workspace Recovery and Defaults

**Navigation:** [Up](configuration.md) | [Previous](browser_clock_latency.md) | [Next](../appendix/appendix.md)

<a id="persistence-and-defaults"></a>

<a id="two-persistence-layers-important"></a>

<a id="1-library-data-explicit-save"></a>

<a id="2-app-state-snapshot-automatic"></a>

<a id="what-this-means-in-practice"></a>

<a id="default-new-patch-values"></a>

<a id="saved-mixes-and-older-performances"></a>

<a id="compile-status-vs-persistence"></a>

<a id="runtime-defaults"></a>

<a id="recommended-habits"></a>

Save library entries to keep and share your work. Workspace recovery helps you resume editing after a reload, but it does not replace saving an instrument or performance.

## Two kinds of saved state

| Action | What it keeps |
| --- | --- |
| Save in Instrument Design | The named instrument graph and its settings in the library |
| Save Performance | The project audio engine settings, rack, routes, mixer, instance settings and authored musical content |
| Automatic workspace recovery | Working context such as open instrument tabs, selected view, project engine settings, language and browser-clock preferences |
| Native Export | A portable editable instrument or performance bundle |

## Before leaving a session

1. Save instrument changes you want to keep in the library.
2. In Arrange, choose **Apply** to keep pending pattern and clip edits together. **Cancel** discards the pending batch.
3. Choose **Save Performance** to store the committed song, rack and mix in the selected [project folder](../performance/performance.md#choose-a-project-folder).
4. Export important work as a native bundle for a separate backup.

Recovered instrument tabs can contain unsaved graph edits. Musical and structural drafts are session-only: resolve them before reloading.

## What stays temporary

Selections, zoom, scroll and drafts survive view switches and panel collapse. New, Load and Import reset this temporary context. Auditions and arranger lane Mute/Solo are not saved music.

## If a save needs attention

When you save during playback, Orchestron also updates recovery with your current work. If recovery fails, the library copy is already saved. Leave the tab open while recovery retries, or load the saved item from the library after reopening the app.

A list refresh can fail after a save. You can keep editing and save again. The editor remembers the saved item even if the list is temporarily unavailable.

If another tab or a command-line tool changed the performance, Save keeps your edits open. Choose **Clone** to save your own copy, or load the latest version from the library. The same choice applies to an older recovered workspace that lacks the revision it originally opened.

Open **Project** and choose **Clone** to keep your draft under a new name. The copy stays in the selected folder. The other writer’s saved version remains available under its original name.

![The Project menu with Clone and a warning about a newer saved performance](../../screenshots/performance-revision-conflict.png)

## Compile and save

Compile checks a graph without saving it. Normal Save compiles first; templates may remain incomplete and are excluded from Perform. See [Patch Toolbar and Instrument Tabs](../instrument_design/patch_toolbar_and_tabs.md).

## New instrument defaults

New opens the starter chooser; Empty patch supplies a blank graph. Each instrument uses the current project’s engine settings. A new project starts at 48 kHz audio, a target control rate of 1,500 Hz and a 32-sample synthesis block. See [Audio Engine Settings](audio_engine_settings.md) before changing them.

Internal MIDI works without a keyboard. Select external MIDI explicitly when needed.

## Older performances and large saves

Supported older files receive defaults for settings they did not contain. Review the mixer and Master routes after import, then save a fresh native backup. Keep the original file until you have checked playback.

If a save or import reports a size limit, retain your current draft, reduce unnecessary material or assets, and try again. Server limits protect storage; a failed save is not confirmation that your library has been updated.

**Navigation:** [Up](configuration.md) | [Previous](browser_clock_latency.md) | [Next](../appendix/appendix.md)
