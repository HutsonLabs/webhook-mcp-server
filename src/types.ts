/** Identifies the source service and specific event type */
export interface EventKey {
  /** Service name, e.g. "roam", "hubspot", "github" */
  source: string;
  /** Event type, e.g. "recording.complete", "deal.stage_change" */
  event: string;
}

/** A raw inbound webhook payload after initial parsing */
export interface WebhookEvent {
  /** Unique ID for this event instance */
  id: string;
  /** When the event was received (ISO 8601) */
  receivedAt: string;
  /** Parsed source + event key */
  key: EventKey;
  /** Raw payload body from the webhook */
  payload: Record<string, unknown>;
  /** HTTP headers from the inbound request (lowercased keys) */
  headers: Record<string, string>;
}

/** Outcome of processing an event through a handler */
export type HandlerResult =
  | { success: true; message: string; data?: Record<string, unknown> }
  | { success: false; error: string };

/** Configuration for a scheduled task to trigger after a handler runs */
export interface TaskTrigger {
  /** The Cowork scheduled task ID (e.g. "roam-to-hubspot") */
  taskId: string;
  /** Optional extra context appended to the task prompt */
  contextTemplate?: string;
}

/** A registered handler that processes a specific event type */
export interface EventHandler {
  /** Unique handler ID, e.g. "roam-recording-summary" */
  id: string;
  /** Human-readable name */
  name: string;
  /** Description of what this handler does */
  description: string;
  /** The event key this handler responds to */
  eventKey: EventKey;
  /** Whether this handler is currently active */
  enabled: boolean;
  /**
   * Scheduled tasks to trigger after this handler runs successfully.
   * Each entry maps to a Cowork scheduled task ID that will be invoked
   * via `claude -p` with the event payload as context.
   */
  triggers?: TaskTrigger[];
  /** The function that processes the event */
  execute: (event: WebhookEvent) => Promise<HandlerResult>;
}

/** Persisted log entry for a processed event */
export interface EventLogEntry {
  eventId: string;
  receivedAt: string;
  key: EventKey;
  handlerId: string;
  result: HandlerResult;
  durationMs: number;
}

/** Summary info about a registered handler (for MCP tool output) */
export interface HandlerInfo {
  id: string;
  name: string;
  description: string;
  source: string;
  event: string;
  enabled: boolean;
  triggers: string[];
}

/** Log entry for a triggered task */
export interface TaskTriggerLog {
  eventId: string;
  handlerId: string;
  taskId: string;
  triggeredAt: string;
  pid: number;
  status: "spawned" | "completed" | "failed";
  error?: string;
}
