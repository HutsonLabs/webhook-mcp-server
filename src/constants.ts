/** Default port for the webhook HTTP receiver */
export const WEBHOOK_PORT = parseInt(process.env.WEBHOOK_PORT || "3100", 10);

/** Default port for the MCP HTTP transport (if used) */
export const MCP_PORT = parseInt(process.env.MCP_PORT || "3101", 10);

/** Maximum number of events to keep in the in-memory log */
export const MAX_EVENT_LOG = 500;

/** Character limit for MCP tool text responses (to avoid oversized payloads) */
export const CHARACTER_LIMIT = 50_000;
