"""What each of igni's RPC methods is called in igni-client — the one hand-kept table.

The contract (``contracts/rpc-contract.json``) says what every method takes,
returns, streams and acts on. It does not say what a Python programmer
should type, so that is decided here, once per method, and the generator
(``tools/client_codegen.py``) refuses a contract with a method this table
does not place. A new method in igni-core is a failing check here until it
is given a name or a reason it is not for clients.

A name is ``owner.namespace.method`` or ``owner.method``:

* ``igni`` — on ``IgniClient``, for a method whose contract scope is
  ``igni`` (igni as a whole, whichever session the call reaches);
* ``session`` — on ``Session``, for a method whose scope is ``session``.

``SCOPE_EXCEPTIONS`` lists the few placed against their scope, with why.

The prose the generated docstrings add to the contract's is kept here too:
``ACCESS_NOTES``, ``OWNER_DOCS`` and ``MESSAGE_DOCS``.
"""

from __future__ import annotations

#: Every method a client calls, by wire name.
METHODS: dict[str, str] = {
    # ── igni as a whole ──────────────────────────────────────────────
    "attach_session": "igni.sessions.attach",
    "list_session_states": "igni.sessions.states",
    "mark_session_seen": "igni.sessions.mark_seen",
    "check_for_update": "igni.check_for_update",
    "cancel_agent_run": "igni.agents.cancel_run",
    "get_group_policy": "igni.group_policy",
    "list_dirs": "igni.files.list_dirs",
    "list_background_processes": "igni.processes.list",
    "read_process_tail": "igni.processes.tail",
    "stop_background_process": "igni.processes.stop",
    "list_extensions": "igni.extensions.list",
    "set_extension_settings": "igni.extensions.set_settings",
    "get_marketplaces": "igni.marketplaces.list",
    "add_marketplace": "igni.marketplaces.add",
    "remove_marketplace": "igni.marketplaces.remove",
    "refresh_marketplaces": "igni.marketplaces.refresh",
    "notifications_list": "igni.notifications.list",
    "notifications_counts": "igni.notifications.counts",
    "notifications_mark_read": "igni.notifications.mark_read",
    "login": "igni.auth.login",
    "discover_server": "igni.auth.discover_server",
    "set_server": "igni.auth.set_server",
    "mint_approver_token": "igni.approvers.mint_token",
    "revoke_approver_tokens": "igni.approvers.revoke_tokens",
    "window_model": "igni.window.model",
    "set_time_zone": "igni.scheduler.set_time_zone",
    # ── One session ──────────────────────────────────────────────────
    "get_status": "session.status",
    "get_session_id": "session.current_id",
    "get_project_dir": "session.get_project_dir",
    "get_processing": "session.is_processing",
    "get_run_timeout": "session.run_timeout",
    "switch_session": "session.switch",
    "list_sessions": "session.list_sessions",
    "cancel_run": "session.cancel",
    "shutdown": "session.shutdown",
    "fire_session_start_hook": "session.fire_session_start_hook",
    "upload_attachment": "session.upload_attachment",
    "get_todos": "session.todos",
    "get_output_styles": "session.output_styles",
    "get_slash_commands": "session.slash_commands",
    "get_display_config": "session.display_config",
    "toggle_verbose": "session.toggle_verbose",
    "extract_learnings": "session.extract_learnings",
    "run_shell": "session.run_shell",
    "terminal_open": "session.terminal.open",
    "terminal_list": "session.terminal.list",
    "terminal_attach": "session.terminal.attach",
    "terminal_input": "session.terminal.input",
    "terminal_resize": "session.terminal.resize",
    "terminal_close": "session.terminal.close",
    "dispatch_visualization_action": "session.visualization_action",
    "report_visualization_verdict": "session.visualization_verdict",
    "get_pending_messages": "session.runs.pending_messages",
    "get_interrupted_runs": "session.runs.interrupted",
    "discard_interrupted_run": "session.runs.discard_interrupted",
    "discard_pending_message": "session.runs.discard_pending",
    "get_chat_history": "session.history.get",
    "search_chat": "session.history.search",
    "search_all_chats": "session.history.search_all",
    "truncate_history": "session.history.truncate",
    "count_context_tokens": "session.context.tokens",
    "get_context_breakdown": "session.context.breakdown",
    "compact_if_needed": "session.context.compact",
    "loop_status": "session.loop.status",
    "loop_pause": "session.loop.pause",
    "loop_resume": "session.loop.resume",
    "pop_pending_loop_iteration": "session.loop.next_iteration",
    "cancel_pending_loop": "session.loop.cancel",
    "get_latest_plan": "session.plan.latest",
    "approve_plan": "session.plan.approve",
    "dismiss_plan": "session.plan.dismiss",
    "get_model_registry": "session.models.list",
    "switch_model": "session.models.switch",
    "check_permission": "session.permissions.check",
    "save_permission_rule": "session.permissions.save_rule",
    "get_workspace_trust": "session.workspace.trust",
    "set_workspace_trust": "session.workspace.set_trust",
    "get_workspace_access": "session.workspace.access",
    "complete_files": "session.files.complete",
    "read_file": "session.files.read",
    "read_file_bytes": "session.files.read_bytes",
    "search_code": "session.files.search",
    "pick_dir_native": "session.files.pick_dir",
    "get_agent_details": "session.agents.list",
    "promote_ephemeral_agent": "session.agents.promote",
    "discard_ephemeral_agent": "session.agents.discard",
    "get_skill_names": "session.skills.names",
    "get_skill_definitions": "session.skills.definitions",
    "get_skill_details": "session.skills.list",
    "get_hooks_details": "session.hooks.list",
    "reload_hooks": "session.hooks.reload",
    "start_scheduler": "session.scheduler.start",
    "get_scheduled_tasks": "session.scheduler.list",
    "get_scheduled_task_runs": "session.scheduler.runs",
    "execute_scheduled_task": "session.scheduler.execute",
    "cancel_scheduled_task": "session.scheduler.cancel",
    "create_scheduled_task": "session.scheduler.create",
    "update_scheduled_task": "session.scheduler.update",
    "delete_scheduled_task": "session.scheduler.delete",
    "run_scheduled_task": "session.scheduler.run",
    "list_workflows": "session.workflows.list",
    "run_workflow": "session.workflows.run",
    "cancel_workflow": "session.workflows.cancel",
    "get_workflow_run": "session.workflows.get",
    "list_workflow_runs": "session.workflows.runs",
    "list_workflow_events": "session.workflows.events",
    "retry_workflow_run": "session.workflows.retry",
    "ensure_mcp": "session.mcp.ensure",
    "get_mcp_status": "session.mcp.status",
    "get_mcp_servers": "session.mcp.servers",
    "get_mcp_server_details": "session.mcp.server_details",
    "mcp_connect": "session.mcp.connect",
    "mcp_disconnect": "session.mcp.disconnect",
    "set_mcp_tool_enabled": "session.mcp.set_tool_enabled",
    "list_mcp_approvals": "session.mcp.list_approvals",
    "set_mcp_approval": "session.mcp.set_approval",
    "set_mcp_session_headers": "session.mcp.set_session_headers",
    "list_secret_names": "session.secret_names",
    "get_permission_mode": "session.mode.get",
    "set_permission_mode": "session.mode.set",
    "get_plugin_details": "session.plugins.list",
    "get_plugin_contents": "session.plugins.contents",
    "preview_plugin": "session.plugins.preview",
    "install_plugin": "session.plugins.install",
    "update_plugin": "session.plugins.update",
    "remove_plugin": "session.plugins.remove",
    "set_plugin_enabled": "session.plugins.set_enabled",
    "reload_cloud_credentials": "session.auth.reload_credentials",
    "get_cloud_plan": "session.auth.plan",
    "clear_cloud_credentials": "session.auth.sign_out",
}

