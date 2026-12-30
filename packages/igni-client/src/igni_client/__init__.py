"""igni-client: drive an igni from your own code.

Connect headlessly to a person's, an app's or a space's igni — in Fleet,
through its gateway, or on this machine — and run work there:

    from igni_client import Fleet, IgniClient, Person

    async with IgniClient(Fleet("https://gw.acme.internal", auth=Person.from_cli())) as igni:
        session = await igni.sessions.create()
        reply = await session.ask("Summarise the open pull requests", approve=False)
        print(reply)

`Session.send()` follows a run event by event, approvals included; every
one of igni's methods is a typed method on `IgniClient` or `Session`
(`igni_client.api`), its arguments and result generated from igni-core's
contract (`igni_client.models`); a method that streams returns a `Call`
that follows this call's events; `igni.commands.run()` runs a shell
command in the VM.
"""

from igni_client.approvals import ApprovalRequested, ApprovalWithdrawn, Decision, EditRefused
from igni_client.auth.app import App
from igni_client.auth.approvals import AppApprovals, ApprovalPolicies
from igni_client.auth.person import ApiKey, Person
from igni_client.auth.space_secrets import SecretName, SpaceSecrets
from igni_client.auth.spaces import Space, SpaceRecord, Spaces
from igni_client.auth.tokens import TokenSource
from igni_client.backoff import Backoff
from igni_client.calls import Call
from igni_client.client import IgniClient
from igni_client.cloud import (
    CloudGroup,
    CloudIgni,
    PersonSpace,
    SpaceProfile,
    discover,
    set_events_owner,
)
from igni_client.commands import (
    CommandFinished,
    CommandOutput,
    CommandQueued,
    CommandRun,
    Commands,
    Me,
    VmState,
)
from igni_client.errors import (
    AccessRefused,
    ApprovalRequired,
    AuthError,
    CredentialRefused,
    GroupIsLocalOnly,
    IgniClientError,
    InvalidArguments,
    MethodFailed,
    ModeRefused,
    NotAllowed,
    NotReady,
    NotSupported,
    QueueTimedOut,
    ReissueRequired,
    RpcError,
    RunFailed,
    RunInterrupted,
    SignInRequired,
    Unavailable,
    UnexpectedAnswer,
    UnknownMethod,
)
from igni_client.events import (
    CommandResult,
    ContentDelta,
    ErrorMessage,
    Event,
    InfoMessage,
    ModelCompleted,
    PushNotification,
    ReasoningStarted,
    Requirement,
    RequirementDetails,
    RequirementResolved,
    RunCompleted,
    RunError,
    RunEvent,
    RunPaused,
    RunStarted,
    StatusUpdate,
    StreamingDone,
    TaskCreated,
    TaskStateUpdated,
    TaskUpdated,
    ToolCompleted,
    ToolError,
    ToolStarted,
    Unknown,
    UserMessageReceived,
)
from igni_client.models import ChatTurn, PIIFinding, SessionListEntry
from igni_client.queue import QUEUE_REASONS, QueueState
from igni_client.replies import Reply
from igni_client.sessions import Session, Sessions
from igni_client.sign_in import SignedIn
from igni_client.targets import Fleet, Local, Target
from igni_client.workflows import Workflows

__all__ = [
    # Connecting
    "IgniClient",
    "Fleet",
    "Local",
    "Target",
    "Backoff",
    # Waiting for room in Fleet
    "QueueState",
    "QUEUE_REASONS",
    # Finding the cloud igni, and signing in to it
    "discover",
    "set_events_owner",
    "CloudIgni",
    "CloudGroup",
    "PersonSpace",
    "SpaceProfile",
    "SignedIn",
    "VmState",
    # Who
    "Person",
    "ApiKey",
    "App",
    "Space",
    "Spaces",
    "SpaceRecord",
    "SpaceSecrets",
    "ApprovalPolicies",
    "AppApprovals",
    "SecretName",
    "TokenSource",
    # Sessions and runs
    "Session",
    "Sessions",
    "Workflows",
    "SessionListEntry",
    "ChatTurn",
    "Call",
    "ApprovalRequested",
    "ApprovalWithdrawn",
    "EditRefused",
    "Decision",
    "Reply",
    "PIIFinding",
    # Commands
    "Commands",
    "CommandRun",
    "CommandOutput",
    "CommandQueued",
    "CommandFinished",
    "Me",
    # Events
    "Event",
    "RunEvent",
    "ContentDelta",
    "RunStarted",
    "ReasoningStarted",
    "ToolStarted",
    "ToolCompleted",
    "ToolError",
    "ModelCompleted",
    "StreamingDone",
    "RunCompleted",
    "RunError",
    "RunPaused",
    "Requirement",
    "RequirementDetails",
    "RequirementResolved",
    "TaskCreated",
    "TaskUpdated",
    "TaskStateUpdated",
    "StatusUpdate",
    "CommandResult",
    "InfoMessage",
    "ErrorMessage",
    "UserMessageReceived",
    "PushNotification",
    "Unknown",
    # Errors
    "IgniClientError",
    "Unavailable",
    "QueueTimedOut",
    "AuthError",
    "CredentialRefused",
    "SignInRequired",
    "ReissueRequired",
    "NotAllowed",
    "GroupIsLocalOnly",
    "NotSupported",
    "RpcError",
    "AccessRefused",
    "UnknownMethod",
    "InvalidArguments",
    "UnexpectedAnswer",
    "MethodFailed",
    "ModeRefused",
    "NotReady",
    "RunFailed",
    "RunInterrupted",
    "ApprovalRequired",
]
