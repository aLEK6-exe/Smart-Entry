export type SendState =
  | { status: "idle" }
  | { status: "sent"; email: string }
  | { status: "error"; error: "invalid_email" | "rate_limited" | "generic"; email: string };

export type VerifyState =
  | { status: "idle" }
  | { status: "error"; error: "invalid_code" | "generic" };
