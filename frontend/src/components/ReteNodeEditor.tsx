import { confirmDelete } from "../lib/confirmDelete";
import { Dx7VoiceEditor } from "./Dx7VoiceEditor";
import { dx7Copy } from "../lib/dx7Copy";
import { inputFormulasByNode, nodeInputPresentation } from "../lib/graphInputPresentation";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createReteViewportScrollbars } from "./reteViewportScrollbars";

import { ClassicPreset, NodeEditor } from "rete";
import { AreaExtensions, AreaPlugin } from "rete-area-plugin";
import { GraphInputField } from "./GraphInputField";
import { getDOMSocketPosition } from "rete-render-utils";
import { GraphZoom } from "./GraphZoom";
import { ConnectionPlugin, Presets as ConnectionPresets } from "rete-connection-plugin";
import { Presets as ReactPresets, ReactPlugin } from "rete-react-plugin";

import { FormulaPalette } from "./FormulaPalette";
import {
  formulaInsertion,
  type FormulaRate,
  tokenizeGraphFormula,
  type GraphFormulaToken
} from "../lib/graphFormula";
import { resolveInputValue, resetInputValue, saveInputValue, validateInputValue, numericInputLiteral, type InputValueState } from "../lib/inputValue";
import { describeInputValue, inputValueCopy } from "../lib/inputValueCopy";
import { getGenNodeConfig, setGenNodeConfig, type GenNodeConfig } from "../lib/genNodeConfig";
import { getSfloadNodeConfig, setSfloadNodeConfig, type SfloadNodeConfig } from "../lib/sfloadNodeConfig";
import { getDraggedOpcodeName, hasDraggedOpcode, getActiveDraggedOpcode, clearDraggedOpcode } from "../lib/opcodeDragDrop";
import { readGraphEditorState, writeGraphEditorState, type GraphSelection, type GraphViewport } from "../lib/graphEditorState";
import { controlFlowCopy } from "../lib/controlFlowCopy";
import type { BranchLayout, BranchTarget } from "../lib/branchLayout";
import { createReteBranchController, type ReteBranchController, type BranchRegionLabel, type BranchEditorActions } from "./reteBranchController";
import { PerformanceControllerEditor } from "./PerformanceControllerEditor";
import { Fm6VoiceEditor } from "./Fm6VoiceEditor";
import { fm6Copy } from "../lib/fm6Copy";
import { FM6, fm6Voice } from "../lib/fm6";
import { performanceControllerCopy } from "../lib/performanceControllerCopy";
import { GenThumbnail } from "./GenVisualizer";
import { genText } from "../lib/genLabels";
import { GenNodeEditorModal, GEN_EDITOR_COPY } from "./GenNodeEditorModal";
import { SfloadNodeEditorModal, adsynEditorCopy } from "./SfloadNodeEditorModal";
import type { Connection, GuiLanguage, NodePosition, OpcodeSpec, PatchGraph, PortSpec, SignalType } from "../types";

type EditorHandle = {
  destroy: () => void;
};

export type EditorSelection = GraphSelection;

export interface ReteNodeEditorProps {
  nodeTitles?: Record<string, string>;
  renderNodeActions?: (id: string) => ReactNode;
  selectionMapping?: { canonical: (selection: EditorSelection) => EditorSelection; display: (selection: EditorSelection) => EditorSelection };
  regions?: BranchRegionLabel[];
  branchActions?: BranchEditorActions;
  readOnlyInputs?: Set<string>;
  readOnlyInputLabel?: string;
  guiLanguage: GuiLanguage;
  graph: PatchGraph;
  graphLabel?: string;
  continuous?: boolean;
  opcodes: OpcodeSpec[];
  viewportKey: string;
  onGraphChange: (graph: PatchGraph, options?: { positionedMembers?: boolean; voiceNodeId?: string }) => void;
  onSelectionChange: (selection: EditorSelection) => void;
  onAddOpcodeAtPosition?: (opcode: OpcodeSpec, position: NodePosition, target?: BranchTarget) => void;
  onOpcodeHelpRequest?: (opcodeName: string) => void;
  opcodeHelpLabel?: string;
  onDeleteSelection?: () => void;
  canDeleteSelection?: boolean;
  deleteSelectionLabel?: string;
}

type ReteEditorCopy = {
  coefficients: string;
  showDocumentation: string;
  deleteSelectedElements: string;
  selectElementsToDelete: string;
  zoomOut: string;
  zoomIn: string;
  scrollGraphHorizontally: string;
  scrollGraphVertically: string;
  fitFullGraphInView: string;
  fit: string;
  inputFormulaAssistant: string;
  close: string;
  connectedInputs: string;
  insertOperator: string;
  insertNumber: string;
  numberPlaceholder: string;
  add: string;
  formulaPlaceholder: string;
  tokenSelection: string;
  noTokensYet: string;
  deleteSelection: string;
  cancel: string;
  sourceLabel: string;
  sourcePrefix: string;
  opcodePrefix: string;
  portIdPrefix: string;
};

const RETE_EDITOR_COPY: Record<GuiLanguage, ReteEditorCopy> = {
  english: {
    coefficients: "Coefficients (b0…, a1…)",
    scrollGraphHorizontally: "Scroll graph horizontally",
    scrollGraphVertically: "Scroll graph vertically",
    showDocumentation: "Show documentation",
    deleteSelectedElements: "Delete selected elements",
    selectElementsToDelete: "Select elements to delete",
    zoomOut: "Zoom out",
    zoomIn: "Zoom in",
    fitFullGraphInView: "Fit full graph in view",
    fit: "Fit",
    inputFormulaAssistant: "Input Formula Assistant",
    close: "Close",
    connectedInputs: "Connected Inputs",
    insertOperator: "Insert Operator",
    insertNumber: "Insert Number",
    numberPlaceholder: "e.g. 0.5",
    add: "Add",
    formulaPlaceholder: "Example: in1 + (in2 * 0.5)",
    tokenSelection: "Token Selection (click to select range)",
    noTokensYet: "No tokens yet.",
    deleteSelection: "Delete Selection",
    cancel: "Cancel",
    sourceLabel: "Source node",
    sourcePrefix: "Source",
    opcodePrefix: "Opcode",
    portIdPrefix: "Port id"
  },
  german: {
    coefficients: "Koeffizienten (b0…, a1…)",
    scrollGraphHorizontally: "Graph horizontal scrollen",
    scrollGraphVertically: "Graph vertikal scrollen",
    showDocumentation: "Dokumentation anzeigen",
    deleteSelectedElements: "Ausgewaehlte Elemente loeschen",
    selectElementsToDelete: "Elemente zum Loeschen auswaehlen",
    zoomOut: "Herauszoomen",
    zoomIn: "Hereinzoomen",
    fitFullGraphInView: "Gesamten Graph einpassen",
    fit: "Einpassen",
    inputFormulaAssistant: "Eingangs-Formelassistent",
    close: "Schliessen",
    connectedInputs: "Verbundene Eingaenge",
    insertOperator: "Operator einfuegen",
    insertNumber: "Zahl einfuegen",
    numberPlaceholder: "z.B. 0.5",
    add: "Hinzufuegen",
    formulaPlaceholder: "Beispiel: in1 + (in2 * 0.5)",
    tokenSelection: "Token-Auswahl (klicken, um Bereich zu markieren)",
    noTokensYet: "Noch keine Tokens.",
    deleteSelection: "Auswahl loeschen",
    cancel: "Abbrechen",
    sourceLabel: "Quell-Node",
    sourcePrefix: "Quelle",
    opcodePrefix: "Opcode",
    portIdPrefix: "Port-ID"
  },
  french: {
    coefficients: "Coefficients (b0…, a1…)",
    scrollGraphHorizontally: "Faire défiler le graphe horizontalement",
    scrollGraphVertically: "Faire défiler le graphe verticalement",
    showDocumentation: "Afficher la documentation",
    deleteSelectedElements: "Supprimer les elements selectionnes",
    selectElementsToDelete: "Selectionnez des elements a supprimer",
    zoomOut: "Zoom arriere",
    zoomIn: "Zoom avant",
    fitFullGraphInView: "Adapter tout le graphe",
    fit: "Ajuster",
    inputFormulaAssistant: "Assistant de formule d'entree",
    close: "Fermer",
    connectedInputs: "Entrees connectees",
    insertOperator: "Inserer operateur",
    insertNumber: "Inserer nombre",
    numberPlaceholder: "ex. 0.5",
    add: "Ajouter",
    formulaPlaceholder: "Exemple: in1 + (in2 * 0.5)",
    tokenSelection: "Selection de tokens (cliquer pour selectionner une plage)",
    noTokensYet: "Aucun token pour le moment.",
    deleteSelection: "Supprimer la selection",
    cancel: "Annuler",
    sourceLabel: "Noeud source",
    sourcePrefix: "Source",
    opcodePrefix: "Opcode",
    portIdPrefix: "ID port"
  },
  spanish: {
    coefficients: "Coeficientes (b0…, a1…)",
    scrollGraphHorizontally: "Desplazar el grafo horizontalmente",
    scrollGraphVertically: "Desplazar el grafo verticalmente",
    showDocumentation: "Mostrar documentacion",
    deleteSelectedElements: "Eliminar elementos seleccionados",
    selectElementsToDelete: "Selecciona elementos para eliminar",
    zoomOut: "Alejar zoom",
    zoomIn: "Acercar zoom",
    fitFullGraphInView: "Ajustar grafo completo",
    fit: "Ajustar",
    inputFormulaAssistant: "Asistente de formula de entrada",
    close: "Cerrar",
    connectedInputs: "Entradas conectadas",
    insertOperator: "Insertar operador",
    insertNumber: "Insertar numero",
    numberPlaceholder: "p.ej. 0.5",
    add: "Agregar",
    formulaPlaceholder: "Ejemplo: in1 + (in2 * 0.5)",
    tokenSelection: "Seleccion de tokens (clic para seleccionar rango)",
    noTokensYet: "Aun no hay tokens.",
    deleteSelection: "Eliminar seleccion",
    cancel: "Cancelar",
    sourceLabel: "Nodo fuente",
    sourcePrefix: "Fuente",
    opcodePrefix: "Opcode",
    portIdPrefix: "ID de puerto"
  }
};

