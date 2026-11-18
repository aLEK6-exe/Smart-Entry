// A minimal SMTP client (step 2.7, DLV-04): the DEV door, the one Mailpit opens on
// 127.0.0.1:54325 (supabase/config.toml exposes it), so the whole e-mail step is hand-testable
// the way the OTP flow is. No dependency, node:net and the protocol's own five commands — EHLO,
// MAIL FROM, RCPT TO, DATA, QUIT — with dot-stuffing, CRLF lines and reply parsing from
// mail-message.ts (the rules the MIME builder already owns). The PRODUCTION door is Resend's HTTP
// API (send.ts); this one never talks to the internet.
//
// WHY NO STARTTLS, NO AUTH: Mailpit accepts everything and owns the plaintext by design; a
// production relay would need both, and that door is Resend's. This client refuses (by failing
// the send) if a server it does not understand answers anything but the success codes it asked
// for: 220 for the greeting, 250 for EHLO/MAIL/RCPT/end-of-data, 354 for DATA, 221 for QUIT.
//
// ERRORS CARRY NO ADDRESS: an SMTP reply often echoes the recipient ("550 <buyer@…>: unknown
// user"), and the delivery log is append-only — the buyer's address must never be written into it.
// So a failure is an SmtpError whose message is the sanitized word the log may keep
// ("smtp_rcpt_550") and whose `reply` property carries the full text for the server log only.

import { createConnection } from "node:net";
import { dotStuffed, parseSmtpReply } from "@/lib/mail-message";

const EHLO_NAME = "smartentry.local";
const TIMEOUT_MS = 10_000;

export class SmtpError extends Error {
  /** Which step failed: greeting, ehlo, mail, rcpt, data, end_of_data, quit, protocol, socket, timeout, closed. */
  readonly stage: string;
  /** The server's numeric reply when there was one. */
  readonly code: number | null;
  /** The full reply text, for the server log only — never for the delivery log. */
  readonly reply: string;

  constructor(stage: string, code: number | null, reply: string) {
    super(`smtp_${stage}_${code === null ? "failed" : code}`);
    this.name = "SmtpError";
    this.stage = stage;
    this.code = code;
    this.reply = reply;
  }
}

export type SmtpSend = {
  host: string;
  port: number;
  from: string;
  to: string;
  /** The built MIME message (CRLF, no terminating dot — DATA's rules are applied here). */
  mime: string;
};

type Wait = {
  stage: string;
  expected: number;
  buffer: string;
  resolve: () => void;
  reject: (error: SmtpError) => void;
};

/** One SMTP session, one message. Throws SmtpError on any disagreement; never a partial send. */
export async function sendViaSmtp(send: SmtpSend): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host: send.host, port: send.port });
    socket.setEncoding("utf8");

    let wait: Wait | null = null;
    let settled = false;

    const finish = (error: SmtpError | null): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error === null) resolve();
      else reject(error);
    };

    const expect = (stage: string, expected: number): Promise<void> => {
      return new Promise<void>((res, rej) => {
        wait = { stage, expected, buffer: "", resolve: res, reject: rej };
      });
    };

    const command = async (stage: string, expected: number, line: string): Promise<void> => {
      socket.write(`${line}\r\n`);
      await expect(stage, expected);
    };

    socket.on("data", (chunk: string) => {
      const current = wait;
      if (current === null) return; // Nothing asked; stray banner — not ours to read.
      current.buffer += chunk;
      let newline = current.buffer.indexOf("\n");
      while (newline !== -1) {
        const line = current.buffer.slice(0, newline).replace(/\r$/, "");
        current.buffer = current.buffer.slice(newline + 1);
        const parsed = parseSmtpReply(line);
        if (parsed === null) {
          current.reject(new SmtpError("protocol", null, line));
          wait = null;
          return;
        }
        if (parsed.done) {
          wait = null;
          if (parsed.code !== current.expected) {
            current.reject(new SmtpError(current.stage, parsed.code, line));
          } else {
            current.resolve();
          }
          return;
        }
        // A continuation line ("250-…"): the reply is not done yet.
        newline = current.buffer.indexOf("\n");
      }
    });

    socket.on("error", (error: NodeJS.ErrnoException) => {
      const current = wait;
      wait = null;
      const smtpError = new SmtpError("socket", null, error.message);
      if (current !== null) current.reject(smtpError);
      else finish(smtpError);
    });

    socket.setTimeout(TIMEOUT_MS, () => {
      const current = wait;
      wait = null;
      const smtpError = new SmtpError("timeout", null, "no reply within the timeout");
      if (current !== null) current.reject(smtpError);
      else finish(smtpError);
    });

    socket.on("close", () => {
      // A clean close after QUIT is the success path (already settled); anything else is a loss.
      finish(new SmtpError("closed", null, "the server closed the connection"));
    });

    const run = async (): Promise<void> => {
      await expect("greeting", 220);
      await command("ehlo", 250, `EHLO ${EHLO_NAME}`);
      await command("mail", 250, `MAIL FROM:<${send.from}>`);
      await command("rcpt", 250, `RCPT TO:<${send.to}>`);
      await command("data", 354, "DATA");
      socket.write(`${dotStuffed(send.mime)}\r\n.\r\n`);
      await expect("end_of_data", 250);
      await command("quit", 221, "QUIT");
      finish(null);
    };

    run().catch((error: unknown) => {
      finish(error instanceof SmtpError ? error : new SmtpError("client", null, String(error)));
    });
  });
}
