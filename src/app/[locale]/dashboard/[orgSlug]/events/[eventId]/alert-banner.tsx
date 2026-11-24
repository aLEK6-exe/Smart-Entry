// RPT-09's red banner (3.6 Part 2, DECISION 2): the event dashboard's own over-admission word —
// the live-alert count and the total excess, in the red the alerts own (the freshness banner's
// amber is the other half of the door's honesty, and the two colors never swap). The page
// interpolates the count and the excess and passes the finished sentence; null while nothing is
// live, because a banner that showed a lying zero would cry wolf in the one color that means
// "act now".
//
// The banner is a link: the presses (Acknowledge / Resolve) live on the report page, and the
// banner's whole job is to take the organizer there. A plain anchor, not the locale Link, so
// the component stays pure markup the test renders to a string — the navigation is an
// affordance, not a prefetch, and the report page is one full load either way.

/** The banner's whole input: the sentence (count and excess already in it) and the report page
 *  it points at. Null sentence = no banner, decided by the page. */
export function AlertBanner({ sentence, href }: { sentence: string; href: string }) {
  return (
    <a
      href={href}
      role="alert"
      className="block rounded-xl border border-red-400/40 bg-red-400/10 p-4 text-sm text-red-200"
    >
      {sentence}
    </a>
  );
}