const CONSTANT_OPCODES = new Set(["const_a", "const_i", "const_k", "const_s"]);
class CoefficientListControl extends ClassicPreset.InputControl<"text"> {}
const CONST_S_DEFAULT_VALUE = "string";
const CONST_S_MAX_LENGTH = 50;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;

type ViewportTransform = GraphViewport;

const CATEGORY_ACCENTS: Record<string, string> = {
  oscillator: "#a3dbc6", envelope: "#a3dbc6", filter: "#edb4af", midi: "#a6caf1",
  constants: "#ccd0dd", control_flow: "#cbbbf1", audio: "#a0d6dc"
};

const CONSTANT_INPUT_CSS = `
  color-scheme: light;
  background: #ffffff !important;
  color: #000000 !important;
  -webkit-text-fill-color: #000000 !important;
  border: 1px solid #475569 !important;
  opacity: 1 !important;
  font-size: 14px !important;
  font-weight: 700 !important;
  line-height: 1.2 !important;
  caret-color: #000000 !important;
  &::placeholder {
    color: #64748b !important;
    opacity: 1 !important;
  }
`;

type SocketGlyphProps = {
  optional: boolean;
  endpoint: string;
  connected: boolean;
  label: string;
  title?: string;
  hasStoredValue?: boolean;
  onDoubleClick?: () => void;
};

function SocketGlyph({ optional, endpoint, connected, label, title, hasStoredValue, onDoubleClick }: SocketGlyphProps) {
  const showValueHighlight = hasStoredValue === true;
  return (
    <div
      className="graph-socket" data-endpoint={endpoint} data-connected={connected || undefined}
      tabIndex={0} role={onDoubleClick ? "button" : "group"} aria-label={label}
      onKeyDown={e => { if (onDoubleClick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onDoubleClick(); } }}
      onDoubleClick={(event) => {
        if (!onDoubleClick) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onDoubleClick();
      }}
    >
      <div
        title={title}
        style={{
          display: "inline-block",
          cursor: "pointer",
          border: showValueHighlight ? "1px solid #dcfce7" : "1px solid #f8fafc",
          borderRadius: "12px",
          width: "17px",
          height: "17px",
          verticalAlign: "middle",
          boxSizing: "border-box",
          background: showValueHighlight ? "#40c98d" : connected ? "#81a7c2" : optional ? "#293b52" : "#778d9f",
          opacity: showValueHighlight ? 1 : optional ? 0.62 : 1,
          boxShadow: showValueHighlight ? "0 0 0 2px rgba(34, 197, 94, 0.35)" : "none"
        }}
      />
    </div>
  );
}

function NonInteractiveConnection(props: any) {
  return <span data-pseudo-connection style={{ pointerEvents: "none" }}>
    <ReactPresets.classic.Connection {...props} styles={() => "pointer-events: none;"} />
  </span>;
}

function socketForType(sockets: Record<SignalType, ClassicPreset.Socket>, type: SignalType) {
  return sockets[type];
}

function connectionKey(connection: Connection): string {
  return `${connection.from_node_id}|${connection.from_port_id}|${connection.to_node_id}|${connection.to_port_id}`;
}

function normalizeConstStringValue(value: string): string {
  const sanitized = value
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .replace(/^[0-9_]+/, "")
    .slice(0, CONST_S_MAX_LENGTH);
  return sanitized.length > 0 ? sanitized : CONST_S_DEFAULT_VALUE;
}

