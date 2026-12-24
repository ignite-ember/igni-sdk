"""GENERATED from the igni host schema 1.19.0 by igni-sdk's tools/host_codegen.py — do not edit. Run `make host-sdks` after refreshing contracts/host-schema.json.

`ext.host` as an extension's process sees it. Read
igni-core's `docs/HOST_OBJECT_MODEL.md` (https://github.com/ignite-ember/igni-core/blob/main/docs/HOST_OBJECT_MODEL.md) for what each object is.
"""

# ruff: noqa: E501

from __future__ import annotations

from typing import cast

from pydantic import BaseModel, ConfigDict, Field

from igni_extension.members import (
    NO_RESULT,
    HostLink,
    HostObject,
    JsonValue,
    Property,
    Signal,
)
from igni_extension.notifications import LocalNotification, Target

SCHEMA_VERSION = "1.19.0"
"""The version of igni's host object model this SDK was generated from."""

NotificationTarget = Target

class Change(BaseModel):
    """One change anywhere in the model, as `host.changed` reports it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    path: str
    """The member that changed, `object.member`."""
    value: JsonValue
    """Its new value."""
    window: str | None = None
    """The window, for a per-window member."""


class Display(BaseModel):
    """How igni presents the conversation."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    verbose: bool
    """Whether routing detail is shown."""
    output_style: str
    """The active output style; empty for none."""
    output_styles: list[str]
    """The styles that can be chosen."""
    color_theme: str
    """`auto`, `light` or `dark`."""
    show_reasoning: bool
    """Whether the agent's reasoning is shown."""
    show_tool_calls: bool
    """Whether the agent's tool calls are shown."""


class Connection(BaseModel):
    """Whether igni can reach a model and its server."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    cloud_connected: bool
    """Whether igni can reach igni server."""
    model_configured: bool
    """False when runs would reach no model."""


class UpdateInfo(BaseModel):
    """A newer igni than the one running."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    current_version: str
    """The version running now."""
    latest_version: str
    """The version on offer."""
    download_url: str
    """Where to get it."""


class StateChange(BaseModel):
    """One key of an extension's own state."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    key: str
    """The key that changed."""
    value: str | None = None
    """`None` when the key was deleted."""


class WindowInfo(BaseModel):
    """One igni window: a desktop window or a browser tab."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    id: str
    """Stable across reloads of the same window."""
    kind: str
    """`tauri` or `web`."""
    connected: bool
    """Whether the window is connected now."""
    focused: bool
    """Whether the person is using this window: it has focus."""
    session_id: str | None = None
    """The session it shows."""
    project_dir: str | None = None
    """The folder it shows; `None` for none."""


class Page(BaseModel):
    """One level of a window's page stack."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """`plugins`, `extensions`, an extension's page kind, …"""
    label: str
    """The name shown for this page."""
    params: dict[str, str] = Field(default_factory=dict)
    """The page's parameters, as text: what the page was opened with."""


class Route(BaseModel):
    """Where a window is: its page stack, empty for the chat."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window the route belongs to."""
    pages: list[Page]
    """The page stack; empty when the chat is showing."""


class Panel(BaseModel):
    """The panel open over a window's chat: `notifications`, `search` (find in the conversation), `login` or `dir-picker`. One at a time."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """What kind of panel this is: `notifications`, `search`, `login` or `dir-picker`."""
    params: dict[str, JsonValue] = Field(default_factory=dict)
    """The panel's own parameters: what the panel shows, in the panel's own shape."""


class PanelChange(BaseModel):
    """A window's panel opened or closed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window whose panel changed."""
    panel: Panel | None = None
    """The panel now open; `None` when it closed."""


class Sidebar(BaseModel):
    """A window's sidebar."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    open: bool
    """Whether the sidebar is open."""
    width: int | None = None
    """Its width in pixels; `None` for igni's own."""
    section: str | None = None
    """The part of it in view: `links` (the destinations) or `sessions`."""


class SidebarChange(BaseModel):
    """A window's sidebar changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window whose sidebar changed."""
    sidebar: Sidebar
    """The sidebar as it now is."""


class Preview(BaseModel):
    """The file previewed in a window."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    path: str
    """The path of the file being previewed."""


class PreviewChange(BaseModel):
    """A window's preview changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window whose preview changed."""
    preview: Preview | None = None
    """The file previewed; `None` when the preview closed."""


class SelectionState(BaseModel):
    """What is selected in a window. Each part is independent; `None` for nothing."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    message_id: str | None = None
    """The highlighted message, by the run it belongs to (`run_id` in `chat.messages` and the run signals)."""
    text: str | None = None
    """Text selected in the transcript."""
    file: str | None = None
    """The file last picked: a file pill, a reference."""


class SelectionChange(BaseModel):
    """A window's selection changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window whose selection changed."""
    selection: SelectionState
    """What is selected now."""


class Composer(BaseModel):
    """A window's composer."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    text: str
    """The draft, without the mode's `/` or `$`."""
    attachments: list[str] = Field(default_factory=list)
    """The files the draft refers to (`@path`), in order."""
    mode: str | None = None
    """`chat`, `command` (a slash command) or `shell` (a `$` line)."""


class ComposerChange(BaseModel):
    """A window's draft changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window whose draft changed."""
    composer: Composer
    """The composer as it now is."""


class Workspace(BaseModel):
    """What a window's dock shows for the session it shows: that session's own open files, file tree and terminal tab. Each session has its own; showing another session shows its workspace."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    files: list[str]
    """The files open as tabs, in the order opened."""
    active_file: str | None = None
    """The file the viewer shows."""
    folder: str | None = None
    """Where the file tree is: a folder (ending in `/`) or what it searches for; empty for the project's root."""
    terminal: str | None = None
    """The terminal tab shown, by its `terminal_id`."""


class WorkspaceChange(BaseModel):
    """A window's workspace changed, or it showed another session's."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window whose workspace changed."""
    workspace: Workspace
    """The workspace as it now is."""


class Toast(BaseModel):
    """A transient message on screen."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    type: str
    """Always `toast`: what this is."""
    id: str
    """The toast's own id: two writers cannot collide."""
    text: str
    """Its first line."""
    kind: str
    """`info`, `success`, `warning` or `error`."""
    body: str | None = None
    """A second line."""
    target: Page | None = None
    """Where clicking it goes."""
    source: str | None = None
    """The extension that showed it; `None` for igni."""


class ToastChange(BaseModel):
    """A toast appeared or went away."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window the toast is on."""
    toast: Toast
    """The toast itself."""


class Dialog(BaseModel):
    """A dialog on screen: igni's own (`spec.kind` is `update`) or an extension's (`show_dialog`). One at a time; a new one replaces the last, which closes unanswered."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    type: str
    """Always `dialog`: what this is."""
    id: str
    """The dialog's own id: two writers cannot collide."""
    spec: JsonValue
    """What the dialog shows: igni's own spec, or an extension's."""
    source: str | None = None
    """The extension that asked; `None` for igni."""


class DialogChange(BaseModel):
    """A dialog opened or closed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    window: str
    """The window the dialog is on."""
    dialog: Dialog
    """The dialog itself."""
    answer: JsonValue = None
    """What the person answered, when it closed: `{button, value}`; `None` when it was dismissed or replaced."""


class Scroll(BaseModel):
    """Where a window's transcript is scrolled to."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    message_id: str | None = None
    """The message at the top of the view, by its run; `None` for none."""
    at_bottom: bool
    """Following the newest message."""
    window: str | None = None
    """The window, in a signal."""


class SessionInfo(BaseModel):
    """One session, as the session list shows it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session's id."""
    name: str
    """Its name; empty while it has none."""
    created_at: int
    """When it was created, in Unix seconds."""
    updated_at: int
    """When it last changed, in Unix seconds."""
    run_count: int
    """How many runs it has had."""
    summary: str
    """The summary that stands in for the conversation so far."""
    agent_name: str
    """The agent it belongs to; most sessions are the main agent's."""


class SessionChange(BaseModel):
    """A window moved to another session."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the window moved to."""
    window: str | None = None
    """The window that moved; `None` when none did."""


class SessionList(BaseModel):
    """The session list, as it was just read."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    sessions: list[SessionInfo]
    """The sessions, as they were just read."""


class SessionCleared(BaseModel):
    """`/clear`: a session carries on under a new id."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session that was cleared."""
    new_session_id: str
    """The session's id from now on; it may be the same as before."""
    summary: str
    """The summary that now stands in for the earlier conversation; empty when there is none."""


class SessionNamed(BaseModel):
    """A session was given its name."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session that was named."""
    name: str
    """The name it was given."""


class SessionState(BaseModel):
    """What one chat is doing, and whether it has a finished run the person has not seen."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The chat's session id."""
    state: str
    """`idle`, `waiting` or `running`."""
    waiting_approvals: int
    """How many approvals in the chat wait on the person."""
    unread: bool
    """A run finished after the person last looked at the chat. Read state is the person's, across windows and devices."""
    last_message_at: int
    """When a message last went in or a reply came out, in Unix milliseconds; `0` when none was recorded."""


class SessionStates(BaseModel):
    """The chats that are running, waiting or unread; any other chat is idle and read."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    sessions: list[SessionState]
    """The chats that are running, waiting or unread, each once."""
    cause: str
    """`activity`: a run moved. `seen`: a chat was marked seen."""


class SessionAttached(BaseModel):
    """A session bound, and the folder it works in."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session that was made live."""
    project_dir: str
    """The folder it works in."""


class ChatMessage(BaseModel):
    """A message posted in a chat."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the message was posted in."""
    text: str
    """The message's text."""
    queued: bool
    """For the next turn rather than now."""
    from_extension: str | None = None
    """The extension that posted it, or whose service sent it; `None` for the person."""
    from_service: str | None = None
    """The client id of the service that sent it, when the extension's service did (a message item, posted as sent); `None` for a post an extension made itself and for the person's."""


class HistoryChange(BaseModel):
    """Turns were removed from a session's history."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the turns were removed from."""
    what: str
    """`truncated` or `discarded`."""
    run_id: str
    """The run removed from, or the message discarded."""


class ContentDelta(BaseModel):
    """A piece of the agent's answer as it streams."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the answer is streaming in."""
    text: str
    """The next piece of text, to append to the earlier ones."""
    thinking: bool
    """True when the text is the model's reasoning rather than its visible reply."""


class RunRef(BaseModel):
    """Which run."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the run is in."""
    run_id: str
    """The run's id."""
    parent_run_id: str
    """Set for a sub-agent's run."""


class RunStart(BaseModel):
    """A run started."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the run is in."""
    run_id: str
    """The run's id."""
    parent_run_id: str
    """The run that delegated this one; empty for the main agent's own runs."""
    agent_name: str
    """The agent the run is."""
    model: str
    """The model the run uses."""


class Run(BaseModel):
    """A finished run."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the run was in."""
    run_id: str
    """The run's id."""
    parent_run_id: str
    """The run that delegated this one; empty for the main agent's own runs."""
    input_tokens: int
    """Tokens the model read."""
    output_tokens: int
    """Tokens the model wrote."""
    reasoning_tokens: int
    """Of those, the tokens the model spent on reasoning."""
    duration: float
    """Seconds."""
    changed_files: list[str]
    """Files the run edited, relative to the project — only those within the extension's workspace grant, and none without one."""


class RunFailure(BaseModel):
    """A run stopped with an error."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the run was in."""
    error: str
    """Why it stopped."""


class Approval(BaseModel):
    """The agent asking to act."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    requirement_id: str
    """The request's id: the answer names it."""
    session_id: str
    """The session the request was made in."""
    tool_name: str
    """The tool asked about."""
    friendly_name: str
    """The tool's name as the person sees it."""
    tool_args: JsonValue
    """The arguments the tool was about to be called with."""
    details: str
    """Why the agent is asking, in a sentence."""
    agent_path: list[str]
    """Which sub-agent is asking, outermost first."""
    editable: bool
    """True when an answer may carry `edited_args`: the person's own arguments for the call."""


class RunPause(BaseModel):
    """A run waiting on approvals."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the run is in."""
    run_id: str
    """The run that is waiting."""
    requirements: list[Approval]
    """The requests it waits on."""


class PermissionModeState(BaseModel):
    """A session's permission mode and what the policy lets it be."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    mode: str
    """The mode now, by its wire value."""
    label: str
    """The mode's name as igni's window shows it, e.g. `Auto`."""
    started_in: str
    """The mode the session started in."""
    allowed: list[str]
    """The modes the policy lets the session switch to now."""
    locked_by: str | None
    """`organisation` (managed settings), `group` (group policy), or `None`."""


class ApprovalResolved(BaseModel):
    """An approval was answered, by anyone."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the request was made in."""
    requirement_id: str
    """The request that was answered."""
    edited: bool
    """True when it was approved with the person's own arguments."""


class ApprovalChange(BaseModel):
    """An approval began or stopped waiting on a person — however it ended: answered in a window or through the API, after a restart, or dropped with its run."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the request was made in."""
    requirement_id: str
    """The request that appeared or went away."""
    run_id: str
    """The run it belongs to."""
    state: str
    """`waiting` or `resolved`."""
    origin: str
    """`main` (the main agent) or `sub_agent`."""
    tool_name: str
    """The tool asked about; empty when resolved."""


