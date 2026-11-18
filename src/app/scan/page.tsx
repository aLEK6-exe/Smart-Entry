import { ScannerShell } from "./scanner-shell";

// Static on purpose: the service worker caches this page so it opens with no signal.
export default function ScanPage() {
  return <ScannerShell />;
}
