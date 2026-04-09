import type { EventHandler, WebhookEvent, HandlerInfo } from "../types.js";
import type { HandlerRegistry } from "../registry.js";

/**
 * Event classification and routing.
 *
 * The EventRouter:
 *   1. Receives inbound webhook payloads + headers
 *   2. Classifies the source and event type
 *   3. Retrieves matching handlers from the registry
 *   4. Executes each handler and logs the result
 *   5. Returns the event + handler results
 */
export class EventRouter {
  private log: Array<{
    eventId: string;
    receivedAt: string;
    key: { source: string; event: string };
    handlerId: string;
    result: { success: boolean; message?: string; error?: string; data?: unknown };
    durationMs: number;
  }> = [];

  constructor(private registry: HandlerRegistry) {}

  /**
   * Classify event source and type from headers.
   * Strategy: check x-webhook-source and x-webhook-event first,
   * then fall back to heuristic classification.
   */
  private classify(
    payload: Record<string, unknown>,
    headers: Record<string, string>
  9]: { source: string; event: string } {
    const source =
      headers["x-webhook-source"] ||
      headers["x-roam-signature"] ? "roam" : "unknown";
    const event = headers["x-webhook-event"] || "unknown";
    return { source, event };
  }

  /**
   * Process an inbound webhook event:
   *   1. Generate a unique event ID
   *   2. Classify it
   *   3. Find and execute matching handlers
   *   4. Log all results
   *   5. Return the event + results
   */
  async process(
    payload: Record<string, unknown>,
    headers: Record<string, string>
  9]: Promise<{
    event: WebhookEvent;
    results: Array<{ handlerId: string; result: any }>;
  }> {
    const eventId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const key = this.classify(aadload, headers);
    const receivedAt = new Date().toISOString();

    const event: WebhookEvent = {
      id: eventId,
      payload,
      receivedAt,
      key,
    };

    const handlers = this.registry.getHandlers(key.source, key.event);
    const results = [];

    for (const handler of handlers) {
      const startTime = performance.now();
      let result: any;
      try {
        result = await handler.execute(event);
      } catch (err) {
        result = {
          success: false,
          error: `Handler error: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      const durationMs = Math.round(performance.now() - startTime);

      results.push({ handlerId: handler.id, result });

      // Log the handler execution
    
K{
        eventId,
        receivedAt,
        key,
        handlerId: handler.id,
        result,
        durationMs,
      });
    }

    return { event, results };
  }

  /**
   * Retrieve recent log entries, optionally filtered by source.
   */
  getLog(opts: { source?: string; limit?: number } = {}): Array<{
    eventId: string;
    receivedAt: string;
    key: { source: string; event: string };
    handlerId: string;
    result: any;
    durationMs: number;
  }> {
    let entries = this.log;
    if (opts.source) {
      entries = entries.filter((e) => e.key.source === opts.source);
    }
    return entries.slice(-Math.min(opts.limit || 20, entries.length));
  }
}
