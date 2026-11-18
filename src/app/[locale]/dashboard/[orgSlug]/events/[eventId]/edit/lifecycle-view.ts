import {
  availableMoves,
  canPublishEvent,
  type EventStatus,
  type LifecycleMove,
} from "@/lib/event-lifecycle";

// What the lifecycle section shows for an event right now. It lives in its own file, outside the
// page component, because it reads the clock (as org-events.ts does): the rest of the decision is
// in lib/event-lifecycle.ts. Only a convenience: publish_event decides, and says ends_in_past if
// the page is out of date.
export function lifecycleView(
  status: EventStatus,
  endsAt: unknown,
): { moves: LifecycleMove[]; publishBlocked: boolean } {
  const now = new Date();
  const moves = availableMoves(status);
  const publishable = canPublishEvent({ status, endsAt }, now);
  return {
    // The publish button is left out when the event is already over; the section says why.
    moves: moves.filter((move) => move !== "publish" || publishable),
    publishBlocked: moves.includes("publish") && !publishable,
  };
}
