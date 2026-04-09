import type { EventHandler, WebhookEvent, HandlerResult } from "../types.js";

/**
 * Handler: roam-recording-summary
 *
 * Triggered when Roam fires a "recording.complete" webhook.
 * Captures the event payload with meeting metadata, then automatically
 * triggers the "roam-to-hubspot" scheduled task via `claude -p`.
 * That task handles the full workflow: pull transcript, match to
 * Google Calendar, create HubSpot notes, and draft a Gmail follow-up.
 */
export const roamRecordingHandler: EventHandler = {
  id: "roam-recording-summary",
  name: "Roam Recording → Meeting Summary",
  description:
    "Captures Roam recording.complete events and triggers the " +
    "roam-to-hubspot scheduled task to create HubSpot notes and draft Gmail follow-ups.",
  eventKey: { source: "roam", event: "recording.complete" },
  enabled: true,
  triggers: [
    {
      taskId: "roam-to-hubspot",
      contextTemplate:
        "This was triggered by a Roam recording.complete webhook for event {{eventId}}. " +
        "Process the most recent Roam recording that matches this event.",
    },
  ],

  async execute(event: WebhookEvent): Promise<HandlerResult> {
    const payload = event.payload;

    // Extract common Roam recording fields (shape may vary by Roam API version)
    const meetingId =
      (payload["meetingId"] as string) ??
      (payload["meeting_id"] as string) ??
      "unknown";
    const meetingName =
      (payload["meetingName"] as string) ??
      (payload["topic"] as string) ??
      "Untitled Meeting";
    const recordingUrl =
      (payload["recordingUrl"] as string) ??
      (payload["recording_url"] as string) ??
      undefined;
    const duration =
      (payload["duration"] as number) ??
      (payload["durationSeconds"] as number) ??
      undefined;

    const participants: string[] = [];
    if (Array.isArray(payload["participants"])) {
      for (const p of payload["participants"] as unknown[]) {
        if (typeof p === "string") participants.push(p);
        else if (p && typeof p === "object" && "email" in p)
          participants.push((p as { email: string }).email);
      }
    }

    console.error(
      `[roam-handler] Recording complete: "${meetingName}" (${meetingId})`
    );

    return {
      success: true,
      message: `Captured Roam recording for "${meetingName}". Ready for downstream processing.`,
      data: {
        meetingId,
        meetingName,
        recordingUrl,
        duration,
        participants,
        receivedAt: event.receivedAt,
      },
    };
  },
};