#: Methods placed against their contract scope, and why.
SCOPE_EXCEPTIONS: dict[str, str] = {
    "attach_session": (
        "a session is attached before there is a `Session` to call it on; "
        "`igni.sessions.create()` and `.open()` are built on it"
    ),
    "get_workspace_access": (
        "igni answers for the connection, and whoever shows a chat its terminal and files "
        "holds that chat's `Session`"
    ),
    **dict.fromkeys(
        (
            "terminal_open",
            "terminal_list",
            "terminal_attach",
            "terminal_input",
            "terminal_resize",
            "terminal_close",
        ),
        "igni keeps every chat's terminals itself, but each belongs to the chat the call names",
    ),
}

#: Methods a client cannot call, and why. They are not generated.
NOT_FOR_CLIENTS: dict[str, str] = {
    "host_model": (
        "an extension page's call: igni's window makes it for the page it hosts, "
        "setting `caller`, which igni honours from no other connection"
    ),
    "extension_service_token": (
        "an extension page's call: it hands the page its service's token, "
        "and only igni's window speaks for a page"
    ),
    "deliver_service_events": (
        "the platform's call: Fleet delivers an extension service's events "
        "on its own control connection"
    ),
    "vm_sign_in": "the platform's call: Fleet signs a VM's igni in on its control connection",
    "set_scheduled_task_mode": (
        "igni's window's call: Auto runs without asking, which is the person's decision, so "
        "neither the agent nor a program reaches it"
    ),
    "telemetry_export": (
        "igni's window's call: it forwards the window's own spans to the organisation's collector"
    ),
}

