# CAPTCHA recovery — implemented locally

## Source findings
- `TurnstileChallenge.tsx` previously cleared expired tokens without renewing the widget, and script errors required a refresh.
- Website credentials already stayed in React state after errors.
- Native `Login` cleared the password in `finally`, including failed or cancelled verification. It now clears it after successful authentication only. The password remains in screen memory, not persistent storage.
- Native already has a state-bound, validated browser return flow (`captcha.ts`, `captcha-protocol.ts`) and persistent sessions (`client.ts`). These were retained, not replaced or bypassed.

## Changes
- Website/hosted challenge starts on mount while users enter details. Script load, render failure, widget error, timeout and expiry all invalidate the token and attempt one automatic recovery.
- Each hosted attempt has a 45-second watchdog, followed by one retry after 800ms. A second failure stops and offers an inline Try again action. Success cancels the watchdog; expiry starts a fresh renewal cycle. Provider automatic retries are disabled so there is only one retry owner.
- Retry really reloads a failed SDK script; unmount clears timers/removes widgets, and late callbacks cannot restore stale tokens.
- Manual Try again starts a new bounded cycle. It does not reload the form or clear entered fields.
- Native page/transport failures retry the WebView once with a new nonce. Existing 120-second native watchdog remains, with one automatic retry; a displayed failure stops that watchdog. Hosted widget terminal failures are not automatically retried again by native. Continue in browser is always available; cancel/retry remain available.
- Native still opens verification after Sign in (not while typing). The browser handles the verification step and returns a token; authentication continues in the app. It is not a new browser-hosted password login.
- Existing server/Supabase verification, browser return/origin checks, auth redirects and session persistence are unchanged. No mobile bypass, token/password logging, Cloudflare dashboard changes or Supabase auth changes.

## Verified
- Actual shared challenge component executed with mocked React hooks, DOM/SDK and clock: first script failure, automatic retry, terminal stop, manual retry, success, expiry, stale callbacks, timeout and cleanup: PASS (`scripts/captcha-recovery-qa.ts`).
- Web TypeScript and production build: PASS.
- Native TypeScript and existing native core/CAPTCHA protocol tests: PASS.
- Diff whitespace check: PASS.

## Not verified / release requirements
Live Cloudflare/domain behaviour, a real mobile browser, Android WebView and browser-return interaction have not been exercised. Browser binaries were unavailable in this workspace. No claim that the original live failure's underlying cause is known or fixed. Retry/timeouts make failure recoverable; they cannot repair a misconfigured site key or blocked network.

No deployment or APK build was performed. Web changes need deployment; native changes require a rebuilt/distributed Android app. Verify offline/slow network, token expiry while typing, rejected token, browser cancel/return, and successful login before rollout. Retained sessions rely on the existing session settings; no new session lifetime was introduced.
