"""igni server in miniature: the signed policy a cloud VM polls, and one door to change it.

It signs packs the way igni server does, with igni-core's own test helper
(``tests/group_policy_signing.py`` of the checkout named by ``IGNI_CORE_DIR``),
so the backend fetches, verifies and applies them with its real code.

``GET /v1/portal/me/group/pack`` and ``GET /.well-known/jwks.json`` are what
igni reads; ``POST /control`` changes what is signed next. The first line
printed is JSON: this server's ``url`` and a session ``token`` for a VM of the
kind named by the argument (``person`` or ``app``).
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

sys.path.insert(0, os.environ["IGNI_CORE_DIR"])

from igni_core.core.config.group_policy.jws import PackClaims
from tests.group_policy_signing import ServerKey

KEY = ServerKey()
SUBJECT = "e2e-subject"
ORG = "e2e-org"

#: What is signed next. ``workspace: null`` leaves both values out, as an older igni server does.
state: dict[str, Any] = {
    "workspace": {"terminal": True, "files": True},
    "allow_terminal": None,
    "down": False,
    "grouped": True,
}


def _claims(issuer: str) -> dict[str, Any]:
    now = time.time()
    claims: dict[str, Any] = {
        "iss": issuer,
        "sub": SUBJECT,
        "org": ORG,
        "iat": int(now),
        "version": int(now * 1000),
        "token_use": PackClaims.USE,
        "policy": None,
    }
    workspace = {} if state["workspace"] is None else {"workspace": state["workspace"]}
    if not state["grouped"]:
        return {**claims, "no_pack": True, **workspace}
    entries = []
    if state["allow_terminal"] is not None:
        content = json.dumps({"permissions": {"allow_terminal": state["allow_terminal"]}})
        entries = [
            {"kind": "settings", "entry_name": "limits", "content": content, "content_type": "json"}
        ]
    claims["policy"] = {
        "group_id": "g-1",
        "group_name": "E2E",
        "fetched_at": datetime.now(UTC).isoformat(),
        "entries": entries,
        **workspace,
    }
    return claims


class Handler(BaseHTTPRequestHandler):
    def _reply(self, status: int, body: Any = None, etag: str | None = None) -> None:
        payload = b"" if body is None else json.dumps(body).encode()
        self.send_response(status)
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:
        if self.path == "/.well-known/jwks.json":
            self._reply(200, KEY.jwks)
        elif state["down"]:
            self._reply(503)
        elif self.path == "/v1/portal/me/group/pack":
            etag = f'"{hash(json.dumps(state, sort_keys=True))}"'
            if self.headers.get("If-None-Match") == etag:
                self._reply(304, etag=etag)
                return
            claims = _claims(url)
            signed = KEY.sign_claims(claims)
            plain = claims["policy"] or {"no_pack": True}
            self._reply(200, {**plain, "signed_pack": signed}, etag)
        else:
            self._reply(404, {"detail": "not in this stand-in"})

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path != "/control":
            self._reply(404, {"detail": "not in this stand-in"})
            return
        state.update(body)
        self._reply(200, state)

    def log_message(self, *args: Any) -> None:
        return


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
url = f"http://127.0.0.1:{server.server_port}"

if __name__ == "__main__":
    kind = sys.argv[1] if len(sys.argv) > 1 else "person"
    session = KEY.sign_claims(
        {"iss": url, "sub": SUBJECT, "org": ORG, "kind": kind, "exp": int(time.time()) + 86400}
    )
    print(json.dumps({"url": url, "token": session}), flush=True)
    server.serve_forever()
