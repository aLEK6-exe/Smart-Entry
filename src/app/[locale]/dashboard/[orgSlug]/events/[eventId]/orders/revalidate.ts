import { revalidatePath } from "next/cache";

// The one revalidation the organizer's own doors share (2.5 Part 4 wrote it inside the queue's
// actions; 2.9 Part 4 moved it here, because the comp/cash form re-reads the same three pages —
// a "use server" file may only export async actions, so the shared sync helper lives beside
// them). The buyer's page is deliberately NOT revalidated: the organizer does not hold the
// buyer's token, and the buyer's page re-reads on its own visits.
export function revalidateOrganizerPages(): void {
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/orders", "page");
}