class SessionActivity(BaseModel):
    """One session's share of `Activity`."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session's id."""
    state: str
    """`idle`, `waiting` or `running`."""
    waiting_approvals: int
    """How many approvals in the chat wait on the person."""


class Activity(BaseModel):
    """Whether igni is doing anything. A run waiting only on a person — on an approval, its own or a sub-agent's — is `waiting`, not `running`: nothing happens until the decision, so the process may be suspended and the decision wakes it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    state: str
    """`idle`, `waiting` or `running`."""
    suspendable: bool
    """Nothing is running and nothing is busy."""
    waiting_approvals: int
    """How many approvals wait on the person, in all."""
    sessions: list[SessionActivity]
    """Each session's share of the activity."""
    busy: list[BusyLease]
    """What holds igni busy outside a run's turn: calls out, scheduled tasks, processes, extensions that said they are working (`self.busy`)."""
    wake_at: str | None
    """When something is next due while nothing runs (ISO 8601, UTC): when a suspended igni should be woken."""


class BusyLease(BaseModel):
    """One thing igni is busy with. A lease with `expires_at` stops counting then, whether or not it was let go."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    id: str
    """The lease's id: one extension's `reason` holds one lease."""
    kind: str
    """`post_run`, `model_call`, `http_call`, `mcp_call`, `extension_call`, `scheduled_task`, `process`, `monitor`, `extension` or `background`."""
    holder: str
    """Who holds it: an extension id, a server, a task."""
    reason: str
    """What the extension is busy with, in its own words."""
    since: str
    """ISO 8601."""
    expires_at: str | None
    """ISO 8601; `None` until let go."""


class ApprovalDetails(BaseModel):
    """The reason for an approval, arriving after it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the request was made in."""
    requirement_id: str
    """The request the reason belongs to."""
    details: str
    """Why the agent is asking, in a sentence."""


class ApprovalAnswer(BaseModel):
    """One answer to one approval."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    requirement_id: str
    """The request the answer is for."""
    action: str
    """`confirm` or `reject`."""
    choice: str = ""
    """`once`, `always` or `similar`; empty with `reject`."""
    edited_args: dict[str, JsonValue] | None = None
    """With `confirm` and `once`, for an `editable` request: the arguments to run it with."""


class ToolCall(BaseModel):
    """The agent started calling a tool."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the call was made in."""
    run_id: str
    """The run that made it."""
    parent_run_id: str
    """The run that delegated this one; empty for the main agent's own runs."""
    tool_name: str
    """The tool's name."""
    friendly_name: str
    """The tool's name as the person sees it."""
    args_summary: str
    """The arguments, in one line."""


class ToolResult(BaseModel):
    """A tool call finished."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the call was made in."""
    run_id: str
    """The run that made it."""
    parent_run_id: str
    """The run that delegated this one; empty for the main agent's own runs."""
    summary: str
    """What the call did, in one line."""
    is_error: bool
    """Whether the call failed."""
    is_rejected: bool
    """Whether the person refused it."""


class ToolFailure(BaseModel):
    """A tool call failed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the call was made in."""
    run_id: str
    """The run that made it."""
    parent_run_id: str
    """The run that delegated this one; empty for the main agent's own runs."""
    error: str
    """Why it failed."""


class ModelUsage(BaseModel):
    """One model call's tokens."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the model call was made in."""
    run_id: str
    """The run the call belongs to."""
    parent_run_id: str
    """The run that delegated this one; empty for the main agent's own runs."""
    input_tokens: int
    """Tokens the model read."""
    output_tokens: int
    """Tokens the model wrote."""


class Typing(BaseModel):
    """Someone's draft in a session, live."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the draft is in."""
    text: str
    """The whole draft so far; empty when it was sent or cleared."""
    window: str | None = None
    """The window the draft is written in; `None` when it is not known."""


class Status(BaseModel):
    """A session's status line."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the status line belongs to."""
    model: str
    """The model in use."""
    model_configured: bool
    """False when runs would reach no model."""
    permission_mode: str
    """What the agent may do without asking."""
    input_tokens: int
    """Tokens read into the session."""
    output_tokens: int
    """Tokens written out of it."""
    context_tokens: int
    """Tokens the context holds now."""
    max_context: int
    """Tokens the context may hold."""


class Notice(BaseModel):
    """An info or error line in a session."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the line was written in."""
    text: str
    """The line itself."""


class ContextUsage(BaseModel):
    """How full the context is, and with what."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    tokens: int
    """Tokens the context holds now."""
    max: int
    """Tokens the context may hold."""
    breakdown: JsonValue
    """What fills the context, as the backend counts it."""


class Sentiment(BaseModel):
    """Laya read the person's message as pleased or displeased with igni."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the judged message is in."""
    sentiment: str
    """`positive` or `negative`."""
    confidence: float
    """How sure Laya is, from 0 to 1."""
    message_run_id: str | None = None
    """The run the judged message started."""
    reply_run_id: str | None = None
    """The run whose reply the message reacts to."""
    aspects: SentimentAspects
    """Every question Laya answered about the message."""


class LabelProbability(BaseModel):
    """One label of a question Laya answered, and its probability."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    label: str
    """The option, level, or `yes` / `no`."""
    probability: float
    """From 0 to 1."""


class SentimentAspect(BaseModel):
    """The label Laya chose, and every label's probability."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    answer: str
    """The label Laya chose."""
    probabilities: list[LabelProbability]
    """In the question's order."""


class SentimentAspects(BaseModel):
    """What Laya read in the message besides the verdict."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    feeling: SentimentAspect
    """`positive`, `negative` or `neutral`."""
    gesture: SentimentAspect
    """`gratitude`, `compliment`, `insult` or `neither`."""
    negative_reason: SentimentAspect
    """What displeased the person."""
    positive_reason: SentimentAspect
    """What pleased the person."""
    repeat: SentimentAspect
    """Whether the same problem happened again."""
    redo_requested: SentimentAspect
    """Whether the person asks to redo or undo."""
    task_done: SentimentAspect
    """Whether the person says the task is done."""
    intensity: SentimentAspect
    """`none`, `mild`, `strong` or `angry`."""


class FileEdited(BaseModel):
    """The agent wrote a file."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the file was written in."""
    path: str
    """Relative to the project; only within the workspace grant."""


class AgentEvent(BaseModel):
    """Progress of a sub-agent or a team, as the transcript shows it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the event is in."""
    kind: str
    """What happened, in the host's word for it."""
    payload: JsonValue
    """What it carried."""


class Retry(BaseModel):
    """A network call being retried, and whether it recovered."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the call was made in."""
    kind: str
    """`attempt` or `succeeded`."""
    payload: JsonValue
    """What the call was, and how it went."""


class View(BaseModel):
    """A json-render block in the transcript."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    view_id: str
    """The view's id: what `replace` names."""
    session_id: str
    """The session the view is in."""
    title: str
    """The title above it."""
    spec: JsonValue
    """A json-render spec: `{root, elements}`."""
    source: str
    """`visualizer`, or the extension that appended it."""


class ViewAction(BaseModel):
    """The person used a control inside a view."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the view is in."""
    action: str
    """The control's name."""
    params: JsonValue
    """What the control carried."""


class Plan(BaseModel):
    """The plan the agent proposed in plan mode."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    latest: str
    """The plan as it stands now."""
    history: list[str]
    """The plans before it, oldest first."""
    tasks: list[TodoItem]
    """The todo list the plan carries."""
    state: str
    """`pending`, or empty when there is none."""


class PlanChange(BaseModel):
    """A plan was submitted or decided."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the plan belongs to."""
    kind: str
    """`submitted` or `decided`."""
    payload: JsonValue
    """What the plan change carried."""


class TaskEvent(BaseModel):
    """A sub-agent task created or updated."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the task belongs to."""
    task_id: str
    """The task's id."""
    title: str
    """What the task is, in a few words."""
    assignee: str
    """The name of the member doing it; empty when unassigned."""
    status: str
    """The task's status: `pending`, `running`, `completed`, `failed` or `cancelled`. Other values may appear; treat them as unknown."""


class TaskIteration(BaseModel):
    """A task loop's iteration count."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the loop is in."""
    iteration: int
    """The number of the round now under way."""
    max_iterations: int
    """The most rounds the run will take."""


class TaskSnapshot(BaseModel):
    """Every task, as it now stands."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the tasks belong to."""
    tasks: list[JsonValue]
    """Every task, as the host holds it."""


class Todos(BaseModel):
    """The agent's todo list."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    session_id: str
    """The session the list belongs to."""
    todos: list[TodoItem]
    """The todo list, as it stands."""


class LoopStatus(BaseModel):
    """`/loop`, as it stands."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    active: bool
    """Whether the loop is running."""
    paused: bool
    """Whether it waits for the person."""
    prompt: str
    """The prompt it repeats."""
    iteration_index: int
    """How many iterations it has taken."""
    iterations_remaining: int
    """How many it may still take."""
    cap_explicit: bool
    """Whether the cap was asked for."""
    announced_total: int | None
    """How many iterations were announced, when it is known."""


class CommandOutcome(BaseModel):
    """What a slash command answered."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """What the command answered: `info`, `error`, or a kind of its own."""
    content: str
    """The answer, as text."""
    display_content: str
    """The answer, as it is shown."""


class CollectionChange(BaseModel):
    """Something in a collection changed; read it again."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    what: str
    """What happened: `connected`, `installed`, `event`, …"""
    name: str | None = None
    """Which item, when there is one."""
    payload: JsonValue = None
    """The host's report of it."""


class WorkflowRun(BaseModel):
    """A workflow started."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    workflow_run_id: str
    """The run's id."""
    name: str
    """The workflow's name."""


class SchedulerEvent(BaseModel):
    """A scheduled task started, finished or changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """What happened: `started`, `completed` or `failed`."""
    task_id: str
    """The scheduled task's id."""
    description: str
    """What the task does, as it was scheduled."""
    result: str
    """The task's output when it finished, or the error when it failed; empty when it started."""


class ProcessEvent(BaseModel):
    """A background shell started, printed, or exited."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """`started`, `line`, `exited` or `done`."""
    payload: JsonValue
    """What happened, as the host reports it."""


class FileBytes(BaseModel):
    """A file's bytes, for showing an image or a PDF."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    path: str
    """The file, as it was resolved."""
    data: str
    """Its bytes, base64-encoded; empty when `error` is set."""
    size: int
    """Its size in bytes."""
    media_type: str
    """What kind of file it is, e.g. `image/png`."""
    error: str
    """Why it could not be read; empty when it was."""


class Head(BaseModel):
    """The project's git HEAD."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    commit_sha: str
    """The commit HEAD points at."""
    branch: str
    """The branch checked out; empty when HEAD is detached."""


class FilesChanged(BaseModel):
    """Files git sees as changed, within the extension's workspace grant."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    paths: list[str]
    """The paths, relative to the project."""
    truncated: bool
    """The list was capped: rescan rather than trust it."""


class ModelChange(BaseModel):
    """The model in use changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    current: str
    """The model in use now."""


class CompletionDelta(BaseModel):
    """The next piece of a `models.complete` answer, as the model writes it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    request_id: str
    """The `request_id` the call was made with."""
    text: str
    """What the model wrote since the last piece."""


class ExtensionInfo(BaseModel):
    """An installed extension."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    id: str
    """Its manifest id."""
    name: str
    """Its name, as the person sees it."""
    version: str
    """Its version."""
    state: str
    """`PREPARING`, `READY`, `FAILED` or `DISABLED`."""
    reason: str
    """Why it is not READY, and what to do."""
    web_url: str | None = None
    """Its home on the web — its service's URL, which is the service's `client_uri` — when one is known."""
    switched_off: list[Withheld]
    """What it does not get: a collision with an extension higher in the super admin's priority order (the reason begins `lower priority than <extension>`), or an override whose text lacks the sections its manifest declares."""
    dropped: list[Withheld]
    """Its prompt edits that land nowhere: another extension overrides that prompt, and its override has no section the edit names."""
    faulty: str
    """Why it is faulty — its calls timed out or crashed three times in a row, so igni restarted it and does not wait on its hooks — or empty while it answers. The first answer after the restart clears it."""


class Withheld(BaseModel):
    """One thing an extension declared and does not get, and why."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    claim: str
    """`prompt:main`, `prompt:main#workflow`, `prompt:agent:explorer+notes`, `command:/review`, `anchor:NAME`."""
    reason: str
    """Why it does not get it."""


class ExtensionStateChange(BaseModel):
    """An extension's health moved."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    extension_id: str
    """The extension whose health moved."""
    state: str
    """Its state now."""
    reason: str
    """Why it is not READY, and what to do."""


class PermissionModeChange(BaseModel):
    """The session's permission mode changed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    mode: str
    """The mode now in force."""
    previous: str | None = None
    """The mode before this one; `None` when the push named none."""


class Account(BaseModel):
    """Who is signed in to igni, without any credential."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    signed_in: bool
    """Whether anyone is signed in."""
    email: str
    """Their email address; empty when nobody is signed in."""
    name: str
    """Their name; empty when nobody is signed in."""
    org: str
    """The organisation they belong to; empty when nobody is signed in."""


