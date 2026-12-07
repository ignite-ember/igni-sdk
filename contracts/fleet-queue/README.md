# Capacity contract fixtures (N1 wave)

These are the shared fixtures of `~/ai_coding/PLAN-NEXT-WAVE-CAPACITY.md`, § Contract C0.

- **Canonical home:** `igni-sdk` → `contracts/fleet-queue/`, committed on day 0 by the coordinator.
- **Copies:** every other repo copies the files it needs, unchanged. A test in each repo fails when a copy differs from the canonical file by a single byte.

Check the fixtures here with `python3 validate.py` (needs `jsonschema` ≥ 4.18). Every `X.schema.json` must have at least one `X.example.json` or `X.<case>.example.json`, and every example must validate.

## The files

| Schema | Examples | What it is | Contract |
|---|---|---|---|
| `capacity-doc.schema.json` | `capacity-doc.example.json`, `capacity-doc.empty.example.json` | `GET /v1/platform/capacity` 200 body (server → gateway) | C2 |
| `queued-frame.schema.json` | `queued-frame.{org_limit,profile_limit,app_limit,memory}.example.json` | the `queued` WebSocket frame (gateway → client) | C4.2 |
| `command-queued-line.schema.json` | `command-queued-line.example.json` | the `{"queued": …}` NDJSON line of `POST /v1/commands` | C4.4 |
| `busy-503.schema.json` | `busy-503.example.json`, `busy-503.unqueued.example.json` | the gateway's 503 `busy` body | C4.4 |
| `me-queued.schema.json` | `me-queued.example.json`, `me-queued.running.example.json` | `GET /v1/me` with `vm.state: "queued"` and `vm.queue` | C4.5 |
| `cloud-live-capacity.schema.json` | `cloud-live-capacity.example.json`, `cloud-live-capacity.config-mode.example.json` | the `capabilities`, `capacity` and `waiting` fields of `PUT /v1/platform/cloud-live` | C3.10 |
| `queue-timeout-report.schema.json` | `queue-timeout-report.example.json` | `POST /v1/platform/orgs/{org}/producers/{kind}/{id}/queue-timeouts` body | C3.11 |

**Producer vs receiver.**
- The schemas are strict (`additionalProperties: false`, enums) so a **producer's** output can be checked exactly.
- **Receivers must be lenient:** they ignore unknown fields and keep unknown `reason`, `class` and `state` strings. Each repo also has a test that the receiver accepts an example with one extra field and an unknown reason.

## Who copies what, where

| Repo | Directory | Files | Producer or receiver |
|---|---|---|---|
| **igni-sdk** | `contracts/fleet-queue/` | all (canonical) | receiver: `queued-frame`, `command-queued-line`, `busy-503`, `me-queued` |
| **Fleet** (`igni__cloudvm`) | `crates/gateway/tests/data/contract/` | every file | producer: `queued-frame`, `command-queued-line`, `busy-503`, `me-queued`, `cloud-live-capacity`, `queue-timeout-report`. Receiver: `capacity-doc`. |
| **igni-server** | `tests/fixtures/contract/` | `capacity-doc.*`, `cloud-live-capacity.*`, `queue-timeout-report.*` | producer: `capacity-doc`. Receiver: `cloud-live-capacity`, `queue-timeout-report`. |
| **igni-server portal** | `portal/src/test/contract/` | `cloud-live-capacity.example.json` (its MSW mock of `OrgCloudLive` is built from it) | receiver (through the server) |
| **igni-app** | `clients/tauri/src-tauri/tests/data/contract/` | `queued-frame.*`, `me-queued.*`, `busy-503.*` | receiver (the desktop relay speaks `/v1/connect` itself) |

## The tests each repo adds

| Repo | Test | What it asserts |
|---|---|---|
| all copies | `the_contract_fixtures_match_the_sdk` (name per repo style) | Each copied file equals `igni-sdk` `contracts/fleet-queue/<file>` at the commit pinned in a `contract.lock` file next to the copies (`sdk_commit=<sha>` plus one sha256 per file). CI compares the sha256s, so it needs no network. Updating a copy means updating the lock. |
| **Fleet** | serialization tests | The gateway's own `queued` frame, NDJSON line, 503 body, `/v1/me`, snapshot fields and timeout report, built from fixed inputs, **validate against the schemas** (`jsonschema` crate, dev-dependency). Its capacity-doc parser accepts both `capacity-doc` examples and rejects `schema: 2`. |
| **igni-server** | `tests/test_the_capacity_contract.py` | `GET /v1/platform/capacity`, for the seeded settings of the example, **equals `capacity-doc.example.json`** after JSON normalisation. `CloudLiveReport` parses both `cloud-live-capacity` examples. The timeout route accepts the report example (202). |
| **igni-sdk** | PY `tests/test_the_queue_contract.py`, TS `src/queueContract.test.ts` | `QueueState` parses every `queued-frame` example. `VmState` parses `me-queued` (both). The backoff reads `busy-503` and its `Retry-After`. Python and TypeScript produce the same parsed values. |
| **igni-app** | `cloud/relay/tests.rs`, `cloud/discovery.rs` tests | The relay's fake gateway sends each `queued-frame` example and the shell's snapshot carries the matching `queue`. `VmStatus::parse` keeps `queued` from `me-queued.example.json`. |

## Changing the contract

1. Change the plan's § Contract first, then the schema and examples here.
2. Run `python3 validate.py`.
3. Commit to `igni-sdk` `contracts/fleet-queue/`.
4. Each repo copies the files and bumps its `contract.lock` in the same PR as the code that needs it.

Fields are only ever added. A breaking change is `v: 2` / `schema: 2` and goes through the owner.
