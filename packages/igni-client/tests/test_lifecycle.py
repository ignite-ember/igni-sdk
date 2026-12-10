"""The socket a call waits for: while one is being opened again, and when none will open."""

from __future__ import annotations

import asyncio
from typing import Any, cast

import pytest
from websockets.asyncio.client import ClientConnection

from igni_client.errors import QueueTimedOut, Unavailable
from igni_client.lifecycle import Lifecycle, Link


def link(name: str) -> Link:
    return Link(cast(ClientConnection, name))


async def waiting(lifecycle: Lifecycle, timeout: float = 5) -> asyncio.Future[Any]:
    """A caller waiting for `lifecycle`'s socket, once it waits."""
    pending = asyncio.ensure_future(lifecycle.socket(timeout, "igni"))
    await asyncio.sleep(0.01)
    return pending


async def refused(pending: asyncio.Future[Any], timeout: float = 0.1) -> BaseException:
    """The error `pending` was refused with within `timeout`; fails when it was not refused by then."""
    with pytest.raises(BaseException) as raised:
        await asyncio.wait_for(pending, timeout)
    return raised.value


async def test_an_open_socket_is_given_at_once() -> None:
    lifecycle = Lifecycle()
    opened = link("open")
    lifecycle.opening(opened)
    lifecycle.opened()
    assert await asyncio.wait_for(lifecycle.socket(5, "igni"), 0.1) is opened.socket


async def test_a_socket_opened_under_a_waiting_caller_is_given_to_it() -> None:
    lifecycle = Lifecycle()
    pending = await waiting(lifecycle)
    opened = link("open")
    lifecycle.opening(opened)
    lifecycle.opened()
    assert await asyncio.wait_for(pending, 0.1) is opened.socket


async def test_the_next_socket_is_given_to_a_caller_that_waited_through_a_drop() -> None:
    lifecycle = Lifecycle()
    dropped = link("dropped")
    lifecycle.opening(dropped)
    lifecycle.opened()
    lifecycle.lost(dropped)
    pending = await waiting(lifecycle)
    opened = link("open")
    lifecycle.opening(opened)
    lifecycle.opened()
    assert await asyncio.wait_for(pending, 0.1) is opened.socket


async def test_the_next_socket_is_given_to_a_caller_whose_socket_was_lost_before_welcome() -> None:
    lifecycle = Lifecycle()
    pending = await waiting(lifecycle)
    lost = link("lost")
    lifecycle.opening(lost)
    lifecycle.lost(lost)
    opened = link("open")
    lifecycle.opening(opened)
    lifecycle.opened()
    assert await asyncio.wait_for(pending, 0.1) is opened.socket


async def test_the_next_socket_is_given_to_a_caller_woken_by_an_open_that_was_lost() -> None:
    lifecycle = Lifecycle()
    pending = await waiting(lifecycle)
    first = link("first")
    lifecycle.opening(first)
    lifecycle.opened()
    lifecycle.lost(first)
    await asyncio.sleep(0.01)  # the caller runs, finds it lost, and waits again
    opened = link("open")
    lifecycle.opening(opened)
    lifecycle.opened()
    assert await asyncio.wait_for(pending, 0.1) is opened.socket


async def test_a_caller_is_refused_at_once_with_why_when_the_connection_fails_for_good() -> None:
    lifecycle = Lifecycle()
    pending = await waiting(lifecycle)
    lost = link("lost")
    lifecycle.opening(lost)
    lifecycle.lost(lost)
    error = QueueTimedOut("no room")
    lifecycle.failed(error)
    assert await refused(pending) is error


async def test_a_caller_waiting_when_the_client_closes_is_refused_at_once() -> None:
    lifecycle = Lifecycle()
    pending = await waiting(lifecycle)
    lifecycle.close()
    error = await refused(pending)
    assert isinstance(error, Unavailable) and "is not connected" in str(error)


async def test_a_caller_that_comes_after_the_client_closed_is_told_the_client_closed_it() -> None:
    lifecycle = Lifecycle()
    lifecycle.close()
    error = await refused(asyncio.ensure_future(lifecycle.socket(5, "igni")))
    assert isinstance(error, Unavailable) and "was closed by the client" in str(error)


async def test_a_caller_that_comes_after_the_connection_failed_is_refused_with_why() -> None:
    lifecycle = Lifecycle()
    error = QueueTimedOut("no room")
    lifecycle.failed(error)
    assert await refused(asyncio.ensure_future(lifecycle.socket(5, "igni"))) is error


async def test_a_caller_that_waits_longer_than_it_may_is_told_it_is_not_connected() -> None:
    lifecycle = Lifecycle()
    error = await refused(asyncio.ensure_future(lifecycle.socket(0.05, "igni")), 1)
    assert isinstance(error, Unavailable) and "is not connected" in str(error)
