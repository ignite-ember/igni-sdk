// Keeping a socket through Fleet's gateway open past the token that opened it.
//
// The gateway closes a socket `1008 token_expired` once the token it was opened
// with runs out (an app's lasts ten minutes). A gateway that can be told a fresh
// token on the open socket says how long the socket has in the upgrade's
// `X-Igni-Gateway-Expires-In` header; the client then sends a `gateway_reauth`
// before that, and the gateway answers it itself — igni never sees the frame —
// with how long the socket has from then on.

import type { Socket } from "./socket.js";

/** The upgrade's header saying how many seconds the socket has before the gateway closes it. */
export const EXPIRES_IN_HEADER = "X-Igni-Gateway-Expires-In";

/** How many seconds the gateway gave `socket`, or `null` when it said nothing (it cannot be told). */
export function expiresIn(socket: Socket): number | null {
  const value = socket.responseHeaders?.[EXPIRES_IN_HEADER.toLowerCase()];
  if (value === undefined || !/^\d+$/.test(value.trim())) {
    return null;
  }
  return Number(value.trim());
}
