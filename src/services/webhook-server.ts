import express from "express";
import type { Server } from "node:http";
import type { EventRouter } from "../router.js";
import type { HandlerRegistry } from "../registry.js";
import { WEBHOOK_PORT } from "../constants.js";

export interface WebhookServerResult {
  server: Server | null;
  isPrimary: boolean;
}

/**
 * Lightweight Express server that receives inbound webhook POSTs
 * and hands them to the EventRouter for classification + dispatch.
 *
 * Also exposes internal API endpoints under /internal/ so that
 * secondary MCP instances can proxy state from the primary.
 *
 * Routes:
 *   POST /webhook           – universal inbound endpoint
 *   POST /webhook/:source   – source-hinted endpoint (sets x-webhook-source header)
 *   GET  /health            – health check
 *
 * Internal (used by secondary instances):
 *   GET    /internal/handlers        – list all handlers
 *   PATCH  /internal/handlers/:id    – toggle handler enabled state
 *   GET    /internal/event-log       – query event log
 *   POST   /internal/test-event      – simulate an event
 *   GET    /internal/info            – server info
 */
export function startWebhookServer(
  router: EventRouter,
  registry: HandlerRegistry
): Promise<WebhookServerResult> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  // ── Public webhook endpoints ─────────────────────────────────

  app.post("/webhook", async (req, res) => {
    try {
      const headers = normalizeHeaders(req.headers);
      const { event, results } = await router.process(
        req.body as Record<string, unknown>,
        headers
      );
      res.status(200).json({
        eventId: event.id,
        source: event.key.source,
        event: event.key.event,
        handlersRun: results.length,
        results: results.map((r) => ({
          handlerId: r.handlerId,
          success: r.result.success,
          message: r.result.success ? r.result.message : r.result.error,
        })),
      });
    } catch (err) {
      console.error("[webhook] Error processing event:", err);
      res.status(500).json({ error: "Internal processing error" });
    }
  });

  app.post("/webhook/:source", async (req, res) => {
    try {
      const headers = normalizeHeaders(req.headers);
      headers["x-webhook-source"] = req.params.source;
      const { event, results } = await router.process(
        req.body as Record<string, unknown>,
        headers
      );
      res.status(200).json({
        eventId: event.id,
        source: event.key.source,
        event: event.key.event,
        handlersRun: results.length,
        results: results.map((r) => ({
          handlerId: r.handlerId,
          success: r.result.success,
          message: r.result.success ? r.result.message : r.result.error,
        })),
      });
    } catch (err) {
      console.error("[webhook] Error processing event:", err);
      res.status(500).json({ error: "Internal processing error" });
    }
  });

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", uptime: process.uptime() });
  });

  // ── Internal API for multi-instance coordination ─────────────

  app.get("/internal/handlers", (_req, res) => {
    res.json(registry.listAll());
  });

  app.patch("/internal/handlers/:id", (req, res) => {
    const { enabled } = req.body as { enabled: boolean };
    const success = registry.setEnabled(req.params.id, enabled);
    res.json({ success });
  });

  app.get("/internal/event-log", (req, res) => {
    const source = (req.query.source as string) || undefined;
    const limit = req.query.limit
      ? parseInt(req.query.limit as string, 10)
      : undefined;
    res.json(router.getLog({ source, limit }));
  });

  app.post("/internal/test-event", async (req, res) => {
    try {
      const { source, event, payload } = req.body as {
        source: string;
        event: string;
        payload: Record<string, unknown>;
      };
      const headers: Record<string, string> = {
        "x-webhook-source": source,
        "x-webhook-event": event,
        "x-test-event": "true",
      };
      const { event: evt, results } = await router.process(
        payload ?? {},
        headers
      );
      res.json({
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
      });
    } catch (err) {
      console.error("[webhook] Error processing test event:", err);
      res.status(500).json({ error: "Internal processing error" });
    }
  });

  app.get("/internal/info", (_req, res) => {
    res.json({
      role: "primary",
      webhookEndpoint: `http://localhost:${WEBHOOK_PORT}/webhook`,
      sourceEndpointPattern: `http://localhost:${WEBHOOK_PORT}/webhook/:source`,
      healthEndpoint: `http://localhost:${WEBHOOK_PORT}/health`,
      registeredHandlers: registry.listAll().length,
      uptimeSeconds: Math.floor(process.uptime()),
      webhookServerActive: true,
    });
  });

  // ── Start listening ──────────────────────────────────────────

  return new Promise<WebhookServerResult>((resolve, reject) => {
    const server = app.listen(WEBHOOK_PORT, () => {
      console.error(
        `[webhook] Inbound webhook server listening on http://localhost:${WEBHOOK_PORT}/webhook`
      );
      resolve({ server, isPrimary: true });
    });

    server.on("error", async (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        // Check if the existing server on this port is another instance of ours
        try {
          const res = await fetch(
            `http://localhost:${WEBHOOK_PORT}/health`
          );
          if (res.ok) {
            console.error(
              `[webhook] Port ${WEBHOOK_PORT} is in use by another instance — running as secondary. ` +
                `All tool calls will be proxied to the primary.`
            );
            resolve({ server: null, isPrimary: false });
            return;
          }
        } catch {
          // health check failed — not our server
        }
        console.error(
          `[webhook] Port ${WEBHOOK_PORT} is in use by an unknown service. ` +
            `Webhook HTTP server could not start. Set WEBHOOK_PORT to use a different port.`
        );
        resolve({ server: null, isPrimary: false });
      } else {
        reject(err);
      }
    });
  });
}

/** Lowercase all header keys for consistent access */
function normalizeHeaders(
  raw: Record<string, string | string[] | undefined>
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (val !== undefined) {
      result[key.toLowerCase()] = Array.isArray(val) ? val.join(", ") : val;
    }
  }
  return result;
}