#: Methods whose `session_id` argument names the session they act on. On a
#: `Session` it is that session's own id, so the method does not take it.
OWN_SESSION_ARG: frozenset[str] = frozenset(
    {
        "get_chat_history",
        "search_chat",
        "truncate_history",
        "get_pending_messages",
        "get_interrupted_runs",
        "discard_interrupted_run",
        "discard_pending_message",
    }
)

#: What each namespace is, for its class's docstring and the README.
NAMESPACES: dict[str, str] = {
    "igni.sessions": (
        "igni's sessions: attach one, or make a new one in a project folder; which are "
        "running, waiting or unread, and marking one seen."
    ),
    "igni.agents": "Sub-agents' runs, wherever they are going.",
    "igni.files": "Folders on the machine igni runs on.",
    "igni.processes": "Background processes igni tracks, in every session.",
    "igni.extensions": "The extensions installed into this igni, and their settings.",
    "igni.marketplaces": "Plugin marketplaces: where plugins are installed from.",
    "igni.notifications": "The signed-in person's notifications, and what extensions posted.",
    "igni.auth": "Signing igni in to igni server, and choosing which server.",
    "igni.approvers": "Approver tokens: what lets a program answer approval requests.",
    "igni.window": "igni's own window's model — its fields, toasts and dialog.",
    "igni.scheduler": "The person's time zone, which new scheduled tasks are read in.",
    "session.runs": "This session's runs that were received but not finished.",
    "session.history": "This session's conversation as stored: read, search, cut back.",
    "session.context": "This session's context window: how full it is, and compacting it.",
    "session.loop": "This session's loop: a task the agent repeats until it is done.",
    "session.plan": "Plan mode: the plan the agent submitted, and the person's decision.",
    "session.models": "The models this session can use, and switching between them.",
    "session.permissions": "Saved permission rules for tool calls.",
    "session.mode": "This session's permission mode: Ask, Plan, Auto or Strict, within what the policy allows.",
    "session.workspace": (
        "Whether this session's project folder is trusted, and whether its terminal and "
        "files may be opened."
    ),
    "session.terminal": "Interactive terminals in this session's project folder.",
    "session.files": "Files in this session's project folder.",
    "session.agents": "The agents this session can hand work to.",
    "session.skills": "The skills this session's agent can use.",
    "session.hooks": "The hooks that run on this session's events.",
    "session.scheduler": "Scheduled tasks of this session's project.",
    "session.workflows": "Workflows: scripted runs this session starts and follows.",
    "session.mcp": "MCP servers this session connects to, and their tools.",
    "session.plugins": "Plugins installed into this session's project.",
    "session.auth": "This session's sign-in to igni server.",
}

