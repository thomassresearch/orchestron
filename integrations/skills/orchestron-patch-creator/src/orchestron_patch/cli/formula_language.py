"""Pure formula grammar and rate checks, also bundled in the standalone authoring CLIs."""
from __future__ import annotations

from dataclasses import dataclass
import math
import operator
import re

UNARY = {"abs", "ceil", "floor", "ampdb", "dbamp", "sqrt", "exp", "log", "sin", "cos", "round", "frac"}
FUNCTIONS = UNARY | {"min", "max", "limit", "pow"}
LEVELS = (("||",), ("&&",), ("==", "!="), ("<", ">", "<=", ">="), ("+", "-"), ("*", "/", "%"))
PRECEDENCE = {op: level for level, ops in enumerate(LEVELS, 1) for op in ops}
COMPARISONS = {*LEVELS[2], *LEVELS[3]}
TOKEN = re.compile(
    r"\s+|(?P<number>(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)|"
    r"(?P<name>[A-Za-z_][A-Za-z_0-9]*)|(?P<op>==|!=|<=|>=|&&|\|\||[!?:,()+*/%<>-])|(?P<bad>.)"
)


@dataclass(frozen=True, slots=True)
class Expression:
    kind: str
    value: str
    position: int
    args: tuple[Expression, ...] = ()

    def error(self, message: str) -> ValueError:
        return ValueError(f"{message} at position {self.position + 1}")


def parse_formula(text: str) -> Expression:
    tokens = [Expression(m.lastgroup, m.group(), m.start()) for m in TOKEN.finditer(text) if m.lastgroup]
    tokens.append(Expression("end", "", len(text)))
    index = 0

    def expect(value: str) -> None:
        nonlocal index
        if tokens[index].value != value:
            raise tokens[index].error(f"expected '{value}'")
        index += 1

    def parse(minimum: int = 0) -> Expression:
        nonlocal index
        token = tokens[index]
        index += 1
        value = token.value
        if value == "(":
            left = Expression("group", value, token.position, (parse(),))
            expect(")")
        elif value in ("+", "-", "!"):
            left = Expression("unary", value, token.position, (parse(7),))
        elif token.kind == "name" and tokens[index].value == "(":
            if value not in FUNCTIONS:
                raise token.error(f"unknown function '{value}'")
            index += 1
            args = []
            if tokens[index].value != ")":
                args.append(parse())
                while tokens[index].value == ",":
                    index += 1
                    args.append(parse())
            expect(")")
            count = 1 if value in UNARY else 3 if value == "limit" else 2
            variadic = value in ("min", "max")
            if len(args) < count or (not variadic and len(args) != count):
                raise token.error(f"{value} expects {'at least ' if variadic else ''}{count} argument(s)")
            left = Expression("call", value, token.position, tuple(args))
        elif token.kind in ("number", "name"):
            if token.kind == "number" and not math.isfinite(float(value)):
                raise token.error("non-finite number")
            left = token
        else:
            raise token.error(f"unexpected '{value}'" if value else "expected expression")

        while (precedence := PRECEDENCE.get(tokens[index].value, -1)) >= minimum:
            op = tokens[index]
            index += 1
            right = parse(precedence + 1)
            if op.value in COMPARISONS and any(x.value in COMPARISONS for x in (left, right)):
                raise op.error("use a < b && b < c instead of chained comparisons")
            left = Expression("binary", op.value, op.position, (left, right))
        if minimum == 0 and tokens[index].value == "?":
            pos = tokens[index].position
            index += 1
            yes = parse()
            expect(":")
            left = Expression("conditional", "?", pos, (left, yes, parse()))
        return left

    tree = parse()
    if tokens[index].kind != "end":
        raise tokens[index].error(f"unexpected '{tokens[index].value}'")
    return tree


ARITHMETIC = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv, "%": math.fmod}


def literal(node: Expression) -> float | None:
    """Evaluate only constant arithmetic for domain checks, never rewrite the expression."""
    if node.kind == "number":
        return float(node.value)
    if node.kind == "group" or (node.kind == "unary" and node.value in ("+", "-")):
        value = literal(node.args[0])
        return -value if value is not None and node.value == "-" else value
    if node.kind == "binary" and node.value in ARITHMETIC:
        left, right = map(literal, node.args)
        if left is not None and right is not None:
            if node.value in ("/", "%") and right == 0:
                return None
            if math.isfinite(left) and math.isfinite(right):
                return ARITHMETIC[node.value](left, right)
    return None


def offline_binding_rates(bindings: list[dict[str, str]]) -> dict[str, str]:
    """Standalone CLIs only need to distinguish audio from scalar operands.

    The catalog test verifies this port convention. The orchestra compiler
    resolves exact I/K rates from its profile and live controller wiring.
    """
    rates = {}
    for binding in bindings:
        port = binding["from_port_id"]
        audio = port.startswith("a") or port in {"xout", "left", "right"}
        rates[binding["token"]] = "a" if audio else "k"
    return rates


def infer_rates(tree: Expression, bindings: dict[str, str]) -> dict[int, str]:
    """Key results by source offset. Each expression has its own operator or token."""
    rates = {}

    def visit(node: Expression) -> str:
        op = node.value
        args = [visit(arg) for arg in node.args]
        rate = max(args, key="ika".index, default="i")
        if node.kind == "name":
            if op not in bindings and op != "sr":
                raise node.error(f"unknown input token '{op}'")
            rate = bindings.get(op, "i")
        elif node.kind in ("call", "binary", "conditional", "unary"):
            selectors = args[:1] if op == "?" else args
            if op in COMPARISONS | {"!", "&&", "||", "?"} and "a" in selectors:
                raise node.error(f"'{op}' requires I/K conditions, got A. Use downsamp")
            if op in ("limit", "pow") and "a" in args[1:]:
                raise node.error(f"'{op}' requires I/K bounds or exponent, got A. Use downsamp")
            if op == "%" and literal(node.args[1]) == 0:
                raise node.error("zero remainder divisor")
            if op in ("sqrt", "log"):
                value = literal(node.args[0])
                if value is not None and (value < 0 or (op == "log" and value == 0)):
                    raise node.error(f"invalid {op} argument")
            if op == "pow":
                base, exponent = map(literal, node.args)
                if base is not None and exponent is not None:
                    if (base < 0 and not exponent.is_integer()) or (base == 0 and exponent <= 0):
                        raise node.error("invalid pow arguments")
        rates[node.position] = rate
        return rate

    visit(tree)
    return rates
