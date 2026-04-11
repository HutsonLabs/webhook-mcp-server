import type { EventHandler, WebhookEvent, HandlerResult } from "../types.js";

/**
 * Handler: jira-kb-revision
 *
 * Triggered when Jira fires a "jira:issue_updated" webhook for an issue
 * under the KB epic QF-7447. Specifically, it looks for issues that have
 * been transitioned back to "To Do" — which signals that Emily Nava has
 * finished her review and the article needs revisions based on her
 * Confluence comments.
 *
 * When matched, it triggers the "kb-article-reviser" scheduled task,
 * passing along the issue key and transition details as context.
 */

const KB_EPIC_KEY = "QF-7447";

export const jiraKbRevisionHandler: EventHandler = {
  id: "jira-kb-revision",
  name: "Jira KB Issue → Article Reviser",
  description:
    "Detects when a KB article issue under epic QF-7447 is transitioned " +
    "back to To Do (revision requested) and triggers the kb-article-reviser " +
    "scheduled task to process Emily's Confluence feedback.",
  eventKey: { source: "jira", event: "issue_updated" },
  enabled: true,
  triggers: [
    {
      taskId: "kb-article-reviser",
      contextTemplate:
        "This was triggered by a Jira webhook for event {{eventId}}. " +
        "An issue under the KB epic QF-7447 was transitioned back to To Do, " +
        "indicating Emily has left review comments on the Confluence page. " +
        "Process the issue identified in the event payload below.",
    },
  ],

  async execute(event: WebhookEvent): Promise<HandlerResult> {
    const payload = event.payload;

    // Extract issue details from the Jira webhook payload
    const issue = payload["issue"] as Record<string, unknown> | undefined;
    if (!issue) {
      return { success: false, error: "No issue found in webhook payload" };
    }

    const fields = issue["fields"] as Record<string, unknown> | undefined;
    const issueKey = (issue["key"] as string) ?? "unknown";
    const summary = (fields?.["summary"] as string) ?? "untitled";

    // Check if this issue belongs to the KB epic
    const epicLink = fields?.["customfield_10014"] as string | undefined; // Epic Link field
    const epicName = fields?.["customfield_10011"] as string | undefined; // Epic Name field
    const parentKey = (
      fields?.["parent"] as Record<string, unknown> | undefined
    )?.["key"] as string | undefined;

    const isKbEpicIssue =
      epicLink === KB_EPIC_KEY ||
      parentKey === KB_EPIC_KEY ||
      epicName?.includes("Knowledge Base");

    if (!isKbEpicIssue) {
      return {
        success: false,
        error: `Issue ${issueKey} is not under epic ${KB_EPIC_KEY} — skipping.`,
      };
    }

    // Check the changelog for a transition TO "To Do" status category
    const changelog = payload["changelog"] as
      | Record<string, unknown>
      | undefined;
    const items = (changelog?.["items"] as unknown[]) ?? [];

    let transitionedToTodo = false;
    for (const item of items) {
      const change = item as Record<string, unknown>;
      if (
        change["field"] === "status" &&
        typeof change["toString"] === "string" &&
        (change["toString"] as string).toLowerCase() === "to do"
      ) {
        transitionedToTodo = true;
        break;
      }
    }

    if (!transitionedToTodo) {
      return {
        success: false,
        error: `Issue ${issueKey} was updated but not transitioned to To Do — skipping.`,
      };
    }

    console.error(
      `[jira-kb-handler] KB article revision requested: ${issueKey} — "${summary}"`
    );

    return {
      success: true,
      message: `KB article ${issueKey} transitioned to To Do — triggering revision workflow.`,
      data: {
        issueKey,
        summary,
        epicKey: KB_EPIC_KEY,
        transitionedToTodo: true,
        receivedAt: event.receivedAt,
      },
    };
  },
};
