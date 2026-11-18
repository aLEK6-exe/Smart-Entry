// The resend form's state (step 2.7, DLV-03): one error word for the buyer's own typo, and one
// success shape that carries NO fact about the address — whether it has orders, whether the
// cooldown held them back, whether an e-mail left — because the form's answer is the enumeration
// guard itself (see actions.ts's header).
export type ResendState =
  | { status: "idle" }
  | { status: "error"; error: "email_invalid" }
  | { status: "sent" };
