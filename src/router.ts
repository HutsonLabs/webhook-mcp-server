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
   * 5. Fallback to "unknown:unknown"
   *
   * This is intentionally extensible â€” add new classifier branches here.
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

    // 5. Fallback
    return { source: "unknown", event: "unknown" };
  }

  /**
   * Process an inbound webhook request.
   * Returns all handler results (there may be multiple handlers per event).
   */
  async process(
    payload: Record<string, unknown>,
    headers: Record<string, string>
  arıÕµ¥Í”ñì•Ù•¹Ğè]•‰¡½½­Ù•¹ĞíÉ•ÍÕ±ÑÌèì¡…¹‘±•É%èÍÑÉ¥¹œìÉ•ÍÕ±Ğè!…¹‘±•ÉI•ÍÕ±Ğõmtôøì(€€€½¹ÍĞ­•ä€ôÑ¡¥Ì¹±…ÍÍ¥™ä¡Á…å±½…°¡•…‘•ÉÌ¤ì((€€€½¹ÍĞ•Ù•¹Ğè]•‰¡½½­Ù•¹Ğ€ôì(€€€€€¥èÉ…¹‘½µUU% ¤°(€€€€€É••¥Ù•‘Ğè¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤°(€€€€€­•ä°(€€€€€Á…å±½…°(€€€€€¡•…‘•ÉÌ°(€€€ôì((€€€½¹ÍĞ¡…¹‘±•ÉÌ€ôÑ¡¥Ì¹É•¥ÍÑÉä¹•Ñ!…¹‘±•ÉÌ¡­•ä¤ì(€€€½¹ÍĞÉ•ÍÕ±ÑÌèì¡…¹‘±•É%èÍÑÉ¥¹œìÉ•ÍÕ±Ğè!…¹‘±•ÉI•ÍÕ±Ğõmt€ômtì((€€€™½È€¡½¹ÍĞ¡…¹‘±•È½˜¡…¹‘±•ÉÌ¤ì(€€€€€½¹ÍĞÍÑ…ÉĞ€ô…Ñ”¹¹½Ü ¤ì(€€€€€±•ĞÉ•ÍÕ±Ğè!…¹‘±•ÉI•ÍÕ±Ğì(€€€€€ÑÉäì(€€€€€€€É•ÍÕ±Ğ€ô…İ…¥Ğ¡…¹‘±•È¹•á•ÕÑ”¡•Ù•¹Ğ¤ì(€€€€€ô…Ñ €¡•ÉÈ¤ì(€€€€€€€É•ÍÕ±Ğ€ôì(€€€€€€€€€ÍÕ•ÍÌè™…±Í”°(€€€€€€€€€•ÉÉ½Èè•ÉÈ¥¹ÍÑ…¹•½˜ÉÉ½È€ü•ÉÈ¹µ•ÍÍ…”€èMÑÉ¥¹œ¡•ÉÈ¤°(€€€€€€€ôì(€€€€€ô(€€€€€½¹ÍĞ‘ÕÉ…Ñ¥½¹5Ì€ô…Ñ”¹¹½Ü ¤€´ÍÑ…ÉĞì((€€€€€É•ÍÕ±ÑÌ¹ÁÕÍ ¡ì¡…¹‘±•É%è¡…¹‘±•È¹¥°É•ÍÕ±Ğô¤ì((€€€€€€¼¼%˜Ñ¡”¡…¹‘±•ÈÍÕ••‘•…¹¡…ÌÑ…Í¬ÑÉ¥•ÉÌ°™¥É”Ñ¡•´(€€€€€¥˜€¡É•ÍÕ±Ğ¹ÍÕ•ÍÌ€˜˜¡…¹‘±•È¹ÑÉ¥•ÉÌü¹±•¹Ñ ¤ì(€€€€€€€ÑÉ¥•ÉM¡•‘Õ±•‘Q…Í­Ì¡¡…¹‘±•È¹ÑÉ¥•ÉÌ°•Ù•¹Ğ°¡…¹‘±•È¹¥¤ì(€€€€€ô((€€€€€Ñ¡¥Ì¹…ÁÁ•¹‘1½œ¡ì(€€€€€€€•Ù•¹Ñ%è•Ù•¹Ğ¹¥°(€€€€€€€É••¥Ù•‘Ğè•Ù•¹Ğ¹É••¥Ù•‘Ğ°(€€€€€€€­•ä°(€€€€€€€¡…¹‘±•É%è¡…¹‘±•È¹¥°(€€€€€€€É•ÍÕ±Ğ°(€€€€€€€‘ÕÉ…Ñ¥½¹5Ì°(€€€€€ô¤ì(€€€ô((€€€€¼¼%˜¹¼¡…¹‘±•ÉÌµ…Ñ¡•°ÍÑ¥±°±½œ¥Ğ(€€€¥˜€¡¡…¹‘±•ÉÌ¹±•¹Ñ €ôôô€À¤ì(€€€€€Ñ¡¥Ì¹…ÁÁ•¹‘1½œ¡ì(€€€€€€€•Ù•¹Ñ%è•Ù•¹Ğ¹¥°(€€€€€€€É••¥Ù•‘Ğè•Ù•¹Ğ¹É••¥Ù•‘Ğ°(€€€€€€€­•ä°(€€€€€€€¡…¹‘±•É%è€ˆ¡¹½¹”¤ˆ°(€€€€€€€É•ÍÕ±ĞèìÍÕ•ÍÌè™…±Í”°•ÉÉ½Èè€‰9¼¡…¹‘±•ÈÉ•¥ÍÑ•É•™½ÈÑ¡¥Ì•Ù•¹Ğˆô°(€€€€€€€‘ÕÉ…Ñ¥½¹5Ìè€À°(€€€€€ô¤ì(€€€ô((€€€É•ÑÕÉ¸ì•Ù•¹Ğ°É•ÍÕ±ÑÌôì(€ô((€€¼¨¨•ĞÑ¡”•Ù•¹Ğ±½œ°¹•İ•ÍĞ™¥ÉÍĞ¸=ÁÑ¥½¹…±±ä™¥±Ñ•È‰äÍ½ÕÉ”¸€¨¼(€•Ñ1½œ¡½ÁÑ¥½¹ÌüèìÍ½ÕÉ”üèÍÑÉ¥¹œì±¥µ¥Ğüè¹Õµ‰•Èô¤èÙ•¹Ñ1½¹ÑÉåmtì(€€€±•Ğ•¹ÑÉ¥•Ì€ôl¸¸¹Ñ¡¥Ì¹±½t¹É•Ù•ÉÍ” ¤ì(€€€¥˜€¡½ÁÑ¥½¹Ìü¹Í½ÕÉ”¤ì(€€€€€•¹ÑÉ¥•Ì€ô•¹ÑÉ¥•Ì¹™¥±Ñ•È ¡”¤€ôø”¹­•ä¹Í½ÕÉ”€ôôô½ÁÑ¥½¹Ì¹Í½ÕÉ”¤ì(€€€ô(€€€¥˜€¡½ÁÑ¥½¹Ìü¹±¥µ¥Ğ¤ì(€€€€€•¹ÑÉ¥•Ì€ô•¹ÑÉ¥•Ì¹Í±¥” À°½ÁÑ¥½¹Ì¹±¥µ¥Ğ¤ì(€€€ô(€€€É•ÑÕÉ¸•¹ÑÉ¥•Ìì(€ô((€€¼¨¨ÁÁ•¹Ñ¼Ñ¡”•Ù•¹Ğ±½œ°ÑÉ¥µµ¥¹œ½±•¹ÑÉ¥•Ì¥˜½Ù•È5a}Y9Q}1=€¨¼(€ÁÉ¥Ù…Ñ”…ÁÁ•¹‘1½œ¡•¹ÑÉäèÙ•¹Ñ1½¹ÑÉä¤èÙ½¥ì(€€€Ñ¡¥Ì¹±½œ¹ÁÕÍ ¡•¹ÑÉä¤ì(€€€¥˜€¡Ñ¡¥Ì¹±½œ¹±•¹Ñ €ø5a}Y9Q}1=¤ì(€€€€€Ñ¡¥Ì¹±½œ€ôÑ¡¥Ì¹±½œ¹Í±¥” µ5a}Y9Q}1=¤ì(€€€ô(€ô)ô(