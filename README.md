# webhook-mcp-server

An extensible inbound webhook MCP server. Receives events from external services (Roam, HubSpot, GitHub, etc.), classifies them, and routes them to registered handlers. Exposes MCP tools for managing handlers and viewing event history.

Built to be your central automation hub — start with one webhook source and keep layering on new ones without touching the core.

## Architecture

```
External Services          webhook-mcp-server                    MCP Clients
─────────────────    ┌─────────────────────────────┐    ──────────────────
                     │                             │
 Roam ──POST──►      │  Express HTTP     Handler   │    ◄── webhook_list_handlers
 HubSpot ──POST──►   │  (:3100/webhook)  Registry  │    ◄── webhook_event_log
 GitHub ──POST──►    │       │               │     │    ◄── webhook_toggle_handler
                     │       ▼               │     │    ◄── webhook_test_event
                     │  Event Router ────────┘     │    ◄── webhook_server_info
                     │       │                     │
                     │       ▼                     │
                     │  Handler Pipeline           │
                     │  (roam-recording, etc.)     │
                     │                             │
                     └─────────────────────────────┘
```

## Quick Start

```bash
bun install
bun run build
bun start
```

The server starts two services:
- **Webhook receiver** on `http://localhost:3100/webhook`
- **MCP server** via stdio (default) or HTTP (set `TRANSPORT=http`)

## Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/webhook` | POST | Universal inbound webhook |
| `/webhook/:source` | POST | Source-hinted endpoint (e.g., `/webhook/roam`) |
| `/health` | GET | Health check |

## MCP Tools

| Tool | Description |
|------|-------------|
| `webhook_list_handlers` | List all registered event handlers |
| `webhook_toggle_handler` | Enable/disable a handler by ID |
| `webhook_event_log` | View recent events and handler results |
| `webhook_test_event` | Simulate an event for testing |
| `webhook_server_info` | Show server status, endpoints, and handler count |

## Extending: Add a New Webhook Source

Adding a new external service takes three steps. Here's a walkthrough using a hypothetical "Slack message posted" example.

### Step 1: Create the handler

Create a new file in `src/handlers/`. Every handler implements the `EventHandler` interface from `types.ts`:

```typescript
// src/handlers/slack-message.ts
import type { EventHandler, WebhookEvent, HandlerResult } from "../types.js";

export const slackMessageHandler: EventHandler = {
  // Unique ID — used by MCP tools to reference this handler
  id: "slack-message-posted",

  // Human-readable name and description (shown in webhook_list_handlers)
  name: "Slack Message → Log",
  description: "Captures new Slack messages and logs them for review.",

  // The event key this handler responds to.
  // Must match what the classifier in router.ts produces.
  eventKey: { source: "slack", event: "message.posted" },

  // Toggle on/off without unregistering
  enabled: true,

  // The actual logic. Receives the full WebhookEvent with payload + headers.
  async execute(event: WebhookEvent): Promise<HandlerResult> {
    const channel = event.payload["channel"] as string ?? "unknown";
    const text = event.payload["text"] as string ?? "";

    // Do your thing here — call an API, write to a DB, trigger a workflow, etc.
    console.error(`[slack-handler] Message in #${channel}: ${text}`);

    // Return a result. `data` is optional and shows up in the event log.
    return {
      success: true,
      message: `Captured message in #${channel}`,
      data: { channel, text },
    };
  },
};
```

**Key points:**
- `eventKey.source` + `eventKey.event` must match what the router's classifier outputs for this webhook source.
- `execute()` is async — do whatever you need (HTTP calls, DB writes, etc.).
- Return `{ success: true, message, data }` on success or `{ success: false, error }` on failure.
- The handler is automatically retried zero times — if you need retries, implement them in `execute()`.

### Step 2: Register the handler

Export it from the handlers barrel file and register it in the main entry point:

```typescript
// src/handlers/index.ts
export { roamRecordingHandler } from "./roam-recording.js";
export { slackMessageHandler } from "./slack-message.js";  // ← add this
```

```typescript
// src/index.ts (in the Bootstrap section)
import { roamRecordingHandler, slackMessageHandler } from "./handlers/index.js";

