import type { GuiLanguage, JsonObject, JsonValue } from "../types";
import { formulaMessages } from "./formulaMessages";

export const INPUT_FORMULAS_LAYOUT_KEY = "input_formulas";
const TARGET_KEY_SEPARATOR = "::";

export interface InputFormulaBinding {
  token: string;
  from_node_id: string;
  from_port_id: string;
}

export interface InputFormulaConfig {
  expression: string;
  inputs: InputFormulaBinding[];
}

export type InputFormulaMap = Record<string, InputFormulaConfig>;

export type GraphFormulaTokenType = "identifier" | "number" | "operator" | "lparen" | "rparen";

export interface GraphFormulaToken {
  type: GraphFormulaTokenType;
  value: string;
  start: number;
  end: number;
}

interface TokenizeResult {
  tokens: GraphFormulaToken[];
  errors: string[];
}

export interface GraphFormulaValidationResult {
  rate?: FormulaRate;
  isValid: boolean;
  errors: string[];
  tokens: GraphFormulaToken[];
}

export type FormulaRate = "i" | "k" | "a";
export const unaryFunctions = ["abs", "ceil", "floor", "ampdb", "dbamp", "sqrt", "exp", "log", "sin", "cos", "round", "frac"];
export const formulaArity = new Map<string, number>([
  ...unaryFunctions.map((name): [string, number] => [name, 1]),
  ["min", 2], ["max", 2], ["pow", 2], ["limit", 3]
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifierToken(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

function toFormulaConfig(value: unknown): InputFormulaConfig | null {
  if (!isRecord(value)) {
    return null;
  }
  if (typeof value.expression !== "string") {
    return null;
  }
  if (!Array.isArray(value.inputs)) {
    return null;
  }

  const inputs: InputFormulaBinding[] = [];
  for (const entry of value.inputs) {
    if (!isRecord(entry)) {
      continue;
    }
    const token = typeof entry.token === "string" ? entry.token.trim() : "";
    const fromNodeId = typeof entry.from_node_id === "string" ? entry.from_node_id.trim() : "";
    const fromPortId = typeof entry.from_port_id === "string" ? entry.from_port_id.trim() : "";
    if (!token || !fromNodeId || !fromPortId || !isIdentifierToken(token)) {
      continue;
    }
    inputs.push({
      token,
      from_node_id: fromNodeId,
      from_port_id: fromPortId
    });
  }

  return {
    expression: value.expression,
    inputs
  };
}

export function formulaTargetKey(toNodeId: string, toPortId: string): string {
  return `${toNodeId}${TARGET_KEY_SEPARATOR}${toPortId}`;
}

export function parseFormulaTargetKey(key: string): { toNodeId: string; toPortId: string } | null {
  const separatorIndex = key.indexOf(TARGET_KEY_SEPARATOR);
  if (separatorIndex < 1) {
    return null;
  }
  const toNodeId = key.slice(0, separatorIndex).trim();
  const toPortId = key.slice(separatorIndex + TARGET_KEY_SEPARATOR.length).trim();
  if (!toNodeId || !toPortId) {
    return null;
  }
  return { toNodeId, toPortId };
}

export function readInputFormulaMap(uiLayout: JsonObject): InputFormulaMap {
  const raw = uiLayout[INPUT_FORMULAS_LAYOUT_KEY];
  if (!isRecord(raw)) {
    return {};
  }

  const result: InputFormulaMap = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!parseFormulaTargetKey(key)) {
      continue;
    }
    const config = toFormulaConfig(value);
    if (!config) {
      continue;
    }
    result[key] = config;
  }
  return result;
}

export function writeInputFormulaMap(uiLayout: JsonObject, map: InputFormulaMap): JsonObject {
  const nextLayout: JsonObject = { ...uiLayout };
  const entries = Object.entries(map);

  if (entries.length === 0) {
    delete nextLayout[INPUT_FORMULAS_LAYOUT_KEY];
    return nextLayout;
  }

  const nextFormulaObject: Record<string, JsonValue> = {};
  for (const [key, config] of entries) {
    nextFormulaObject[key] = {
      expression: config.expression,
      inputs: config.inputs.map((binding) => ({
        token: binding.token,
        from_node_id: binding.from_node_id,
        from_port_id: binding.from_port_id
      }))
    } as JsonValue;
  }

  nextLayout[INPUT_FORMULAS_LAYOUT_KEY] = nextFormulaObject;
  return nextLayout;
}

export function setInputFormulaConfig(
  uiLayout: JsonObject,
  targetKey: string,
  config: InputFormulaConfig | null
): JsonObject {
  const current = readInputFormulaMap(uiLayout);
  const next = { ...current };
  if (!config) {
    delete next[targetKey];
  } else {
    next[targetKey] = config;
  }
  return writeInputFormulaMap(uiLayout, next);
}

const lexeme = /\s+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*|==|!=|<=|>=|&&|\|\||./g;
const levels = [["||"], ["&&"], ["==", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"]];
const comparisons = new Set([...levels[2], ...levels[3]]);
const precedence = new Map(levels.flatMap((ops, i) => ops.map((op): [string, number] => [op, i + 1])));

export function tokenizeGraphFormula(expression: string, language: GuiLanguage = "english"): TokenizeResult {
  const t = formulaMessages(language);
  const tokens: GraphFormulaToken[] = [];
  const errors: string[] = [];
  for (const match of expression.matchAll(lexeme)) {
    const value = match[0];
    const start = match.index!;
    if (/^\s/.test(value)) continue;
    let type: GraphFormulaTokenType = "operator";
    if (/^[a-zA-Z_]/.test(value)) type = "identifier";
    else if (/^[0-9.]/.test(value) && Number.isFinite(Number(value))) type = "number";
    else if (value === "(") type = "lparen";
    else if (value === ")") type = "rparen";
    else if (!precedence.has(value) && !["!", "?", ":", ","].includes(value)) {
      errors.push(t("position") + " " + (start + 1) + " · " + t("unexpected") + " " + value);
    }
    tokens.push({ type, value, start, end: start + value.length });
  }
  return { tokens, errors };
}

interface Operand {
  rate: FormulaRate;
  literal?: number;
  comparison?: boolean;
}

function fastest(args: Operand[]): FormulaRate {
  if (args.some(arg => arg.rate === "a")) return "a";
  return args.some(arg => arg.rate === "k") ? "k" : "i";
}

function constantArithmetic(op: string, left?: number, right?: number): number | undefined {
  if (left === undefined || right === undefined) return;
  switch (op) {
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/": return right === 0 ? undefined : left / right;
    case "%": return right === 0 ? undefined : left % right;
  }
}

function parseFormula(tokens: GraphFormulaToken[], bindings: Set<string>, rates: Map<string, FormulaRate>, language: GuiLanguage): FormulaRate {
  const t = formulaMessages(language);
  let index = 0;
  const current = () => tokens[index]?.value;
  function fail(message: string, token = tokens[index]): never {
    const position = (token?.start ?? tokens[tokens.length - 1]?.end ?? 0) + 1;
    throw new Error(t("position") + " " + position + " · " + message);
  }
  function expect(value: string) {
    if (current() !== value) fail(t("expected") + " " + value);
    index++;
  }
  function controlOnly(token: GraphFormulaToken, args: Operand[]) {
    if (fastest(args) === "a") fail(token.value + " · " + t("rate"), token);
  }
  function call(token: GraphFormulaToken): Operand {
    const name = token.value;
    const arity = formulaArity.get(name);
    if (!arity) fail(t("unknownFunction") + " " + name, token);
    expect("(");
    const args: Operand[] = [];
    if (current() !== ")") {
      args.push(parse());
      while (current() === ",") {
        index++;
        args.push(parse());
      }
    }
    expect(")");
    const many = name === "min" || name === "max";
    if (args.length < arity || (!many && args.length !== arity)) {
      fail(name + " · " + t("arguments") + " " + arity + (many ? "+" : ""), token);
    }
    if (name === "pow" || name === "limit") controlOnly(token, args.slice(1));
    const base = args[0].literal;
    const exponent = args[1]?.literal;
    if (base !== undefined) {
      if ((name === "sqrt" && base < 0) || (name === "log" && base <= 0)) fail(t("domain") + " · " + name, token);
      if (name === "pow" && exponent !== undefined &&
          ((base < 0 && !Number.isInteger(exponent)) || (base === 0 && exponent <= 0))) fail(t("domain") + " · pow", token);
    }
    return { rate: fastest(args) };
  }
  function primary(): Operand {
    const token = tokens[index++];
    if (!token) fail(t("expression"));
    const name = token.value;
    if (name === "(") {
      const inner = parse();
      expect(")");
      return { rate: inner.rate, literal: inner.literal };
    }
    if (["+", "-", "!"].includes(name)) {
      const arg = parse(7);
      if (name === "!") {
        controlOnly(token, [arg]);
        return { rate: arg.rate };
      }
      return { rate: arg.rate, literal: name === "-" && arg.literal !== undefined ? -arg.literal : arg.literal };
    }
    if (token.type === "number") return { rate: "i", literal: Number(name) };
    if (token.type !== "identifier") fail(t("unexpected") + " " + name, token);
    if (current() === "(") return call(token);
    if (!bindings.has(name) && name !== "sr") fail(t("unknown") + " " + name, token);
    return { rate: rates.get(name) ?? "i" };
  }
  function parse(minimum = 0): Operand {
    let left = primary();
    while ((precedence.get(current()) ?? -1) >= minimum) {
      const op = tokens[index++];
      const right = parse(precedence.get(op.value)! + 1);
      const comparison = comparisons.has(op.value);
      if (comparison && (left.comparison || right.comparison)) fail(t("chain"), op);
      if (comparison || op.value === "&&" || op.value === "||") controlOnly(op, [left, right]);
      if (op.value === "%" && right.literal === 0) fail(t("zero"), op);
      left = {
        rate: fastest([left, right]), comparison,
        literal: constantArithmetic(op.value, left.literal, right.literal)
      };
    }
    if (minimum === 0 && current() === "?") {
      controlOnly(tokens[index++], [left]);
      const yes = parse();
      expect(":");
      return { rate: fastest([left, yes, parse()]) };
    }
    return left;
  }
  const result = parse();
  if (index < tokens.length) fail(t("unexpected") + " " + current());
  return result.rate;
}

export function validateGraphFormulaExpression(
  expression: string, allowedIdentifiers: Set<string>, rates = new Map<string, FormulaRate>(), language: GuiLanguage = "english"
): GraphFormulaValidationResult {
  const t = formulaMessages(language);
  const { tokens, errors } = tokenizeGraphFormula(expression, language);
  let rate: FormulaRate | undefined;
  if (!tokens.length) errors.push(t("empty"));
  if (!errors.length) {
    try {
      rate = parseFormula(tokens, allowedIdentifiers, rates, language);
    } catch (error) {
      errors.push(error instanceof RangeError ? t("complex") : String(error instanceof Error ? error.message : error));
    }
  }
  return { tokens, errors, rate, isValid: !errors.length };
}

export function formulaInsertion(name: string, selection: string) {
  if (name === "?:") return { text: selection + " ?  : ", caret: selection ? selection.length + 3 : 0 };
  const count = formulaArity.get(name);
  if (!count) {
    const text = ["sr", "!", "(", ")", ","].includes(name) ? name : " " + name + " ";
    return { text, caret: text.length };
  }
  const text = name + "(" + selection + ", ".repeat(count - 1) + ")";
  const caret = selection ? (count > 1 ? name.length + selection.length + 3 : text.length) : name.length + 1;
  return { text, caret };
}
