"""Enumerate the installed parser, including nested commands and option aliases."""

from argparse import ArgumentParser, _SubParsersAction


def commands(parser: ArgumentParser, prefix: str = "") -> dict[str, list[str]]:
    subparsers = next((a for a in parser._actions if isinstance(a, _SubParsersAction)), None)
    if subparsers is None:
        return {prefix: [option for action in parser._actions for option in action.option_strings
                         if option not in ("-h", "--help")]}
    result = {}
    for name, child in sorted(subparsers.choices.items()):
        result.update(commands(child, f"{prefix} {name}".strip()))
    return result
