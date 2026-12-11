# Orchestron User Manual

**Navigation:** [Next](getting_started.md)

<a id="interactive-architecture-guide"></a>

<a id="scope"></a>

<a id="reading-order"></a>

<a id="instrument-design"></a>

<a id="performance"></a>

<a id="configuration"></a>

<a id="appendix"></a>

<a id="feature-coverage-map"></a>

<a id="file-format-quick-reference"></a>

Orchestron lets you build instruments, arrange music and perform it in your browser. You can start with a built-in instrument, import a supplied sound, or build your own patch with native Csound opcodes and Orchestron virtual opcodes.

## Start here

Follow [Getting Started](getting_started.md) to make a sound and save a short performance. No external MIDI keyboard or existing instrument library is required. If Orchestron is not running yet, use the [installation and startup instructions](../README.md#install-and-open-orchestron).

The header gives access to the two workspaces and their settings.

- **Instrument Design** creates, edits and saves individual instruments and effects.
- **Perform** has three views. Build the song in **Arrange** and launch pads in **Live**. Under **Mix**, choose **Mixer** for levels, **Rack** for instrument assignments or **Routing** for connections. Each view remembers where you were.
- The **Audio settings** gear opens project engine settings and browser playback preferences from either workspace. The adjacent language menu changes the interface and integrated help.

## Manual contents

<!-- manual-contents:start -->
- [Getting Started](getting_started.md)
- [Instrument Design](instrument_design/instrument_design.md)
- [Performance](performance/performance.md)
- [Working with Supplied Instruments and Effects](supplied_workflows.md)
- [Configuration](configuration/configuration.md)
- [Appendix: Optional Authoring Tools](appendix/appendix.md)
<!-- manual-contents:end -->

For individual sounds, control settings and editable graphs, open the companion [Instrument and Effect Guide](supplied/supplied.md).

## Musical terms

| Term | Meaning in Orchestron |
| --- | --- |
| Instrument or patch | A saved graph that generates or processes sound. “Patch” is used in some controls and file formats. |
| Rack instance | One use of a saved instrument in a performance, with its own channel, controls and mixer settings. |
| Performance | A saved setup containing instruments, routes, mixer settings and musical material. |
| Track | A lane in the arranger assigned to a source of notes or controller values. |
| Pattern | Musical content such as a melody, drum rhythm or controller curve. |
| Clip | A window that places patterns or phrases on the song timeline; trimming the window retains the underlying content. |
| Arrangement | The song order and timing of clips across tracks. |
| Audition | Temporary playback used to hear an instrument or musical draft before saving it. |
| Workspace | The current editing context. Some workspace state is recovered after reload, but it is not a substitute for saving library entries. |

<a id="save-and-share"></a>

For backups and sharing, see [saving and recovery](configuration/persistence_and_defaults.md), [instrument files](instrument_design/instrument_import_export.md), and [performance files](performance/performance_import_export.md).

**Navigation:** [Next](getting_started.md)
