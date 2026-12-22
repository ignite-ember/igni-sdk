"""A package's optional peers are only ever imported on demand.

`@ignite-ember/ui-react` listed `react-markdown` and `remark-gfm` as
optional peers while `Markdown.tsx` imported them statically and the
entry re-exported it. A Vite build without them succeeded and the page
threw `Could not resolve "react-markdown"` the moment it loaded. A module
imported statically by the published source is needed by every consumer:
it is a dependency or a required peer. Only a dynamic `import()` (as
`mermaid` is loaded) may name an optional one.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
PACKAGES = sorted(p.parent for p in (ROOT / "packages").glob("*/package.json"))

#: `import x from "pkg"`, `import { a } from "pkg/sub"`, `import "pkg"`;
#: not `import type`, which the build erases.
_STATIC = re.compile(r'^import\s+(?!type\s)(?:[^;]*?\sfrom\s+)?"([^".][^"]*)"', re.M)


def _package_name(specifier: str) -> str:
    parts = specifier.split("/")
    return "/".join(parts[:2]) if specifier.startswith("@") else parts[0]


def _published_sources(package: Path) -> list[Path]:
    return [
        path
        for path in (package / "src").rglob("*.ts*")
        if ".test." not in path.name and "__tests__" not in path.parts
    ]


def _own_entries(package: Path, manifest: dict) -> set[str]:
    """The package's entries of their own: a subpath export (`"./visualize"`) whose source is a folder, `src/<it>/`."""
    return {
        key.removeprefix("./")
        for key in manifest.get("exports", {})
        if key.count("/") == 1
        and "." not in key[2:]
        and (package / "src" / key.removeprefix("./")).is_dir()
    }


@pytest.mark.parametrize("package", PACKAGES, ids=lambda p: p.name)
def test_a_statically_imported_module_is_a_dependency_or_a_required_peer(package: Path) -> None:
    manifest = json.loads((package / "package.json").read_text(encoding="utf-8"))
    optional = {
        name
        for name, meta in manifest.get("peerDependenciesMeta", {}).items()
        if meta.get("optional")
    }
    required = (
        set(manifest.get("dependencies", {})) | set(manifest.get("peerDependencies", {})) - optional
    )
    # An entry of its own (`"./visualize"` → `src/visualize/`) may need what the package's main entry does not: its
    # optional peers, which only a consumer importing that entry installs.
    entries = _own_entries(package, manifest)
    imported: dict[str, str] = {}
    for source in _published_sources(package):
        own_entry = source.relative_to(package / "src").parts[0] in entries
        for specifier in _STATIC.findall(source.read_text(encoding="utf-8")):
            name = _package_name(specifier)
            if name.startswith("node:") or name == manifest["name"]:
                continue
            if own_entry and name in optional:
                continue
            imported.setdefault(name, source.name)

    wrong = sorted(
        f"{name} (imported by {where})" for name, where in imported.items() if name not in required
    )
    assert not wrong, f"{manifest['name']} imports {wrong} statically, but needs none of them"


def test_ui_react_s_readme_names_the_type_packages_its_declarations_need() -> None:
    """With only the tarballs, react, react-dom and vite, `tsc` failed in
    ui-react's .d.ts with TS7016 for 'react'; the README never said that
    TypeScript and @types/react are needed."""
    package = ROOT / "packages" / "ui-react"
    readme = (package / "README.md").read_text(encoding="utf-8")
    declarations = [
        p.read_text(encoding="utf-8")
        for p in _published_sources(package)
        if p.suffix == ".tsx" or p.name.endswith(".ts")
    ]
    assert any(re.search(r'from "react(/[\w-]+)?"', d) for d in declarations)

    assert "npm install --save-dev typescript @types/react @types/react-dom" in readme


@pytest.mark.parametrize("package", PACKAGES, ids=lambda p: p.name)
def test_the_main_entry_never_reaches_into_an_entry_of_its_own(package: Path) -> None:
    """What a separate entry needs stays out of the main one: no file outside `src/<entry>/` imports from it."""
    manifest = json.loads((package / "package.json").read_text(encoding="utf-8"))
    entries = _own_entries(package, manifest)
    reaching = sorted(
        str(source.relative_to(package))
        for source in _published_sources(package)
        if source.relative_to(package / "src").parts[0] not in entries
        for specifier in re.findall(
            r"""from\s+['"]([^'"]+)['"]""", source.read_text(encoding="utf-8")
        )
        if any(specifier.startswith((f"./{entry}", f"../{entry}")) for entry in entries)
    )
    assert not reaching, f"{manifest['name']}'s main entry imports a separate entry: {reaching}"
