// Keeps the secret-key client honest (step 2.1) without importing it: "server-only" throws when a test
// runner resolves it, so — like the *-sql tests read a migration as text — this reads src/lib/supabase/secret.ts
// and .env.example as text and checks what can be checked statically:
//   * the file opts into the server-only boundary as its first import;
//   * the secret key is never a NEXT_PUBLIC_ variable anywhere in the file, and .env.example documents
//     SUPABASE_SECRET_KEY without that prefix;
//   * the env name it reads is the one .env.example documents;
//   * it does not import ./env or ./server: the browser-safe env file must stay free of the secret, and
//     the organizer client must not grow a twin that skips RLS;
//   * it builds the client with no session to keep (the client is the app, not a signed-in person).
// What the validation messages say when the variables are missing is covered by the wording of the file
// itself; no database or Next.js runtime is involved (npm run check only).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SECRET = "src/lib/supabase/secret.ts";
const ENV_EXAMPLE = ".env.example";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("src/lib/supabase/secret.ts", () => {
  const source = read(SECRET);
  const envExample = read(ENV_EXAMPLE);

  it("makes the server-only boundary its first import", () => {
    const imports = [...source.matchAll(/^import .*$/gm)].map((match) => match[0] ?? "");
    expect(imports[0]).toBe('import "server-only";');
  });

  it("never mentions a NEXT_PUBLIC_ name for the secret key", () => {
    expect(source).not.toContain("NEXT_PUBLIC_SUPABASE_SECRET");
  });

  it("reads exactly the SUPABASE_SECRET_KEY that .env.example documents, unprefixed", () => {
    expect(source).toContain("process.env.SUPABASE_SECRET_KEY");
    expect(envExample).toMatch(/^SUPABASE_SECRET_KEY=$/m);
    expect(envExample).not.toMatch(/^NEXT_PUBLIC_SUPABASE_SECRET_KEY=/m);
  });

  it("does not import the browser-safe env or the organizer client", () => {
    expect(source).not.toMatch(/from "\.\/(env|server|proxy)"/);
  });

  it("builds the client with no session to keep", () => {
    expect(source).toContain("persistSession: false");
    expect(source).toContain("autoRefreshToken: false");
    expect(source).toContain("detectSessionInUrl: false");
  });
});
