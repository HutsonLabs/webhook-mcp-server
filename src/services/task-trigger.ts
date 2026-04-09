import { spawn } from "node:child_process";
import type { TaskTrigger, WebhookEvent, TaskTriggerLog } from "../types.js";

const MAX_TRIGGER_LOG = 200;
const triggerLog: TaskTriggerLog[] = [];

/**
 * Trigger one or more Cowork scheduled tasks by shelling out to `claude -p`.
 *
 * Each task is spawned as a detached background process so the webhook
 * response isn't blocked waiting for the full workflow to complete.
 * The event payload is passed as context so the task knows which
 * meeting / event / record to process.
 */
export function triggerScheduledTasks(
  triggers: TaskTrigger[],
  event: WebhookEvent,
  handlerId: string
): void {
  for (const trigger of triggers) {
    const context = buildContext(trigger, event);
    const prompt = [
      `You are running the "${trigger.taskId}" scheduled task, triggered automatically by an inbound webhook.`,
      "",
      "## Event context",
      "```json",
      JSON.stringify(
        {
          eventId: event.id,
          source: event.key.source,
          event: event.key.event,
          receivedAt: event.receivedAt,
          payload: event.payload,
        },
        null,
        2
      ),
      "```",
      "",
      context ? `## Additional context\n${context}\n` : "",
      "Execute the task using the event context above. Follow the task's instructions exactly.",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const child = spawn("claude", ["-p", prompt], {
        detached: true,
        stdio: "ignore",
        env: { ...process.env },
      });

      child.unref();

      const logEntry: TaskTriggerLog = {
        eventId: event.id,
        handlerId,
        taskId: trigger.taskId,
        triggeredAt: new Date().toISOString(),
        pid: child.pid ?? 0,
        status: "spawned",
      };
      appendTriggerLog(logEntry);

      console.error(
        `[task-trigger] Spawned "${trigger.taskId}" (PID ${child.pid}) for event ${event.id}`
      );

      child.on("error", (err) => {
        logEntry.status = "failed";
        logEntry.error = err.message;
        console.error(
          `[task-trigger] Failed to spawn "${trigger.taskId}": ${err.message}`
        );
      });

      child.on("exit", (code) => {
        logEntry.status = code === 0 ? "completed" : "failed";
        if (code !== 0) logEntry.error = `Exited with code ${code}`;
        console.error(
          `[task-trigger] "${trigger.taskId}" (PID ${child.pid}) exited with code ${code}`
        );
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error(`[task-trigger] Error spawning "${trigger.taskId}": ${error}`);
      appendTriggerLog({
        eventId: event.id,
        handlerId,
        taskId: trigger.taskId,
        triggeredAt: new Date().toISOString(),
        pid: 0,
        status: "failed",
        error,
      });
    }
  }
}

/** Get the trigger log, newest first */
export function getTriggerLog(limit?: number): TaskTriggerLog[] {
  const entries = [...triggerLog].reverse();
  return limit ? entries.slice(0, limit) : entries;
}

function buildContext(trigger: TaskTrigger, event: WebhookEvent): string {
  if (!trigger.contextTemplate) return "";
  // Simple mustache-style replacement for common fields
  return trigger.contextTemplate
    .replace(/\{\{eventId\}\}/g, event.id)
    .replace(/\{\{source\}\}/g, event.key.source)
    .replace(/\{\{event\}\}/g, event.key.event)
    .replace(/\{\{receivedAt\}\}/g, event.receivedAt);
}

function appendTriggerLog(entry: TaskTriggerLog): void {
  triggerLog.push(entry);
  if (triggerLog.length > MAX_TRIGGER_LOG) {
    triggerLog.splice(0, triggerLog.length - MAX_TRIGGER_LOG);
  }
}
