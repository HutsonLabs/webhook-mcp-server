import express from "express";
import type { Server } from "node:http";
import type { EventRouter } from "../router.js";
import { WEBHOOK_PORT } from "../constants.js";

/**
 * Lightweight Express server that receives inbound webhook POSTs
 * and hands them to the EventRouter for classification + dispatch.
 *
 * Routes:
 *   POST /webhook           – universal inbound endpoint
 *   POST /webhook/:source   – source-hinted endpoint (sets x-webhook-source header)
 *   GET  /health            – health check
 */
export function startWebhookServer(router: EventRouter): Promise<Server> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  // Universal endpoint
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

  // Source-hinted endpoint: POST /webhook/roam, /webhook/github, etc.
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

  // Health check
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", uptime: process.uptime() });
  });

  return new Promise<Server>((resolve, reject) => {
    const server = app.listen(WEBHOOK_PORT, () => {
      console.error(
        `[webhook] Inbound webhook server listening on http://localhost:${WEBHOOK_PORT}/webhook`
      );
      resolve(server);
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        console.error(
          `[webhook] Port ${WEBHOOK_PORT} is already in use. The webhook HTTP server could not start, ` +
            `but the MCP server will continue running. Set WEBHOOK_PORT to use a different port.`
        );
        // Resolve without a server — MCP tools still work, only inbound webhooks are unavailable
        resolve(undefined as unknown as Server);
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
