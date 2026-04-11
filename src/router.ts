import { randomUUID } from "node:crypto";
import type { WebhookEvent, EventLogEntry, HandlerResult } from "./types.js";
import type { HandlerRegistry } from "./registry.js";
import { MAX_EVENT_LOG } from "./constants.js";
import { triggerScheduledTasks } from "./services/task-trigger.js";

/**
 * Routes inbound webhook payloads to the appropriate registered handlers
 * and maintains an in-memory event log.
 */
export class EventRouter {
  private log: EventLogEntry[] = [];

  constructor(private registry: HandlerRegistry) {}

  /**
   * Classify an inbound webhook payload into a source + event key.
   *
   * Strategy (in order):
   * 1. Explicit `x-webhook-source` and `x-webhook-event` headers
   * 2. Roam: payload has `event` field matching known Roam events
   * 3. HubSpot: payload has `subscriptionType`
   * 4. GitHub: `x-github-event` header
   * 5. Jira Cloud: payload has `webhookEvent`
   * 6. Fallback to "unknown:unknown"
   *
   * This is intentionally extensible — add new classifier branches here.
   */
  classify(
    payload: Record<string, unknown>,
    headers: Record<string, string>
  ): { source: string; event: string } {
    // 1. Explicit headers (any service can use these)
    const explicitSource = headers["x-webhook-source"];
    const explicitEvent = headers["x-webhook-event"];
    if (explicitSource && explicitEvent) {
      return { source: explicitSource, event: explicitEvent };
    }

    // 2. Roam events
    const roamEvents = [
      "recording.complete",
      "recording.started",
      "transcript.ready",
      "meeting.ended",
    ];
    if (
      typeof payload["event"] === "string" &&
      roamEvents.includes(payload["event"] as string)
    ) {
      return { source: "roam", event: payload["event"] as string };
    }

    // 3. HubSpot subscription events
    if (typeof payload["subscriptionType"] === "string") {
      return {
        source: "hubspot",
        event: payload["subscriptionType"] as string,
      };
    }

    // 4. GitHub via header
    const ghEvent = headers["x-github-event"];
    if (ghEvent) {
      const action =
        typeof payload["action"] === "string"
          ? `.${payload["action"]}`
          : "";
      return { source: "github", event: `${ghEvent}${action}` };
    }

    // 5. Jira Cloud webhooks — payload has a `webhookEvent` field
    //    Jira sends values like "jira:issue_updated"; strip the "jira:" prefix
    //    since the source field already identifies the service.
    if (typeof payload["webhookEvent"] === "string") {
      const raw = payload["webhookEvent"] as string;
      const event = raw.startsWith("jira:") ? raw.slice(5) : raw;
      return {
        source: "jira",
        event,
      };
    }

    // 6. Fallback
    return { source: "unknown", event: "unknown" };
  }

  /**
   * Process an inbound webhook request.
   * Returns all handler results (there may be multiple handlers per event).
   */
  async process(
    payload: Record<string, unknown>,
    headers: Record<string, string>
  ): Promise<{
    event: WebhookEvent;
    results: Array<{ handlerId: string; result: HandlerResult }>;
  }> {
    const key = this.classify(payload, headers);

    const event: WebhookEvent = {
      id: randomUUID(),
      receivedAt: new Date().toISOString(),
      key,
      payload,
      headers,
    };

    const handlers = this.registry.NettHandlers(key);
    const results: Array<{ handlerId: string; result: HandlerResult }> = [];

    for (const handler of handlers) {
      const start = Date.now();
      let result: HandlerResult;
      try {
        result = await handler.execute(event);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        result = { success: false, error: `Handler threw: ${error}` };
      }
      const durationMs = Date.now() - start;

      results.push({ handlerId: handler.id, result });

      // Append to the in-memory event log
      this.log.push({
        eventId: event.id,
        receivedAt: event.receivedAt,
        key: event.key,
        handlerId: handler.id,
        result,
        durationMs,
      });

      // If the handler succeeded and has task triggers, fire them
      if (result.success && handler.triggers?.length) {
        triggerScheduledTasks(handler.triggers, event, handler.id);
      }
    }

    // Trim the log if it exceeds the maximum size
    if (this.log.length > MAX_EVENT_LOG) {
      this.log = this.log.slice(this.log.length - MAX_EVENT_LOG);
    }

    // If no handlers matched, still log it
    if (handlers.length === 0) {
      this.log.push({
        eventId: event.id,
        receivedAt: event.receivedAt,
        key: event.key,
        handlerId: "(no handler)",
        result: {
          success: false,
          error: `No registered handler for ${key.source}:${key.event}`,
        },
        durationMs: 0,
      });
    }

    return { event, results };
  }

  /** Get filtered event log entries, newest first. Optionally filter by source and limit count. */
  getLog(options?: { source?: string; limit?: number }): EventLogEntry[] {
    let entries = [...this.log].reverse();
    if (options?.source) {
      entries = entries.filter((e) => e.key.source === options.source);
    }
    if (options?.limit) {
      entries = entries.slice(0, options.limit);
    }
    return entries;
  }
}
