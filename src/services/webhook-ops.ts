import type { HandlerInfo, EventLogEntry } from "../types.js";
import type { HandlerRegistry } from "../registry.js";
import type { EventRouter } from "../router.js";
import { WEBHOOK_PORT } from "../constants.js";

// ── Shared result types ────────────────────────────────────────

export interface TestEventResult {
  [key: string]: unknown;
  eventId: string;
  source: string;
  event: string;
  handlersRun: number;
  results: Array<{
    handlerId: string;
    success: boolean;
    message: string;
    data?: Record<string, unknown>;
  }>;
}

export interface ServerInfoResult {
  [key: string]: unknown;
  role: "primary" | "secondary";
  webhookEndpoint: string;
  sourceEndpointPattern: string;
  healthEndpoint: string;
  registeredHandlers: number;
  uptimeSeconds: number;
  webhookServerActive: boolean;
}

// ── Interface ──────────────────────────────────────────────────

export interface WebhookOps {
  listHandlers(): Promise<HandlerInfo[]>;
  toggleHandler(handlerId: string, enabled: boolean): Promise<boolean>;
  getEventLog(options?: {
    source?: string;
    limit?: number;
  }): Promise<EventLogEntry[]>;
  testEvent(
    source: string,
    event: string,
    payload: Record<string, unknown>
  ): Promise<TestEventResult>;
  serverInfo(): Promise<ServerInfoResult>;
}

// ── Primary: direct access to registry + router ────────────────

export class LocalWebhookOps implements WebhookOps {
  constructor(
    private registry: HandlerRegistry,
    private router: EventRouter
  ) {}

  async listHandlers(): Promise<HandlerInfo[]> {
    return this.registry.listAll();
  }

  async toggleHandler(handlerId: string, enabled: boolean): Promise<boolean> {
    return this.registry.setEnabled(handlerId, enabled);
  }

  async getEventLog(options?: {
    source?: string;
    limit?: number;
  }): Promise<EventLogEntry[]> {
    return this.router.getLog(options);
  }

  async testEvent(
    source: string,
    event: string,
    payload: Record<string, unknown>
  ): Promise<TestEventResult> {
    const headers: Record<string, string> = {
      "x-webhook-source": source,
      "x-webhook-event": event,
      "x-test-event": "true",
    };
    const { event: evt, results } = await this.router.process(
      payload,
      headers
    );
    return {
      eventId: evt.id,
      source: evt.key.source,
      event: evt.key.event,
      handlersRun: results.length,
      results: results.map((r) => ({
        handlerId: r.handlerId,
        success: r.result.success,
        message: r.result.success ? r.result.message : r.result.error,
        data: r.result.success ? r.result.data : undefined,
      })),
    };
  }

  async serverInfo(): Promise<ServerInfoResult> {
    return {
      role: "primary",
      webhookEndpoint: `http://localhost:${WEBHOOK_PORT}/webhook`,
      sourceEndpointPattern: `http://localhost:${WEBHOOK_PORT}/webhook/:source`,
      healthEndpoint: `http://localhost:${WEBHOOK_PORT}/health`,
      registeredHandlers: this.registry.listAll().length,
      uptimeSeconds: Math.floor(process.uptime()),
      webhookServerActive: true,
    };
  }
}

// ── Secondary: proxy all calls to the primary's HTTP API ───────

export class RemoteWebhookOps implements WebhookOps {
  private baseUrl: string;

  constructor(port: number = WEBHOOK_PORT) {
    this.baseUrl = `http://localhost:${port}`;
  }

  async listHandlers(): Promise<HandlerInfo[]> {
    const res = await fetch(`${this.baseUrl}/internal/handlers`);
    if (!res.ok) throw new Error(`Primary returned ${res.status}`);
    return (await res.json()) as HandlerInfo[];
  }

  async toggleHandler(handlerId: string, enabled: boolean): Promise<boolean> {
    const res = await fetch(
      `${this.baseUrl}/internal/handlers/${encodeURIComponent(handlerId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      }
    );
    if (!res.ok) throw new Error(`Primary returned ${res.status}`);
    const data = (await res.json()) as { success: boolean };
    return data.success;
  }

  async getEventLog(options?: {
    source?: string;
    limit?: number;
  }): Promise<EventLogEntry[]> {
    const params = new URLSearchParams();
    if (options?.source) params.set("source", options.source);
    if (options?.limit) params.set("limit", String(options.limit));
    const qs = params.toString();
    const res = await fetch(
      `${this.baseUrl}/internal/event-log${qs ? `?${qs}` : ""}`
    );
    if (!res.ok) throw new Error(`Primary returned ${res.status}`);
    return (await res.json()) as EventLogEntry[];
  }

  async testEvent(
    source: string,
    event: string,
    payload: Record<string, unknown>
  ): Promise<TestEventResult> {
    const res = await fetch(`${this.baseUrl}/internal/test-event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, event, payload }),
    });
    if (!res.ok) throw new Error(`Primary returned ${res.status}`);
    return (await res.json()) as TestEventResult;
  }

  async serverInfo(): Promise<ServerInfoResult> {
    const res = await fetch(`${this.baseUrl}/internal/info`);
    if (!res.ok) throw new Error(`Primary returned ${res.status}`);
    const primary = (await res.json()) as ServerInfoResult;
    return {
      ...primary,
      role: "secondary",
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}