#: igni-client's reference on the site, a page per area (``tools/sdk_docs.py``):
#: its slug, its title, and what is on it — whole namespaces (``igni.processes``,
#: or ``session`` for the methods on ``Session`` itself) and single methods by
#: their Python path (``session.run_shell``). Every method is on exactly one
#: page; the generator refuses a method no page takes, or two pages take.
REFERENCE_PAGES: list[tuple[str, str, tuple[str, ...]]] = [
    ("igni", "igni as a whole", ("igni.check_for_update", "igni.group_policy")),
    (
        "sessions",
        "Sessions",
        (
            "igni.sessions",
            "session.status",
            "session.current_id",
            "session.get_project_dir",
            "session.is_processing",
            "session.run_timeout",
            "session.list_sessions",
            "session.switch",
            "session.cancel",
            "session.shutdown",
            "session.typing",
            "session.upload_attachment",
            "session.todos",
            "session.display_config",
            "session.toggle_verbose",
            "session.extract_learnings",
            "session.visualization_action",
            "session.visualization_verdict",
        ),
    ),
    ("runs", "Runs received but not finished", ("session.runs",)),
    ("history-and-context", "History and context", ("session.history", "session.context")),
    ("loop", "Loop", ("session.loop",)),
    ("plans", "Plans", ("session.plan",)),
    ("models", "Choosing a model", ("session.models",)),
    ("permissions", "Permissions", ("session.permissions", "session.mode")),
    ("workspace", "Workspace trust and access", ("session.workspace",)),
    ("files", "Files and folders", ("session.files", "igni.files")),
    (
        "shell-and-processes",
        "Shell and background processes",
        ("session.run_shell", "session.terminal", "session.secret_names", "igni.processes"),
    ),
    ("agents", "Agents", ("session.agents", "igni.agents")),
    (
        "skills-and-commands",
        "Skills, slash commands and output styles",
        ("session.skills", "session.command", "session.slash_commands", "session.output_styles"),
    ),
    ("hooks", "Hooks", ("session.hooks", "session.fire_session_start_hook")),
    ("scheduler", "Scheduled tasks", ("session.scheduler", "igni.scheduler")),
    ("workflows", "Workflows", ("session.workflows",)),
    ("mcp", "MCP servers", ("session.mcp",)),
    ("plugins", "Plugins and marketplaces", ("session.plugins", "igni.marketplaces")),
    ("extensions", "Extensions", ("igni.extensions",)),
    ("notifications", "Notifications", ("igni.notifications",)),
    ("sign-in-and-server", "Sign-in and server", ("igni.auth", "session.auth")),
    ("approvers", "Approver tokens", ("igni.approvers",)),
    ("window", "igni's window model", ("igni.window",)),
]

#: Namespaces igni-client extends by hand, and where. The generated class is
#: their base; the client attaches the hand-written one.
HAND_WRITTEN_NAMESPACES: dict[str, str] = {
    "igni.sessions": "igni_client.sessions.Sessions",
}

