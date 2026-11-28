import { ApplyStoredTheme } from "@/components/apply-stored-theme";
import { NotFoundView } from "@/components/not-found-view";

// The 404 of a page that exists as a route but has nothing to show: an event id that is not an
// event, an organization the person may not open, a ticket link that was never issued. Next
// draws it in place of everything under the locale layout when a page or a layout below calls
// notFound(), so it has the fonts and the language already, and no dashboard shell around it (a
// person who may not see an organization must not see its menu either).
//
// It does not have the theme: Next builds this document in the browser, where the layout's
// theme script is not run, so <ApplyStoredTheme /> does that script's job here.
//
// An address that matches no route at all never gets here: that is `app/global-not-found.tsx`.
export default function NotFound() {
  return (
    <>
      <ApplyStoredTheme />
      <NotFoundView />
    </>
  );
}
