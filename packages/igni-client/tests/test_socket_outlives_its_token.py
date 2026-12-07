"""A run through Fleet's gateway outlives the token its socket was opened with (customer bug B1).

An app's token lasts ten minutes, and the gateway closes a socket `1008
token_expired` at its token's end. A run longer than that — tool calls
every minute, each approved — ended with `RunInterrupted`, and the next
approval waited for a client that was gone. Now:

* a gateway that says how long the socket has is sent a fresh token on it
  before then, and the socket never drops;
* where it drops anyway (a gateway from before, a lost line), the run is
  followed on once the socket is open again and the session attached — an
  approval igni asked for while it was down is offered then — and a run
  that ended while it was down ends with `RunInterrupted`, never a hang;
* an app whose key was revoked gets no fresh token and is still cut off at
  its last token's end.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Iterator

import pytest

from igni_client import (
    ApprovalRequested,
    AuthError,
    Backoff,
    IgniClient,
    RunInterrupted,
    Unavailable,
)
from igni_client.connection import Connection
from igni_client.events import ContentDelta, RpcResponse, RunCompleted, RunPaused, StreamEnd
from igni_client.models import Requirement, UserMessage
from igni_client.reauth import EXPIRES_IN_HEADER, GatewayReauth, expires_in
from igni_client.routing import Interruption, Resumption, Router, Suspension
from igni_client.runs import Run
from igni_client.testing import Delay, FakeGateway, FakeIgni, Step, Steps

APP = "app:bot"
FAST = Backoff(first=0.01, attempts=8)
#: A connection lives a second on its token, here; an app's lives ten minutes.
LIFETIME = 1.0


class Tokens:
    """An app's token source: a new token each time it is asked, as igni server issues them.

    `slow` is how long every ask after the first takes: igni server's
    round trip, which keeps a reopened socket down a while.
    """

    def __init__(self, *tokens: str | Exception, slow: float = 0.0) -> None:
        self._tokens: Iterator[str | Exception] = iter(tokens)
        self.slow = slow
        self.asked = 0

    async def token(self) -> str:
        self.asked += 1
        if self.asked > 1 and self.slow:
            await asyncio.sleep(self.slow)
        token = next(self._tokens)
        if isinstance(token, Exception):
            raise token
        return token


def gateway_of(fake: FakeIgni) -> FakeGateway:
    assert fake.gateway is not None
    return fake.gateway


def gateway(*, reauth: bool = True, tokens: int = 20) -> FakeGateway:
    return FakeGateway(
        {f"t-{n}": APP for n in range(1, tokens + 1)}, lifetime=LIFETIME, reauth=reauth
    )


def fresh_tokens(slow: float = 0.0) -> Tokens:
    return Tokens(*(f"t-{n}" for n in range(1, 21)), slow=slow)


def approval(n: int) -> Step:
    return Steps.approval("shell", requirement_id=f"req-{n}", command="sleep 55")


@pytest.fixture
def quick_reauth(monkeypatch: pytest.MonkeyPatch) -> None:
    """Re-authenticate half a second before the close, and again a tenth of one after a miss."""
    monkeypatch.setattr(Connection, "REAUTH_BEFORE", 0.5)
    monkeypatch.setattr(Connection, "REAUTH_RETRY", 0.1)


# ── A fresh token on the open socket ──


@pytest.mark.usefixtures("quick_reauth")
async def test_a_run_with_approvals_outlives_its_token_on_one_socket() -> None:
    """B1's run, scaled down: three token lifetimes of tool calls, each approved, on one socket."""
    steps: list[Step] = []
    for n in range(1, 5):
        steps += [approval(n), Delay(seconds=0.7), ContentDelta(text=f"ran {n}. ")]
    steps.append(RunCompleted(run_id=Steps.RUN_ID))
    async with FakeIgni(gateway=gateway()) as fake:
        fake.runs.script = lambda text: steps
        async with IgniClient(fake.fleet(fresh_tokens()), backoff=FAST) as igni:
            session = await igni.sessions.create()
            reply = await asyncio.wait_for(session.ask("sleep 55, sixteen times", approve=True), 15)
        assert str(reply) == "ran 1. ran 2. ran 3. ran 4. "
        assert [d[0].requirement_id for d in fake.runs.decisions] == [
            f"req-{n}" for n in range(1, 5)
        ]
        assert fake.socket.connections == 1, "the socket never dropped"
        assert len(gateway_of(fake).reauthenticated) >= 3, gateway_of(fake).reauthenticated
        assert gateway_of(fake).reauth_refused == []
        assert not any(isinstance(r.frame, GatewayReauth) for r in fake.socket.received), (
            "the gateway answers a fresh token itself; igni never sees it"
        )


