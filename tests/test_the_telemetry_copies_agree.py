"""The two Python SDKs read the `OTEL_*` variables and scrub telemetry the same way.

igni-service and igni-extension are published apart, and neither depends
on the other, so each carries its own copy of the two modules that decide
what is exported and what never leaves (`telemetry_environment`,
`telemetry_scrub`). The copies are one text, but for the package's name.
"""

from __future__ import annotations

from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT / "packages" / "igni-service" / "src" / "igni_service"
EXTENSION = ROOT / "packages" / "igni-extension" / "src" / "igni_extension"


@pytest.mark.parametrize("module", ["telemetry_environment.py", "telemetry_scrub.py"])
def test_the_copies_are_one_text_but_for_the_package(module: str) -> None:
    service = (SERVICE / module).read_text(encoding="utf-8")
    extension = (EXTENSION / module).read_text(encoding="utf-8")

    assert extension == service.replace("igni_service", "igni_extension"), (
        f"{module} differs between igni-service and igni-extension: change both"
    )
