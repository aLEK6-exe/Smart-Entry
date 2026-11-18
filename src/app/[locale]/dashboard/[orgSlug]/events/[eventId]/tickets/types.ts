import type { TicketTypeOptionsError } from "@/lib/ticket-type-options";
import type { TicketTypeError, TicketTypeFormValues } from "@/lib/ticket-types";

export type TicketTypeState =
  | { status: "idle" }
  // The values the form shows after the save: all empty for an add (the next one starts blank),
  // the cleaned stored values for an edit.
  | { status: "saved"; values: TicketTypeFormValues }
  | { status: "error"; error: TicketTypeError };

// The state of a delete (Part 4.2). A delete has no form and no values to carry: it is done, or it
// failed with one of the same errors as the other actions.
export type DeleteTicketTypeState =
  | { status: "idle" }
  | { status: "done" }
  | { status: "error"; error: TicketTypeError };

// The state of the options form (step 1.12, Part 4.1). A save carries no values: the form keeps what
// was typed and shows its confirmation while nothing changes; the row above shows the stored facts
// (the action revalidates the page), and opening the form again starts from the stored values.
export type TicketTypeOptionsState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "error"; error: TicketTypeOptionsError };

// The state of a hide, a show or a move (step 1.12, Part 4.2). Like a delete, these are buttons with
// no form and no values to carry: the action is done, or it failed. One type for both, because the
// row has one pending flag and one error area for all its buttons. `direction_invalid` has no text
// of its own and the row reads it as generic.
export type HideMoveTicketTypeState =
  | { status: "idle" }
  | { status: "done" }
  | { status: "error"; error: TicketTypeOptionsError };