class NotificationEntry(BaseModel):
    """One notification, from igni server or from an extension on this machine."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    id: str
    """The notification's id."""
    origin: str
    """`server` or `local`."""
    source: str
    """The extension it belongs to."""
    kind: str
    """The extension's word for what happened."""
    title: str
    """Its first line."""
    body: str
    """Its second line; empty when it has none."""
    actor: str
    """Who caused it; empty when nobody did."""
    target: NotificationTarget | None = None
    """Where opening it goes; `None` when it goes nowhere."""
    created_at: str | None = None
    """ISO 8601."""
    read: bool
    """Whether the person has read it."""


class NotificationCounts(BaseModel):
    """Unread notifications, in all and per extension."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    unread: int
    """Unread notifications in all."""
    by_source: dict[str, int]
    """Unread notifications per extension id; an extension with none is left out."""


class SettingsChange(BaseModel):
    """An extension's settings, as now configured."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    values: dict[str, JsonValue]
    """Every setting and its value."""


class DecisionQuestion(BaseModel):
    """One typed question about a context. It quotes the context's fields by name in backticks, as in: Is `diff` only a refactor?"""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    id: str
    """Its name in the answers: a lowercase name."""
    kind: str
    """`choice` (one of `options`), `score` (one of `levels`, lowest first) or `noul` (yes or no — Laya's name for it)."""
    question: str
    """The question, up to 500 characters."""
    options: dict[str, str] | None = None
    """`choice` only: 2–20 labels, each to what it means (empty when the label says it)."""
    levels: list[str] | None = None
    """`score` only: 2–10 level labels, lowest first."""


class DecisionAnswer(BaseModel):
    """One question's answer, with the probabilities it came from."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """The question's kind: `choice`, `score` or `noul`."""
    answer: str
    """The option chosen, the level reached, or `yes` / `no`."""
    confidence: float
    """The probability of that answer."""
    probabilities: dict[str, float]
    """Every option's, level's, or `yes` and `no`'s probability."""
    score: float | None = None
    """`score` only: the expected level, 0 the lowest."""


class Decision(BaseModel):
    """Every question's answer about one context."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    answers: dict[str, DecisionAnswer]
    """By question id."""
    model: str
    """The Laya checkpoint that answered: `english` or `multilingual`."""


class ModelRegistry(BaseModel):
    """Every model igni knows: the default, the ceiling, and the rows."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    default: str
    """The model used unless another is chosen."""
    max_context_window: int
    """The largest context window any model has."""
    registry: dict[str, ModelEntry]
    """The rows, by model id."""


class ModelEntry(BaseModel):
    """One model in the registry — and never its credential: only whether it has a key."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    model_id: str
    """The model's id."""
    provider: str
    """Who serves it."""
    url: str | None
    """The endpoint, when the provider names one."""
    has_api_key: bool
    """Whether the entry says where its key comes from. Never the key, never the environment variable, never the command."""
    temperature: float | None
    """Its temperature, when the entry sets one."""
    max_tokens: int | None
    """The most tokens it may write, when the entry sets one."""
    timeout: int
    """Seconds before a request to it is given up on."""
    vision: bool
    """Whether it reads images."""
    context_window: int | None
    """The tokens of context it holds, when the entry sets one."""
    thinking: dict[str, JsonValue] | None
    """How it is asked to think."""
    effort: str | None
    """How hard it is asked to think, when the entry sets one."""
    prompt_caching: bool
    """Whether it caches its prompt."""
    source: str
    """Where the entry came from: `cloud` or the local configuration."""


class McpServer(BaseModel):
    """One MCP server: its name, and whether it is connected."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The server's name."""
    connected: bool
    """Whether it is connected now."""


class McpServerDetails(BaseModel):
    """One MCP server and what it carries."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The server's name, as configured."""
    connected: bool
    """Whether igni is connected to it now."""
    transport: str
    """How igni talks to it, e.g. `stdio` or `sse`; `unknown` if it has no config."""
    tool_names: list[str]
    """The tools it offers."""
    tool_descriptions: dict[str, str]
    """What each tool says it does."""
    tools_disabled: list[str]
    """The tools withheld from the agent."""
    resources: list[McpResource]
    """The resources it offers."""
    prompts: list[McpPrompt]
    """The prompts it offers."""
    error: str
    """Why it is not working, when it is not."""
    policy_blocked: bool
    """Whether the group's policy forbade it."""


class McpResource(BaseModel):
    """One resource an MCP server offers."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    uri: str
    """The resource's URI."""
    name: str
    """Its name."""
    description: str
    """What it is."""
    mime_type: str
    """Its media type."""


class McpPrompt(BaseModel):
    """One prompt an MCP server offers."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The prompt's name."""
    description: str
    """What it does."""
    arguments: list[str]
    """The arguments it takes."""


class McpInit(BaseModel):
    """What starting the MCP servers did."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    connected: list[str]
    """The servers that are now connected."""
    failed: dict[str, str]
    """The servers that did not, and why."""
    rebuilt: bool
    """Whether the clients were rebuilt."""
    skipped_reason: str | None
    """Why nothing was started, when nothing was: `already_initialized`, `no_configured_servers` or `no_clients_connected`."""


class McpToolToggle(BaseModel):
    """One tool of one server, offered or withheld."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    server: str
    """The server the tool belongs to."""
    tool: str
    """The tool's name."""
    enabled: bool
    """Whether it is offered to the agent."""


class McpSessionHeaders(BaseModel):
    """The headers one session adds to a server's own: their names, never their values."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The server's name."""
    header_names: list[str]
    """The headers this session adds, by name."""
    connected: bool
    """Whether the server is connected now."""
    error: str
    """Why it did not reconnect with them; empty when it did."""


class PluginInfo(BaseModel):
    """One installed plugin."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """Plugin name from its manifest."""
    version: str
    """Version from the plugin's manifest. Empty when not given."""
    description: str
    """What the plugin does. Empty when not given."""
    source_root: str
    """Where it was installed from."""
    path: str
    """Where it lives on this machine."""
    enabled: bool
    """True when the plugin is active in this session."""
    has_skills: bool
    """True when the plugin bundles skills."""
    has_agents: bool
    """True when the plugin bundles agents."""
    has_hooks: bool
    """True when the plugin bundles hooks."""
    has_mcp: bool
    """True when the plugin bundles MCP server configurations."""
    has_tools: bool
    """True when the plugin bundles tools."""
    has_lsp: bool
    """True when the plugin bundles language-server configurations."""
    has_monitors: bool
    """True when the plugin bundles monitors."""
    managed: bool
    """Whether igni keeps it up to date itself."""
    pin: str
    """The version it is pinned to, when it is."""


class Marketplace(BaseModel):
    """One marketplace of plugins."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The marketplace's name."""
    url: str
    """Where it is fetched from."""
    last_fetched: str
    """When it was last read."""
    plugins: list[MarketplacePlugin]
    """The plugins it offers."""


class MarketplacePlugin(BaseModel):
    """One plugin a marketplace offers."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """Plugin name; install it as `@<marketplace>/<name>`."""
    source: str
    """Where the plugin is fetched from: a git URL, followed by `[<subdirectory>]` when the plugin lives in a subdirectory of that repository."""
    description: str
    """What the plugin does. Empty when not given."""
    version: str
    """Version listed in the catalog. Empty when not given."""
    branch: str
    """Git branch to install from. Empty for the repository's default branch."""


class PluginContents(BaseModel):
    """What a plugin carries."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The plugin's name."""
    root_path: str
    """Where it lives on this machine."""
    skills: list[PluginSkill]
    """Skills the plugin provides."""
    agents: list[PluginAgent]
    """Agents the plugin provides."""
    hooks: list[PluginHook]
    """Hooks the plugin registers, per event."""
    mcp_servers: list[PluginMcpServer]
    """MCP servers the plugin provides."""
    tools: list[PluginTool]
    """Custom tools the plugin provides."""
    readme: str
    """The plugin's README (Markdown); empty if it has none."""
    error: str
    """Why it could not be read, when it could not."""
    preview_source: PluginPreviewSource | None
    """Where it would come from."""


class PluginSkill(BaseModel):
    """One skill a plugin carries."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The skill's name."""
    description: str
    """What the skill does; may be empty."""


class PluginAgent(BaseModel):
    """One agent a plugin carries."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The agent's name."""
    description: str
    """What the agent does; may be empty."""


class PluginHook(BaseModel):
    """One hook a plugin carries: the event, and how many it registers."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    event: str
    """The hook event, e.g. `PreToolUse` or `Stop`."""
    count: int
    """Number of hook handlers the plugin registers for the event."""


class PluginMcpServer(BaseModel):
    """One MCP server a plugin carries."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The server's name."""
    transport: str
    """How igni talks to the server, e.g. `stdio` or `sse`."""
    command: str
    """The command that starts it, for a `stdio` server."""


class PluginTool(BaseModel):
    """One tool a plugin carries."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The tool's name."""


class PluginPreviewSource(BaseModel):
    """Where a plugin would come from."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    url: str
    """The plugin's git repository URL."""
    subdir: str
    """Folder inside the repository that holds the plugin; empty for the root."""


class HookEntry(BaseModel):
    """One hook igni has."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    event: str
    """The event the hook runs on."""
    type: str
    """How it runs: `command`, `url` or another."""
    command: str
    """The command it runs; empty for a hook that runs none."""
    url: str
    """The URL it calls; empty for a hook that calls none."""
    matcher: str
    """What it matches, when it matches something."""
    timeout_ms: int
    """How long it may take, in milliseconds."""
    background: bool
    """Whether it runs without holding the turn up."""
    header_names: list[str]
    """The names of the headers an `http` hook sends. Never their values, which may be credentials."""


class PolicyPack(BaseModel):
    """The group's policy pack."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    group_id: str | None
    """The group's id; `None` when no group is signed in."""
    group_name: str | None
    """The group's name; `None` when no group is signed in."""
    fetched_at: str | None
    """When the pack was last read; `None` when it never was."""
    entry_count: int
    """How many rules it holds."""
    default_model: str | None
    """The model it points every group at."""


class PlanDecision(BaseModel):
    """What was decided about a plan."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    run_id: str
    """The run the plan belonged to."""
    decision: str
    """`approved` or `dismissed`."""
    mode_status: str
    """What the plan mode says now."""
    ok: bool
    """Whether the decision went through."""
    error: str | None
    """Why it went wrong, when it did."""


class TodoItem(BaseModel):
    """One item of the agent's todo list."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    content: str
    """What is to be done, as an imperative."""
    status: str
    """`pending`, `in_progress` or `completed`."""
    activeForm: str
    """What is shown while it is in progress — the gerund, e.g. `Running tests`."""


class LoopAdvance(BaseModel):
    """One iteration of a loop, taken."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    kind: str
    """`completed`, `safety_paused` or `step`."""
    completed: bool
    """True when `kind` is `completed`."""
    total_iterations: int
    """Number of iterations the loop ran. Set only when `kind` is `completed`."""
    safety_cap_paused: bool
    """True when `kind` is `safety_paused`."""
    prompt: str
    """Full text sent to the agent for this iteration, including igni's loop instructions. Set only when `kind` is `step`."""
    display_prompt: str
    """The user's own prompt text, for showing in the chat. Set only when `kind` is `step`."""
    iteration: int
    """1-based number of the iteration about to run (`step`), or the number reached when the loop paused (`safety_paused`)."""
    remaining: int
    """Iterations left after this one. Set only when `kind` is `step`."""
    cap_explicit: bool
    """Whether the cap was asked for."""
    auto_extended: bool
    """Whether the cap was extended by itself."""


class SlashCommand(BaseModel):
    """One slash command."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    source: str
    """`builtin`, `markdown`, `skill` or `extension`."""
    name: str
    """With its slash: `/ctx`."""
    description: str
    """What it does, in one line."""
    argument_hint: str
    """What it takes, as a hint."""
    owner: str | None = None
    """The extension that answers it, when an extension does."""


class SkillDefinition(BaseModel):
    """One skill, as the agent is given it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The skill's name, as typed after `/`."""
    description: str
    """What the skill does, in one line."""
    prompt: str
    """Its body: what the agent is told to do."""


class SkillDetails(BaseModel):
    """One skill, as the person sees it."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The skill's name, as typed after `/`."""
    description: str
    """What the skill does, in one line."""
    version: str
    """Its version; empty when it has none."""
    category: str
    """The group it is listed under."""
    argument_hint: str
    """What it takes, as a hint."""
    context: str
    """When the agent should reach for it."""
    agent: str
    """The agent it belongs to, when it has one."""
    user_invocable: bool
    """Whether the person may invoke it as `/name`."""
    body: str
    """Its body: what the agent is told to do."""
    source_dir: str
    """Where it lives on this machine."""


class AgentInfo(BaseModel):
    """One agent."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """Agent name; plugin agents are prefixed with the plugin name (`plugin:agent`)."""
    description: str
    """What the agent is for. Empty when not given."""
    tools: list[str]
    """The tools it may use."""
    model: str
    """Model the agent runs on. Empty to use the session's default model."""
    color: str
    """Display color declared for the agent. Empty when none."""
    can_orchestrate: bool
    """Whether it may run other agents."""
    mcp_servers: list[str]
    """The MCP servers it is given."""
    tags: list[str]
    """Free-form tags declared for the agent."""
    system_prompt: str
    """The agent's system prompt (the body of its definition file)."""
    source_path: str
    """Where it lives on this machine."""
    is_ephemeral: bool
    """Whether it was made for one task only."""
    unknown_tools: list[str]
    """The tools it names that do not exist."""


