import type { EventHandler, EventKey, HandlerInfo } from "./types.js";

/**
 * Central registry for event handlers.
 * Handlers are keyed by "source:event" and looked up when an inbound
 * webhook arrives. Multiple handlers can be registered for the same event.
 */
export class HandlerRegistry {
  private handlers: Map<string, EventHandler[]> = new Map();

  /** Build a consistent map key from an EventKey */
  private static keyFor(key: EventKey): string {
    return `${key.source}:${key.event}`;
  }

  /** Register a new handler. Throws if a handler with the same ID already exists. */
  register(handler: EventHandler): void {
    if (this.getById(handler.id)) {
      throw new Error(`Handler with id "${handler.id}" is already registered.`);
    }
    const mapKey = HandlerRegistry.keyFor(handler.eventKey);
    const existing = this.handlers.get(mapKey) ?? [];
    existing.push(handler);
    this.handlers.set(mapKey, existing);
  }

  /** Remove a handler by ID. Returns true if it was found and removed. */
  unregister(handlerId: string): boolean {
    for (const [mapKey, list] of this.handlers.entries()) {
      const idx = list.findIndex((h) => h.id === handlerId);
      if (idx !== -1) {
        list.splice(idx, 1);
        if (list.length === 0) this.handlers.delete(mapKey);
        return true;
      }
    }
    return false;
  }

  /** Find a handler by its unique ID */
  getById(handlerId: string): EventHandler | undefined {
    for (const list of this.handlers.values()) {
      const found = list.find((h) => h.id === handlerId);
      if (found) return found;
    }
    return undefined;
  }

  /** Get all enabled handlers for a given event key */
  NettHandlers(key: EventKey): EventHandler[] {
    const mapKey = HandlerRegistry.keyFor(key);
    return (this.handlers.get(mapKey) ?? []).filter((h) => h.enabled);
  }

  /** Enable or disable a handler by ID. Returns false if not found. */
  setEnabled(handlerId: string, enabled: boolean): boolean {
    const handler = this.getById(handlerId);
    if (!handler) return false;
    handler.enabled = enabled;
    return true;
  }

  /** List summary info for all registered handlers */
  listAll(): HandlerInfo[] {
    const result: HandlerInfo[] = [];
    for (const list of this.handlers.values()) {
      for (const h of list) {
        result.push({
          id: h.id,
          name: h.name,
          description: h.description,
          source: h.eventKey.source,
          event: h.eventKey.event,
          enabled: h.enabled,
          triggers: (h.triggers ?? []).map((t) => t.taskId),
        });
      }
    }
    return result;
  }
}