#: Methods that stream whose events igni-client follows, and how it tells
#: this call's events from every other's. Each returns a `Call`
#: (`igni_client.calls`); `igni_client.follow` holds the rule that matches.
#:
#: igni's contract says, per method, which place in a streamed message
#: holds the value found in the call (`correlate`) and what the call causes
#: at all; the SDK applies that, and each rule here adds only what the
#: contract cannot say — when the call's stream has no more to come.
FOLLOWED: dict[str, str] = {
    "approve_plan": (
        "``async with`` the call to follow it: it yields the ``plan_decided`` push whose "
        "``run_id`` is this call's, and ends with it, or with the answer when ``ok`` is false. "
        "A change of permission mode is in the answer's ``mode_status``."
    ),
    "dismiss_plan": (
        "``async with`` the call to follow it: it yields the ``plan_decided`` push whose "
        "``run_id`` is this call's, and ends with it, or with the answer when ``ok`` is false."
    ),
    "run_workflow": (
        "``async with`` the call to follow it: it yields every ``workflow_event`` push "
        "carrying the ``workflow_run_id`` igni answered with — those that came before the "
        "answer too — and ends with the run's ``workflow_completed`` or ``workflow_failed``."
    ),
    "retry_workflow_run": (
        "``async with`` the call to follow it: it yields every ``workflow_event`` push "
        "carrying the new run's ``workflow_run_id`` and ends with that run's "
        "``workflow_completed`` or ``workflow_failed``."
    ),
    "cancel_workflow": (
        "``async with`` the call to follow it: it yields the ``workflow_event`` pushes of "
        "``workflow_run_id`` and ends with the run's last, or with the answer when "
        "``cancelled`` is false."
    ),
    "stop_background_process": (
        "``async with`` the call to follow it: it yields the ``process_line``, "
        "``process_exited`` and ``background_process_done`` pushes of ``pid`` and ends "
        "with ``background_process_done``, or with the answer when ``killed`` is false."
    ),
    "dispatch_visualization_action": (
        "``async with`` the call to follow it: it yields the "
        "``visualization_action_dispatched`` push of this session carrying this "
        "``action`` and ``params``, and ends with it."
    ),
    "start_scheduler": (
        "``async with`` the call to follow it: it yields this session's "
        "``scheduler_started`` and ``scheduler_completed`` pushes for as long as the "
        "block runs. What a task's tools push meanwhile carries nothing that says which "
        "run it came from, so it is not yielded; read it from ``igni.events()``."
    ),
    "login": (
        "``async with`` the call to follow it: it yields the ``login_status`` pushes and "
        "ends with the ``login_result`` one. igni signs in one way at a time — a new "
        "``login`` cancels the one going — so these are the sign-in igni is doing."
    ),
    "attach_session": (
        "``async with`` the call to follow it: it yields the approvals the session is "
        "still waiting for and the run it continues again — every message of them "
        "carries the attach's own request id — and ends with the ``stream_end`` that "
        "closes them."
    ),
    "cancel_run": (
        "``async with`` the call to follow it: it yields the ``info`` and ``stream_end`` "
        "of the turn it stops, running or paused on an approval, and ends with the "
        "``stream_end`` of that ``info``'s stream — not one of another stream of the "
        "session, such as the ``stream_end`` an attach ends the approvals it shows "
        "again with, which can come after ``sessions.open()`` returned. With no turn "
        "running or paused nothing is streamed, and the answer says so."
    ),
    "execute_scheduled_task": (
        "``async with`` the call to follow it: it yields the pushes of the run it "
        "starts — what its tools do while it works — as they come, and ends with the "
        "answer, which is the agent's own words. The run's id is the one given; "
        "igni-client makes one when the caller does not, so the pushes can be told "
        "from another run's."
    ),
    "notifications_list": (
        "``async with`` the call to follow it: it yields the ``notifications_changed`` "
        "push that says the list was read, and ends with the answer."
    ),
    "notifications_mark_read": (
        "``async with`` the call to follow it: it yields the ``notifications_changed`` "
        "push that says the notifications were marked read, and ends with the answer."
    ),
    "mark_session_seen": (
        "``async with`` the call to follow it: it yields the ``session_states_changed`` "
        "push that tells every window the chat was seen, and ends with the answer."
    ),
    "clear_cloud_credentials": (
        "``async with`` the call to follow it: it yields the ``notifications_changed`` "
        "push that says the person signed out, and ends with the answer — the "
        "session's status."
    ),
    "set_workspace_trust": (
        "``async with`` the call to follow it: it yields the ``workspace_trust_required`` "
        "push that tells the windows the folder's trust changed, and ends with the "
        "answer — the new status."
    ),
    "window_model": (
        "``async with`` the call to follow it: it yields the ``window_model_changed`` "
        "push that carries this change, and ends with the answer. The change's token "
        "is the one given; igni-client makes one when the caller does not, so the push "
        "can be told from another window's."
    ),
    "run_shell": (
        "``async with`` the call to follow it: a command that finishes inside the wait "
        "pushes nothing, and the answer is its output. A command that outlives the wait "
        "moves to the background: the answer names the pid, and the "
        "``process_started``, ``process_line``, ``process_exited`` and "
        "``background_process_done`` pushes of that pid follow, ending with the last "
        "of them."
    ),
}

#: Methods that stream whose events igni gives a client nothing to tell apart
#: from another call's. They return their result only; the reason says why
#: and where the events can be watched instead.
UNFOLLOWED: dict[str, str] = {
    "terminal_open": (
        "a shell outlives the call and the connection. Read its `terminal_output` and "
        "`terminal_exited` pushes from the connection's messages by the `terminal_id` "
        "answered; what it printed first may arrive before the answer."
    ),
    "terminal_attach": (
        "a shell outlives the call and the connection. Read its `terminal_output` and "
        "`terminal_exited` pushes from the connection's messages by `terminal_id`."
    ),
    "terminal_close": "its one `terminal_exited` push goes out before the answer.",
}

