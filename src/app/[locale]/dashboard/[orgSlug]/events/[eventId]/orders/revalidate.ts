import { revalidatePath } from "next/cache";

// Order mutations refresh the organizer's pages and the RRPP views that summarize approvals.
export function revalidateOrganizerPages(): void {
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/orders", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/sales", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/commissions", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/report", "page");
}