registry.register(roamRecordingHandler);
registry.register(slackMessageHandler);  // ← add this
```

### Step 3: Add a classifier (if needed)

The event router in `src/router.ts` auto-classifies inbound payloads. It checks these in order:

1. **Explicit headers** — `x-webhook-source` + `x-webhook-event` (works for any service)
2. **Roam** — payload has an `event` field matching known Roam events
3. **HubSpot** — payload has a `subscriptionType` field
4. **GitHub** — request has an `x-github-event` header
5. **Fallback** — `unknown:unknown`

If your new source sends a distinctive header or payload shape, add a branch to `classify()` in `router.ts`:

```typescript
// src/router.ts — inside classify()

// Add after the GitHub block:

// 5. Slack — has a `type` field and `event` nested object
if (
  payload["type"] === "event_callback" &&
  typeof (payload["event"] as Record<string, unknown>)?.["type"] === "string"
) {
  const slackEvent = (payload["event"] as Record<string, unknown>)["type"] as string;
  return { source: "slack", event: `message.${slackEvent}` };
}
```

**Alternatively**, skip the classifier entirely — just point your webhook URL to `/webhook/slack` (the source-hinted endpoint) and set the `x-webhook-event` header on the sending side. The explicit-header classifier picks it up automatically.

### Step 4: Rebuild and test

```bash
bun run build
bun start

# In another terminal, simulate the event:
curl -X POST http://localhost:3100/webhook \
  -H "Content-Type: application/json" \
  -H "x-webhook-source: slack" \
  -H "x-webhook-event: message.posted" \
  -d '{"channel": "general", "text": "Hello world"}'
```

Or use the MCP tool:
```
webhook_test_event({ source: "slack", event: "message.posted", payload: { channel: "general", text: "Hello world" } })
```

## Extending: More Examples

### HubSpot deal stage change
```typescript
eventKey: { source: "hubspot", event: "deal.propertyChange" }
```
HubSpot sends `subscriptionType: "deal.propertyChange"` — the built-in classifier already handles this.

### GitHub PR merged
```typescript
eventKey: { source: "github", event: "pull_request.closed" }
```
GitHub sends `x-github-event: pull_request` with `action: "closed"` in the payload — the classifier combines them.

### Custom / generic service
Point the webhook at `/webhook/myservice` and set `x-webhook-event: something.happened` as a header. No classifier changes needed.

## Handler Interface Reference

```typescript
interface EventHandler {
  id: string;                  // Unique ID (e.g., "roam-recording-summary")
  name: string;                // Display name
  description: string;         // What this handler does
  eventKey: EventKey;          // { source: string, event: string }
  enabled: boolean;            // Active or paused
  execute: (event: WebhookEvent) => Promise<HandlerResult>;
}

interface WebhookEvent {
  id: string;                  // UUID for this event instance
  receivedAt: string;          // ISO 8601 timestamp
  key: EventKey;               // Classified source + event
  payload: Record<string, unknown>;  // Raw webhook body
  headers: Record<string, string>;   // Lowercased HTTP headers
}

type HandlerResult =
  | { success: true; message: string; data?: Record<string, unknown> }
  | { success: false; error: string };
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `WEBHOOK_PORT` | `3100` | Inbound webhook HTTP port |
| `MCP_PORT` | `3101` | MCP HTTP transport port (when `TRANSPORT=http`) |
| `TRANSPORT` | `stdio` | MCP transport: `stdio` or `http` |

## Claude Desktop Setup

Add the following to your `claude_desktop_config.json` (typically at `~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "webhook-mcp-server": {
      "command": "bun",
      "args": ["/your/full/path/webhook-mcp-server/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop after saving. The `webhook_*` MCP tools should then appear.

## Connecting to Roam

1. In your Roam workspace settings, add a webhook URL: `http://your-server:3100/webhook/roam`
2. Subscribe to `recording.complete` events
3. The `roam-recording-summary` handler captures incoming events
4. Use `webhook_event_log` via MCP to see captured recordings

## Testing

```bash
# Simulate a Roam recording event
curl -X POST http://localhost:3100/webhook \
  -H "Content-Type: application/json" \
  -d '{"event": "recording.complete", "meetingName": "Test Meeting", "meetingId": "abc123"}'

# Check the event log
# (via MCP tool: webhook_event_log)
```

## License

MIT
