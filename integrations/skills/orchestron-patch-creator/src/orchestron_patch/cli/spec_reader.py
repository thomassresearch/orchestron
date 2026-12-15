"""Read creator input without silently overwriting a field, including nested fields."""

import json


class InvalidField(ValueError):
    pass


def _mapping(pairs):
    fields = {}
    for key, value in pairs:
        if not isinstance(key, str) or key in fields:
            raise InvalidField(f"Expected a unique string field, got {key!r}.")
        fields[key] = value
    return fields


def parse_spec(text, *, is_json):
    if is_json:
        return json.loads(text, object_pairs_hook=_mapping)

    import yaml

    class UniqueLoader(yaml.SafeLoader):
        def construct_mapping(self, node, deep=False):
            self.flatten_mapping(node)
            return _mapping(self.construct_pairs(node, deep=deep))

    try:
        return yaml.load(text, Loader=UniqueLoader)
    except yaml.YAMLError as exc:
        raise ValueError(f"Invalid YAML. {exc}") from exc