@pytest.mark.usefixtures("quick_reauth")
async def test_a_fresh_token_the_gateway_refuses_is_tried_again_until_one_is_taken() -> None:
    tokens = Tokens("t-1", "t-unknown", *(f"t-{n}" for n in range(2, 21)))
    async with FakeIgni(gateway=gateway()) as fake:
        fake.runs.script = lambda text: [Delay(seconds=1.6), *Steps.answer("still here")]
        async with IgniClient(fake.fleet(tokens), backoff=FAST) as igni:
            session = await igni.sessions.create()
            assert str(await asyncio.wait_for(session.ask("long"), 10)) == "still here"
        assert gateway_of(fake).reauth_refused == ["t-unknown"]
        assert gateway_of(fake).reauthenticated[0] == "t-2"
        assert fake.socket.connections == 1


@pytest.mark.usefixtures("quick_reauth")
async def test_a_gateway_that_says_nothing_is_sent_no_token() -> None:
    """A gateway from before re-authentication never sees a `gateway_reauth`, nor does igni."""
    async with FakeIgni(gateway=FakeGateway({"t-1": APP, "t-2": APP})) as fake:
        async with IgniClient(fake.fleet(fresh_tokens()), backoff=FAST) as igni:
            await igni.sessions.create()
            await asyncio.sleep(0.8)
        assert gateway_of(fake).reauthenticated == gateway_of(fake).reauth_refused == []
        assert not any(r.frame.type == "gateway_reauth" for r in fake.socket.received)


@pytest.mark.usefixtures("quick_reauth")
async def test_a_revoked_app_gets_no_fresh_token_and_is_cut_off_at_its_end() -> None:
    """igni server refuses the app's key: no fresh token, the gateway closes at the end, and that is final."""
    revoked = AuthError("igni server refused the app's token request: invalid_client")
    tokens = Tokens("t-1", revoked, revoked, revoked)
    async with FakeIgni(gateway=gateway()) as fake:
        fake.runs.script = lambda text: [Delay(seconds=3), *Steps.answer("never")]
        async with IgniClient(fake.fleet(tokens), backoff=FAST) as igni:
            session = await igni.sessions.create()
            with pytest.raises(AuthError, match="invalid_client"):
                await asyncio.wait_for(session.ask("long"), 10)
        assert gateway_of(fake).reauthenticated == []
        assert fake.socket.connections == 1, "not opened again without a token"


# ── A socket that dropped all the same ──


async def test_a_run_goes_on_after_the_socket_dropped_and_was_opened_again() -> None:
    """A gateway from before re-authentication closes at the token's end; the run is followed on."""
    async with FakeIgni(gateway=gateway(reauth=False)) as fake:
        fake.runs.script = lambda text: [
            ContentDelta(text="one, "),
            Delay(seconds=1.4),
            ContentDelta(text="two"),
            RunCompleted(run_id=Steps.RUN_ID),
        ]
        async with IgniClient(fake.fleet(fresh_tokens()), backoff=FAST) as igni:
            session = await igni.sessions.create()
            reply = await asyncio.wait_for(session.ask("long"), 10)
        assert str(reply) == "one, two"
        assert fake.socket.connections == 2, "closed token_expired once, opened again"


