"""A real igni backend for the chat-react end-to-end test.

Everything is igni's own code: the backend, its socket and lockfile, the
session pool, the tools, the workflow runtime and the scheduler. Three
things stand in for the world outside one machine:

* the language model is a script, so every run is the same;
* the named secrets a VM would fetch from the portal are seeded here;
* the modes an app's users may pick (``user_modes`` in an app's signed
  policy pack) are given here: Ask, Strict and Plan, not Auto.

With ``E2E_VM=1`` igni takes itself for one in a cloud VM: it polls the signed
policy of the igni server its configuration names (``policy.py``, or a real one),
and that policy's VM profile says whether the terminal and the files are open.

Run with igni-core's environment (``uv run --project $IGNI_CORE_DIR``),
``HOME`` pointed at a scratch folder, and the project folder as argument.
It writes ``<project>/.e2e-ready`` with its port once it serves.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from agno.models.base import Model
from agno.models.message import Message
from agno.models.response import ModelResponse
from igni_core.backend.app import BackendApp
from igni_core.backend.schemas_lifecycle import BackendLaunch
from igni_core.core.config.models import ModelRegistry
from igni_core.core.config.organisation_tiers import OrganisationTiers
from igni_core.core.config.permission_eval.schemas import PermissionMode
from igni_core.core.layer import Layer, layers
from igni_core.core.shell_secrets.holder import ShellSecrets
from igni_core.core.shell_secrets.schemas import ShellSecret

WORKFLOW = """
export const meta = {
  name: "control-review",
  description: "Reviews the controls and writes a report.",
  phases: [{ title: "Review" }, { title: "Report" }],
}
phase("Review")
log("reviewing " + (args.scope || "all"))
if (args.fail) throw new Error("the review was told to fail")
const review = await agent("Review the controls", { label: "reviewer" })
phase("Report")
const report = await agent("Write the report", { label: "writer" })
return { review, report }
"""


class CloudVm(Layer):
    """The base layer, except that nobody sits at this machine: the VM's profile governs."""

    def runs_on_the_persons_computer(self) -> bool:
        return False


def _turn(messages: list[Message]) -> tuple[str, list[Message]]:
    last = max((i for i, m in enumerate(messages) if m.role == "user"), default=-1)
    prompt = str(messages[last].content) if last >= 0 else ""
    return prompt, messages[last + 1 :]


def _shell(command: str, call_id: str) -> ModelResponse:
    return ModelResponse(
        tool_calls=[
            {
                "id": call_id,
                "type": "function",
                "function": {
                    "name": "run_shell_command",
                    "arguments": json.dumps({"command": command}),
                },
            }
        ]
    )


def _answer(messages: list[Message]) -> tuple[list[str], ModelResponse | None, float]:
    """Text chunks to stream, or a tool call, and the pause between chunks."""
    prompt, turn = _turn(messages)
    if prompt.endswith("Title:"):
        # igni naming the conversation, with no tools offered: answer with the opening it quotes.
        return [prompt.removeprefix("Request:\n").splitlines()[0][:40]], None, 0.0
    tool_results = [m for m in turn if m.role == "tool"]
    if tool_results:
        said = str(tool_results[-1].content or "")
        return [f"The tool answered: {said[:120]}"], None, 0.0
    if "make a file" in prompt:
        name = prompt.split("make a file", 1)[1].strip().split()[0]
        return [], _shell(f"touch {name}", "call-make"), 0.0
    if "Write the report" in prompt:
        return [], _shell("echo report > report.txt", "call-report"), 0.0
    if "Review the controls" in prompt:
        return ["2 controls need ", "fresh evidence."], None, 0.0
    if "slow" in prompt:
        return [f"word{i} " for i in range(60)], None, 0.25
    if "hello" in prompt:
        return ["Hello ", "from the ", "real igni ", "backend."], None, 0.05
    return [f"You said: {prompt[:80]}"], None, 0.0


class ScriptedModel(Model):
    def __init__(self) -> None:
        super().__init__(id="scripted", provider="test")

    async def ainvoke_stream(self, *args: Any, **kwargs: Any) -> AsyncIterator[ModelResponse]:
        chunks, call, pause = _answer(kwargs["messages"])
        if call is not None:
            call.role = "assistant"
            yield call
            return
        for chunk in chunks:
            if pause:
                await asyncio.sleep(pause)
            yield ModelResponse(role="assistant", content=chunk)

    async def ainvoke(self, *args: Any, **kwargs: Any) -> ModelResponse:
        chunks, call, _ = _answer(kwargs["messages"])
        if call is not None:
            call.role = "assistant"
            return call
        return ModelResponse(role="assistant", content="".join(chunks))

    def invoke(self, *args: Any, **kwargs: Any) -> ModelResponse:  # pragma: no cover
        raise NotImplementedError

    def invoke_stream(self, *args: Any, **kwargs: Any) -> Any:  # pragma: no cover
        raise NotImplementedError

    def _parse_provider_response(self, response: Any, **kwargs: Any) -> ModelResponse:
        return response

    def _parse_provider_response_delta(self, response: Any) -> ModelResponse:
        return response


async def main(project: Path) -> None:
    (project / ".igni" / "workflows").mkdir(parents=True, exist_ok=True)
    (project / ".igni" / "workflows" / "control-review.mjs").write_text(WORKFLOW)
    # A project rule the edited call can break: an edit to curl is refused, the call kept waiting.
    (project / ".igni" / "settings.json").write_text(
        json.dumps({"permissions": {"deny": ["Bash(curl *)"]}})
    )
    (project / "README.md").write_text("# Isora demo workspace\n\nPolicies live in `policies/`.\n")
    (project / "policies").mkdir(exist_ok=True)
    (project / "policies" / "access-control.md").write_text(
        "# Access control\n\n- Quarterly reviews\n- MFA for admins\n"
    )
    if os.environ.get("E2E_VM") == "1":
        layers.install(CloudVm())
    model = ScriptedModel()
    ModelRegistry.get_model = lambda self, name=None: model  # type: ignore[method-assign]
    ModelRegistry.get_context_window = lambda self, name=None: 200_000  # type: ignore[method-assign]
    ShellSecrets.replace(
        [
            ShellSecret(name="E2E_ALPHA", value="alpha-value-1234"),
            ShellSecret(name="E2E_BETA", value="beta-value-5678"),
        ]
    )
    # The app's signed policy pack would carry these; Ask is always open.
    app_modes = frozenset({PermissionMode.DONT_ASK, PermissionMode.PLAN})
    OrganisationTiers.user_modes = lambda self: app_modes  # type: ignore[method-assign]
    app = BackendApp(BackendLaunch(ws_port=0, project_dir=project))
    running = asyncio.create_task(app.run())
    while app.serving_port is None and not running.done():
        await asyncio.sleep(0.05)
    if running.done():
        running.result()
    (project / ".e2e-ready").write_text(str(app.serving_port))
    print(f"igni backend on {app.serving_port}", flush=True)
    await running


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]).resolve()))