function normalizeConstantControlValue(opcode: string, value: string): string {
  if (opcode === "const_s") {
    return normalizeConstStringValue(value);
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? "0" : trimmed;
}

function nodeCssForCategory(category: string | undefined, selected: boolean): string {
  const accent = CATEGORY_ACCENTS[category ?? ""] ?? "#b8c9e3";
  return `
    background: #172537; border: 1.5px solid ${selected ? "#9ce9fa" : "#506279"}; border-radius: 7px;
    ${selected ? "box-shadow: 0 0 0 2px #75d9f2;" : ""}
    &:hover { background: #1b2b3e; }
    .title { background: ${accent}; border-radius: 5px 5px 0 0; color: #102130; font: 700 16px/1.2 system-ui; padding: 6px 27px 6px 9px; overflow-wrap: anywhere; }
    .input-title, .output-title { color: #edf4fb; font: 500 14px/1.25 system-ui; margin: 3px 5px; }
    .input:has(.graph-input-field) { display: flex; align-items: center; }
    .input:has(.graph-input-field) .input-title { flex: 1; min-width: 0; }
  `;

}

function graphStructureKey(graph: PatchGraph): string {
  const nodePart = graph.nodes.map((node) => `${node.id}:${node.opcode}`).join(";");
  const connectionPart = graph.connections
    .map(
      (connection) =>
        `${connection.from_node_id}.${connection.from_port_id}>${connection.to_node_id}.${connection.to_port_id}`
    )
    .join(";");
  return `${nodePart}|${connectionPart}|${JSON.stringify(graph.control_flow ?? {})}|${JSON.stringify(graph.ui_layout.control_flow_blocks ?? {})}`;
}

interface FormulaEditorInput {
  rate: FormulaRate;
  token: string;
  fromNodeId: string;
  fromPortId: string;
  label: string;
  details: string;
}

interface FormulaEditorState {
  port: PortSpec;
  valueState: InputValueState;
  resetState: InputValueState;
  targetNodeId: string;
  targetNodeLabel: string;
  targetPortId: string;
  targetPortLabel: string;
  expression: string;
  inputs: FormulaEditorInput[];
  selectionStart: number;
  selectionEnd: number;
}

interface GenEditorState {
  nodeId: string;
  config: GenNodeConfig;
}

interface SfloadEditorState {
  opcode: "sfload" | "adsyn";
  nodeId: string;
  config: SfloadNodeConfig;
}

function sourceLabelForConnection(
  connection: Connection,
  graph: PatchGraph,
  opcodeByName: Map<string, OpcodeSpec>,
  copy: Pick<ReteEditorCopy, "sourceLabel" | "sourcePrefix" | "opcodePrefix" | "portIdPrefix">
): { label: string; details: string; rate: FormulaRate } {
  const sourceNode = graph.nodes.find((node) => node.id === connection.from_node_id);
  if (!sourceNode) {
    return {
      rate: "i",
      label: `${connection.from_node_id}.${connection.from_port_id}`,
      details: `${copy.sourceLabel} ${connection.from_node_id}.${connection.from_port_id}`
    };
  }
  const sourceSpec = opcodeByName.get(sourceNode.opcode);
  const output = sourceSpec?.outputs.find(port => port.id === connection.from_port_id);
  const sourcePortLabel = output?.name ?? connection.from_port_id;
  const sourceOpcodeName = sourceSpec?.name ?? sourceNode.opcode;
  return {
    rate: output?.signal_type === "a" || output?.signal_type === "k" ? output.signal_type : "i",
    label: `${sourceOpcodeName} (${connection.from_port_id})`,
    details: `${copy.sourcePrefix}: ${sourceNode.id}.${sourcePortLabel}\n${copy.opcodePrefix}: ${sourceOpcodeName}\n${copy.portIdPrefix}: ${connection.from_port_id}`
  };
}

export function ReteNodeEditor({
  guiLanguage,
  graph,
  graphLabel,
  continuous,
  opcodes,
  viewportKey,
  onGraphChange,
  onSelectionChange,
  onAddOpcodeAtPosition,
  onOpcodeHelpRequest,
  opcodeHelpLabel,
  onDeleteSelection,
  canDeleteSelection = false,
  deleteSelectionLabel,
  nodeTitles,
  renderNodeActions,
  regions,
  readOnlyInputs,
  readOnlyInputLabel,
  selectionMapping,
  branchActions
}: ReteNodeEditorProps) {
  const copy = RETE_EDITOR_COPY[guiLanguage];
  const valueCopy = inputValueCopy(guiLanguage);
  const flowCopy = controlFlowCopy(guiLanguage);
  const resolvedGraphLabel = typeof graphLabel === "string" ? graphLabel.trim() : "";
  const resolvedOpcodeHelpLabel = opcodeHelpLabel ?? copy.showDocumentation;
  const resolvedDeleteSelectionLabel = deleteSelectionLabel ?? copy.deleteSelectedElements;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const horizontalScrollbarRef = useRef<HTMLDivElement | null>(null);
  const verticalScrollbarRef = useRef<HTMLDivElement | null>(null);
  const initializingRef = useRef(false);
  const graphRef = useRef(graph);
  const presentationRef = useRef({ nodeTitles, renderNodeActions, regions, readOnlyInputs, readOnlyInputLabel, selectionMapping, branchActions });
  presentationRef.current = { nodeTitles, renderNodeActions, regions, readOnlyInputs, readOnlyInputLabel, selectionMapping, branchActions };
  const branchControllerRef = useRef<ReteBranchController | null>(null);
  const branchLayoutsRef = useRef(new Map<string, BranchLayout>());
  const [dropMessage, setDropMessage] = useState("");
  const areaRef = useRef<AreaPlugin<any, any> | null>(null);
  const editorRef = useRef<NodeEditor<any> | null>(null);
  const reteToPatchRef = useRef<Map<string, string>>(new Map());
  const selectionByKeyRef = useRef<Map<string, EditorSelection>>(new Map());
  const viewportByKeyRef = useRef<Map<string, ViewportTransform>>(new Map());
  const formulaEditorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [isOpcodeDragOver, setIsOpcodeDragOver] = useState(false);
  const [formulaEditor, setFormulaEditor] = useState<FormulaEditorState | null>(null);
  const [formulaNumberDraft, setFormulaNumberDraft] = useState("1");
  const [performanceControllerEditorId, setPerformanceControllerEditorId] = useState<string | null>(null);
  const performanceControllerEditorNode = graph.nodes.find((node) => node.id === performanceControllerEditorId && node.opcode === "perf_controller");
  const [genEditor, setGenEditor] = useState<GenEditorState | null>(null);
  const [sfloadEditor, setSfloadEditor] = useState<SfloadEditorState | null>(null);
  const [dx7EditorId, setDx7EditorId] = useState<string | null>(null);
  const dx7EditorNode = graph.nodes.find(node => node.id === dx7EditorId && node.opcode === "fm_dx7");
  const [fm6EditorId, setFm6EditorId] = useState<string | null>(null);
  const fm6EditorNode = graph.nodes.find(node => node.id === fm6EditorId && node.opcode === "fm6_voice");

  // Graph projections recreate arrays during drags. Rebuild Rete only when port metadata changes.
  const opcodeKey = JSON.stringify(opcodes);
  const opcodeByName = useMemo(() => new Map((JSON.parse(opcodeKey) as OpcodeSpec[]).map((opcode) => [opcode.name, opcode])), [opcodeKey]);
  // Projections recreate layout objects during drags; equivalent formulas share one index.
  const formulaKey = JSON.stringify(graph.ui_layout.input_formulas ?? {});
  const formulasByNode = useMemo(() => inputFormulasByNode(graph.ui_layout), [formulaKey]);
  const inputPresentation = useMemo(() => nodeInputPresentation(graph.nodes, formulasByNode), [graph.nodes, formulasByNode]);
  const inputPresentationKey = JSON.stringify([...inputPresentation]);
  const previousInputPresentation = useRef(new Map<string, string>());

  const updateGraph = useCallback(
    (updater: (current: PatchGraph) => PatchGraph, options?: Parameters<ReteNodeEditorProps["onGraphChange"]>[1]) => {
      const next = updater(graphRef.current);
      graphRef.current = next;
      onGraphChange(next, options);
    },
    [onGraphChange]
  );

  const openFormulaEditor = useCallback(
    (targetNodeId: string, targetPortId: string) => {
      const graphState = graphRef.current;
      const targetNode = graphState.nodes.find((node) => node.id === targetNodeId);
      if (!targetNode) {
        return;
      }

      const targetSpec = opcodeByName.get(targetNode.opcode);
      const port = targetSpec?.inputs.find((input) => input.id === targetPortId);
      if (!port || presentationRef.current.readOnlyInputs?.has(`${targetNodeId}::${targetPortId}`)) return;
      const valueState = resolveInputValue(graphState, targetNode, port);
      if (valueState.mode === "managed" || valueState.mode === "coefficients") return;
      const resetGraph = resetInputValue(graphState, targetNodeId, targetPortId);
      const resetState = resolveInputValue(resetGraph, resetGraph.nodes.find((node) => node.id === targetNodeId)!, port);
      const nodes = new Map(graphState.nodes.map(node => [node.id, node.opcode]));
      const inputs = valueState.bindings.map((binding) => {
        const source = sourceLabelForConnection({ ...binding, to_node_id: targetNodeId, to_port_id: targetPortId }, graphState, opcodeByName, copy);
        if (continuous && nodes.get(binding.from_node_id) === "perf_controller") {
          const destinations = graphState.connections.filter(link => link.from_node_id === binding.from_node_id);
          const live = destinations.every(link => {
            const spec = opcodeByName.get(nodes.get(link.to_node_id) ?? "");
            const input = spec?.inputs.find(item => item.id === link.to_port_id);
            return input?.signal_type === "k" || input?.accepted_signal_types?.includes("k");
          });
          if (live) source.rate = "k";
        }
        return { token: binding.token, fromNodeId: binding.from_node_id, fromPortId: binding.from_port_id, ...source };
      });
      const initialExpression = valueState.expression;
      setFormulaNumberDraft("1");
      setFormulaEditor({
        targetNodeId, targetNodeLabel: targetSpec!.name, targetPortId, targetPortLabel: port.name,
        port, valueState, resetState, expression: initialExpression, inputs,
        selectionStart: initialExpression.length, selectionEnd: initialExpression.length
      });

      requestAnimationFrame(() => {
        const textarea = formulaEditorTextareaRef.current;
        if (!textarea) {
          return;
        }
        textarea.focus();
        textarea.setSelectionRange(initialExpression.length, initialExpression.length);
      });
    },
    [copy, opcodeByName, continuous]
  );

  const formulaValidation = useMemo(() => {
    if (!formulaEditor) {
      return null;
    }
    const rates = new Map(formulaEditor.inputs.map(input => [input.token, input.rate]));
    return validateInputValue(formulaEditor.valueState, formulaEditor.expression, rates, guiLanguage);
  }, [formulaEditor, guiLanguage]);

  const formulaTokens = useMemo<GraphFormulaToken[]>(() => {
    if (!formulaEditor) {
      return [];
    }
    if (formulaEditor.valueState.mode !== "expression") return [];
    if (!formulaEditor.inputs.length && numericInputLiteral(formulaEditor.expression) !== null) {
      return [{ type: "number", value: formulaEditor.expression, start: 0, end: formulaEditor.expression.length }];
    }
    return tokenizeGraphFormula(formulaEditor.expression).tokens;
  }, [formulaEditor]);

  const canInsertFormulaNumber = useMemo(() => {
    const normalized = formulaNumberDraft.trim();
    return numericInputLiteral(normalized) !== null;
  }, [formulaNumberDraft]);

  const insertFormulaFragment = useCallback((name: string, template = false) => {
    const selectionStart = formulaEditorTextareaRef.current?.selectionStart;
    const selectionEnd = formulaEditorTextareaRef.current?.selectionEnd;
    setFormulaEditor((current) => {
      if (!current) {
        return current;
      }
      const start = selectionStart ?? current.selectionStart;
      const end = selectionEnd ?? current.selectionEnd;
      const { text, caret } = template
        ? formulaInsertion(name, current.expression.slice(start, end))
        : { text: name, caret: name.length };
      const nextExpression = current.expression.slice(0, start) + text + current.expression.slice(end);
      const nextCaret = start + caret;

      requestAnimationFrame(() => {
        const textarea = formulaEditorTextareaRef.current;
        if (!textarea) {
          return;
        }
        textarea.focus();
        textarea.setSelectionRange(nextCaret, nextCaret);
      });

      return {
        ...current,
        expression: nextExpression,
        selectionStart: nextCaret,
        selectionEnd: nextCaret
      };
    });
  }, []);

  const deleteFormulaSelection = useCallback(() => {
    setFormulaEditor((current) => {
      if (!current) {
        return current;
      }

      const start = Math.max(0, Math.min(current.selectionStart, current.expression.length));
      const end = Math.max(0, Math.min(current.selectionEnd, current.expression.length));
      if (start === 0 && end === 0) {
        return current;
      }

      const deleteFrom = start === end ? Math.max(0, start - 1) : start;
      const deleteTo = start === end ? start : end;
      const nextExpression = `${current.expression.slice(0, deleteFrom)}${current.expression.slice(deleteTo)}`;
      const nextCaret = deleteFrom;

      requestAnimationFrame(() => {
        const textarea = formulaEditorTextareaRef.current;
        if (!textarea) {
          return;
        }
        textarea.focus();
        textarea.setSelectionRange(nextCaret, nextCaret);
      });

      return {
        ...current,
        expression: nextExpression,
        selectionStart: nextCaret,
        selectionEnd: nextCaret
      };
    });
  }, []);

  const selectFormulaRange = useCallback((start: number, end: number) => {
    setFormulaEditor((current) => {
      if (!current) {
        return current;
      }
      const nextStart = Math.max(0, Math.min(start, current.expression.length));
      const nextEnd = Math.max(nextStart, Math.min(end, current.expression.length));

      requestAnimationFrame(() => {
        const textarea = formulaEditorTextareaRef.current;
        if (!textarea) {
          return;
        }
        textarea.focus();
        textarea.setSelectionRange(nextStart, nextEnd);
      });

      return {
        ...current,
        selectionStart: nextStart,
        selectionEnd: nextEnd
      };
    });
  }, []);

  const saveFormulaEditor = useCallback(() => {
    if (!formulaEditor || !formulaValidation?.isValid) {
      return;
    }

    updateGraph((currentGraph) => saveInputValue(currentGraph, formulaEditor.targetNodeId, formulaEditor.port, formulaEditor.expression));
    setFormulaEditor(null);
  }, [formulaEditor, formulaValidation?.isValid, updateGraph]);

  const resetFormulaEditor = useCallback(() => {
    if (!formulaEditor) return;
    updateGraph((currentGraph) => resetInputValue(currentGraph, formulaEditor.targetNodeId, formulaEditor.targetPortId));
    setFormulaEditor(null);
  }, [formulaEditor, updateGraph]);

  const openGenEditor = useCallback((nodeId: string) => {
    const graphState = graphRef.current;
    const targetNode = graphState.nodes.find((node) => node.id === nodeId);
    if (!targetNode || targetNode.opcode !== "GEN") {
      return;
    }
    setGenEditor({
      nodeId,
      config: getGenNodeConfig(graphState.ui_layout, nodeId)
    });
  }, []);

  const openSfloadEditor = useCallback((nodeId: string) => {
    const graphState = graphRef.current;
    const targetNode = graphState.nodes.find((node) => node.id === nodeId);
    if (!targetNode || (targetNode.opcode !== "sfload" && targetNode.opcode !== "adsyn")) {
      return;
    }
    setSfloadEditor({
      opcode: targetNode.opcode,
      nodeId,
      config: getSfloadNodeConfig(graphState.ui_layout, nodeId, `${targetNode.opcode}_nodes`)
    });
  }, []);

  const saveGenEditor = useCallback(
    (config: GenNodeConfig) => {
      if (!genEditor) {
        return;
      }
      const targetNodeId = genEditor.nodeId;
      updateGraph((currentGraph) => ({
        ...currentGraph,
        ui_layout: setGenNodeConfig(currentGraph.ui_layout, targetNodeId, config)
      }));
      setGenEditor(null);
    },
    [genEditor, updateGraph]
  );

  const saveSfloadEditor = useCallback(
    (config: SfloadNodeConfig) => {
      if (!sfloadEditor) {
        return;
      }
      const targetNodeId = sfloadEditor.nodeId;
      updateGraph((currentGraph) => ({
        ...currentGraph,
        ui_layout: setSfloadNodeConfig(currentGraph.ui_layout, targetNodeId, config, `${sfloadEditor.opcode}_nodes`)
      }));
      setSfloadEditor(null);
    },
    [sfloadEditor, updateGraph]
  );

  useEffect(() => {
    if (!formulaEditor) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFormulaEditor(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [formulaEditor]);

  const syncZoomPercent = useCallback(() => {
    const area = areaRef.current;
    if (!area) {
      return;
    }
    setZoomPercent(Math.round(area.area.transform.k * 100));
  }, []);

  const zoomToViewportCenter = useCallback(
    (targetZoom: number) => {
      const area = areaRef.current;
      const container = containerRef.current;
      if (!area || !container) {
        return;
      }

      const currentZoom = area.area.transform.k;
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetZoom));
      if (Math.abs(nextZoom - currentZoom) < 0.0001) {
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const holderRect = area.area.content.holder.getBoundingClientRect();
      const centerClientX = containerRect.left + containerRect.width / 2;
      const centerClientY = containerRect.top + containerRect.height / 2;
      const delta = nextZoom / currentZoom - 1;
      const ox = (holderRect.left - centerClientX) * delta;
      const oy = (holderRect.top - centerClientY) * delta;

      void area.area.zoom(nextZoom, ox, oy).then((zoomed) => {
        if (zoomed !== false) {
          syncZoomPercent();
        }
      });
    },
    [syncZoomPercent]
  );

  const zoomByFactor = useCallback(
    (factor: number) => {
      const area = areaRef.current;
      if (!area) {
        return;
      }
      zoomToViewportCenter(area.area.transform.k * factor);
    },
    [zoomToViewportCenter]
  );

  const traceEndpoint = (target: EventTarget | null) => {
    const area = containerRef.current;
    if (!area) return;
    const endpoint = target instanceof Element ? target.closest<HTMLElement>("[data-endpoint]")?.dataset.endpoint : undefined;
    if ((area.dataset.trace || undefined) === endpoint) return;
    area.dataset.trace = endpoint ?? "";
    area.querySelectorAll(".graph-traced").forEach(el => el.classList.remove("graph-traced"));
    if (!endpoint) return;
    const peers = new Set([endpoint]);
    for (const edge of area.querySelectorAll<HTMLElement>(".vs-connection-edge")) {
      if (edge.dataset.from !== endpoint && edge.dataset.to !== endpoint) continue;
      edge.classList.add("graph-traced");
      peers.add(edge.dataset.from!); peers.add(edge.dataset.to!);
    }
    area.querySelectorAll<HTMLElement>("[data-endpoint]").forEach(port => {
      if (peers.has(port.dataset.endpoint!)) port.classList.add("graph-traced");
    });
  };

  const fitGraphInView = useCallback(() => {
    const area = areaRef.current;
    const editor = editorRef.current;
    const container = containerRef.current;
    if (!area || !editor || !container) {
      return;
    }

    const nodes = editor.getNodes();
    if (nodes.length === 0) {
      void area.area.translate(0, 0).then(() => {
        zoomToViewportCenter(1);
      });
      return;
    }

    void AreaExtensions.zoomAt(area, nodes).then(() => {
      syncZoomPercent();
    });
  }, [syncZoomPercent, zoomToViewportCenter]);

  const snapshotViewport = useCallback((area: AreaPlugin<any, any>): ViewportTransform => {
    const transform = area.area.transform;
    return {
      x: transform.x,
      y: transform.y,
      k: transform.k
    };
  }, []);

  const restoreViewport = useCallback(
    async (area: AreaPlugin<any, any>, viewport: ViewportTransform) => {
      // Fit may zoom beyond the toolbar limits for large expanded graphs.
      const savedZoom = Number.isFinite(viewport.k) && viewport.k > 0 ? viewport.k : 1;
      await area.area.zoom(savedZoom, 0, 0);
      await area.area.translate(viewport.x, viewport.y);
      syncZoomPercent();
    },
    [syncZoomPercent]
  );

  const resolveGraphPositionFromClient = useCallback((clientX: number, clientY: number): NodePosition | null => {
    const area = areaRef.current;
    const container = containerRef.current;
    if (!area || !container) {
      return null;
    }

    const rect = container.getBoundingClientRect();
    const localX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const localY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const transform = area.area.transform;

    return {
      x: (localX - transform.x) / transform.k,
      y: (localY - transform.y) / transform.k
    };
  }, []);

  const onOpcodeDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!onAddOpcodeAtPosition) {
        return;
      }
      if (!hasDraggedOpcode(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      branchControllerRef.current?.catalogHover(getActiveDraggedOpcode(), event.clientX, event.clientY);
      if (!isOpcodeDragOver) {
        setIsOpcodeDragOver(true);
      }
    },
    [isOpcodeDragOver, onAddOpcodeAtPosition]
  );

  const onOpcodeDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!onAddOpcodeAtPosition) {
        return;
      }

      const opcodeName = getDraggedOpcodeName(event.dataTransfer);
      setIsOpcodeDragOver(false);
      if (!opcodeName) {
        return;
      }

      event.preventDefault();
      const opcode = opcodes.find((entry) => entry.name === opcodeName);
      if (!opcode) {
        return;
      }

      const position = resolveGraphPositionFromClient(event.clientX, event.clientY);
      if (!position) {
        return;
      }
      if (branchControllerRef.current) branchControllerRef.current.catalogDrop(opcode, event.clientX, event.clientY,
        (dropPosition, target) => onAddOpcodeAtPosition(opcode, dropPosition, target));
      else onAddOpcodeAtPosition(opcode, position);
      clearDraggedOpcode();
    },
    [onAddOpcodeAtPosition, opcodes, resolveGraphPositionFromClient]
  );

  graphRef.current = graph;
  const structureKey = graphStructureKey(graph);

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    let cancelled = false;
    let handle: EditorHandle | undefined;

    const setup = async () => {
      if (!containerRef.current || cancelled) {
        return;
      }

      const initialGraph = graphRef.current;
      initializingRef.current = true;

      const connectedEndpoints = new Set(initialGraph.connections.flatMap(link => [
        JSON.stringify([link.from_node_id, "output", link.from_port_id]), JSON.stringify([link.to_node_id, "input", link.to_port_id])
      ]));
      const sockets: Record<SignalType, ClassicPreset.Socket> = {
        a: new ClassicPreset.Socket("audio"),
        k: new ClassicPreset.Socket("control"),
        i: new ClassicPreset.Socket("init"),
        S: new ClassicPreset.Socket("string"),
        f: new ClassicPreset.Socket("ftable")
      };

      const editor = new NodeEditor<any>();
      const area = new AreaPlugin<any, any>(containerRef.current);
      area.area.setZoomHandler(new GraphZoom());
      const connection = new ConnectionPlugin<any, any>();
      const render = new ReactPlugin<any, any>({ createRoot });
      const optionalInputPortsByReteNode = new Map<string, Set<string>>();
      editorRef.current = editor;
      areaRef.current = area;

      // Rete calls customize again on area.update. React must receive the same
      // component type or it remounts the node and discards the focused input.
      const nodeComponents = new Map<string, (props: any) => ReactNode>();
      function ColoredControl(props: any) {
        const input = <ReactPresets.classic.InputControl {...props} styles={() => CONSTANT_INPUT_CSS} />;
        return props.data instanceof CoefficientListControl
          ? <label className="block text-xs text-slate-100">{copy.coefficients}{input}</label>
          : input;
      }

      render.addPreset(
        ReactPresets.classic.setup({
          // Our glyphs sit inside a larger pointer target. Land cables at the visual center.
          socketPositionWatcher: getDOMSocketPosition({ offset: position => position }),
          customize: {
            node(context) {
              const nodeId = String(context.payload.id);
              const existing = nodeComponents.get(nodeId);
              if (existing) return existing;
              const opcodeName = String(context.payload.label);
              const spec = opcodeByName.get(opcodeName);
              const opcodeCategory = spec?.category;
              const hasDocumentation = Boolean(spec?.documentation_markdown?.trim().length);
              const isGenNode = opcodeName === "GEN";
              const isSfloadNode = opcodeName === "sfload" || opcodeName === "adsyn";
              const isPerformanceController = opcodeName === "perf_controller";
              const isDx7 = opcodeName === "fm_dx7";
              const isFm6 = opcodeName === "fm6_voice";

              function ColoredNode(props: any) {
                const [expanded, setExpanded] = useState(false);
                const patchNodeId = reteToPatchRef.current.get(String((context.payload as { id?: unknown }).id ?? ""));
                const patchNode = graphRef.current.nodes.find(n => n.id === patchNodeId);
                const fmCopy = fm6Copy(guiLanguage);
                const fmVoice = isFm6 && patchNode ? fm6Voice(patchNode.params) : null;
                const inputs = isFm6 && !expanded ? Object.fromEntries(Object.entries(props.data.inputs).filter(([key]) =>
                  ["kfreq", "ivelocity", "ipreset"].includes(key) || graphRef.current.connections.some(c => c.to_node_id === patchNodeId && c.to_port_id === key))) : props.data.inputs;
                const selectedInputs = { ...inputs };
                if (props.data.selected && patchNode && spec) {
                  for (const port of spec.inputs) {
                    if (!inputs[port.id] || presentationRef.current.readOnlyInputs?.has(`${patchNode.id}::${port.id}`)) continue;
                    const state = resolveInputValue(graphRef.current, patchNode, port);
                    if (state.mode === "managed" || state.mode === "coefficients") continue;
                    const unit = opcodeName === "madsr" && ["iatt", "idec", "irel", "idel", "ireltim"].includes(port.id) ? "s" : undefined;
                    selectedInputs[port.id] = { ...inputs[port.id], label: <GraphInputField language={guiLanguage} port={port} state={state} unit={unit}
                      save={value => updateGraph(current => saveInputValue(current, patchNode.id, port, value))}
                      openFormula={() => openFormulaEditor(patchNode.id, port.id)} /> };
                  }
                }
                const genLayout = graphRef.current.ui_layout.gen_nodes;
                const gen = useMemo(() => isGenNode && patchNodeId
                  ? getGenNodeConfig({ gen_nodes: genLayout ?? {} }, patchNodeId) : null, [genLayout, patchNodeId]);
                const title = gen?.displayName || (presentationRef.current.nodeTitles?.[patchNodeId ?? ""] ?? props.data.label);
                return (
                  <div style={{ position: "relative" }} data-patch-node={patchNodeId} title={opcodeName.startsWith("__result_") ? flowCopy("resizeHelp") : undefined}>
                    <ReactPresets.classic.Node
                      {...props}
                      data={{ ...props.data, inputs: selectedInputs, label: <button type="button" className="graph-node-title" aria-pressed={Boolean(props.data.selected)}
                        onClick={e => { if (e.detail === 0) void selectable.select(nodeId, e.ctrlKey).then(emitSelection); }}>{title}</button>, width: opcodeName.startsWith("__branch_") ? 320 : isPerformanceController || isFm6 ? 240 : isGenNode ? 220 : props.data.width }}
                      styles={(styleProps: any) => nodeCssForCategory(opcodeCategory, Boolean(styleProps.selected)) + (opcodeName.startsWith("__branch_") ? "width: 320px; .title { white-space: pre-line; }" : "") + (isGenNode ? "width: 220px; .title { padding-right: 68px; }" : "") + (isPerformanceController || isFm6 ? "width: 240px;" : "") + (opcodeName.startsWith("__result_") ? "cursor: nwse-resize; .title { cursor: nwse-resize; }" : "")}
                    />
                    {gen && patchNodeId && <GenThumbnail config={gen} t={genText(guiLanguage)}
                      label={gen.routineName || GEN_EDITOR_COPY[guiLanguage].routineLabels[gen.routineNumber] || `GEN${gen.routineNumber}`}
                      edit={() => openGenEditor(patchNodeId)} />}
                    {fmVoice && <div className="w-[240px] rounded-b-lg border border-slate-600 bg-slate-900 p-2 text-xs text-slate-100" onPointerDown={e => e.stopPropagation()}>
                      <div>{FM6.presets.find(p => p.id === Number(patchNode?.params.ipreset))?.name ?? fmCopy.custom}</div>
                      <div className="text-slate-300">{fmVoice.algorithm} · {fmCopy.algorithms[fmVoice.algorithm - 1]}</div>
                      <button className="mt-1 text-cyan-200" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? "−" : "+"} {fmCopy.controls}</button>
                    </div>}
                    {patchNodeId && <div data-node-actions className="absolute -bottom-7 left-0">{presentationRef.current.renderNodeActions?.(patchNodeId)}</div>}
                    {isGenNode || isSfloadNode || isPerformanceController || isFm6 || isDx7 ? (
                      <button
                        type="button"
                        aria-label={
                          isDx7 ? dx7Copy(guiLanguage).edit : isFm6 ? fmCopy.edit : isPerformanceController ? performanceControllerCopy(guiLanguage).configure : isGenNode
                            ? GEN_EDITOR_COPY[guiLanguage].configureGenNodeAria(patchNodeId ?? "")
                            : opcodeName === "adsyn" ? adsynEditorCopy(guiLanguage).configureSfloadAria(patchNodeId ?? "") : `Configure sfload node ${patchNodeId ?? ""}`.trim()
                        }
                        title={isDx7 ? dx7Copy(guiLanguage).edit : isFm6 ? fmCopy.edit : isPerformanceController ? performanceControllerCopy(guiLanguage).configure : isGenNode ? genText(guiLanguage)("edit") : opcodeName === "adsyn" ? adsynEditorCopy(guiLanguage).title : "Configure SoundFont file"}
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (!patchNodeId) {
                            return;
                          }
                          if (isPerformanceController) { setPerformanceControllerEditorId(patchNodeId); return; }
                          if (isDx7) { setDx7EditorId(patchNodeId); return; }
                          if (isFm6) { setFm6EditorId(patchNodeId); return; }
                          if (isGenNode) {
                            openGenEditor(patchNodeId);
                            return;
                          }
                          openSfloadEditor(patchNodeId);
                        }}
                        style={{
                          position: "absolute",
                          top: "6px",
                          right: hasDocumentation ? "30px" : "6px",
                          minWidth: "22px",
                          height: "18px",
                          padding: "0 5px",
                          borderRadius: "999px",
                          border: "1px solid rgba(15, 23, 42, 0.75)",
                          background: "rgba(8, 47, 73, 0.92)",
                          color: "#cffafe",
                          fontWeight: 800,
                          fontSize: "10px",
                          lineHeight: "1",
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center"
                        }}
                      >
                        {isDx7 ? "DX7" : isFm6 ? "FM6" : isPerformanceController ? "⚙" : isGenNode ? "GEN" : opcodeName === "adsyn" ? "HET" : "SF2"}
                      </button>
                    ) : null}
                    {hasDocumentation && onOpcodeHelpRequest ? (
                      <button
                        type="button"
                        aria-label={`${resolvedOpcodeHelpLabel}: ${opcodeName}`}
                        title={`${resolvedOpcodeHelpLabel}: ${opcodeName}`}
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          onOpcodeHelpRequest(opcodeName);
                        }}
                        style={{
                          position: "absolute",
                          top: "6px",
                          right: "6px",
                          width: "18px",
                          height: "18px",
                          borderRadius: "999px",
                          border: "1px solid rgba(15, 23, 42, 0.8)",
                          background: "rgba(248, 250, 252, 0.92)",
                          color: "#0f172a",
                          fontWeight: 800,
                          fontSize: "12px",
                          lineHeight: "1",
                          cursor: "help",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center"
                        }}
                      >
                        ?
                      </button>
                    ) : null}
                  </div>
                );
              }
              nodeComponents.set(nodeId, ColoredNode);
              return ColoredNode;
            },
            control(context) {
              if (!(context.payload instanceof ClassicPreset.InputControl)) {
                return null;
              }
              return ColoredControl;
            },
            connection(context) {
              return (context.payload as { isPseudo?: boolean }).isPseudo ? NonInteractiveConnection : ReactPresets.classic.Connection;
            },
            socket(context) {
              return function StyledSocket() {
                const optional = context.side === "input" && Boolean(optionalInputPortsByReteNode.get(String(context.nodeId))?.has(context.key));
                const patchNodeId = reteToPatchRef.current.get(String(context.nodeId));
                const node = graphRef.current.nodes.find((item) => item.id === patchNodeId);
                const port = node && opcodeByName.get(node.opcode)?.inputs.find((input) => input.id === context.key);
                const state = context.side === "input" && node && port ? resolveInputValue(graphRef.current, node, port) : undefined;
                const readOnly = presentationRef.current.readOnlyInputs?.has(`${patchNodeId}::${context.key}`);
                const labels = inputValueCopy(guiLanguage);
                const help = readOnly ? presentationRef.current.readOnlyInputLabel : state?.mode === "managed" ? labels.managed
                  : state?.mode === "coefficients" ? labels.coefficients : labels.edit;
                const title = state ? `${describeInputValue(state, guiLanguage)}\n${help}` : undefined;
                const editable = state && !readOnly && state.mode !== "managed" && state.mode !== "coefficients";
                const connected = connectedEndpoints.has(JSON.stringify([patchNodeId, context.side, context.key]));
                const portName = context.side === "input" ? port?.name : node && opcodeByName.get(node.opcode)?.outputs.find(p => p.id === context.key)?.name;
                return <SocketGlyph optional={optional} endpoint={JSON.stringify([patchNodeId, context.side, context.key])} connected={connected}
                  label={node?.opcode + " · " + (portName ?? context.key)} title={title ?? portName} hasStoredValue={state?.highlighted}
                  onDoubleClick={editable ? () => { connection.drop(); openFormulaEditor(patchNodeId!, context.key); } : undefined} />;
              };
            }
          }
        })
      );
      connection.addPreset(ConnectionPresets.classic.setup());

      editor.use(area);
      area.use(connection);
      area.use(render);

      let scrollbars: ReturnType<typeof createReteViewportScrollbars> | undefined;
      AreaExtensions.simpleNodesOrder(area);
      // Rete listens for pointer-up on window. Toolbar clicks must not clear a
      // selection restored after collapse/reload (its selector starts unpicked).
      let canvasGesture = false;
      let branchController: ReteBranchController | null = null;
      area.addPipe((context: any) => {
        if (context.type === "nodetranslate" && branchController?.dragging() && !branchController.painting()) return;
        if (context.type === "nodetranslated" && branchController?.painting()) return;
        if (context.type === "pointerdown" || context.type === "nodepicked") canvasGesture = true;
        if (context.type === "pointerup") {
          if (!canvasGesture) return;
          canvasGesture = false;
        }
        return context;
      });
      const selection = AreaExtensions.selector();
      const accumulating = AreaExtensions.accumulateOnCtrl();
      const selectable = AreaExtensions.selectableNodes(area, selection, {
        accumulating: { active: () => accumulating.active() || branchController?.preserveSelection() === true }
      });

      const patchToRete = new Map<string, any>();
      const reteToPatch = new Map<string, string>();
      reteToPatchRef.current = reteToPatch;
      const connectionByReteId = new Map<string, string>();
      const connectionByKey = new Map<string, Connection>();
      const selectedConnectionKeys = new Set<string>();
      const connectionHandlers = new Map<string, (event: PointerEvent) => void>();
      handle = {
        destroy: () => {
          for (const [reteConnectionId, handler] of connectionHandlers) {
            const view = area.connectionViews.get(reteConnectionId);
            if (view) {
              view.element.removeEventListener("pointerdown", handler);
            }
          }
          scrollbars?.destroy();
          branchController?.destroy();
          accumulating.destroy();
          area.destroy();
        }
      };

      const persistPresentation = () => {
        if (initializingRef.current || branchController?.dragging() || !Object.keys(graphRef.current.control_flow ?? {}).length) return;
        const state = {
          selection: selectionByKeyRef.current.get(viewportKey),
          viewport: snapshotViewport(area)
        };
        if (JSON.stringify(graphRef.current.ui_layout.editor_state) === JSON.stringify(state)) return;
        updateGraph((current) => ({ ...current, ui_layout: writeGraphEditorState(current.ui_layout, state) }));
      };

      const emitSelection = () => {
        const nodeIds = Array.from(selection.entities.values())
          .filter((entity) => entity.label === "node")
          .map((entity) => reteToPatch.get(String(entity.id)))
          .filter((nodeId): nodeId is string => Boolean(nodeId));
        const connections = Array.from(selectedConnectionKeys)
          .map((key) => connectionByKey.get(key))
          .filter((connection): connection is Connection => Boolean(connection));

        const next = { nodeIds, connections };
        selectionByKeyRef.current.set(viewportKey, presentationRef.current.selectionMapping?.canonical(next) ?? next);
        onSelectionChange(next);
        persistPresentation();
      };

      const updateConnectionClasses = () => {
        for (const [reteConnectionId, key] of connectionByReteId.entries()) {
          const view = area.connectionViews.get(reteConnectionId);
          if (!view) {
            continue;
          }

          view.element.classList.add("vs-connection-edge");
          const link = connectionByKey.get(key);
          if (link) {
            view.element.dataset.from = JSON.stringify([link.from_node_id, "output", link.from_port_id]);
            view.element.dataset.to = JSON.stringify([link.to_node_id, "input", link.to_port_id]);
          }
          if (selectedConnectionKeys.has(key)) {
            view.element.classList.add("vs-connection-selected");
          } else {
            view.element.classList.remove("vs-connection-selected");
          }
        }
      };

      const selectConnection = async (reteConnectionId: string, accumulate: boolean) => {
        const key = connectionByReteId.get(reteConnectionId);
        if (!key) {
          return;
        }

        if (!accumulate) {
          await selection.unselectAll();
          selectedConnectionKeys.clear();
          selectedConnectionKeys.add(key);
        } else if (selectedConnectionKeys.has(key)) {
          selectedConnectionKeys.delete(key);
        } else {
          selectedConnectionKeys.add(key);
        }

        updateConnectionClasses();
        emitSelection();
      };

      const clearConnectionSelection = () => {
        if (selectedConnectionKeys.size === 0) {
          return;
        }
        selectedConnectionKeys.clear();
        updateConnectionClasses();
      };

      const attachConnectionHandler = (reteConnectionId: string) => {
        if (connectionHandlers.has(reteConnectionId)) {
          return;
        }
        const view = area.connectionViews.get(reteConnectionId);
        if (!view) {
          return;
        }

        const handler = (event: PointerEvent) => {
          event.preventDefault();
          event.stopPropagation();
          void selectConnection(reteConnectionId, event.ctrlKey);
        };
        view.element.addEventListener("pointerdown", handler);
        connectionHandlers.set(reteConnectionId, handler);
        updateConnectionClasses();
      };

      const detachConnectionHandler = (reteConnectionId: string) => {
        const handler = connectionHandlers.get(reteConnectionId);
        const view = area.connectionViews.get(reteConnectionId);
        if (handler && view) {
          view.element.removeEventListener("pointerdown", handler);
        }
        connectionHandlers.delete(reteConnectionId);
      };

      for (const node of initialGraph.nodes) {
        if (cancelled) return;
        const spec = opcodeByName.get(node.opcode);
        const visualNode = new ClassicPreset.Node(spec ? spec.name : node.opcode);
        const isConstantOpcode = CONSTANT_OPCODES.has(node.opcode);

        if (spec) {
          for (const input of spec.inputs) {
            visualNode.addInput(
              input.id,
              new ClassicPreset.Input(socketForType(sockets, input.signal_type), input.name, true)
            );
          }

          for (const output of spec.outputs) {
            visualNode.addOutput(
              output.id,
              new ClassicPreset.Output(socketForType(sockets, output.signal_type), output.name)
            );
          }
        }

        if (isConstantOpcode || node.opcode === "zfilter2") {
          const parameter = node.opcode === "zfilter2" ? "icoeffs" : "value";
          const initialValue =
            node.opcode === "const_s"
              ? normalizeConstStringValue(String(node.params.value ?? CONST_S_DEFAULT_VALUE))
              : String(node.params[parameter] ?? spec?.inputs.find((input) => input.id === parameter)?.default ?? 0);
          const Control = node.opcode === "zfilter2" ? CoefficientListControl : ClassicPreset.InputControl;
          visualNode.addControl(
            parameter,
            new Control("text", {
              initial: initialValue,
              change: (nextValue: string) => {
                if (initializingRef.current) {
                  return;
                }
                updateGraph((currentGraph) => ({
                  ...currentGraph,
                  nodes: currentGraph.nodes.map((graphNode) =>
                    graphNode.id === node.id
                      ? {
                          ...graphNode,
                          params: {
                            ...graphNode.params,
                            [parameter]: node.opcode === "zfilter2" ? nextValue : normalizeConstantControlValue(node.opcode, nextValue)
                          }
                        }
                      : graphNode
                  )
                }));
              }
            })
          );
        }

        if (spec) {
          optionalInputPortsByReteNode.set(
            String(visualNode.id),
            new Set(spec.inputs.filter((input) => !input.required).map((input) => input.id))
          );
        }

        // Register the patch<->Rete id mapping before the node is added so socket
        // customization can resolve formula metadata on the first render pass.
        patchToRete.set(node.id, visualNode);
        reteToPatch.set(String(visualNode.id), node.id);

        await editor.addNode(visualNode);
        if (cancelled) return;
        await area.translate(visualNode.id, { x: node.position.x, y: node.position.y });
      }

      for (const connectionDef of initialGraph.connections) {
        if (cancelled) return;
        const source = patchToRete.get(connectionDef.from_node_id);
        const target = patchToRete.get(connectionDef.to_node_id);
        if (!source || !target) {
          continue;
        }

        try {
          const reteConnection = new ClassicPreset.Connection(
            source,
            connectionDef.from_port_id,
            target,
            connectionDef.to_port_id
          );
          const key = connectionKey(connectionDef);

          connectionByReteId.set(String(reteConnection.id), key);
          connectionByKey.set(key, connectionDef);

          await editor.addConnection(reteConnection);
          attachConnectionHandler(String(reteConnection.id));
        } catch {
          // Ignore stale/invalid persisted edges while still rendering the remaining graph.
        }
      }

      if (cancelled) return;
      const withPresentation = (next: PatchGraph): PatchGraph => ({ ...next, ui_layout: writeGraphEditorState(next.ui_layout, {
        selection: selectionByKeyRef.current.get(viewportKey), viewport: snapshotViewport(area)
      }) });
      branchController = createReteBranchController({
        area, container: containerRef.current!, patchToRete,
        getGraph: () => graphRef.current, ready: () => !initializingRef.current && !cancelled,
        selected: () => editor.getNodes().filter((node) => node.selected).map((node) => reteToPatch.get(String(node.id))!).filter(Boolean),
        commit: (next) => { const value = withPresentation(next); graphRef.current = value; onGraphChange(value, { positionedMembers: true }); },
        actions: () => {
          const actions = presentationRef.current.branchActions;
          return actions && { ...actions, transfer: (next, ids, target) => actions.transfer(withPresentation(next), ids, target) };
        },
        labels: () => presentationRef.current.regions ?? [],
        message: setDropMessage, copy: (key) => controlFlowCopy(guiLanguage)(key),
        cache: { get: () => branchLayoutsRef.current.get(viewportKey), set: (value) => branchLayoutsRef.current.set(viewportKey, value) }
      });
      branchControllerRef.current = branchController;

      editor.addPipe((context: any) => {
        if (initializingRef.current) {
          return context;
        }

        if (context.type === "connectionremove") {
          // Prevent accidental edge deletion from socket interaction.
          // Connections should only be removed via explicit selection + delete action.
          return;
        }

        if (context.type === "connectioncreated") {
          const created = context.data;
          const fromNode = reteToPatch.get(String(created.source));
          const toNode = reteToPatch.get(String(created.target));

          if (fromNode && toNode) {
            const createdConnection: Connection = {
              from_node_id: fromNode,
              from_port_id: created.sourceOutput,
              to_node_id: toNode,
              to_port_id: created.targetInput
            };
            const key = connectionKey(createdConnection);

            connectionByReteId.set(String(created.id), key);
            connectionByKey.set(key, createdConnection);
            attachConnectionHandler(String(created.id));

            const exists = graphRef.current.connections.some(
              (connection) =>
                connection.from_node_id === fromNode &&
                connection.from_port_id === created.sourceOutput &&
                connection.to_node_id === toNode &&
                connection.to_port_id === created.targetInput
            );

            if (!exists) {
              updateGraph((currentGraph) => ({
                ...currentGraph,
                connections: [...currentGraph.connections, createdConnection]
              }));
            }
          }
        }

        if (context.type === "connectionremoved") {
          const removed = context.data;
          const removedReteConnectionId = String(removed.id);
          const removedKey = connectionByReteId.get(removedReteConnectionId);
          if (removedKey) {
            connectionByReteId.delete(removedReteConnectionId);
            connectionByKey.delete(removedKey);
            selectedConnectionKeys.delete(removedKey);
            updateConnectionClasses();
            emitSelection();
          }
          detachConnectionHandler(removedReteConnectionId);

          const fromNode = reteToPatch.get(String(removed.source));
          const toNode = reteToPatch.get(String(removed.target));
          if (fromNode && toNode) {
            updateGraph((currentGraph) => ({
              ...currentGraph,
              connections: currentGraph.connections.filter(
                (connection) =>
                  !(
                    connection.from_node_id === fromNode &&
                    connection.from_port_id === removed.sourceOutput &&
                    connection.to_node_id === toNode &&
                    connection.to_port_id === removed.targetInput
                  )
              )
            }));
          }
        }

        return context;
      });

      area.addPipe((context: any) => {
        if (initializingRef.current) {
          return context;
        }

        if (context.type === "zoomed") {
          setZoomPercent(Math.round(context.data.zoom * 100));
          branchController?.updateBorders();
          persistPresentation();
          return context;
        }

        if (context.type === "translated") persistPresentation();

        if (context.type === "nodepicked") {
          if (!accumulating.active()) {
            clearConnectionSelection();
          }
          emitSelection();
          return context;
        }

        if (context.type === "pointerdown") {
          const target = context.data.event.target as HTMLElement | null;
          const clickedNode = target?.closest(".node");
          const clickedConnection = target?.closest(".vs-connection-edge");
          if (!clickedNode && !clickedConnection && !context.data.event.ctrlKey) {
            clearConnectionSelection();
            emitSelection();
          }
          return context;
        }

        if (context.type === "pointerup") {
          emitSelection();
          return context;
        }

        if (context.type === "nodetranslate" && !branchController?.painting()) {
          const id = reteToPatch.get(String(context.data.id));
          const node = graphRef.current.nodes.find((n) => n.id === id);
          const parentId = Object.entries(graphRef.current.control_flow ?? {}).find(([, block]) => block.cases.some((item) => item.node_ids.includes(id ?? "")))?.[0];
          const parentSelected = parentId && patchToRete.get(parentId)?.selected;
          if (node && (node.opcode.startsWith("__result_") || parentSelected) &&
            (node.position.x !== context.data.position.x || node.position.y !== context.data.position.y)) return;
        }

        if (context.type === "nodetranslated") {
          const translated = context.data;
          const patchNodeId = reteToPatch.get(String(translated.id));

          const previous = graphRef.current.nodes.find((node) => node.id === patchNodeId)?.position;
          if (patchNodeId && (previous?.x !== translated.position.x || previous?.y !== translated.position.y)) {
            updateGraph((currentGraph) => ({
              ...currentGraph,
              nodes: currentGraph.nodes.map((node) =>
                node.id === patchNodeId
                  ? {
                      ...node,
                      position: {
                        x: translated.position.x,
                        y: translated.position.y
                      }
                    }
                  : node
              )
            }));
          }
        }

        return context;
      });

      const persistedPresentation = readGraphEditorState(initialGraph.ui_layout);
      const savedViewport = viewportByKeyRef.current.get(viewportKey) ?? persistedPresentation.viewport;
      if (savedViewport) {
        await restoreViewport(area, savedViewport);
      } else {
        await AreaExtensions.zoomAt(area, editor.getNodes());
        syncZoomPercent();
      }
      if (cancelled) return;
      const canonicalSelection = selectionByKeyRef.current.get(viewportKey) ?? persistedPresentation.selection;
      const savedSelection = canonicalSelection && (presentationRef.current.selectionMapping?.display(canonicalSelection) ?? canonicalSelection);
      if (savedSelection) {
        for (const id of savedSelection.nodeIds) {
          const node = patchToRete.get(id);
          if (node) await selectable.select(node.id, true);
        }
        for (const link of savedSelection.connections) {
          const key = connectionKey(link);
          if (connectionByKey.has(key)) selectedConnectionKeys.add(key);
        }
        updateConnectionClasses();
        // Preserve hidden case selections through collapse/expand; real selection gestures replace them.
        const owned = new Set(Object.values(initialGraph.control_flow ?? {}).flatMap((b) => b.cases.flatMap((c) => c.node_ids)));
        const retained = { nodeIds: savedSelection.nodeIds.filter((id) => patchToRete.has(id) || owned.has(id)), connections: savedSelection.connections };
        selectionByKeyRef.current.set(viewportKey, presentationRef.current.selectionMapping?.canonical(retained) ?? retained);
        onSelectionChange(retained);
      } else emitSelection();
      initializingRef.current = false;
      await branchController.refreshNow();
      if (!savedViewport && !cancelled) { await AreaExtensions.zoomAt(area, editor.getNodes()); syncZoomPercent(); }
      // Start navigation after the initial layout and saved viewport are restored.
      if (!cancelled) {
        scrollbars = createReteViewportScrollbars(
          area.area, containerRef.current!, horizontalScrollbarRef.current!, verticalScrollbarRef.current!
        );
      }
    };

    void setup();

    return () => {
      cancelled = true;
      initializingRef.current = false;
      const liveArea = areaRef.current;
      if (liveArea) {
        viewportByKeyRef.current.set(viewportKey, snapshotViewport(liveArea));
      }
      handle?.destroy();
      branchControllerRef.current = null;
      areaRef.current = null;
      editorRef.current = null;
      reteToPatchRef.current = new Map();
      if (containerRef.current) {
        containerRef.current.innerHTML = "";
      }
    };
  }, [
    copy,
    onGraphChange,
    guiLanguage,
    onOpcodeHelpRequest,
    onSelectionChange,
    resolvedOpcodeHelpLabel,
    structureKey,
    viewportKey,
    syncZoomPercent,
    snapshotViewport,
    restoreViewport,
    openFormulaEditor,
    openGenEditor,
    openSfloadEditor,
    opcodeByName,
    updateGraph
  ]);

  // Refresh presentation only; parameter edits must not destroy the canvas or its selection.
  useEffect(() => {
    const next = inputPresentation;
    const previous = previousInputPresentation.current;
    previousInputPresentation.current = next;
    const area = areaRef.current;
    if (!area || initializingRef.current) return;
    for (const [reteId, patchId] of reteToPatchRef.current) {
      if (previous.get(patchId) !== next.get(patchId)) void area.update("node", reteId);
    }
  }, [inputPresentationKey]);

  const genKey = useMemo(() => JSON.stringify(graph.ui_layout.gen_nodes ?? {}), [graph.ui_layout.gen_nodes]);
  useEffect(() => {
    const area = areaRef.current;
    if (!area || initializingRef.current) return;
    const genIds = new Set(graphRef.current.nodes.filter(node => node.opcode === "GEN").map(node => node.id));
    for (const [reteId, patchId] of reteToPatchRef.current) {
      if (genIds.has(patchId)) void area.update("node", reteId);
    }
  }, [genKey]);

  const nodeTitlesKey = JSON.stringify(nodeTitles ?? {});
  useEffect(() => {
    const area = areaRef.current;
    if (!area || initializingRef.current) return;
    for (const [reteId, patchId] of reteToPatchRef.current) {
      if (presentationRef.current.nodeTitles?.[patchId]) void area.update("node", reteId);
    }
  }, [nodeTitlesKey]);

  useEffect(() => {
    const area = areaRef.current;
    if (!area || initializingRef.current) return;
    if (Object.keys(graph.control_flow ?? {}).length && branchControllerRef.current) {
      branchControllerRef.current.refresh(); return;
    }
    for (const [reteId, patchId] of reteToPatchRef.current) {
      const position = graph.nodes.find((node) => node.id === patchId)?.position;
      const view = area.nodeViews.get(reteId);
      if (position && view && (view.position.x !== position.x || view.position.y !== position.y)) {
        void area.translate(reteId, position);
      }
    }
  }, [graph.nodes]);

  return (
    <>
      <div
        className={`relative grid h-full min-h-0 w-full min-w-0 grid-cols-[minmax(0,1fr)_14px] grid-rows-[minmax(0,1fr)_14px] overflow-hidden rounded-md border bg-slate-950/75 ${
          isOpcodeDragOver ? "border-accent/80 ring-2 ring-accent/50" : "border-slate-700/70"
        }`}
        onDragOver={onOpcodeDragOver}
        onDrop={onOpcodeDrop}
        onDragLeave={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setIsOpcodeDragOver(false); branchControllerRef.current?.clearHover();
        }}
      >
        <div className="relative min-h-0 min-w-0">
        <div ref={containerRef} role="region" aria-label={resolvedGraphLabel || undefined} className="graph-surface h-full w-full" data-overview={zoomPercent < 75 || undefined}
          onPointerOver={e => traceEndpoint(e.target)} onPointerOut={e => traceEndpoint(e.relatedTarget ?? document.activeElement)}
          onFocus={e => traceEndpoint(e.target)} onBlur={e => traceEndpoint(e.relatedTarget)} />
        {dropMessage && <div role="status" aria-live="polite" className="pointer-events-none absolute bottom-12 left-3 z-20 max-h-32 max-w-[80%] overflow-auto whitespace-pre-wrap rounded border border-purple-600 bg-slate-950/95 p-2 text-xs text-purple-100">{dropMessage}</div>}
        {Object.keys(graph.control_flow ?? {}).length > 0 && <div className="pointer-events-none absolute bottom-2 left-3 max-w-[70%] text-[10px] text-slate-400">{flowCopy("dragHint")}</div>}
        {onDeleteSelection ? (
          <button
            type="button"
            onClick={onDeleteSelection}
            disabled={!canDeleteSelection}
            aria-label={resolvedDeleteSelectionLabel}
            title={canDeleteSelection ? resolvedDeleteSelectionLabel : copy.selectElementsToDelete}
            className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-md border border-rose-600/70 bg-rose-950/70 text-rose-200 transition enabled:hover:bg-rose-900/70 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth={1.9}>
              <path d="M4 7h16" />
              <path d="M9 7V4.8A1.8 1.8 0 0 1 10.8 3h2.4A1.8 1.8 0 0 1 15 4.8V7" />
              <path d="M6.2 7l.9 12.3A1.8 1.8 0 0 0 8.9 21h6.2a1.8 1.8 0 0 0 1.8-1.7L17.8 7" />
              <path d="M10 11v6" />
              <path d="M14 11v6" />
            </svg>
          </button>
        ) : null}
        <div className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-2">
          <div className="pointer-events-none rounded-md border border-slate-700/90 bg-slate-950/90 px-2 py-1 font-mono text-[10px] text-slate-300">
            {zoomPercent}%
          </div>
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-700/90 bg-slate-950/95 text-xs text-slate-200 shadow-lg shadow-black/40">
            <button
              type="button"
              onClick={() => zoomByFactor(0.9)}
              className="h-7 w-7 border-r border-slate-700/80 transition hover:bg-slate-800"
              aria-label={copy.zoomOut}
              title={copy.zoomOut}
            >
              -
            </button>
            <button
              type="button"
              onClick={() => zoomByFactor(1.1)}
              className="h-7 w-7 border-r border-slate-700/80 transition hover:bg-slate-800"
              aria-label={copy.zoomIn}
              title={copy.zoomIn}
            >
              +
            </button>
            <button
              type="button"
              onClick={fitGraphInView}
              className="h-7 px-2 font-semibold uppercase tracking-[0.12em] transition hover:bg-slate-800"
              aria-label={copy.fitFullGraphInView}
              title={copy.fitFullGraphInView}
            >
              {copy.fit}
            </button>
          </div>
        </div>
        </div>
        <div ref={verticalScrollbarRef} tabIndex={0} role="region" aria-label={copy.scrollGraphVertically}
          className="graph-scrollbar min-h-0 overflow-x-hidden overflow-y-scroll border-l border-slate-700 bg-slate-900/80">
          <div className="w-px" />
        </div>
        <div ref={horizontalScrollbarRef} tabIndex={0} role="region" aria-label={copy.scrollGraphHorizontally}
          className="graph-scrollbar min-w-0 overflow-x-scroll overflow-y-hidden border-t border-slate-700 bg-slate-900/80">
          <div className="h-px" />
        </div>
        <div className="border-l border-t border-slate-700 bg-slate-900/80" />
      </div>

      {performanceControllerEditorNode && <PerformanceControllerEditor key={performanceControllerEditorNode.id} node={performanceControllerEditorNode} language={guiLanguage}
        onClose={() => setPerformanceControllerEditorId(null)} onSave={(params) => updateGraph((current) => ({ ...current, nodes: current.nodes.map((node) =>
          node.id === performanceControllerEditorNode.id ? { ...node, params: { ...node.params, ...params } } : node) }))} />}

      {dx7EditorNode && <Dx7VoiceEditor key={dx7EditorNode.id} node={dx7EditorNode} language={guiLanguage}
        onClose={() => setDx7EditorId(null)} onChange={(voice, customVoice) => updateGraph(current => ({ ...current, nodes: current.nodes.map(node => {
          if (node.id !== dx7EditorNode.id) return node;
          const params = { ...node.params };
          if (voice === undefined) delete params.voice;
          else params.voice = voice;
          if (customVoice === undefined) delete params.custom_voice;
          else params.custom_voice = customVoice;
          return { ...node, params };
        }) }), { voiceNodeId: dx7EditorNode.id })} />}

      {fm6EditorNode && <Fm6VoiceEditor key={fm6EditorNode.id} node={fm6EditorNode} language={guiLanguage}
        drivenInputs={Object.fromEntries((opcodeByName.get("fm6_voice")?.inputs ?? []).flatMap(port => {
          const state = resolveInputValue(graph, fm6EditorNode, port);
          const sources = state.bindings.map(binding => {
            const source = graph.nodes.find(node => node.id === binding.from_node_id);
            return `${source?.params.label ?? source?.opcode ?? binding.from_node_id} (${binding.from_node_id}.${binding.from_port_id})`;
          });
          return ["connections", "formula"].includes(state.source) || (state.source === "parameter" && numericInputLiteral(state.expression) === null)
            ? [[port.id, [describeInputValue(state, guiLanguage), ...sources].join(" · ")]] : [];
        }))}
        onClose={() => setFm6EditorId(null)} onChange={params => updateGraph(current => ({ ...current, nodes: current.nodes.map(node =>
          node.id === fm6EditorNode.id ? { ...node, params } : node) }), { voiceNodeId: fm6EditorNode.id })} />}

      {genEditor && (
        <GenNodeEditorModal
          nodeId={genEditor.nodeId}
          guiLanguage={guiLanguage}
          initialConfig={genEditor.config}
          onClose={() => setGenEditor(null)}
          onSave={saveGenEditor}
        />
      )}

      {sfloadEditor && (
        <SfloadNodeEditorModal
          opcode={sfloadEditor.opcode}
          nodeId={sfloadEditor.nodeId}
          guiLanguage={guiLanguage}
          initialConfig={sfloadEditor.config}
          onClose={() => setSfloadEditor(null)}
          onSave={saveSfloadEditor}
        />
      )}

      {formulaEditor && (
        <div className="fixed inset-0 z-[1250] flex items-center justify-center bg-slate-950/75 p-4" onMouseDown={() => setFormulaEditor(null)}>
          <section
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={valueCopy.title}
          >
            <header className="flex items-start justify-between gap-3 border-b border-slate-700 px-4 py-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-100">{copy.inputFormulaAssistant}</h2>
                <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
                  {formulaEditor.targetNodeId}.{formulaEditor.targetPortId} ({formulaEditor.targetNodeLabel} / {formulaEditor.targetPortLabel})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormulaEditor(null)}
                className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-400"
              >
                {copy.close}
              </button>
            </header>

            <div className="space-y-1 border-b border-slate-700 px-4 py-3 text-sm" data-testid="input-value-source">
              <p>{describeInputValue(formulaEditor.valueState, guiLanguage)}</p>
              {formulaEditor.valueState.dx7Input === "imaxrelease" && formulaValidation?.error !== "releaseRange" &&
                <p className="text-slate-300">{valueCopy.releaseRange}</p>}
              {formulaEditor.valueState.storedValue !== undefined && ["connections", "formula"].includes(formulaEditor.valueState.source) &&
                <p className="text-slate-400">{valueCopy.fallback}: {String(formulaEditor.valueState.storedValue)}</p>}
              <p className="text-slate-400">{valueCopy.afterReset}: {describeInputValue(formulaEditor.resetState, guiLanguage)}
                {formulaEditor.resetState.source === "unset" && formulaEditor.port.required ? ` — ${valueCopy.required}` : ""}</p>
            </div>
            <div className={`grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 ${formulaEditor.valueState.mode === "expression" ? "lg:grid-cols-[280px_minmax(0,1fr)]" : ""}`}>
              {formulaEditor.valueState.mode === "expression" && <aside className="min-w-0 space-y-3">
                <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{copy.connectedInputs}</div>
                  <div className="space-y-2">
                    {formulaEditor.inputs.map((input) => (
                      <div key={`${input.token}-${input.fromNodeId}-${input.fromPortId}`} className="group relative">
                        <button
                          type="button"
                          onClick={() => insertFormulaFragment(input.token)}
                          title={input.details}
                          className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-left text-xs text-slate-200 transition hover:border-accent/70 hover:text-accent"
                        >
                          <span className="font-mono text-accent">{input.token}</span>
                          <span className="min-w-0 flex-1 truncate">{input.label}</span>
                          <span className="font-mono text-slate-400">{input.rate.toUpperCase()}</span>
                        </button>
                        <div className="pointer-events-none absolute left-0 right-0 top-full z-20 mt-1 hidden rounded-md border border-slate-600 bg-slate-950/95 px-2 py-1 text-[11px] leading-relaxed text-slate-200 shadow-lg group-hover:block group-focus-within:block whitespace-pre-line">
                          {input.details}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <FormulaPalette language={guiLanguage} title={copy.insertOperator} insert={name => insertFormulaFragment(name, true)} />

                <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{copy.insertNumber}</div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={formulaNumberDraft}
                      onChange={(event) => setFormulaNumberDraft(event.target.value)}
                      className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100 outline-none ring-accent/40 transition focus:ring"
                      placeholder={copy.numberPlaceholder}
                    />
                    <button
                      type="button"
                      disabled={!canInsertFormulaNumber}
                      onClick={() => {
                        if (!canInsertFormulaNumber) {
                          return;
                        }
                        insertFormulaFragment(formulaNumberDraft.trim());
                      }}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-slate-200 transition hover:border-accent/70 hover:text-accent disabled:opacity-40"
                    >
                      {copy.add}
                    </button>
                  </div>
                </div>
              </aside>}

              <section className="flex min-w-0 flex-col gap-3">
                <label className="flex flex-1 flex-col gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{formulaEditor.valueState.mode === "string" ? valueCopy.string : formulaEditor.valueState.mode === "number" ? valueCopy.number : valueCopy.value}
                    {formulaValidation?.rate && <span className="float-right text-accent">{valueCopy.resultRate} · {formulaValidation.rate.toUpperCase()}</span>}
                  </span>
                  <textarea
                    ref={formulaEditorTextareaRef}
                    aria-label={formulaEditor.valueState.mode === "expression" ? valueCopy.value : undefined}
                    aria-invalid={!formulaValidation?.isValid}
                    value={formulaEditor.expression}
                    onChange={(event) => {
                      const next = event.target.value;
                      setFormulaEditor((current) =>
                        current
                          ? {
                              ...current,
                              expression: next,
                              selectionStart: event.target.selectionStart ?? next.length,
                              selectionEnd: event.target.selectionEnd ?? next.length
                            }
                          : current
                      );
                    }}
                    onSelect={(event) => {
                      const target = event.target as HTMLTextAreaElement;
                      setFormulaEditor((current) =>
                        current
                          ? {
                              ...current,
                              selectionStart: target.selectionStart ?? current.selectionStart,
                              selectionEnd: target.selectionEnd ?? current.selectionEnd
                            }
                          : current
                      );
                    }}
                    className={`min-h-[180px] w-full rounded-lg border bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 outline-none ring-accent/40 transition focus:ring ${
                      formulaValidation?.isValid ? "border-slate-600" : "border-rose-500/70"
                    }`}
                    placeholder={formulaEditor.valueState.mode === "expression" ? copy.formulaPlaceholder : undefined}
                  />
                </label>

                {formulaEditor.valueState.mode === "expression" && <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
                    {copy.tokenSelection}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {formulaTokens.length > 0 ? (
                      formulaTokens.map((token, index) => (
                        <button
                          key={`formula-token-${index}-${token.start}`}
                          type="button"
                          onClick={() => selectFormulaRange(token.start, token.end)}
                          className={`max-w-full break-all rounded border px-2 py-1 font-mono text-xs transition ${
                            token.type === "identifier"
                              ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-200"
                              : token.type === "number"
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                                : "border-slate-700 bg-slate-900 text-slate-300"
                          }`}
                        >
                          {token.value}
                        </button>
                      ))
                    ) : (
                      <div className="text-xs text-slate-500">{copy.noTokensYet}</div>
                    )}
                  </div>
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => confirmDelete(copy.deleteSelection, undefined, deleteFormulaSelection)}
                      className="rounded-md border border-rose-500/60 bg-rose-950/40 px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-rose-200 transition hover:bg-rose-900/40"
                    >
                      {copy.deleteSelection}
                    </button>
                  </div>
                </div>}

                {formulaValidation?.error && <p role="alert" className="text-sm text-rose-300">{formulaValidation.error === "number" ? valueCopy.numberError
                  : formulaValidation.error === "releaseRange" ? valueCopy.releaseRange : valueCopy.connectedLiteral}</p>}
                {!formulaValidation?.isValid && formulaValidation?.errors.length ? (
                  <div className="rounded-xl border border-rose-500/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                    {formulaValidation.errors.map((error, index) => (
                      <div key={`formula-error-${index}`}>- {error}</div>
                    ))}
                  </div>
                ) : null}
              </section>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700 px-4 py-3">
              <button
                type="button"
                onClick={resetFormulaEditor}
                className="rounded-lg border border-amber-500/60 bg-amber-950/35 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-amber-200 transition hover:bg-amber-900/40"
              >
                {valueCopy.reset}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFormulaEditor(null)}
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-400"
                >
                  {copy.cancel}
                </button>
                <button
                  type="button"
                  disabled={!formulaValidation?.isValid}
                  onClick={saveFormulaEditor}
                  className="rounded-lg border border-accent/70 bg-accent/20 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/30 disabled:opacity-40"
                >
                  {valueCopy.save}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
