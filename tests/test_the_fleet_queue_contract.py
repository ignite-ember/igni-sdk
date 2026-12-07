"""``contracts/fleet-queue/`` is the canonical home of the capacity wave's contract fixtures.

Fleet, igni-server and the igni app copy these files byte for byte and pin
each one's sha256 in a ``contract.lock`` of their own; ``SHA256SUMS`` here is
the list those locks are made from. A file changed without the list, or an
example its schema refuses, fails here before any copy can drift.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from scripts.sync_contracts import OWNED_DIRS
from tests.siblings import REPO

HERE = REPO / "contracts" / "fleet-queue"
SUMS = HERE / "SHA256SUMS"


def listed() -> dict[str, str]:
    """`SHA256SUMS` as file name to sha256."""
    entries = {}
    for line in SUMS.read_text(encoding="utf-8").splitlines():
        digest, name = line.split("  ", 1)
        entries[name] = digest
    return entries


def schemas() -> list[Path]:
    return sorted(HERE.glob("*.schema.json"))


def examples_of(schema: Path) -> list[Path]:
    stem = schema.name.removesuffix(".schema.json")
    return sorted({*HERE.glob(f"{stem}.example.json"), *HERE.glob(f"{stem}.*.example.json")})


def test_igni_sdk_owns_the_directory() -> None:
    assert "contracts/fleet-queue" in OWNED_DIRS


def test_the_checksum_list_names_every_file_and_only_those() -> None:
    files = {p.name for p in HERE.iterdir() if p.is_file() and p.name != SUMS.name}

    assert set(listed()) == files


def test_every_file_matches_its_checksum() -> None:
    changed = [
        name
        for name, digest in listed().items()
        if hashlib.sha256((HERE / name).read_bytes()).hexdigest() != digest
    ]

    assert changed == []


def test_the_seven_schemas_of_the_contract_are_here() -> None:
    assert [s.name.removesuffix(".schema.json") for s in schemas()] == [
        "busy-503",
        "capacity-doc",
        "cloud-live-capacity",
        "command-queued-line",
        "me-queued",
        "queue-timeout-report",
        "queued-frame",
    ]


@pytest.mark.parametrize("schema", schemas(), ids=lambda p: p.name)
def test_every_example_is_valid_against_its_schema(schema: Path) -> None:
    document = json.loads(schema.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(document)
    validator = Draft202012Validator(document, format_checker=FormatChecker())
    examples = examples_of(schema)

    assert examples, f"{schema.name} has no example"
    for example in examples:
        errors = [e.message for e in validator.iter_errors(json.loads(example.read_text()))]
        assert errors == [], example.name


def test_the_queued_frame_schema_refuses_what_a_producer_must_not_send() -> None:
    schema = json.loads((HERE / "queued-frame.schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    memory = json.loads((HERE / "queued-frame.memory.example.json").read_text(encoding="utf-8"))

    assert not validator.is_valid({**memory, "limit": 3})
    assert not validator.is_valid({**memory, "position": 0})
    assert not validator.is_valid({**memory, "v": 2})
