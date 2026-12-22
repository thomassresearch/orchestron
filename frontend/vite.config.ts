import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { opcodeDocsChunkName, opcodeDocsChunks } from "./build/opcodeDocsChunks.mjs";

const DOCS_SHARED_PATTERNS = [
  "/src/components/DocumentationModalFrame.tsx",
  "/src/components/MarkdownRenderer.tsx",
  "/src/lib/documentationUi.ts"
];

const HELP_DOCS_PATTERNS = [
  "/src/lib/documentation.ts",
  "/src/lib/helpDocumentation",
  "/src/components/HelpDocumentationModal.tsx"
];

const OPCODE_DOCS_PATTERNS = [
  "/src/lib/opcodeDocumentation.ts",
  "/src/lib/opcodeDocDetails.json",
  "/src/components/OpcodeDocumentationModal.tsx"
];

const REACT_VENDOR_PATTERNS = ["node_modules/react", "node_modules/react-dom", "node_modules/scheduler"];

function matchesAnyPattern(id: string, patterns: string[]): boolean {
  return patterns.some((pattern) => id.includes(pattern));
}

function chunkName(id: string): string | undefined {
  const opcodeDataChunk = opcodeDocsChunkName(id);
  if (opcodeDataChunk) return opcodeDataChunk;

  // Keep the large built-in template independently cacheable without changing its synchronous API.
  if (id.endsWith("/examples/instruments/template/analog_drumkit.patch.json")) {
    return "drumkit-template";
  }

  if (/\/src\/components\/sequencer\/[^/]+Copy\.ts$/.test(id)) {
    return "sequencer-translations";
  }

  if (
    /\/src\/components\/sequencer\/(?:Markov[^/]+\.tsx|useMarkovAudition\.ts)$/.test(id) ||
    id.endsWith("/src/lib/markovPattern.ts")
  ) {
    return "markov-generator";
  }

  // Keep the store independently cacheable when tree shaking changes shared chunk boundaries.
  if (/\/src\/store\/(appStore[^/]+|useAppStore)\.ts$/.test(id)) {
    return "workspace-store";
  }

  // Keep Score's UI separate from the transport shared with the app shell.
  if (/\/src\/components\/sequencer\/(ScoreEditor|ScoreSequencers|EditableHarmony|VocalEditor|LyricStrip|SingerPronunciation|PhonePicker|VocalExpression|VocalCurve)\.tsx$/.test(id)) {
    return "score-editor";
  }

  // Keep the arpeggiator editor independently cacheable within Perform.
  if (id.endsWith("/src/components/sequencer/ArpeggiatorEditor.tsx")) {
    return "arpeggiator-editor";
  }

  // Keep the editor deferred with Perform. The app shell imports other modules in this directory.
  if (/\/src\/components\/clipArranger\/(ClipArranger|StructureEditor)\.tsx$/.test(id)) {
    return "clip-arranger";
  }

  if (matchesAnyPattern(id, DOCS_SHARED_PATTERNS)) {
    return "docs-shared";
  }

  // Bundle the larger standalone sequencer references separately from the help catalog.
  if (/\/src\/lib\/helpDocumentation(?:Arpeggiator|ClipArranger|Score)\.ts$/.test(id)) {
    return "help-docs-sequencer-topics";
  }

  // Keep the help catalog and modal deferred until Help opens.
  if (matchesAnyPattern(id, HELP_DOCS_PATTERNS)) {
    return "help-docs";
  }

  if (matchesAnyPattern(id, OPCODE_DOCS_PATTERNS)) {
    return "opcode-docs";
  }

  if (matchesAnyPattern(id, REACT_VENDOR_PATTERNS)) {
    return "react-vendor";
  }

  return undefined;
}

export default defineConfig(({ command }) => ({
  base: command === "build" ? "/client/" : "/",
  plugins: [react(), opcodeDocsChunks()],
  build: {
    rolldownOptions: {
      // Manual chunks exclude dependencies below; preserve initialization order across chunk cycles.
      preserveEntrySignatures: "allow-extension",
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          // Shared UI helpers must not pull their documentation consumers into startup imports.
          includeDependenciesRecursively: false,
          groups: [
            // Both views use the viewport. Keep editor-only plugins and their styling
            // out of this chunk so loading Perform cannot initialize AudioGraphEditor.
            {
              name: "rete-vendor",
              test: /node_modules\/rete(-area-plugin)?\//,
              includeDependenciesRecursively: true
            },
            { name: chunkName }
          ]
        }
      }
    }
  },
  server: {
    host: "0.0.0.0",
    port: 5173
  }
}));