#: Arguments igni-client fills in when the caller leaves them out, and how.
#: Each is a value igni echoes on the call's own events, so that they can be
#: told from anyone else's: the run's id, and the writer's own name for a
#: change. The expression is what the generated code uses.
SELF_MADE: dict[str, dict[str, str]] = {
    "execute_scheduled_task": {"run_id": "self._caller.new_id('run')"},
    "window_model": {"token": "self._caller.new_id('change')"},
}

#: Arguments a method gained after it was released, in the order they came.
#: TypeScript takes optional arguments by position and the contract lists a
#: method's arguments by name, so one added later would take the place of an
#: argument callers already pass: these go after the method's other ones.
ADDED_LATER: dict[str, tuple[str, ...]] = {
    "run_workflow": ("approvals", "secrets"),
}

#: Messages a client sends that igni-client exposes as methods: the message
#: igni answers with (or ``""`` for none), and the method.
MESSAGE_METHODS: dict[str, tuple[str, str]] = {
    "command": ("command_result", "session.command"),
    "typing": ("", "session.typing"),
    "cancel_login": ("", "igni.auth.cancel_login"),
}

#: Messages a client sends that hand-written code builds, and where.
MESSAGES_SENT_BY_HAND: dict[str, str] = {
    "user_message": "`session.send()` and `session.ask()`",
    "queue_message": "`session.queue()`",
    "hitl_response_batch": "`ApprovalRequested.approve()`, `.reject()` and `.decide()`",
    "hitl_decision": "a row of `hitl_response_batch`",
    "rpc_request": "every generated method",
}

#: Messages a client could send but igni-client does not, and why.
MESSAGES_NOT_SENT: dict[str, str] = {
    "shutdown": (
        "stops igni itself, for every window and program attached, and only igni's "
        "window may; `session.shutdown()` winds one session down instead"
    ),
    "cancel": "`cancel_run` does the same and answers, so `session.cancel()` calls it",
    "hitl_response": (
        "answers one call of a pause and leaves the rest refused; `hitl_response_batch` "
        "answers every call of it, which is what `ApprovalRequested` sends"
    ),
    "session_list": "the method `list_sessions` answers the same, so `session.list_sessions()` calls it",
    "session_switch": "the method `switch_session` does the same, so `session.switch()` calls it",
    "model_switch": "the method `switch_model` does the same, so `session.models.switch()` calls it",
    "mcp_toggle": (
        "the methods `mcp_connect` and `mcp_disconnect` do the same, so "
        "`session.mcp.connect()` and `.disconnect()` call them"
    ),
}

#: Names for the contract's unions of types, by their members.
UNION_NAMES: dict[frozenset[str], str] = {
    frozenset(
        {
            "UserTurn",
            "AssistantTurn",
            "ThinkingTurn",
            "ToolTurn",
            "PlanTurn",
            "StatsTurn",
            "VisualizationTurn",
            "TeamTurn",
            "WorkflowTurn",
        }
    ): "ChatTurn",
    frozenset(
        {
            "BuiltinSlashCommand",
            "MarkdownSlashCommand",
            "SkillSlashCommand",
            "ExtensionSlashCommand",
        }
    ): "SlashCommand",
    frozenset(
        {"Hydrated", "Written", "ToastAdded", "Revised", "DialogShown", "DialogAnswered"}
    ): "WindowModelResult",
    frozenset(
        {
            "ToolStartedEvent",
            "ToolCompletedEvent",
            "AgentStartedEvent",
            "AgentPausedEvent",
            "AgentCompletedEvent",
            "RunErrorEvent",
            "ContentPreviewEvent",
            "TaskCreatedEvent",
            "TaskUpdatedEvent",
            "VisualizationDeltaPayload",
        }
    ): "OrchestrateEvent",
    frozenset({"Dialog", "Toast"}): "WindowItem",
}