async def test_an_approval_asked_while_the_socket_was_down_is_offered_after_the_attach() -> None:
    """The pause igni broadcast to nobody is shown again by the attach, offered once, and answered."""
    async with FakeIgni(gateway=gateway(reauth=False)) as fake:
        fake.runs.script = lambda text: [
            ContentDelta(text="working. "),
            Delay(seconds=1.2),
            approval(1),
            ContentDelta(text="done"),
            RunCompleted(run_id=Steps.RUN_ID),
        ]
        async with IgniClient(fake.fleet(fresh_tokens(slow=0.5)), backoff=FAST) as igni:
            session = await igni.sessions.create()
            seen: list[object] = []

            async def follow() -> None:
                async for event in session.send("long"):
                    seen.append(event)
                    if isinstance(event, ApprovalRequested):
                        await event.approve()

            await asyncio.wait_for(follow(), 10)
        offered = [e for e in seen if isinstance(e, ApprovalRequested)]
        assert [r.requirement_id for e in offered for r in e.requirements] == ["req-1"]
        assert [d[0].requirement_id for d in fake.runs.decisions] == ["req-1"]
        assert [e.text for e in seen if isinstance(e, ContentDelta)] == ["working. ", "done"]
        assert fake.socket.connections == 2


async def test_a_run_that_ended_while_the_socket_was_down_ends_with_run_interrupted() -> None:
    """Its end was broadcast to nobody: igni says the session is idle, and the run says so — no hang."""
    async with FakeIgni(gateway=gateway(reauth=False)) as fake:
        fake.runs.script = lambda text: [Delay(seconds=1.1), *Steps.answer("lost")]
        async with IgniClient(fake.fleet(fresh_tokens(slow=0.5)), backoff=FAST) as igni:
            session = await igni.sessions.create()
            with pytest.raises(RunInterrupted, match="ended while it was down"):
                await asyncio.wait_for(session.ask("long"), 10)
            fake.runs.script = lambda text: Steps.answer("after")
            assert str(await asyncio.wait_for(session.ask("again"), 5)) == "after"


async def test_a_call_in_flight_when_the_socket_dropped_still_ends() -> None:
    """Its answer may have gone with the socket: it ends with `RunInterrupted`, as before."""
    async with FakeIgni(gateway=gateway(reauth=False)) as fake:

        async def never(args: object) -> None:
            await asyncio.sleep(30)

        fake.methods.answers["list_background_processes"] = never
        async with IgniClient(fake.fleet(fresh_tokens()), backoff=FAST) as igni:
            with pytest.raises(RunInterrupted, match="dropped"):
                await asyncio.wait_for(igni.processes.list(), 5)


# ── The parts ──


def test_the_upgrade_header_says_how_long_the_socket_has() -> None:
    class Response:
        def __init__(self, headers: dict[str, str]) -> None:
            self.headers = headers

    class Socket:
        def __init__(self, response: Response | None) -> None:
            self.response = response

    assert expires_in(Socket(Response({EXPIRES_IN_HEADER: "630"}))) == 630  # type: ignore[arg-type]
    for said in ({}, {EXPIRES_IN_HEADER: "soon"}, {EXPIRES_IN_HEADER: "-1"}):
        assert expires_in(Socket(Response(said))) is None, said  # type: ignore[arg-type]
    assert expires_in(Socket(None)) is None  # type: ignore[arg-type]


def test_a_fresh_token_is_never_shown() -> None:
    frame = GatewayReauth(id="reauth-1", token="eyJ.secret.token")
    assert "secret" not in repr(frame) and "secret" not in str(frame)
    assert json.loads(frame.wire()) == {
        "type": "gateway_reauth",
        "id": "reauth-1",
        "token": "eyJ.secret.token",
    }