class PromoteResult(BaseModel):
    """What became of an agent made for one task."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    ok: bool
    """Whether the agent was kept."""
    name: str
    """The agent's name."""
    dest: str
    """Where it was kept, when it was."""
    reason: str
    """Why it was not, when it was not."""


class DiscardResult(BaseModel):
    """What became of an agent made for one task, dropped."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    ok: bool
    """Whether the agent was dropped."""
    name: str
    """The agent's name."""
    reason: str
    """Why it was not, when it was not."""


class Workflow(BaseModel):
    """One workflow."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    name: str
    """The workflow's name."""
    description: str
    """What it does."""
    whenToUse: str
    """When the agent should reach for it."""
    phases: list[WorkflowPhase]
    """The phases it runs through."""
    secrets: list[str] | None
    """The only named secrets its runs get by default; null for all the VM holds."""
    path: str
    """Where it lives on this machine."""


class WorkflowPhase(BaseModel):
    """One phase of a workflow."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    title: str
    """Short name of the phase."""
    detail: str
    """Longer explanation of what the phase does; may be empty."""


class ScheduledTask(BaseModel):
    """One scheduled task."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    id: str
    """Short identifier of the task (8 hex characters)."""
    description: str
    """What the agent is asked to do."""
    scheduled_at: str
    """ISO 8601 wall time in `time_zone`, when it is next due."""
    created_at: str
    """ISO 8601, when it was made."""
    status: str
    """`pending`, `running`, `completed`, `failed` or `cancelled`."""
    result: str
    """What it left behind, when it has run."""
    error: str
    """Why it failed, when it did."""
    recurrence: str
    """How it repeats, when it does."""
    series_id: str
    """The id every occurrence of a recurring task shares."""
    permission_mode: str
    """How its runs treat approvals: `default` (Ask), `bypassPermissions` (Auto), `dontAsk` (Strict)."""
    time_zone: str
    """The IANA zone `scheduled_at` is read in."""
    due_at: str
    """ISO 8601 in UTC, when it is next due."""
    workflow: str
    """The workflow it starts instead of a prompt; empty for a prompt."""
    workflow_args: dict[str, JsonValue]
    """The input the workflow is started with."""
    retries: int
    """How many times a failed run is tried again; at most 5."""
    attempt: int
    """0 for the task's own run; 1 and on for its retries."""
    retry_of: str
    """The run this occurrence tries again; empty if none."""
    secrets: list[str] | None
    """The only named secrets its runs' shell commands get; null for all the VM holds."""


class ProcessRow(BaseModel):
    """One background shell."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    pid: int
    """Operating-system process id."""
    cmd: str
    """The command line that started the process."""
    elapsed_seconds: float
    """How long the process has run (or ran), in seconds."""
    is_running: bool
    """True while the process is still running."""
    exit_code: int | None
    """How it ended, when it has."""


class ProcessTail(BaseModel):
    """A background shell's last lines."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    pid: int
    """The process's id."""
    output: str
    """Its last lines."""
    is_running: bool
    """True while the process is still running."""
    exit_code: int | None
    """How it ended, when it has."""


class ProcessStop(BaseModel):
    """What stopping a background shell did."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    pid: int
    """The process's id."""
    killed: bool
    """Whether the process was killed."""
    message: str
    """What stopping it did."""


class ShellResult(BaseModel):
    """What a command in the project printed."""

    model_config = ConfigDict(extra="allow", use_attribute_docstrings=True)

    output: str
    """What the command printed."""
    exit_code: int
    """How it ended."""
    pid: int | None
    """The process's id, once it started; `null` when it could not."""
    backgrounded: bool
    """`true` when the command is still running, in the background."""


class HostAppState(HostObject):
    """Key–value state of the extension's own, kept by the host across restarts. An extension sees only its own keys.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "app.state"
    """Where this object is in the host model: `host.app.state`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.values: Property[dict[str, str]] = Property(self, "values", dict[str, str], writable=False)
        """Every key and value."""
        self.changed: Signal[StateChange] = Signal("app.state.changed", StateChange)
        """A key was set or deleted."""

    async def get(self, key: str) -> str | None:
        """One value, or `None`.

        Args:
            key: The key to read.
        """
        return cast(str | None, await self._call("get", {"key": key}, str | None))

    async def set(self, key: str, value: str) -> None:
        """Store one value.

        Args:
            key: The key to store under.
            value: The value to store.
        """
        await self._call("set", {"key": key, "value": value}, NO_RESULT)

    async def delete(self, key: str) -> None:
        """Remove one key.

        Args:
            key: The key to remove.
        """
        await self._call("delete", {"key": key}, NO_RESULT)

class HostChatApprovals(HostObject):
    """The agent asking to act, and the answers. Through `host.sessions.chat(id)` `waiting` reads that session; an approval is answered only in the session on screen.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "chat.approvals"
    """Where this object is in the host model: `host.chat.approvals`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.waiting: Property[list[Approval]] = Property(self, "waiting", list[Approval], writable=False)
        """Requests not yet answered."""
        self.requested: Signal[Approval] = Signal("chat.approvals.requested", Approval)
        """The agent asked."""
        self.resolved: Signal[ApprovalResolved] = Signal("chat.approvals.resolved", ApprovalResolved)
        """Somebody answered."""
        self.details: Signal[ApprovalDetails] = Signal("chat.approvals.details", ApprovalDetails)
        """The reason arrived."""
        self.changed: Signal[ApprovalChange] = Signal("chat.approvals.changed", ApprovalChange)
        """An approval appeared or went away, whoever answered and whenever — including after a restart. For an app following approvals through the API."""

    async def answer(self, requirement_id: str, action: str, choice: str | None = None, edited_args: dict[str, JsonValue] | None = None) -> None:
        """Answer one request, as the person's dialog does.

        Args:
            requirement_id: The request to answer.
            action: `confirm` or `reject`.
            choice: `once`, `always` or `similar`.
            edited_args: With `confirm` and `once`, for an `editable` request: the arguments to run the call with instead. Checked against the tool and the rules; a refused edit answers nothing.
        """
        await self._call("answer", {"requirement_id": requirement_id, "action": action, "choice": choice, "edited_args": edited_args}, NO_RESULT)

    async def answer_all(self, answers: list[ApprovalAnswer]) -> None:
        """Answer every request of a pause at once.

        Args:
            answers: The answers, one per request, each naming its request.
        """
        await self._call("answer_all", {"answers": answers}, NO_RESULT)

class HostChatViews(HostObject):
    """json-render blocks in the transcript — the visualizer's and extensions'. Through `host.sessions.chat(id)` `list` reads that session; `dispatch` acts only in the session on screen.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "chat.views"
    """Where this object is in the host model: `host.chat.views`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[View]] = Property(self, "list", list[View], writable=False)
        """The views in the current session."""
        self.shown: Signal[View] = Signal("chat.views.shown", View)
        """A view appeared or was replaced."""
        self.action: Signal[ViewAction] = Signal("chat.views.action", ViewAction)
        """The person used a control in a view."""

    async def dispatch(self, view_id: str, action: str, params: dict[str, JsonValue] | None = None) -> JsonValue:
        """Act on a view as if the person had.

        Args:
            view_id: The view to act on.
            action: The control's name.
            params: What the control carried.
        """
        return cast(JsonValue, await self._call("dispatch", {"view_id": view_id, "action": action, "params": params}, JsonValue))

class HostApp(HostObject):
    """igni itself: how it presents things, which version, whether it is connected.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "app"
    """Where this object is in the host model: `host.app`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.state = HostAppState(link, window, session)
        """`host.app.state`. Key–value state of the extension's own, kept by the host across restarts. An extension sees only its own keys."""
        self.display: Property[Display] = Property(self, "display", Display, writable=False)
        """Theme, verbosity, output style."""
        self.version: Property[str] = Property(self, "version", str, writable=False)
        """The igni version running."""
        self.update_available: Property[UpdateInfo | None] = Property(self, "update_available", UpdateInfo | None, writable=False)
        """A newer igni, as last checked; `None` when there is none or it was not checked yet."""
        self.connection: Property[Connection] = Property(self, "connection", Connection, writable=False)
        """Model and server reachability."""
        self.activity: Property[Activity] = Property(self, "activity", Activity, writable=False)
        """Running, waiting on a person, or idle — what decides whether igni's process may be suspended."""
        self.display_changed: Signal[Display] = Signal("app.display_changed", Display)
        """Verbosity or output style changed."""
        self.connection_changed: Signal[Connection] = Signal("app.connection_changed", Connection)
        """The connection changed."""
        self.update_changed: Signal[UpdateInfo | None] = Signal("app.update_changed", UpdateInfo | None)
        """An update check answered."""
        self.activity_changed: Signal[Activity] = Signal("app.activity_changed", Activity)
        """igni started or stopped doing something."""

    async def set_verbose(self, on: bool) -> Display:
        """Show or hide routing detail.

        Args:
            on: True to show routing detail, false to hide it.
        """
        return cast(Display, await self._call("set_verbose", {"on": on}, Display))

    async def set_output_style(self, name: str) -> Display:
        """Switch the output style, as `/output-style <name>` does.

        Args:
            name: The style's name, as `app.display.output_styles` lists them.
        """
        return cast(Display, await self._call("set_output_style", {"name": name}, Display))

    async def check_for_update(self) -> UpdateInfo | None:
        """Ask whether a newer igni exists: `None` when none does. A check that could not reach an answer (offline, an HTTP error, an unreadable reply) is refused (`refused`) rather than answered `None`.
        """
        return cast(UpdateInfo | None, await self._call("check_for_update", {}, UpdateInfo | None))

    async def open_external(self, url: str) -> None:
        """Open an https link in the person's browser, the way igni opens every link outside it. The window asked about opens it: a page's own, else the active one. Anything but an absolute `https://` URL with a host and no credentials in it is refused (`invalid`).

        Args:
            url: The link: `https://` only.
        """
        await self._call("open_external", {"url": url}, NO_RESULT)

class HostWindows(HostObject):
    """Every open igni window. Address one window's UI with `host.windows.ui(id)`.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "windows"
    """Where this object is in the host model: `host.windows`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[WindowInfo]] = Property(self, "list", list[WindowInfo], writable=False)
        """Every window connected now."""
        self.focused: Property[str | None] = Property(self, "focused", str | None, writable=False)
        """The window the person is using — the one with focus; `None` when igni is in the background."""
        self.opened: Signal[WindowInfo] = Signal("windows.opened", WindowInfo)
        """A window connected."""
        self.closed: Signal[WindowInfo] = Signal("windows.closed", WindowInfo)
        """A window went away."""
        self.focus_changed: Signal[WindowInfo] = Signal("windows.focus_changed", WindowInfo)
        """A window took focus or lost it; `focused` says which."""

    def ui(self, window_id: str) -> HostUi:
        """`host.ui` of one window, by its id.

        Args:
            window_id: The window to reach, by its id.
        """
        return HostUi(self._link, window_id)

