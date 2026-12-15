"""Checks API responses against the labs contract (apps/web/contracts/labs.openapi.yaml).

A small validator for the JSON Schema subset the contract uses ($ref, type, required, properties,
additionalProperties: false, items, enum, pattern, minimum, date-time with an offset), so the API is held
to the same contract the web client parses with zod.
"""
import re
from pathlib import Path

import yaml

CONTRACT = Path(__file__).resolve().parents[2] / "web" / "contracts" / "labs.openapi.yaml"
_doc = yaml.safe_load(CONTRACT.read_text(encoding="utf-8"))
SCHEMAS = _doc["components"]["schemas"]
DATE_TIME = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$")
_TYPES = {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}


def _type_ok(value, t) -> bool:
    if t == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if t == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    return isinstance(value, _TYPES[t])


def errors(value, schema, path="$") -> list:
    if "$ref" in schema:
        return errors(value, SCHEMAS[schema["$ref"].split("/")[-1]], path)
    out = []
    t = schema.get("type")
    if t is not None:
        types = t if isinstance(t, list) else [t]
        if not any(_type_ok(value, x) for x in types):
            return [f"{path}: expected {t}, got {type(value).__name__}"]
    if "enum" in schema and value not in schema["enum"]:
        out.append(f"{path}: {value!r} not in {schema['enum']}")
    if isinstance(value, str):
        if schema.get("format") == "date-time" and not DATE_TIME.match(value):
            out.append(f"{path}: {value!r} is not a date-time with an offset")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            out.append(f"{path}: {value!r} does not match {schema['pattern']}")
    if isinstance(value, (int, float)) and not isinstance(value, bool) and "minimum" in schema and value < schema["minimum"]:
        out.append(f"{path}: {value} < {schema['minimum']}")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for k in schema.get("required", []):
            if k not in value:
                out.append(f"{path}: missing {k}")
        for k, v in value.items():
            if k in props:
                out += errors(v, props[k], f"{path}.{k}")
            elif schema.get("additionalProperties") is False:
                out.append(f"{path}: unexpected field {k}")
    if isinstance(value, list) and "items" in schema:
        for i, v in enumerate(value):
            out += errors(v, schema["items"], f"{path}[{i}]")
    return out


def assert_matches(value, schema_name: str, many: bool = False):
    schema = {"type": "array", "items": {"$ref": f"#/components/schemas/{schema_name}"}} if many else {"$ref": f"#/components/schemas/{schema_name}"}
    problems = errors(value, schema)
    assert not problems, f"{schema_name} contract mismatch:\n" + "\n".join(problems)
