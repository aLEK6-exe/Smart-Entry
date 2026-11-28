import { revalidatePath } from "next/cache";

// Order mutations refresh the organizer's pages and the RRPP views that summarize approvals:
// the organization-wide pages (Overview, Events, Orders, Tickets, Analytics) count orders too.
export function revalidateOrganizerPages(): void {
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/orders", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/tickets", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/analytics", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/orders", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/sales", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/commissions", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/report", "page");
}
