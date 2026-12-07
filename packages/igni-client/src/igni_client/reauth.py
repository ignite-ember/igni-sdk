"""Keeping a socket through Fleet's gateway open past the token that opened it.

The gateway closes a socket `1008 token_expired` once the token it was
opened with runs out (an app's lasts ten minutes). A gateway that can be
told a fresh token on the open socket says how long the socket has in the
upgrade's `X-Igni-Gateway-Expires-In` header; the client then sends a
`gateway_reauth` before that, and the gateway answers it itself — igni never
sees the frame — with how long the socket has from then on.
"""

from __future__ import annotations

from typing import Literal

from pydantic import Field
from websockets.asyncio.client import ClientConnection

from igni_client.wire import Frame, Model

#: The upgrade's header saying how many seconds the socket has before the gateway closes it.
EXPIRES_IN_HEADER = "X-Igni-Gateway-Expires-In"


class GatewayReauth(Frame):
    """A fresh token for the open socket, for the gateway alone."""

    type: Literal["gateway_reauth"] = "gateway_reauth"
    token: str = Field(repr=False)
    """The producer's fresh token; never shown in a repr."""


class Reauthenticated(Model):
    """The gateway's answer to a `gateway_reauth` it took."""

    expires_in: int
    """Seconds the socket has from now before the gateway closes it."""


def expires_in(socket: ClientConnection) -> int | None:
    """How many seconds the gateway gave `socket`, or `None` when it said nothing (it cannot be told)."""
    response = socket.response
    if response is None:
        return None
    value = response.headers.get(EXPIRES_IN_HEADER, "")
    try:
        seconds = int(value)
    except ValueError:
        return None
    return seconds if seconds >= 0 else None


__all__ = ["EXPIRES_IN_HEADER", "GatewayReauth", "Reauthenticated", "expires_in"]