class HostUi(HostObject):
    """What a window shows — the model its views bind to. `host.ui` is the active window, the one the person last used; `host.windows.ui(id)` any window. igni's own views write here too, by the same path, so every change below is a signal whoever made it.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "ui"
    """Where this object is in the host model: `host.ui`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.route: Property[list[Page]] = Property(self, "route", list[Page], writable=True)
        """The page stack; empty when the chat is showing. Writable: setting it navigates."""
        self.panel: Property[Panel | None] = Property(self, "panel", Panel | None, writable=True)
        """The panel open over the chat. Writable: setting it opens one, `None` closes it."""
        self.sidebar: Property[Sidebar] = Property(self, "sidebar", Sidebar, writable=True)
        """The sidebar. Writable."""
        self.preview: Property[Preview | None] = Property(self, "preview", Preview | None, writable=True)
        """The file previewed. Writable: `None` closes it."""
        self.selection: Property[SelectionState] = Property(self, "selection", SelectionState, writable=True)
        """What is selected. Writable."""
        self.composer: Property[Composer] = Property(self, "composer", Composer, writable=True)
        """The composer: draft, the files it refers to, its mode. Writable."""
        self.toasts: Property[list[Toast]] = Property(self, "toasts", list[Toast], writable=False)
        """Toasts on screen, oldest first."""
        self.dialog: Property[Dialog | None] = Property(self, "dialog", Dialog | None, writable=False)
        """The open dialog."""
        self.scroll: Property[Scroll] = Property(self, "scroll", Scroll, writable=False)
        """Where the transcript is."""
        self.workspace: Property[Workspace] = Property(self, "workspace", Workspace, writable=True)
        """The dock's files and terminal tab for the session shown. Writable."""
        self.navigated: Signal[Route] = Signal("ui.navigated", Route)
        """The page stack changed."""
        self.panel_changed: Signal[PanelChange] = Signal("ui.panel_changed", PanelChange)
        """A panel opened or closed."""
        self.sidebar_changed: Signal[SidebarChange] = Signal("ui.sidebar_changed", SidebarChange)
        """The sidebar changed."""
        self.preview_changed: Signal[PreviewChange] = Signal("ui.preview_changed", PreviewChange)
        """The preview opened, changed or closed."""
        self.selection_changed: Signal[SelectionChange] = Signal("ui.selection_changed", SelectionChange)
        """The selection changed."""
        self.composer_changed: Signal[ComposerChange] = Signal("ui.composer_changed", ComposerChange)
        """The draft changed."""
        self.toast_shown: Signal[ToastChange] = Signal("ui.toast_shown", ToastChange)
        """A toast appeared."""
        self.toast_dismissed: Signal[ToastChange] = Signal("ui.toast_dismissed", ToastChange)
        """A toast went away."""
        self.dialog_opened: Signal[DialogChange] = Signal("ui.dialog_opened", DialogChange)
        """A dialog opened."""
        self.dialog_closed: Signal[DialogChange] = Signal("ui.dialog_closed", DialogChange)
        """A dialog closed, with the answer."""
        self.scrolled: Signal[Scroll] = Signal("ui.scrolled", Scroll)
        """The transcript came to rest somewhere else, or started or stopped following the newest message."""
        self.workspace_changed: Signal[WorkspaceChange] = Signal("ui.workspace_changed", WorkspaceChange)
        """The workspace changed, or the window showed another session's."""

    async def navigate(self, page: str, params: dict[str, str] | None = None) -> list[Page]:
        """Open a page at the top of the stack, as a header link does.

        Args:
            page: A page kind: `plugins`, `extensions`, an extension's page.
            params: The page's parameters.
        """
        return cast(list[Page], await self._call("navigate", {"page": page, "params": params}, list[Page]))

    async def back(self) -> list[Page]:
        """Go back one level; at the root, back to the chat.
        """
        return cast(list[Page], await self._call("back", {}, list[Page]))

    async def open_panel(self, kind: str, params: dict[str, JsonValue] | None = None) -> Panel:
        """Open a panel over the chat, closing the one that was open.

        Args:
            kind: `notifications`, `search`, `login` or `dir-picker`.
            params: The panel's own parameters: what it shows, in the panel's own shape.
        """
        return cast(Panel, await self._call("open_panel", {"kind": kind, "params": params}, Panel))

    async def close_panel(self) -> None:
        """Close the panel.
        """
        await self._call("close_panel", {}, NO_RESULT)

    async def set_sidebar(self, open: bool, width: int | None = None, section: str | None = None) -> Sidebar:
        """Open or close the sidebar, and size it or bring a section into view.

        Args:
            open: True to open the sidebar, false to close it.
            width: In pixels, 180 to 600.
            section: `links` or `sessions`.
        """
        return cast(Sidebar, await self._call("set_sidebar", {"open": open, "width": width, "section": section}, Sidebar))

    async def open_preview(self, path: str) -> Preview:
        """Preview a file of the project. (`preview` is the property.)

        Args:
            path: The file to preview, relative to the project.
        """
        return cast(Preview, await self._call("open_preview", {"path": path}, Preview))

    async def close_preview(self) -> None:
        """Close the preview.
        """
        await self._call("close_preview", {}, NO_RESULT)

    async def select(self, selection: SelectionState) -> SelectionState:
        """Select a message, text or file. The parts left out are cleared.

        Args:
            selection: What to select: a message, a piece of text or a file.
        """
        return cast(SelectionState, await self._call("select", {"selection": selection}, SelectionState))

    async def set_composer(self, text: str, attachments: list[str] | None = None, mode: str | None = None) -> Composer:
        """Replace the draft.

        Args:
            text: The whole draft to write.
            attachments: Files to refer to: each becomes an `@path` the draft does not already have.
            mode: `chat`, `command` or `shell`; unchanged if left out.
        """
        return cast(Composer, await self._call("set_composer", {"text": text, "attachments": attachments, "mode": mode}, Composer))

    async def toast(self, text: str, kind: str | None = None, body: str | None = None, target: Page | None = None) -> Toast:
        """Show a transient message, labelled as this extension's.

        Args:
            text: The toast's first line.
            kind: `info` (default), `success`, `warning`, `error`.
            body: A second line.
            target: Where clicking it goes.
        """
        return cast(Toast, await self._call("toast", {"text": text, "kind": kind, "body": body, "target": target}, Toast))

    async def dismiss_toast(self, toast_id: str) -> None:
        """Take one of this extension's toasts away.

        Args:
            toast_id: The toast to take away, by its id.
        """
        await self._call("dismiss_toast", {"toast_id": toast_id}, NO_RESULT)

    async def show_dialog(self, spec: JsonValue) -> JsonValue:
        """Show a dialog and wait for the person's answer. `spec` is `{title, body, buttons: [{id, label, primary}], input: {label, placeholder, value}}` — `buttons` defaults to one OK, `input` is optional. Answers `{button, value}`, or `None` when the dialog was dismissed, or replaced by another. (`dialog` is the property.)

        Args:
            spec: What the dialog shows: `{title, body, buttons: [{id, label, primary}], input: {label, placeholder, value}}`.
        """
        return cast(JsonValue, await self._call("show_dialog", {"spec": spec}, JsonValue))

    async def scroll_to(self, message_id: str) -> Scroll:
        """Scroll the transcript to a message, by its run; `bottom` for the newest.

        Args:
            message_id: The message to scroll to, by its run; `bottom` for the newest.
        """
        return cast(Scroll, await self._call("scroll_to", {"message_id": message_id}, Scroll))

class HostSessions(HostObject):
    """The sessions of this project, and which one the active window shows. Reach any session's chat, without showing it, with `host.sessions.chat(id)`.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "sessions"
    """Where this object is in the host model: `host.sessions`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[SessionInfo]] = Property(self, "list", list[SessionInfo], writable=False)
        """Every session, newest first."""
        self.current: Property[str] = Property(self, "current", str, writable=True)
        """The session the active window shows. Writable: setting it switches, and is refused where the person's switch would be."""
        self.states: Property[list[SessionState]] = Property(self, "states", list[SessionState], writable=False)
        """The chats that are running, waiting on the person, or have a finished run the person has not seen. A chat not listed is idle and read."""
        self.current_changed: Signal[SessionChange] = Signal("session.switched", SessionChange)
        """A window moved to another session."""
        self.listed: Signal[SessionList] = Signal("sessions.listed", SessionList)
        """The session list was read."""
        self.cleared: Signal[SessionCleared] = Signal("sessions.cleared", SessionCleared)
        """`/clear` renewed a session."""
        self.named: Signal[SessionNamed] = Signal("sessions.named", SessionNamed)
        """A session got its name."""
        self.states_changed: Signal[SessionStates] = Signal("sessions.states_changed", SessionStates)
        """A chat started or finished a run, began or stopped waiting, or was seen."""

    async def open(self, session_id: str) -> SessionChange:
        """Show a session in the active window.

        Args:
            session_id: The session to show.
        """
        return cast(SessionChange, await self._call("open", {"session_id": session_id}, SessionChange))

    async def create(self, project_dir: str | None = None, title: str | None = None, focus: bool | None = None) -> SessionAttached:
        """Start a new session, in a folder or in this project. It moves no window unless `focus` is true: reach it with `host.sessions.chat(session_id)`. A `title` names it at once, kept as a service's chat title is, so no auto-name replaces it.

        Args:
            project_dir: The folder it works in; empty for this project.
            title: Its name in the session list.
            focus: Show it in the caller's window — a page's own, else the active one. False by default.
        """
        return cast(SessionAttached, await self._call("create", {"project_dir": project_dir, "title": title, "focus": focus}, SessionAttached))

    async def attach(self, session_id: str, project_dir: str | None = None) -> SessionAttached:
        """Make sure a session is live, without showing it.

        Args:
            session_id: The session to make live.
            project_dir: The folder it works in; empty for this project.
        """
        return cast(SessionAttached, await self._call("attach", {"session_id": session_id, "project_dir": project_dir}, SessionAttached))

    async def mark_seen(self, session_id: str) -> SessionStates:
        """Mark a chat seen, so its finished runs are no longer unread — for the person, in every window.

        Args:
            session_id: The session to mark seen.
        """
        return cast(SessionStates, await self._call("mark_seen", {"session_id": session_id}, SessionStates))

    def chat(self, session_id: str) -> HostChat:
        """`host.chat` of any session of this project, by its id, without showing it. The session on screen's id is `host.chat` itself.

        Args:
            session_id: The session to reach, by its id.
        """
        return HostChat(self._link, None, session_id)

class HostChat(HostObject):
    """The conversation in the current session. Signals carry the session they happened in, and arrive for every live session. `host.sessions.chat(id)` is the same object for any session of this project, without showing it: its properties read that session, and `post`, `queue`, `append` and `replace` write there (with `sessions.post` as well). A message posted there starts a run, or waits for the run already going there — never answering an approval. Its other methods act only on the session on screen.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "chat"
    """Where this object is in the host model: `host.chat`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.approvals = HostChatApprovals(link, window, session)
        """`host.chat.approvals`. The agent asking to act, and the answers. Through `host.sessions.chat(id)` `waiting` reads that session; an approval is answered only in the session on screen."""
        self.views = HostChatViews(link, window, session)
        """`host.chat.views`. json-render blocks in the transcript — the visualizer's and extensions'. Through `host.sessions.chat(id)` `list` reads that session; `dispatch` acts only in the session on screen."""
        self.session_id: Property[str] = Property(self, "session_id", str, writable=False)
        """The current session."""
        self.messages: Property[list[JsonValue]] = Property(self, "messages", list[JsonValue], writable=False)
        """The transcript, turn by turn."""
        self.pending: Property[list[JsonValue]] = Property(self, "pending", list[JsonValue], writable=False)
        """Messages waiting for a turn."""
        self.processing: Property[bool] = Property(self, "processing", bool, writable=False)
        """Whether a run is going."""
        self.status: Property[Status] = Property(self, "status", Status, writable=False)
        """The status line."""
        self.timeout: Property[int] = Property(self, "timeout", int, writable=False)
        """Seconds a run may take."""
        self.interrupted_runs: Property[list[JsonValue]] = Property(self, "interrupted_runs", list[JsonValue], writable=False)
        """Runs that stopped part-way."""
        self.context: Property[ContextUsage] = Property(self, "context", ContextUsage, writable=False)
        """Token counts and what fills them."""
        self.message_added: Signal[ChatMessage] = Signal("chat.message_added", ChatMessage)
        """A message was posted — by the person, an extension, or an extension's service (`from_service`)."""
        self.content_delta: Signal[ContentDelta] = Signal("chat.content_delta", ContentDelta)
        """The agent's answer, streaming."""
        self.reasoning_started: Signal[RunRef] = Signal("chat.reasoning_started", RunRef)
        """The agent started thinking."""
        self.run_started: Signal[RunStart] = Signal("chat.run_started", RunStart)
        """A run started."""
        self.run_completed: Signal[Run] = Signal("chat.run_completed", Run)
        """A run finished, with the files it changed."""
        self.run_error: Signal[RunFailure] = Signal("chat.run_error", RunFailure)
        """A run stopped with an error."""
        self.run_paused: Signal[RunPause] = Signal("chat.run_paused", RunPause)
        """A run is waiting for approvals."""
        self.streaming_done: Signal[RunRef] = Signal("chat.streaming_done", RunRef)
        """The answer finished streaming."""
        self.typing: Signal[Typing] = Signal("chat.typing", Typing)
        """Somebody's draft, live."""
        self.status_changed: Signal[Status] = Signal("chat.status_changed", Status)
        """The status line changed."""
        self.info: Signal[Notice] = Signal("chat.info", Notice)
        """An info line."""
        self.error: Signal[Notice] = Signal("chat.error", Notice)
        """An error line."""
        self.tool_started: Signal[ToolCall] = Signal("chat.tool_started", ToolCall)
        """The agent called a tool."""
        self.tool_completed: Signal[ToolResult] = Signal("chat.tool_completed", ToolResult)
        """A tool call finished."""
        self.tool_error: Signal[ToolFailure] = Signal("chat.tool_error", ToolFailure)
        """A tool call failed."""
        self.model_completed: Signal[ModelUsage] = Signal("chat.model_completed", ModelUsage)
        """A model call finished."""
        self.file_edited: Signal[FileEdited] = Signal("chat.file_edited", FileEdited)
        """The agent wrote a file."""
        self.agent_event: Signal[AgentEvent] = Signal("chat.agent_event", AgentEvent)
        """A sub-agent or team moved on."""
        self.retry: Signal[Retry] = Signal("chat.retry", Retry)
        """A network call is being retried."""
        self.history_changed: Signal[HistoryChange] = Signal("chat.history_changed", HistoryChange)
        """Turns were truncated or discarded."""
        self.sentiment: Signal[Sentiment] = Signal("chat.sentiment", Sentiment)
        """The person was pleased or displeased with igni."""

    async def post(self, text: str, attachments: dict[str, str] | None = None) -> None:
        """Post a message in the chat, labelled as this extension. The agent sees it and answers in the chat as usual. In a session that is not on screen it starts a run, or is queued for the run going there (working or waiting on an approval) — then without attachments. In the session on screen a run waiting on an approval ends with it, which refuses the approval, so there it needs `chat.approvals` too.

        Args:
            text: The message to post.
            attachments: Path → content.
        """
        await self._call("post", {"text": text, "attachments": attachments}, NO_RESULT)

    async def queue(self, text: str) -> None:
        """Post a message for the next turn, labelled as this extension.

        Args:
            text: The message to post on the next turn.
        """
        await self._call("queue", {"text": text}, NO_RESULT)

    async def append(self, view: JsonValue, title: str | None = None) -> str:
        """Show a json-render block in the transcript. Shown to the person, never sent to the model. Returns its id.

        Args:
            view: A json-render spec: `{root, elements}`.
            title: The title above the block.
        """
        return cast(str, await self._call("append", {"view": view, "title": title}, str))

    async def replace(self, view_id: str, view: JsonValue, title: str | None = None) -> None:
        """Replace a block this extension appended.

        Args:
            view_id: The block to replace, by the id `append` returned.
            view: The json-render spec to show instead: `{root, elements}`.
            title: The title above the block.
        """
        await self._call("replace", {"view_id": view_id, "view": view, "title": title}, NO_RESULT)

    async def search(self, query: str, limit: int | None = None) -> list[JsonValue]:
        """Search the transcript.

        Args:
            query: The text to look for.
            limit: At most this many; 50 by default.
        """
        return cast(list[JsonValue], await self._call("search", {"query": query, "limit": limit}, list[JsonValue]))

    async def search_all(self, query: str, limit: int | None = None) -> list[JsonValue]:
        """Search the transcripts of every session in the project.

        Args:
            query: The text to look for.
            limit: At most this many in total; 50 by default.
        """
        return cast(list[JsonValue], await self._call("search_all", {"query": query, "limit": limit}, list[JsonValue]))

    async def cancel(self) -> None:
        """Stop the run. A run waiting on an approval is ended only with `chat.approvals` too: ending it refuses the approval. Either way the chat then gets an `info` saying the run was cancelled and its `streaming_done`.
        """
        await self._call("cancel", {}, NO_RESULT)

    async def cancel_agent(self, run_id: str) -> None:
        """Stop one sub-agent's run.

        Args:
            run_id: The sub-agent's run to stop.
        """
        await self._call("cancel_agent", {"run_id": run_id}, NO_RESULT)

    async def truncate(self, run_id: str) -> JsonValue:
        """Remove a run and everything after it.

        Args:
            run_id: The run to remove, with everything after it.
        """
        return cast(JsonValue, await self._call("truncate", {"run_id": run_id}, JsonValue))

    async def compact(self) -> SessionCleared | None:
        """Compact the conversation if it needs it, as igni does after a run.
        """
        return cast(SessionCleared | None, await self._call("compact", {}, SessionCleared | None))

    async def extract_learnings(self, user_msg: str, assistant_msg: str) -> None:
        """Have the agent note what a turn taught it.

        Args:
            user_msg: What the person said.
            assistant_msg: What the agent answered.
        """
        await self._call("extract_learnings", {"user_msg": user_msg, "assistant_msg": assistant_msg}, NO_RESULT)

    async def discard_interrupted(self, message_id: str) -> JsonValue:
        """Forget an interrupted run.

        Args:
            message_id: The interrupted run's message.
        """
        return cast(JsonValue, await self._call("discard_interrupted", {"message_id": message_id}, JsonValue))

    async def discard_pending(self, message_id: str) -> JsonValue:
        """Forget a message whose run never finished.

        Args:
            message_id: The message whose run never finished.
        """
        return cast(JsonValue, await self._call("discard_pending", {"message_id": message_id}, JsonValue))

    async def upload(self, filename: str, content_base64: str) -> JsonValue:
        """Upload an attachment for a later `post`.

        Args:
            filename: The name to file the attachment under.
            content_base64: The file's bytes, base64-encoded.
        """
        return cast(JsonValue, await self._call("upload", {"filename": filename, "content_base64": content_base64}, JsonValue))

