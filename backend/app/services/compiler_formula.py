from __future__ import annotations

import re

from backend.app.models.patch import Connection
from backend.app.services.compiler_common import (
    FORMULA_TARGET_KEY_SEPARATOR,
    INPUT_FORMULAS_LAYOUT_KEY,
    CompilationError,
)
from backend.app.services.formula_language import COMPARISONS, Expression, infer_rates, parse_formula


def resolve_input_expression(ui_layout, to_node_id, to_port_id, inbound_connections, output_vars) -> str:
    return resolve_typed_input(ui_layout, to_node_id, to_port_id, inbound_connections, output_vars)[0]


def resolve_typed_input(
    ui_layout: dict[str, object],
    to_node_id: str,
    to_port_id: str,
    inbound_connections: list[Connection],
    output_vars: dict[tuple[str, str], str],
    output_types: dict[tuple[str, str], str] | None = None,
) -> tuple[str, str]:
    source_vars_by_binding: dict[tuple[str, str], str] = {}
    ordered_source_keys: list[tuple[str, str]] = []
    for connection in inbound_connections:
        source_key = (connection.from_node_id, connection.from_port_id)
        source_var = output_vars.get(source_key)
        if not source_var:
            raise CompilationError(
                [
                    "Internal compiler error: unresolved source variable "
                    f"for {connection.from_node_id}.{connection.from_port_id}"
                ]
            )
        if source_key not in source_vars_by_binding:
            ordered_source_keys.append(source_key)
        source_vars_by_binding[source_key] = source_var

    rates = {var: (output_types or {}).get(key, "i") for key, var in source_vars_by_binding.items()}
    default_rate = max(rates.values(), key="ika".find, default="i")
    target_key = formula_target_key(to_node_id, to_port_id)
    context_label = f"{to_node_id}.{to_port_id}"
    formula_config = lookup_input_formula_config(ui_layout, target_key)
    if not formula_config:
        return default_multi_input_expression(
            [source_vars_by_binding[source_key] for source_key in ordered_source_keys]
        ), default_rate

    token_to_expression: dict[str, str] = {}
    used_bindings: set[tuple[str, str]] = set()
    raw_bindings = formula_config.get("inputs")
    if isinstance(raw_bindings, list):
        for raw_binding in raw_bindings:
            if not isinstance(raw_binding, dict):
                continue

            token = raw_binding.get("token")
            from_node_id = raw_binding.get("from_node_id")
            from_port_id = raw_binding.get("from_port_id")
            if not isinstance(token, str) or not is_valid_formula_identifier(token):
                continue
            if not isinstance(from_node_id, str) or not from_node_id.strip():
                continue
            if not isinstance(from_port_id, str) or not from_port_id.strip():
                continue

            source_key = (from_node_id.strip(), from_port_id.strip())
            source_var = source_vars_by_binding.get(source_key)
            if not source_var or source_key in used_bindings or token in token_to_expression:
                continue

            used_bindings.add(source_key)
            token_to_expression[token] = source_var

    auto_index = 1
    for source_key in ordered_source_keys:
        if source_key in used_bindings:
            continue
        auto_token = next_auto_formula_token(token_to_expression, auto_index)
        auto_index += 1
        token_to_expression[auto_token] = source_vars_by_binding[source_key]

    raw_expression = formula_config.get("expression")
    if not isinstance(raw_expression, str) or raw_expression.strip() == "":
        if not token_to_expression:
            raise CompilationError([f"Invalid formula for input '{context_label}': formula is empty."])
        return default_multi_input_expression(list(token_to_expression.values())), default_rate

    return compile_formula(raw_expression, token_to_expression, context_label, rates)


def lookup_input_formula_config(ui_layout: dict[str, object], target_key: str) -> dict[str, object] | None:
    raw_formulas = ui_layout.get(INPUT_FORMULAS_LAYOUT_KEY)
    if not isinstance(raw_formulas, dict):
        return None
    raw_config = raw_formulas.get(target_key)
    if not isinstance(raw_config, dict):
        return None
    return raw_config


def formula_target_key(to_node_id: str, to_port_id: str) -> str:
    return f"{to_node_id}{FORMULA_TARGET_KEY_SEPARATOR}{to_port_id}"


def is_valid_formula_identifier(value: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", value))


def next_auto_formula_token(token_map: dict[str, str], start_index: int) -> str:
    index = max(1, start_index)
    while f"in{index}" in token_map:
        index += 1
    return f"in{index}"


def default_multi_input_expression(source_vars: list[str]) -> str:
    if not source_vars:
        raise CompilationError(["Internal compiler error: cannot build expression for empty source list."])
    if len(source_vars) == 1:
        return source_vars[0]
    return "(" + ") + (".join(source_vars) + ")"


def render_formula_expression(expression: str, token_to_expression: dict[str, str], context_label: str) -> str:
    return compile_formula(expression, token_to_expression, context_label, {})[0]


def compile_formula(text: str, variables: dict[str, str], context: str, variable_rates: dict[str, str]) -> tuple[str, str]:
    bindings = {name: variable_rates.get(var, "i") for name, var in variables.items()}
    try:
        tree = parse_formula(text)
        rates = infer_rates(tree, bindings)
        return emit_formula(tree, variables, rates), rates[tree.position]
    except (ValueError, RecursionError) as exc:
        detail = "expression too complex" if isinstance(exc, RecursionError) else str(exc)
        raise CompilationError([f"Invalid formula for input '{context}': {detail}."]) from exc


def emit_formula(node: Expression, variables: dict[str, str], rates: dict[int, str]) -> str:
    op = node.value
    if node.kind == "name":
        return variables.get(op, op)
    if node.kind == "number":
        return op

    args = [emit_formula(child, variables, rates) for child in node.args]
    rate = rates[node.position]

    def promoted(index: int) -> str:
        # Csound 6 needs matching branches even for a literal zero and an audio signal.
        if rates[node.args[index].position] != rate:
            # a(k) interpolates from zero. Preserve the scalar on every sample.
            if rate == "a":
                return f"upsamp({args[index]})"
            return f"k({args[index]})"
        return args[index]

    if node.kind == "group":
        return f"({args[0]})"
    if node.kind == "conditional":
        return f"({args[0]} != 0 ? {promoted(1)} : {promoted(2)})"
    if node.kind == "call":
        if op == "dbamp" and rate == "a":
            # Csound 6 only supplies dbamp for scalar arguments.
            return f"(20 * log10({args[0]}))"
        if op in ("min", "max"):
            args = [promoted(i) for i in range(len(args))]
        elif op in ("pow", "limit"):
            args[0] = promoted(0)
        return f"{op}({', '.join(args)})"
    if op == "!":
        return f"({args[0]} == 0 ? 1 : 0)"
    if node.kind == "unary":
        return f"({op}{args[0]})"
    if op in ("&&", "||"):
        return f"(({args[0]} != 0) {op} ({args[1]} != 0) ? 1 : 0)"
    if op in COMPARISONS:
        return f"({args[0]} {op} {args[1]} ? 1 : 0)"
    return f"({args[0]} {op} {args[1]})"