#: Python class names for the contract's defs where its own name would read
#: badly in Python, or clash with igni-client's hand-written API.
CLASS_NAMES: dict[str, str] = {
    "Error": "ErrorMessage",
    "Info": "InfoMessage",
    "HITLRequest": "Requirement",
    "HITLDecision": "HitlDecision",
    "HITLResponse": "HitlResponse",
    "HITLResponseBatch": "HitlResponseBatch",
    "RPCRequest": "RpcRequest",
    "RPCResponse": "RpcResponse",
    "MCPToggle": "McpToggle",
    "MCPPrompt": "McpPrompt",
    "MCPResource": "McpResource",
    "MCPServerSnapshot": "McpServerSnapshot",
    "MCPServerSummary": "McpServerSummary",
    "MCPToolToggleResult": "McpToolToggleResult",
    "PluginMCPServerInfo": "PluginMcpServerInfo",
    "TodoItemWire": "TodoItem",
    # The payload of the `host_signal` push; `HostSignalPush` is that push's class.
    "HostSignalPush": "HostSignal",
}

#: What a method reached only by some connections says about it.
ACCESS_NOTES: dict[str, str] = {
    "approver": (
        "Access: ``approver``. Through Fleet's gateway every connection stands as igni's "
        "window and makes this call. On the desktop, a program needs an approver token the "
        "window minted (``Local(approver_token=...)``); with the lockfile's token it gets "
        "``AccessRefused``."
    ),
    "window": (
        "Access: ``window``. Through Fleet's gateway every connection stands as igni's "
        "window and makes this call. On the desktop only the app's own window does: a "
        "program — with the lockfile's token or an approver token — gets ``AccessRefused``."
    ),
}

#: Methods any connection may call that igni refuses to some while the
#: session waits on the person, and why. The contract's ``access`` is one
#: word for every state of a session, so it says ``client`` for these.
WAITING_ACCESS_NOTES: dict[str, str] = {
    "cancel_run": (
        "While the session waits on an approval, only igni's window or an approver ends "
        "its run: ending it refuses the approval. A program without an approver token "
        "gets ``AccessRefused``, and nothing is dropped. A run that is working any "
        "connection may stop."
    ),
}

#: What the two classes a client calls methods on are, in a docstring.
OWNER_DOCS: dict[str, str] = {
    "igni": "The methods igni answers for igni as a whole; `IgniClient` is one.",
    "session": "The methods igni answers for one session; `Session` is one.",
}

#: Fuller docstrings than the contract's for the messages sent as methods.
MESSAGE_DOCS: dict[str, str] = {
    "command": (
        "Run a slash command in this session, as typed in igni's composer: ``/help``, "
        "``/compact``, ``/model``.\n\n``text`` is the command line, its leading ``/`` "
        "optional. Returns igni's ``command_result``: its ``kind`` (``markdown``, ``info``, "
        "``error`` or ``action``), the ``content`` to show and the ``action`` the command "
        "asks a client to take. The commands that switch approvals off, change what igni "
        "loads or whom it signs in to (``/bypass``, ``/accept``, ``/plugin``, ``/eject``, "
        "``/login``, ``/logout``) answer an ``error`` to anything but igni's window."
    ),
    "cancel_login": (
        "Cancel the sign-in to igni server that ``igni.auth.login()`` started.\n\n"
        "igni answers nothing; the sign-in's ``login_result`` push says it ended."
    ),
    "typing": (
        "Show what this client is typing to every other client of this session.\n\n"
        "``text`` is the whole draft, not a change to it; empty clears it. igni relays it "
        "to every client attached, this one included, as a ``Typing`` event."
    ),
}

__all__ = [
    "ACCESS_NOTES",
    "CLASS_NAMES",
    "FOLLOWED",
    "HAND_WRITTEN_NAMESPACES",
    "MESSAGES_NOT_SENT",
    "MESSAGES_SENT_BY_HAND",
    "MESSAGE_DOCS",
    "MESSAGE_METHODS",
    "METHODS",
    "NAMESPACES",
    "NOT_FOR_CLIENTS",
    "OWNER_DOCS",
    "OWN_SESSION_ARG",
    "ADDED_LATER",
    "REFERENCE_PAGES",
    "SCOPE_EXCEPTIONS",
    "UNFOLLOWED",
    "UNION_NAMES",
    "WAITING_ACCESS_NOTES",
]
