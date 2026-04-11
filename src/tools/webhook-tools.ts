import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { HandlerRegistry } from "../registry.js";
import type { EventRouter } from "../router.js";
import { WEBHOOK_PORT, CHARACTER_LIMIT } from "../constants.js";

/**
 * Register all MCP tools for webhook + handler management.
 *
 * Tools:
 *   webhook_list_handlers    — list all registered event handlers
 *   webhook_toggle_handler   — enable/disable a handler
 *   webhook_event_log        — view recent inbound events and handler results
 *   webhook_test_event       — simulate an inbound event for testing
 *   webhook_server_info      — show server status and endpoint URLs
 */
export function registerWebhookTools(
  server: McpServer,
  registry: HandlerRegistry,
  router: EventRouter
): void {
  // ── LIST HANDLERS ─────────────────────────────────────────────
  server.registerTool(
    "webhook_list_handlers",
    {
      title: "List Webhook Handlers",
      description: `List all registered event handlers with their source, event type, and enabled status.

Returns:
  {
    "handlers": [
      {
        "id": string,
        "name": string,
        "description": string,
        "source": string,
        "event": string,
        "enabled": boolean
      }
    ],
    "total": number
  }

Examples:
  - "What handlers are registered?" -> webhook_list_handlers()
  - "Show me all event handlers" -> webhook_list_handlers()`,
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const handlers = registry.listAll();
      const output = { handlers, total: handlers.length };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
      };
    }
  );

  // ── TOGGLE HANDLER ────────────────────────────────────────────
  const ToggleSchema = z
    .object({
      handler_id: z
        .string()
        .min(1)
        .describe("The unique ID of the handler to enable or disable"),
      enabled: z.boolean().describe("Set to true to enable, false to disable"),
    })
    .strict();

  server.registerTool(
    "webhook_toggle_handler",
    {
      title: "Toggle Webhook Handler",
      description: `Enable or disable a specific event handler by ID.

Args:
  - handler_id (string): The handler's unique ID (from webhook_list_handlers)
  - enabled (boolean): true to enable, false to disable

Returns:
  { "handler_id": string, "enabled": boolean, "success": boolean }

Examples:
  - "Disable the Roam handler" -> webhook_toggle_handler({ handler_id: "roam-recording-summary", enabled: false })`,
      inputSchema: ToggleSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (params: z.infer<typeof ToggleSchema>) => {
      const success = registry.setEnabled(params.handler_id, params.enabled);
      const output = {
        handler_id: params.handler_id,
        enabled: params.enabled,
        success,
      };
      const text = success
        ? `Handler "${params.handler_id}" is now ${params.enabled ? "enabled" : "disabled"}.`
        : `Handler "${params.handler_id}" not found. Use webhook_list_handlers to see available IDs.`;
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: output,
      };
    }
  );

  // ── EVENT LOG ─────────────────────────────────────────────────
  const EventLogSchema = z
    .object({
      source: z
        .string()
        .optional()
        .describe("Filter by source (e.g. 'roam', 'github'). Omit for all sources."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(20)
        .describe("Maximum log entries to return (default 20)"),
    })
    .strict();

  server.registerTool(
    "webhook_event_log",
    {
      title: "View Webhook Event Log",
      description: `View recent inbound webhook events and their handler results, newest first.

Args:
  - source (string, optional): Filter to a specific source like "roam" or "github"
  - limit (number, optional): Max entries to return (default 20, max 100)

Returns:
  {
    "entries": [
      {
        "eventId": string,
        "receivedAt": string,
        "source": string,
        "event": string,
        "handlerId": string,
        "success": boolean,
        "message": string,
        "durationMs": number
      }
    ],
    "total": number
  }`,
      inputSchema: EventLogSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (params: z.infer<typeof EventLogSchema>) => {
      const entries = router.getLog({
        source: params.source,
        limit: params.limit,
      });
      const formatted = entries.map((e) => ({
        eventId: e.eventId,
        receivedAt: e.receivedAt,
        source: e.key.source,
        event: e.key.event,
        handlerId: e.handlerId,
        success: e.result.success,
        message: e.result.success ? e.result.message : e.result.error,
        durationMs: e.durationMs,
      }));

      let text = JSON.stringify({ entries: formatted, total: formatted.length }, null, 2);
      if (text.length > CHARACTER_LIMIT) {
        const trimmed = formatted.slice(0, Math.ceil(formatted.length / 2));
        text = JSON.stringify(
          {
            entries: trimmed,
            total: trimmed.length,
            truncated: true,
            message: `Showing ${trimmed.length} of ${formatted.length} entries. Use a smaller limit or filter by source.`,
          },
          null,
          2
        );
      }

      return {
        content: [{ type: "text" as const, text }],
        structuredContent: { entries: formatted, total: formatted.length },
      };
    }
  );

  // ── TEST EVENT ────────────────────────────────────────────────
  const TestEventSchema = z
    .object({
      source: z.string().min(1).describe("Source service name (e.g. 'roam')"),
      event: z.string().min(1).describe("Event type (e.g. 'recording.complete')"),
      payload: z
        .record(z.unknown())
        .default({})
        .describe("Simulated payload body (JSON object)"),
    })
    .strict();

  server.registerTool(
    "webhook_test_event",
    {
      title: "Test Webhook Event",
      description: `Simulate an inbound webhook event for testing purposes. The event is processed through the normal routing and handler pipeline.

Args:
  - source (string): Source service name (e.g. "roam", "github")
  - event (string): Event type (e.g. "recording.complete")
  - payload (object, optional): Simulated payload body

Returns:
  { "eventId": string, "handlersRun": number, "results": [...] }

Examples:
  - "Test the Roam handler" -> webhook_test_event({ source: "roam", event: "recording.complete", payload: { meetingName: "Test Meeting" } })`,
      inputSchema: TestEventSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (params: z.infer<typeof TestEventSchema>) => {
      const headers: Record<string, string> = {
        "x-webhook-source": params.source,
        "x-webhook-event": params.event,
        "x-test-event": "true",
      };
      const { event, results } = await router.process(
        params.payload as Record<string, unknown>,
        headers
      );
      const output = {
        eventId: event.id,
        source: event.key.source,
        event: event.key.event,
        handlersRun: results.length,
        results: results.map((r) => ({
          handlerId: r.handlerId,
          success: r.result.success,
          message: r.result.success ? r.result.message : r.result.error,
          data: r.result.success ? r.result.data : undefined,
        })),
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
      };
    }
  );

  // ── SERVER INFO ───────────────────────────────────────────
  server.registerTool(
    "webhook_server_info",
    {
      title: "Webhook Server Info",
      description: `Show the webhook server's status, endpoint URLs, and registered handler count.

Returns:
  {
    "webhookEndpoint": string,
    "sourceEndpointPattern": string,
    "healthEndpoint": string,
    "registeredHandlers": number,
    "uptimeSeconds": number
  }`,
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const output = {
        webhookEndpoint: `http://localhost:${WEBHOOK_PORT}/webhook`,
        sourceEndpointPattern: `http://localhost:${WEBHOOK_PORT}/webhook/:source`,
        healthEndpoint: `http://localhost:${WEBHOOK_PORT}/health`,
        registeredHandlers: registry.listAll().length,
        uptimeSeconds: Math.floor(process.uptime()),
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
      };
    }
  );
}
