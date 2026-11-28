import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  experimental: {
    // Two uploads go through a Server Action so their first bytes can be checked on the server:
    // event cover images (up to 5 MiB, step 1.9c) and payment proofs (up to 10 MiB, step 2.3 — a
    // PDF is never compressed, so it arrives exactly as picked; a proof IMAGE is re-encoded by
    // the buyer's browser first and lands well under). The limit counts the raw multipart body
    // (boundaries and part headers included), so it sits above 10 MiB with room for the overhead.
    // This applies to EVERY Server Action of the app, not only the uploads.
    serverActions: { bodySizeLimit: "12mb" },
    // Because src/proxy.ts is used, Next.js BUFFERS every request body so the proxy and the
    // action can both read it, and its own cap (proxyClientMaxBodySize, 10 MB by default) does not
    // refuse a bigger body — it truncates it silently, and the action would see a broken multipart
    // (found in node_modules/next/dist/docs, the proxyClientMaxBodySize page). The proof upload is
    // the one body the default cap would cut, so it rises with the action limit, to the same value.
    proxyClientMaxBodySize: "12mb",
    // Turns on src/app/global-not-found.tsx: the page for an address that matches no route. The
    // root layout sits under app/[locale], so a plain app/not-found.tsx has no layout to be drawn
    // in, and without this flag such an address gets Next's built-in page (no stylesheet, no
    // theme, English only). The not-found.md page of node_modules/next/dist/docs describes it.
    globalNotFound: true,
  },
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);
