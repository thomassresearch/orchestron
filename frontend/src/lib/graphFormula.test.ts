import { expect, it } from "vitest";
import { formulaInsertion, tokenizeGraphFormula, validateGraphFormulaExpression, type FormulaRate } from "./graphFormula";

const rates = new Map<string, FormulaRate>([["min", "i"], ["y", "k"], ["x", "a"]]);
const validate = (formula: string) => validateGraphFormulaExpression(formula, new Set(rates.keys()), rates);

it.each([
  ["min + 2 * 3 % 4", "i"],
  ["0 ? 9 : y ? .3 : 0", "k"],
  ["1 < 2 && 2 <= 2 && 3 > 2 && 4 >= 4", "i"],
  ["!0 && 1 != 2 || y == 1", "k"],
  ["y ? x : 0", "a"],
  ["y > .4 ? min(x, y, min) : max(x, 0)", "a"],
  ["limit(x, min, y) + pow(x, y)", "a"],
  ["sqrt(x) + log(exp(x)) + cos(x) + sin(x)", "a"],
  ["round(x) + frac(x) + abs(-x) + ceil(x) - floor(x)", "a"],
  ["ampdb(dbamp(y)) + sr * 1e-7", "k"]
])("infers referenced rates in %s", (expression, rate) => {
  expect(validate(expression)).toMatchObject({ isValid: true, rate });
});

it.each(["x == y", "x ? 1 : 0", "!x", "1 || x", "limit(y, 0, x)", "pow(2, x)",
  "1 < y < 2", "1 == 2 != 3", "min(1)", "max()", "limit(x, y)", "sin(1,2)",
  "sqrt(-1)", "log(0)", "pow(-2, .5)", "1 % -0", "1 % (3 - 3)", "sqrt(2 - 4)", "1 ? 2", "y &&", "unknown",
  "1; outs x,x", "foo(x)", "x = 1", "1e999", "1.2.3", "a(x)", "y ? : 0"
])("rejects %s before save", expression => {
  expect(validate(expression).isValid).toBe(false);
});

it("preserves selection offsets and wraps a selected expression", () => {
  const expression = "y >= 0 && y != 1 ? max(x, 0) : 0";
  const tokens = tokenizeGraphFormula(expression).tokens;
  expect(tokens.map(token => expression.slice(token.start, token.end))).toEqual(
    ["y", ">=", "0", "&&", "y", "!=", "1", "?", "max", "(", "x", ",", "0", ")", ":", "0"]);
  expect(formulaInsertion("limit", "x + y")).toEqual({ text: "limit(x + y, , )", caret: 13 });
  expect(formulaInsertion("pow", "")).toEqual({ text: "pow(, )", caret: 4 });
  expect(formulaInsertion("sqrt", "y").text).toBe("sqrt(y)");
});
