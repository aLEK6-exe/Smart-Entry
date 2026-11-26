# Signing key rotation

NFR-06. The private key signs ticket QRs and buyer links. It lives only in `SIGNING_PRIVATE_KEY` on the server. It is never stored in the database and never sent to the browser. Scanners trust the public keys inside the event pack they downloaded.

Kids are integers from 1 to 255. `SIGNING_KID` is the kid new tickets and new links are signed with. Older kids stay in `public.signing_keys` so tickets already issued still verify.

## Retire the current key

Do this when rotating on a schedule, or when a server that held the private key is decommissioned and the key was not copied off it.

1. Generate the next kid. The private half is written only to `.env.local` (or the host's secret store in production):

   ```
   npm run keys:gen -- --kid 2
   ```

   The command prints the public key and nothing else.

2. Insert that public key as `active`:

   ```sql
   insert into public.signing_keys (kid, public_key, status)
   values (2, '<public key from the command>', 'active');
   ```

3. Mark the old kid retired. Retired keys still verify. They do not sign anything new once `SIGNING_KID` moves.

   ```sql
   update public.signing_keys
      set status = 'retired', retired_at = now()
    where kid = 1 and status = 'active';
   ```

4. Set `SIGNING_KID` to the new kid and restart the app. Add the new `kid:public` pair to `NEXT_PUBLIC_SIGNING_PUBLIC_KEYS` and leave the retired pair there until every phone has downloaded a fresh pack. The pack is what the door uses; the public env value is the fallback for pages that verify outside a pack.

5. Ask each door phone to run Prepare again, so its pack contains the new kid. A phone that skips this still admits tickets signed by a retired key it already has, and rejects tickets signed by a kid it has never downloaded.

## Revoke a key

Revoke only when the private key may have leaked. A revoked key is left out of the verify ring, so every ticket it signed reads as forged. That is intentional: a stolen key cannot be told apart from a forgery.

```sql
update public.signing_keys
   set status = 'revoked', retired_at = now()
 where kid = 1;
```

Then reissue the affected tickets and have every door download a new pack. Do not put a revoked kid back into `NEXT_PUBLIC_SIGNING_PUBLIC_KEYS`.

`npm run keys:gen -- --force` replaces a kid that already exists in `.env.local`. Do not use it on a kid that has already signed tickets.
