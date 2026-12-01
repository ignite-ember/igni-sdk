"""The host model says what each parameter is, from the schema.

igni's host schema describes every parameter its methods take, and both
generated SDKs document a parameter from the schema's own words. A
parameter the schema left undescribed would be left undocumented, never
given a guessed meaning.
"""

from __future__ import annotations

import inspect
from pathlib import Path

import igni_extension.host_model as host_model

from tools.host_codegen import (
    HOST_SCHEMA,
    TYPESCRIPT_OUTPUT,
    ObjectNaming,
    param_meaning,
)
from tools.param_docs import python_args

ROOT = Path(__file__).resolve().parent.parent
ROOT_NAMING = ObjectNaming(HOST_SCHEMA)


def _parameters() -> list[tuple[str, str, str, str]]:
    """Every parameter of every host method: object path, method, name, the schema's words."""
    return [
        (obj.path, method.name, param.name, param.doc.strip())
        for obj in HOST_SCHEMA.objects
        for method in obj.methods
        for param in method.params
    ]


def test_the_schema_describes_every_parameter_of_every_method() -> None:
    """A parameter the schema does not describe says nothing to anybody."""
    undescribed = [(path, method, name) for path, method, name, doc in _parameters() if not doc]
    assert not undescribed, undescribed[:10]


def test_the_schemas_words_are_the_parameters_meaning() -> None:
    assert param_meaning("The schema's words.") == "The schema's words."
    assert param_meaning("  Padded.  ") == "Padded."
    assert param_meaning("") == ""


def test_the_generated_python_documents_every_parameter_with_the_schemas_words() -> None:
    expected = {
        (ROOT_NAMING.class_name(path), method, name) for path, method, name, doc in _parameters()
    }
    documented = set()
    for path, method, name, doc in _parameters():
        cls = getattr(host_model, ROOT_NAMING.class_name(path))
        args = python_args(inspect.getdoc(getattr(cls, method)) or "")
        for arg_name, meaning in args.items():
            documented.add((ROOT_NAMING.class_name(path), method, arg_name))
            if arg_name == name:
                assert meaning == " ".join(param_meaning(doc).split())
    assert documented == expected


def test_the_generated_typescript_says_what_each_parameter_is() -> None:
    text = (ROOT / TYPESCRIPT_OUTPUT).read_text(encoding="utf-8")
    missing = []
    for path, method, name, doc in _parameters():
        meaning = param_meaning(doc)
        if meaning and f"@param {name} — {meaning.split(chr(10))[0]}" not in text:
            missing.append((path, method, name))
    assert not missing, missing[:10]
