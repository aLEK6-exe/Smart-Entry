// The color an event's status badge wears (UI redesign), in one place so the events list and
// the event header agree. Published is the good state, sales closed asks for attention,
// cancelled is the bad one; a draft and an ended event are quiet.

import type { BadgeTone } from "@/components/ui/badge";
import { isEventStatus, type EventStatus } from "./event-list";

const TONES: Record<EventStatus, BadgeTone> = {
  draft: "neutral",
  published: "success",
  sales_closed: "warning",
  ended: "neutral",
  cancelled: "danger",
};

/** A status the product does not know (one added to the enum later) is neutral. */
export function eventStatusTone(status: unknown): BadgeTone {
  return isEventStatus(status) ? TONES[status] : "neutral";
}