class HostPlan(HostObject):
    """Plan mode: the plan the agent proposed.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "plan"
    """Where this object is in the host model: `host.plan`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.latest: Property[Plan] = Property(self, "latest", Plan, writable=False)
        """The latest plan."""
        self.changed: Signal[PlanChange] = Signal("plan.changed", PlanChange)
        """A plan was submitted or decided."""

    async def approve(self, run_id: str | None = None) -> PlanDecision:
        """Approve the plan.

        Args:
            run_id: The run whose plan it is.
        """
        return cast(PlanDecision, await self._call("approve", {"run_id": run_id}, PlanDecision))

    async def dismiss(self, run_id: str | None = None) -> PlanDecision:
        """Send the plan back.

        Args:
            run_id: The run whose plan it is.
        """
        return cast(PlanDecision, await self._call("dismiss", {"run_id": run_id}, PlanDecision))

class HostTasks(HostObject):
    """The agent's todo list and its sub-agent tasks.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "tasks"
    """Where this object is in the host model: `host.tasks`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.todos: Property[list[TodoItem]] = Property(self, "todos", list[TodoItem], writable=False)
        """The todo list."""
        self.created: Signal[TaskEvent] = Signal("tasks.created", TaskEvent)
        """A task was created."""
        self.updated: Signal[TaskEvent] = Signal("tasks.updated", TaskEvent)
        """A task changed."""
        self.iteration: Signal[TaskIteration] = Signal("tasks.iteration", TaskIteration)
        """A task loop moved on."""
        self.snapshot: Signal[TaskSnapshot] = Signal("tasks.snapshot", TaskSnapshot)
        """Every task, as it now stands."""
        self.todos_changed: Signal[Todos] = Signal("tasks.todos_changed", Todos)
        """The todo list changed."""

class HostLoop(HostObject):
    """`/loop`: a prompt repeated until done.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "loop"
    """Where this object is in the host model: `host.loop`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.status: Property[LoopStatus] = Property(self, "status", LoopStatus, writable=False)
        """Where it is."""
        self.changed: Signal[LoopStatus] = Signal("loop.changed", LoopStatus)
        """It paused, resumed, advanced or stopped."""

    async def pause(self) -> bool:
        """Pause after this iteration.
        """
        return cast(bool, await self._call("pause", {}, bool))

    async def resume(self) -> str:
        """Carry on.
        """
        return cast(str, await self._call("resume", {}, str))

    async def cancel_pending(self) -> bool:
        """Stop the loop.
        """
        return cast(bool, await self._call("cancel_pending", {}, bool))

    async def pop_pending(self) -> LoopAdvance | None:
        """Take the next iteration.
        """
        return cast(LoopAdvance | None, await self._call("pop_pending", {}, LoopAdvance | None))

class HostCommands(HostObject):
    """Slash commands and skills.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "commands"
    """Where this object is in the host model: `host.commands`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[SlashCommand]] = Property(self, "list", list[SlashCommand], writable=False)
        """Every slash command."""
        self.skills: Property[list[str]] = Property(self, "skills", list[str], writable=False)
        """Skill names."""
        self.skill_definitions: Property[list[SkillDefinition]] = Property(self, "skill_definitions", list[SkillDefinition], writable=False)
        """Each skill's description and prompt."""
        self.skill_details: Property[list[SkillDetails]] = Property(self, "skill_details", list[SkillDetails], writable=False)
        """Each skill's details."""

    async def run(self, command: str) -> CommandOutcome:
        """Run a slash command, as the extension. The answer comes back here.

        Args:
            command: With its slash: `/ctx`.
        """
        return cast(CommandOutcome, await self._call("run", {"command": command}, CommandOutcome))

class HostAgents(HostObject):
    """Agent definitions.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "agents"
    """Where this object is in the host model: `host.agents`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.details: Property[list[AgentInfo]] = Property(self, "details", list[AgentInfo], writable=False)
        """Every agent."""
        self.changed: Signal[CollectionChange] = Signal("agents.changed", CollectionChange)
        """An agent was promoted or discarded."""

    async def promote_ephemeral(self, name: str, target: str | None = None) -> PromoteResult:
        """Keep an agent made for one task, as `/agents promote` does.

        Args:
            name: The agent to keep.
            target: `project` (the default): `.igni/agents/`, committed and the team's, as `--project`; or `personal`: `.igni/agents.local/`, kept out of git and yours only, as `--personal`.
        """
        return cast(PromoteResult, await self._call("promote_ephemeral", {"name": name, "target": target}, PromoteResult))

    async def discard_ephemeral(self, name: str) -> DiscardResult:
        """Drop an agent made for one task.

        Args:
            name: The agent to drop.
        """
        return cast(DiscardResult, await self._call("discard_ephemeral", {"name": name}, DiscardResult))

class HostWorkflows(HostObject):
    """Workflows: scripted runs.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "workflows"
    """Where this object is in the host model: `host.workflows`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[Workflow]] = Property(self, "list", list[Workflow], writable=False)
        """Every workflow."""
        self.changed: Signal[CollectionChange] = Signal("workflows.changed", CollectionChange)
        """A workflow run moved on."""

    async def run(self, name: str, input: dict[str, JsonValue] | None = None, secrets: list[str] | None = None) -> WorkflowRun:
        """Start a workflow.

        Args:
            name: The workflow's name.
            input: What the workflow works on, as its own words.
            secrets: The only named secrets the run gets; the workflow's own when left out.
        """
        return cast(WorkflowRun, await self._call("run", {"name": name, "input": input, "secrets": secrets}, WorkflowRun))

    async def cancel(self, workflow_run_id: str) -> bool:
        """Stop a workflow run.

        Args:
            workflow_run_id: The run to stop.
        """
        return cast(bool, await self._call("cancel", {"workflow_run_id": workflow_run_id}, bool))

    async def retry(self, workflow_run_id: str) -> WorkflowRun:
        """Run a failed, cancelled or interrupted run again, from the top.

        Args:
            workflow_run_id: The run to try again.
        """
        return cast(WorkflowRun, await self._call("retry", {"workflow_run_id": workflow_run_id}, WorkflowRun))

class HostScheduler(HostObject):
    """Scheduled tasks.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "scheduler"
    """Where this object is in the host model: `host.scheduler`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.tasks: Property[list[ScheduledTask]] = Property(self, "tasks", list[ScheduledTask], writable=False)
        """Every scheduled task."""
        self.event: Signal[SchedulerEvent] = Signal("scheduler.event", SchedulerEvent)
        """A task started, finished or changed."""

    async def start(self) -> None:
        """Start the scheduler.
        """
        await self._call("start", {}, NO_RESULT)

    async def run_now(self, task_id: str) -> str:
        """Run a scheduled task's prompt in this session and wait for the answer; refused for a task with a workflow or named secrets, which `run` starts.

        Args:
            task_id: The scheduled task to run.
        """
        return cast(str, await self._call("run_now", {"task_id": task_id}, str))

    async def run(self, task_id: str) -> ScheduledTask:
        """Run a scheduled task now, once, in a session of its own with its workflow, secrets and mode; the occurrence added for it.

        Args:
            task_id: The scheduled task to run.
        """
        return cast(ScheduledTask, await self._call("run", {"task_id": task_id}, ScheduledTask))

    async def cancel(self, task_id: str) -> None:
        """Cancel a scheduled task.

        Args:
            task_id: The scheduled task to cancel.
        """
        await self._call("cancel", {"task_id": task_id}, NO_RESULT)

    async def create(self, description: str, when: str | None = None, cron: str | None = None, time_zone: str | None = None, workflow: str | None = None, input: dict[str, JsonValue] | None = None, retries: int | None = None, secrets: list[str] | None = None, permission_mode: str | None = None) -> ScheduledTask:
        """Schedule a prompt or a workflow, once or repeatedly.

        Args:
            description: The prompt it runs; for a workflow, its listed name.
            when: When it runs, as `/schedule` reads it: `in 30 minutes`, `daily at 9am`, `every 2 hours`.
            cron: A five-field cron expression, in place of `when`.
            time_zone: The IANA zone; the person's when left out.
            workflow: A workflow to start instead of a prompt.
            input: The workflow's input.
            retries: Tries again a failed run, up to 5 times.
            secrets: The only named secrets its runs get; all the VM holds when left out.
            permission_mode: `default` (Ask) or `dontAsk` (Strict); Auto is the person's.
        """
        return cast(ScheduledTask, await self._call("create", {"description": description, "when": when, "cron": cron, "time_zone": time_zone, "workflow": workflow, "input": input, "retries": retries, "secrets": secrets, "permission_mode": permission_mode}, ScheduledTask))

    async def update(self, task_id: str, description: str, when: str | None = None, cron: str | None = None, time_zone: str | None = None, workflow: str | None = None, input: dict[str, JsonValue] | None = None, retries: int | None = None, secrets: list[str] | None = None, permission_mode: str | None = None) -> ScheduledTask:
        """Change a pending scheduled task, given in full.

        Args:
            task_id: The scheduled task to change.
            description: The prompt it runs; for a workflow, its listed name.
            when: When it runs, as `/schedule` reads it: `in 30 minutes`, `daily at 9am`, `every 2 hours`.
            cron: A five-field cron expression, in place of `when`.
            time_zone: The IANA zone; the person's when left out.
            workflow: A workflow to start instead of a prompt.
            input: The workflow's input.
            retries: Tries again a failed run, up to 5 times.
            secrets: The only named secrets its runs get; all the VM holds when left out.
            permission_mode: `default` or `dontAsk`; left out, the task keeps its mode.
        """
        return cast(ScheduledTask, await self._call("update", {"task_id": task_id, "description": description, "when": when, "cron": cron, "time_zone": time_zone, "workflow": workflow, "input": input, "retries": retries, "secrets": secrets, "permission_mode": permission_mode}, ScheduledTask))

    async def delete(self, task_id: str) -> int:
        """Delete a scheduled task and every occurrence of it.

        Args:
            task_id: The scheduled task to delete.
        """
        return cast(int, await self._call("delete", {"task_id": task_id}, int))

    async def secret_names(self) -> list[str]:
        """The names of the secrets this VM holds, for a task's `secrets`; never a value.
        """
        return cast(list[str], await self._call("secret_names", {}, list[str]))

