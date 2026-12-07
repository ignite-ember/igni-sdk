"""Validate every example against its schema: `python3 validate.py` (needs jsonschema >= 4.18)."""

import json
import pathlib
import sys

from jsonschema import Draft202012Validator, FormatChecker

HERE = pathlib.Path(__file__).parent


def main() -> int:
    failures = 0
    schemas = sorted(HERE.glob("*.schema.json"))
    for schema_path in schemas:
        schema = json.loads(schema_path.read_text())
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema, format_checker=FormatChecker())
        stem = schema_path.name.removesuffix(".schema.json")
        examples = sorted(HERE.glob(f"{stem}.*example.json")) + sorted(HERE.glob(f"{stem}.example.json"))
        examples = sorted(set(examples))
        if not examples:
            print(f"FAIL {schema_path.name}: no example")
            failures += 1
        for example_path in examples:
            errors = list(validator.iter_errors(json.loads(example_path.read_text())))
            for error in errors:
                print(f"FAIL {example_path.name}: {error.json_path}: {error.message}")
            failures += bool(errors)
            if not errors:
                print(f"ok   {example_path.name}")
    orphans = {p.name for p in HERE.glob("*.json")} - {p.name for p in schemas}
    orphans -= {e.name for s in schemas for e in HERE.glob(f"{s.name.removesuffix('.schema.json')}*example.json")}
    for name in sorted(orphans):
        print(f"FAIL {name}: no schema")
        failures += 1
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