async def test_a_suspended_run_waits_and_a_pause_shown_again_reaches_it() -> None:
    """A drop ends calls, not runs; while resuming, a paused run an attach of this client's shows
    again goes to the runs of its session, and to no other; `resume` tells the runs to go on."""
    router = Router()
    call = router.expect("rpc-1")
    run = router.open_stream("run-1", session_id="s-1")
    other = router.open_stream("run-2", session_id="s-2")
    follower = router.follow()
    router.suspend(RunInterrupted("dropped"))
    with pytest.raises(RunInterrupted):
        call.result()
    assert isinstance(run.get_nowait(), Suspension)
    assert isinstance(other.get_nowait(), Suspension)
    assert isinstance(follower.get_nowait(), Interruption)

    router.expect("attach-1")
    router.forget("attach-1")
    requirement = Requirement(requirement_id="req-1", tool_name="shell", friendly_name="shell")
    shown = RunPaused(id="attach-1", session_id="s-1", run_id="r-1", requirements=[requirement])
    router.deliver(shown)
    router.deliver(StreamEnd(id="attach-1", session_id="s-1"))
    router.deliver(RunPaused(id="someone-else", session_id="s-1", run_id="r-1", requirements=[]))
    assert run.get_nowait() is shown
    assert run.empty() and other.empty(), "the attach's end and another client's pause stay out"

    router.resume()
    assert isinstance(run.get_nowait(), Resumption)
    assert isinstance(other.get_nowait(), Resumption)
    router.deliver(RunPaused(id="attach-1", session_id="s-1", run_id="r-1", requirements=[]))
    assert run.empty(), "only while resuming"


async def test_a_run_and_its_answers_share_one_queue_and_hear_of_a_drop_once() -> None:
    router = Router()
    queue = router.open_stream("run-1", session_id="s-1")
    router.open_stream("hitl-1", queue, session_id="s-1")
    router.suspend(RunInterrupted("dropped"))
    router.resume()
    assert [type(queue.get_nowait()) for _ in range(queue.qsize())] == [Suspension, Resumption]


async def test_an_interruption_ends_the_resuming() -> None:
    router = Router()
    run = router.open_stream("run-1", session_id="s-1")
    router.suspend(RunInterrupted("dropped"))
    router.interrupt(RunInterrupted("could not be reached again"))
    router.expect("attach-1")
    router.deliver(RunPaused(id="attach-1", session_id="s-1", run_id="r-1", requirements=[]))
    items = [run.get_nowait() for _ in range(run.qsize())]
    assert [type(i) for i in items] == [Suspension, Interruption]


class _StubTarget:
    standing = "window"

    @staticmethod
    def describe() -> str:
        return "igni in Fleet via the stub"


class _StubConn:
    """Just what a `Run` reaches for: the router, the target, `send`, and `ask`'s answers in turn."""

    def __init__(self, *answers: object) -> None:
        self.router = Router()
        self.target = _StubTarget()
        self._answers = list(answers)
        self.asked = 0

    async def send(self, frame: object) -> None:
        return None

    async def ask(self, method: str, *args: object, **kwargs: object) -> object:
        assert method == "list_session_states"
        self.asked += 1
        answer = self._answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


async def _follow(conn: _StubConn) -> tuple[asyncio.Task[list[object]], str]:
    run = Run(conn, "s-1")  # type: ignore[arg-type]

    async def collect() -> list[object]:
        frame = UserMessage(id="run-1", session_id="s-1", text="long")
        return [event async for event in run.stream(frame)]

    task = asyncio.ensure_future(collect())
    await asyncio.sleep(0)
    return task, "run-1"


async def test_a_drop_under_the_question_waits_for_the_next_resume() -> None:
    going = RpcResponse(result={"sessions": [{"session_id": "s-1", "state": "running"}]})
    conn = _StubConn(RunInterrupted("dropped again"), going)
    task, run_id = await _follow(conn)
    for _ in range(2):
        conn.router.suspend(RunInterrupted("dropped"))
        conn.router.resume()
        await asyncio.sleep(0.01)
    conn.router.deliver(ContentDelta(id=run_id, session_id="s-1", text="after"))
    conn.router.deliver(StreamEnd(id=run_id, session_id="s-1"))
    events = await asyncio.wait_for(task, 2)
    assert [e.text for e in events if isinstance(e, ContentDelta)] == ["after"]
    assert conn.asked == 2


async def test_a_run_igni_cannot_be_asked_after_ends_with_run_interrupted() -> None:
    conn = _StubConn(Unavailable("list_session_states got no answer"))
    task, _ = await _follow(conn)
    conn.router.suspend(RunInterrupted("dropped"))
    conn.router.resume()
    with pytest.raises(RunInterrupted, match="could not be found again"):
        await asyncio.wait_for(task, 2)