class HostProcesses(HostObject):
    """Background shells.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "processes"
    """Where this object is in the host model: `host.processes`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[ProcessRow]] = Property(self, "list", list[ProcessRow], writable=False)
        """Every background shell."""
        self.changed: Signal[ProcessEvent] = Signal("processes.changed", ProcessEvent)
        """A shell started, printed or exited."""

    async def tail(self, pid: int, lines: int | None = None) -> ProcessTail:
        """A shell's last lines.

        Args:
            pid: The shell to read.
            lines: 200 by default.
        """
        return cast(ProcessTail, await self._call("tail", {"pid": pid, "lines": lines}, ProcessTail))

    async def stop(self, pid: int) -> ProcessStop:
        """Stop a shell.

        Args:
            pid: The shell to stop.
        """
        return cast(ProcessStop, await self._call("stop", {"pid": pid}, ProcessStop))

    async def run(self, command: str) -> ShellResult:
        """Run a command in the project and wait for it.

        Args:
            command: The command line to run, in the project.
        """
        return cast(ShellResult, await self._call("run", {"command": command}, ShellResult))

class HostWorkspace(HostObject):
    """The project, as far as the extension's workspace grant reaches.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "workspace"
    """Where this object is in the host model: `host.workspace`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.root: Property[str] = Property(self, "root", str, writable=False)
        """The project directory."""
        self.head: Property[Head | None] = Property(self, "head", Head | None, writable=False)
        """Git HEAD; `None` outside a repository."""
        self.head_changed: Signal[Head] = Signal("workspace.head-changed", Head)
        """HEAD moved."""
        self.files_changed: Signal[FilesChanged] = Signal("workspace.files-changed", FilesChanged)
        """Files changed, as git sees them, within the grant."""

    async def read(self, path: str) -> JsonValue:
        """Read a file in the project.

        Args:
            path: The file to read, relative to the project.
        """
        return cast(JsonValue, await self._call("read", {"path": path}, JsonValue))

    async def read_bytes(self, path: str) -> FileBytes:
        """Read a file in the project as bytes: base64-encoded, with its media type.

        Args:
            path: The file to read, relative to the project.
        """
        return cast(FileBytes, await self._call("read_bytes", {"path": path}, FileBytes))

    async def list(self, dir: str | None = None) -> JsonValue:
        """List a directory in the project.

        Args:
            dir: The directory to list, relative to the project.
        """
        return cast(JsonValue, await self._call("list", {"dir": dir}, JsonValue))

    async def complete(self, prefix: str) -> JsonValue:
        """Complete a path, as `@` does.

        Args:
            prefix: What the person has typed so far, as `@` sees it.
        """
        return cast(JsonValue, await self._call("complete", {"prefix": prefix}, JsonValue))

    async def search(self, query: str) -> JsonValue:
        """Search the code.

        Args:
            query: The text to look for.
        """
        return cast(JsonValue, await self._call("search", {"query": query}, JsonValue))

    async def pick_dir(self) -> JsonValue:
        """Ask the person to pick a folder.
        """
        return cast(JsonValue, await self._call("pick_dir", {}, JsonValue))

    async def open(self, path: str) -> None:
        """Open a file in the project with the application this machine opens it with — what an extension whose process is sandboxed cannot do itself. Only a file the workspace grant reaches (`refused` outside the project, `not_granted` outside `workspacePaths`), and only a document: `.csv`, `.gif`, `.htm`, `.html`, `.jpeg`, `.jpg`, `.md`, `.pdf`, `.png`, `.svg`, `.txt`, `.webp` (`invalid` otherwise, and for an executable file). `failed` when nothing here opened it.

        Args:
            path: Relative to the project, or absolute inside it.
        """
        await self._call("open", {"path": path}, NO_RESULT)

class HostModels(HostObject):
    """Models.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "models"
    """Where this object is in the host model: `host.models`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.registry: Property[ModelRegistry] = Property(self, "registry", ModelRegistry, writable=False)
        """Every model igni knows."""
        self.current: Property[str] = Property(self, "current", str, writable=True)
        """The model in use. Writable: setting it switches."""
        self.changed: Signal[ModelChange] = Signal("models.changed", ModelChange)
        """The model in use changed."""
        self.completion_delta: Signal[CompletionDelta] = Signal("models.completion_delta", CompletionDelta)
        """The next piece of a `complete` answer. Sent only to the extension that asked."""

    async def complete(self, prompt: str, request_id: str | None = None) -> str:
        """Ask the model in use to answer `prompt`, once: no tools, no session, no history and no instructions of igni's own, so the model can only write the answer. Returns the whole answer; each piece is also sent as `completion_delta` while it is written. `failed` with the model's reason when it answers with an error; `refused` in a headless run.

        Args:
            prompt: Everything the model is to read.
            request_id: Names this call in its `completion_delta` signals, so several calls at once are told apart. Empty when not given.
        """
        return cast(str, await self._call("complete", {"prompt": prompt, "request_id": request_id}, str))

class HostMcp(HostObject):
    """MCP servers.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "mcp"
    """Where this object is in the host model: `host.mcp`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.servers: Property[list[McpServer]] = Property(self, "servers", list[McpServer], writable=False)
        """Every server."""
        self.status: Property[list[McpServer]] = Property(self, "status", list[McpServer], writable=False)
        """Each server's status."""
        self.details: Property[list[McpServerDetails]] = Property(self, "details", list[McpServerDetails], writable=False)
        """Each server's tools and details."""
        self.changed: Signal[CollectionChange] = Signal("mcp.changed", CollectionChange)
        """A server connected, disconnected or changed tools."""

    async def connect(self, name: str) -> None:
        """Connect a server.

        Args:
            name: The server to connect.
        """
        await self._call("connect", {"name": name}, NO_RESULT)

    async def disconnect(self, name: str) -> None:
        """Disconnect a server.

        Args:
            name: The server to disconnect.
        """
        await self._call("disconnect", {"name": name}, NO_RESULT)

    async def ensure(self) -> McpInit:
        """Start the servers that should be running.
        """
        return cast(McpInit, await self._call("ensure", {}, McpInit))

    async def set_tool_enabled(self, server: str, tool: str, on: bool) -> McpToolToggle:
        """Offer or withhold one tool.

        Args:
            server: The server the tool belongs to.
            tool: The tool's name.
            on: True to offer the tool, false to withhold it.
        """
        return cast(McpToolToggle, await self._call("set_tool_enabled", {"server": server, "tool": tool, "on": on}, McpToolToggle))

    async def set_session_headers(self, name: str, headers: dict[str, str]) -> McpSessionHeaders:
        """Send headers to an HTTP or SSE server in this session only: the person's token.

        Args:
            name: The server to send them to.
            headers: Header names and values, over the server's own; `{}` drops them.
        """
        return cast(McpSessionHeaders, await self._call("set_session_headers", {"name": name, "headers": headers}, McpSessionHeaders))

class HostPlugins(HostObject):
    """Plugins and marketplaces.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "plugins"
    """Where this object is in the host model: `host.plugins`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.installed: Property[list[PluginInfo]] = Property(self, "installed", list[PluginInfo], writable=False)
        """Every installed plugin."""
        self.marketplaces: Property[list[Marketplace]] = Property(self, "marketplaces", list[Marketplace], writable=False)
        """Every marketplace."""
        self.changed: Signal[CollectionChange] = Signal("plugins.changed", CollectionChange)
        """A plugin or marketplace changed."""

    async def contents(self, name: str) -> PluginContents:
        """What a plugin carries.

        Args:
            name: The plugin to read.
        """
        return cast(PluginContents, await self._call("contents", {"name": name}, PluginContents))

    async def preview(self, source: str, branch: str | None = None, subdir: str | None = None) -> PluginContents:
        """What a plugin would install.

        Args:
            source: Where the plugin is fetched from: a git URL, followed by `[<subdirectory>]` when the plugin lives in a subdirectory of that repository.
            branch: The branch to read; empty for the repository's default branch.
            subdir: The folder inside the repository that holds the plugin; empty for its root.
        """
        return cast(PluginContents, await self._call("preview", {"source": source, "branch": branch, "subdir": subdir}, PluginContents))

    async def install(self, ref: str, install_ref: str | None = None) -> None:
        """Install a plugin.

        Args:
            ref: A git URL, or `@<marketplace>/<plugin>`.
            install_ref: The branch, tag or commit to check out; when absent, the marketplace's choice or the default branch.
        """
        await self._call("install", {"ref": ref, "install_ref": install_ref}, NO_RESULT)

    async def update(self, name: str, install_ref: str | None = None) -> None:
        """Update a plugin.

        Args:
            name: The plugin to update.
            install_ref: The branch, tag or commit to move to; when absent, the plugin's own branch.
        """
        await self._call("update", {"name": name, "install_ref": install_ref}, NO_RESULT)

    async def remove(self, name: str) -> None:
        """Remove a plugin.

        Args:
            name: The plugin to remove.
        """
        await self._call("remove", {"name": name}, NO_RESULT)

    async def set_enabled(self, name: str, on: bool) -> None:
        """Enable or disable a plugin.

        Args:
            name: The plugin to turn on or off.
            on: True to enable the plugin, false to disable it.
        """
        await self._call("set_enabled", {"name": name, "on": on}, NO_RESULT)

    async def add_marketplace(self, url: str) -> None:
        """Add a marketplace.

        Args:
            url: The marketplace's git URL.
        """
        await self._call("add_marketplace", {"url": url}, NO_RESULT)

    async def remove_marketplace(self, name: str) -> None:
        """Remove a marketplace.

        Args:
            name: The marketplace to remove.
        """
        await self._call("remove_marketplace", {"name": name}, NO_RESULT)

    async def refresh_marketplaces(self, name: str | None = None) -> None:
        """Refresh marketplaces.

        Args:
            name: The marketplace to refresh; empty for all of them.
        """
        await self._call("refresh_marketplaces", {"name": name}, NO_RESULT)

class HostExtensions(HostObject):
    """Installed extensions. Read-only, apart from this extension's own settings.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "extensions"
    """Where this object is in the host model: `host.extensions`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.installed: Property[list[ExtensionInfo]] = Property(self, "installed", list[ExtensionInfo], writable=False)
        """Every installed extension."""
        self.state_changed: Signal[ExtensionStateChange] = Signal("extension.state-changed", ExtensionStateChange)
        """An extension's health moved."""

    async def set_settings(self, values: dict[str, JsonValue]) -> SettingsChange:
        """Change this extension's own settings.

        Args:
            values: The settings to change, by name; a setting left out keeps its value.
        """
        return cast(SettingsChange, await self._call("set_settings", {"values": values}, SettingsChange))

class HostHooks(HostObject):
    """Hooks.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "hooks"
    """Where this object is in the host model: `host.hooks`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.details: Property[list[HookEntry]] = Property(self, "details", list[HookEntry], writable=False)
        """Every hook."""
        self.changed: Signal[CollectionChange] = Signal("hooks.changed", CollectionChange)
        """Hooks were reloaded."""

    async def reload(self) -> None:
        """Reload hooks.
        """
        await self._call("reload", {}, NO_RESULT)

    async def fire_session_start(self) -> None:
        """Run the session-start hooks.
        """
        await self._call("fire_session_start", {}, NO_RESULT)

class HostPermissions(HostObject):
    """What the agent may do without asking.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "permissions"
    """Where this object is in the host model: `host.permissions`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.mode: Property[str] = Property(self, "mode", str, writable=False)
        """`default`, `plan`, `acceptEdits`, `bypassPermissions` or `unchecked`."""
        self.mode_changed: Signal[PermissionModeChange] = Signal("permissions.mode_changed", PermissionModeChange)
        """The mode changed."""

    async def check(self, tool_name: str, func_name: str, tool_args: dict[str, JsonValue] | None = None) -> str:
        """Would this tool call be allowed, asked or denied? One of `allow`, `ask` or `deny`.

        Args:
            tool_name: The tool the call would make.
            func_name: The function the call would make, when it is not a tool.
            tool_args: The arguments the call would carry.
        """
        return cast(str, await self._call("check", {"tool_name": tool_name, "func_name": func_name, "tool_args": tool_args}, str))

    async def save_rule(self, rule: str, level: str) -> None:
        """Save a permission rule.

        Args:
            rule: What the rule matches, as the rules are written.
            level: `allow`, `ask` or `deny`.
        """
        await self._call("save_rule", {"rule": rule, "level": level}, NO_RESULT)

    async def mode_state(self) -> PermissionModeState:
        """The mode now, the mode the session started in, and the modes it may take.
        """
        return cast(PermissionModeState, await self._call("mode_state", {}, PermissionModeState))

    async def set_mode(self, mode: str) -> PermissionModeState:
        """Switch the session's mode, as the mode chip does; never past the policy.

        Args:
            mode: `default`, `plan`, `acceptEdits`, `bypassPermissions`, `dontAsk` or `unchecked`.
        """
        return cast(PermissionModeState, await self._call("set_mode", {"mode": mode}, PermissionModeState))

