"""`traceparent` is the transport's: no generated method takes it, and the
TypeScript client stamps it on exactly the messages igni's contract lets carry it.

igni-core reads it beside a message's own fields to continue the caller's
trace. igni-client fills it from the current OpenTelemetry span
(`igni_client.wire.TraceContext`, `TraceContext` in `wire.ts`), so a call
like `session.command("/help")` keeps its signature.
"""

from __future__ import annotations

import re
from pathlib import Path

from tools.client_contract import RpcContract
from tools.client_python import TRANSPORT

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = RpcContract.read()
CLIENT = ROOT / "packages" / "igni-client" / "src"


def _carrying(field: str) -> set[str]:
    return {
        wire
        for wire in CONTRACT.messages
        if field in CONTRACT.defs[CONTRACT.message_def(wire)].get("properties", {})
    }


def test_the_typescript_client_stamps_the_messages_the_contract_lets_carry_it() -> None:
    source = (CLIENT / "wire.ts").read_text(encoding="utf-8")
    listed = re.search(r"TRACED_MESSAGES[^=]*= new Set\(\[(.*?)\]\)", source, re.S)
    assert listed is not None
    assert set(re.findall(r'"([a-z_]+)"', listed.group(1))) == _carrying("traceparent")


def test_no_generated_method_takes_a_transport_field() -> None:
    for path in (CLIENT / "igni_client" / "api.py", CLIENT / "api.generated.ts"):
        text = path.read_text(encoding="utf-8")
        for field in TRANSPORT:
            assert not re.search(rf"\b{field}\s*[?]?:", text.split("NOT_FOR_CLIENTS")[-1]), (
                f"{path.name} takes {field} as a parameter"
            )
