#!/usr/bin/env node
/**
 * webhook-mcp-server
 *
 * An extensible inbound webhook MCP server. It runs two services:
 *
 *   1. An Express HTTP server (port 3100 by default) that receives
 *      webhook POSTs from external services (Roam, HubSpot, GitHub, etc.)
 *
 *   2. An MCP server (stdio or streamable HTTP) that exposes tools for
 *      listing handlers, viewing the event log, toggling handlers,
 *      and simulating test events.
 *
 * Multi-instance support:
 *   When multiple MCP clients (e.g. Claude Desktop + Claude Code) connect,
 *   each spawns its own process. The first to bind the webhook port becomes
 *   the "primary" and owns the HTTP server + state. Subsequent instances
 *   detect the existing primary and run as "secondaries", proxying all
 *   tool calls to the primary's internal API so state is shared.
 *
 * To add a new event source:
 *   1. Create a handler in src/handlers/ implementing EventHandler
 *   2. Import it here and register it with the registry
 *   3. If needed, add a classifier branch in router.ts
 *
 * Environment variables:
 *   WEBHOOK_PORT  — inbound webhook port (default 3100)
 *   MCP_PORT      — MCP HTTP transport port (default 3101, only used with TRANSPORT=http)
 *   TRANSPORT     — "stdio" (default) or "http"
 */

import type { Server } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";

import { HandlerRegistry } from "./registry.js";
import { EventRouter } from "./router.js";
import { startWebhookServer } from "./services/webhook-server.js";
import {
  LocalWebhookOps,
  RemoteWebhookOps,
} from "./services/webhook-ops.js";
import { registerWebhookTools } from "./tools/webhook-tools.js";
import { MCP_PORT } from "./constants.js";

// Import handlers
import {
  roamRecordingHandler,
  jiraKbRevisionHandler,
} from "./handlers/index.js";

// ── Bootstrap ────────────────────────────────────────────
const registry = new HandlerRegistry();
const router = new EventRouter(registry);

// Register handlers (add new ones here as you build them)
registry.register(roamRecordingHandler);
registry.register(jiraKbRevisionHandler);

// Create MCP server
const mcpServer = new McpServer({
  name: "webhook-mcp-server",
  version: "1.0.0",
});

// ── Start services ──────────────────────────────────────────────

// Track servers for graceful shutdown
let webhookServer: Server | null = null;

async function start(): Promise<void> {
  const transport = process.env.TRANSPORT || "stdio";

  // 1. Start the webhook HTTP server to determine primary vs secondary role
  const { server, isPrimary } = await startWebhookServer(router, registry);
  webhookServer = server;

  // 2. Create the appropriate ops layer based on role
  const ops = isPrimary
    ? new LocalWebhookOps(registry, router)
    : new RemoteWebhookOps();

  // 3. Register MCP tools (backed by local state or proxied to primary)
  registerWebhookTools(mcpServer, ops);

  // 4. Connect MCP transport
  if (transport === "http") {
    const app = express();
    app.use(express.json());

    app.post("/mcp", async (req, res) => {
      const mcpTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => mcpTransport.close());
      await mcpServer.connect(mcpTransport);
      await mcpTransport.handleRequest(req, res, req.body);
    });

    app.listen(MCP_PORT, () => {
      console.error(
        `[mcp] MCP server running on http://localhost:${MCP_PORT}/mcp`
      );
    });
  } else {
    const stdioTransport = new StdioServerTransport();
    await mcpServer.connect(stdioTransport);
    console.error("[mcp] MCP server running via stdio");
  }

  // 5. Log startup summary
  const role = isPrimary ? "primary" : "secondary";
  const handlers = registry
    .listAll()
    .map((h) => `${h.id} (${h.source}:${h.event})`)
    .join(", ");
  console.error(
    `[webhook-mcp-server] Started as ${role} with handlers: ${handlers}`
  );
}

// ── Graceful shutdown ──────────────────────────────────────────
function shutdown(): void {
  console.error("[webhook-mcp-server] Shutting down...");

  if (webhookServer) {
    webhookServer.close(() => {
      console.error("[webhook] HTTP server closed.");
    });
  }

  mcpServer.close().catch(() => {});

  // Give connections a moment to drain, then force exit
  setTimeout(() => process.exit(0), 2000);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

start().catch((err) => {
  console.error("[webhook-mcp-server] Fatal startup error:", err);
  process.exit(1);
});