class HostPolicy(HostObject):
    """The group policy in force.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "policy"
    """Where this object is in the host model: `host.policy`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.pack: Property[PolicyPack] = Property(self, "pack", PolicyPack, writable=False)
        """The group's policy pack."""

class HostAccount(HostObject):
    """Whether the person is signed in to igni. Never their session or a credential.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "account"
    """Where this object is in the host model: `host.account`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.status: Property[Account] = Property(self, "status", Account, writable=False)
        """Who is signed in."""
        self.changed: Signal[Account] = Signal("account.changed", Account)
        """Someone signed in or out."""

    async def sign_in(self) -> None:
        """Start the person's own sign-in. Its result is theirs.
        """
        await self._call("sign_in", {}, NO_RESULT)

    async def sign_out(self) -> Account:
        """Sign the person out.
        """
        return cast(Account, await self._call("sign_out", {}, Account))

class HostNotifications(HostObject):
    """The floor's notifications. Its own always; everyone's with `notifications`.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "notifications"
    """Where this object is in the host model: `host.notifications`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.list: Property[list[NotificationEntry]] = Property(self, "list", list[NotificationEntry], writable=False)
        """Newest first."""
        self.unread: Property[NotificationCounts] = Property(self, "unread", NotificationCounts, writable=False)
        """Unread counts."""
        self.changed: Signal[NotificationCounts] = Signal("notifications.changed", NotificationCounts)
        """The counts moved."""

    async def notify(self, notification: LocalNotification) -> None:
        """Tell the person at this machine something. It never leaves the machine.

        Args:
            notification: The notification to show.
        """
        await self._call("notify", {"notification": notification}, NO_RESULT)

    async def mark_read(self, ids: list[str] | None = None, source: str | None = None) -> NotificationCounts:
        """Mark notifications read: these ids, one source, or all of them.

        Args:
            ids: The notifications to mark read; empty with a source marks that source's, empty with neither marks all of them.
            source: The extension whose notifications to mark read.
        """
        return cast(NotificationCounts, await self._call("mark_read", {"ids": ids, "source": source}, NotificationCounts))

class HostSelf(HostObject):
    """This extension, as the host sees it.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = "self"
    """Where this object is in the host model: `host.self`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.id: Property[str] = Property(self, "id", str, writable=False)
        """Its manifest id."""
        self.settings: Property[dict[str, JsonValue]] = Property(self, "settings", dict[str, JsonValue], writable=True)
        """Its settings. Writable."""
        self.state: Property[ExtensionInfo] = Property(self, "state", ExtensionInfo, writable=False)
        """Its own entry."""
        self.web_url: Property[str | None] = Property(self, "web_url", str | None, writable=False)
        """Its home on the web: its service's URL, when it has one."""
        self.settings_changed: Signal[SettingsChange] = Signal("self.settings_changed", SettingsChange)
        """Its settings changed."""
        self.state_changed: Signal[ExtensionStateChange] = Signal("self.state_changed", ExtensionStateChange)
        """Its health moved."""

    async def busy(self, reason: str, ttl_seconds: float | None = None) -> BusyLease:
        """Say this extension is working inside igni's process, so the process is not suspended under it (in the cloud, its VM). A lease for `reason`: it expires after `ttl_seconds` (default and at most 600) unless renewed by calling again with the same reason, so an extension that stops answering cannot keep igni awake. Shown in `app.activity`'s `busy`.

        Args:
            reason: What this extension is busy with, in its own words; a second lease for the same reason renews the first.
            ttl_seconds: Default and at most 600.
        """
        return cast(BusyLease, await self._call("busy", {"reason": reason, "ttl_seconds": ttl_seconds}, BusyLease))

    async def done(self, reason: str) -> None:
        """Let go of the lease `busy` took for `reason`. Nothing happens if there is none.

        Args:
            reason: The lease to let go of.
        """
        await self._call("done", {"reason": reason}, NO_RESULT)

class Host(HostObject):
    """The root. `changed` reports every change anywhere in the model, for an extension that wants to see all of it; each delivery needs the grant of the member that changed.

    Args:
        link: The link this object talks to the host through.
        window: The window it was reached through, or None for the one the extension is in.
        session: The session it was reached through, or None for the one on screen.
    """

    PATH = ""
    """Where this object is in the host model: the root, `host`."""

    def __init__(
        self, link: HostLink, window: str | None = None, session: str | None = None
    ) -> None:
        super().__init__(link, window, session)
        self.app = HostApp(link, window, session)
        """`host.app`. igni itself: how it presents things, which version, whether it is connected."""
        self.windows = HostWindows(link, window, session)
        """`host.windows`. Every open igni window. Address one window's UI with `host.windows.ui(id)`."""
        self.ui = HostUi(link, window, session)
        """`host.ui`. What a window shows — the model its views bind to. `host.ui` is the active window, the one the person last used; `host.windows.ui(id)` any window. igni's own views write here too, by the same path, so every change below is a signal whoever made it."""
        self.sessions = HostSessions(link, window, session)
        """`host.sessions`. The sessions of this project, and which one the active window shows. Reach any session's chat, without showing it, with `host.sessions.chat(id)`."""
        self.chat = HostChat(link, window, session)
        """`host.chat`. The conversation in the current session. Signals carry the session they happened in, and arrive for every live session. `host.sessions.chat(id)` is the same object for any session of this project, without showing it: its properties read that session, and `post`, `queue`, `append` and `replace` write there (with `sessions.post` as well). A message posted there starts a run, or waits for the run already going there — never answering an approval. Its other methods act only on the session on screen."""
        self.plan = HostPlan(link, window, session)
        """`host.plan`. Plan mode: the plan the agent proposed."""
        self.tasks = HostTasks(link, window, session)
        """`host.tasks`. The agent's todo list and its sub-agent tasks."""
        self.loop = HostLoop(link, window, session)
        """`host.loop`. `/loop`: a prompt repeated until done."""
        self.commands = HostCommands(link, window, session)
        """`host.commands`. Slash commands and skills."""
        self.agents = HostAgents(link, window, session)
        """`host.agents`. Agent definitions."""
        self.workflows = HostWorkflows(link, window, session)
        """`host.workflows`. Workflows: scripted runs."""
        self.scheduler = HostScheduler(link, window, session)
        """`host.scheduler`. Scheduled tasks."""
        self.processes = HostProcesses(link, window, session)
        """`host.processes`. Background shells."""
        self.workspace = HostWorkspace(link, window, session)
        """`host.workspace`. The project, as far as the extension's workspace grant reaches."""
        self.models = HostModels(link, window, session)
        """`host.models`. Models."""
        self.mcp = HostMcp(link, window, session)
        """`host.mcp`. MCP servers."""
        self.plugins = HostPlugins(link, window, session)
        """`host.plugins`. Plugins and marketplaces."""
        self.extensions = HostExtensions(link, window, session)
        """`host.extensions`. Installed extensions. Read-only, apart from this extension's own settings."""
        self.hooks = HostHooks(link, window, session)
        """`host.hooks`. Hooks."""
        self.permissions = HostPermissions(link, window, session)
        """`host.permissions`. What the agent may do without asking."""
        self.policy = HostPolicy(link, window, session)
        """`host.policy`. The group policy in force."""
        self.account = HostAccount(link, window, session)
        """`host.account`. Whether the person is signed in to igni. Never their session or a credential."""
        self.notifications = HostNotifications(link, window, session)
        """`host.notifications`. The floor's notifications. Its own always; everyone's with `notifications`."""
        self.self = HostSelf(link, window, session)
        """`host.self`. This extension, as the host sees it."""
        self.changed: Signal[Change] = Signal("changed", Change)
        """Anything changed. Carries the member's path and its new value."""

    async def decide(self, context: dict[str, str], questions: list[DecisionQuestion]) -> Decision:
        """Ask igni's local decision model (Laya) typed questions about a context, in one pass on this machine. `context` is named text fields — at most 8, 6,000 characters in all — that the questions quote in backticks; `questions` are 1–16 `DecisionQuestion`s. A context the model would have to cut is refused (`invalid`), never answered from part of it; a model that cannot be loaded answers `unavailable`. Zero-shot accuracy is modest: measure it on your own data before acting on an answer, and use the probabilities, not just the answer.

        Args:
            context: Named text fields.
            questions: The questions to answer: 1–16 `DecisionQuestion`s.
        """
        return cast(Decision, await self._call("decide", {"context": context, "questions": questions}, Decision))

    async def decide_batch(self, contexts: list[dict[str, str]], questions: list[DecisionQuestion]) -> list[Decision]:
        """`decide` for up to 16 contexts at once, sharing forward passes. One decision per context, in order.

        Args:
            contexts: The contexts to answer in: at most 16, each a set of named text fields.
            questions: The questions to answer about every context: 1–16 `DecisionQuestion`s.
        """
        return cast(list[Decision], await self._call("decide_batch", {"contexts": contexts, "questions": questions}, list[Decision]))

__all__ = [
    "Account",
    "Activity",
    "AgentEvent",
    "AgentInfo",
    "Approval",
    "ApprovalAnswer",
    "ApprovalChange",
    "ApprovalDetails",
    "ApprovalResolved",
    "BusyLease",
    "Change",
    "ChatMessage",
    "CollectionChange",
    "CommandOutcome",
    "CompletionDelta",
    "Composer",
    "ComposerChange",
    "Connection",
    "ContentDelta",
    "ContextUsage",
    "Decision",
    "DecisionAnswer",
    "DecisionQuestion",
    "Dialog",
    "DialogChange",
    "DiscardResult",
    "Display",
    "ExtensionInfo",
    "ExtensionStateChange",
    "FileBytes",
    "FileEdited",
    "FilesChanged",
    "Head",
    "HistoryChange",
    "HookEntry",
    "Host",
    "HostAccount",
    "HostAgents",
    "HostApp",
    "HostAppState",
    "HostChat",
    "HostChatApprovals",
    "HostChatViews",
    "HostCommands",
    "HostExtensions",
    "HostHooks",
    "HostLoop",
    "HostMcp",
    "HostModels",
    "HostNotifications",
    "HostPermissions",
    "HostPlan",
    "HostPlugins",
    "HostPolicy",
    "HostProcesses",
    "HostScheduler",
    "HostSelf",
    "HostSessions",
    "HostTasks",
    "HostUi",
    "HostWindows",
    "HostWorkflows",
    "HostWorkspace",
    "LabelProbability",
    "LocalNotification",
    "LoopAdvance",
    "LoopStatus",
    "Marketplace",
    "MarketplacePlugin",
    "McpInit",
    "McpPrompt",
    "McpResource",
    "McpServer",
    "McpServerDetails",
    "McpSessionHeaders",
    "McpToolToggle",
    "ModelChange",
    "ModelEntry",
    "ModelRegistry",
    "ModelUsage",
    "Notice",
    "NotificationCounts",
    "NotificationEntry",
    "NotificationTarget",
    "Page",
    "Panel",
    "PanelChange",
    "PermissionModeChange",
    "PermissionModeState",
    "Plan",
    "PlanChange",
    "PlanDecision",
    "PluginAgent",
    "PluginContents",
    "PluginHook",
    "PluginInfo",
    "PluginMcpServer",
    "PluginPreviewSource",
    "PluginSkill",
    "PluginTool",
    "PolicyPack",
    "Preview",
    "PreviewChange",
    "ProcessEvent",
    "ProcessRow",
    "ProcessStop",
    "ProcessTail",
    "PromoteResult",
    "Retry",
    "Route",
    "Run",
    "RunFailure",
    "RunPause",
    "RunRef",
    "RunStart",
    "SCHEMA_VERSION",
    "ScheduledTask",
    "SchedulerEvent",
    "Scroll",
    "SelectionChange",
    "SelectionState",
    "Sentiment",
    "SentimentAspect",
    "SentimentAspects",
    "SessionActivity",
    "SessionAttached",
    "SessionChange",
    "SessionCleared",
    "SessionInfo",
    "SessionList",
    "SessionNamed",
    "SessionState",
    "SessionStates",
    "SettingsChange",
    "ShellResult",
    "Sidebar",
    "SidebarChange",
    "SkillDefinition",
    "SkillDetails",
    "SlashCommand",
    "StateChange",
    "Status",
    "TaskEvent",
    "TaskIteration",
    "TaskSnapshot",
    "Toast",
    "ToastChange",
    "TodoItem",
    "Todos",
    "ToolCall",
    "ToolFailure",
    "ToolResult",
    "Typing",
    "UpdateInfo",
    "View",
    "ViewAction",
    "WindowInfo",
    "Withheld",
    "Workflow",
    "WorkflowPhase",
    "WorkflowRun",
    "Workspace",
    "WorkspaceChange",
]
