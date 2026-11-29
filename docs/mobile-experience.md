# Mobile experience redesign

Reference direction: white surfaces, orange MYLA accents, rounded cards, readable status labels, bottom navigation and clear primary actions. No sample project photographs, fabricated progress or fake balances were added. This is not a pixel-identical reproduction of the supplied image.

## Implemented
- Sign-in / registration / password recovery: shared mobile sign-in styling, a branded welcome panel, readable fields, autofill hints, larger actions. Existing authentication, security challenge, invitation and password redirects remain intact.
- Onboarding: shared mobile field/action sizing and rounded surfaces; existing five-step rules are retained.
- Workspace: permission-filtered Home / Jobs / Tasks / Reports tabs, safe-area spacing, mobile search, and a full-screen More menu. Every existing permitted navigation group is browsable as labelled tiles with a plain-language group description. No search is necessary to find a section.
- More: signed-in identity, Settings/help links where permitted, and explicit Sign out using the existing logout endpoint and cache clearing. Failed sign-out gives a retry message. Menu has focus containment, Escape dismissal, focus restoration and body scroll locking.
- Dashboard: greeting and everyday shortcuts; financial calculations and completion safeguards unchanged.
- Registers: shared fetched rows rendered as mobile cards; View, Edit, Convert and selection use the existing handlers and permission checks. Full table remains available for all fields/sorting/inline actions. Desktop retains its table.
- Job/detail navigation: mobile section buttons wrap so additional tabs are not hidden off-screen.
- Forms: larger labels and controls, full-height drawer surface, safe-area action spacing and wrapping save/cancel footer. Existing validation and optional-detail grouping remain.
- Settings: mobile section chooser with descriptions; All settings returns to the chooser. Direct ?tab= links still open the requested section. Existing settings permissions and save actions are untouched.

## Verification
- `npx tsc --noEmit`: pass.
- `npm run build`: pass for the branded mobile refinement.
- `npx tsx scripts/mobile-workspace-qa.ts`: pass (static wiring checks, not browser execution).
- `npx tsx scripts/task-plan-qa.ts`: pass (pure permissions checks).
- `git diff --check`: pass.
- Browser tooling initially unavailable; temporary Chromium and its libraries were later obtained through an npm package without changing application dependencies. Local Playwright checks passed: sign-in at 320/390/430/768/1280px without horizontal overflow, email retained through password recovery navigation; isolated menu light/dark mode, link visibility, focus wrapping, Escape and mocked sign-out. No authenticated login/logout, live Settings saves or real-device tests were performed.

## Retest before release
At 320/390/430/768px and desktop widths: sign in, forgot password, five-step onboarding, bottom navigation, browse More without search, open a job/task/bill, filter cards, view details, edit/save/cancel, switch to full table, browse every Settings section, follow a Settings deep link, open Help, sign out and sign back in. Check dark mode, long names, large money values, keyboard, safe-area insets, roles with fewer sections, disabled modules and expired subscriptions. Confirm the existing server permissions still deny direct requests.

No backend/API/schema changes and no deployment were performed for this redesign. Public marketing, specialised invitation/reset pages, and each specialist module's bespoke content have not received a dedicated screen-by-screen redesign; shared workspace components apply where those pages use them.

## Branded design-system refinement

- `MobileDesign.tsx`: shared BrandWelcome and MobileActionTile; supplied MYLA lockup assets, not replacement icons.
- `globals.css`: scoped MYLA navy/orange surface, border, elevation, radius and control tokens; dark variants. Explicit drawer-panel/footer/action classes replace fragile ancestor/last-child/:has selectors.
- `mobile-record-summary.ts`: prioritises existing visible columns by resource. Bills emphasise outstanding/total/due date; tasks emphasise planned finish/assignment; no hidden columns, new calculations or invented data.
- `scripts/mobile-design-qa.ts`: summary priority/visibility and branding/selector checks pass.
- `scripts/mobile-browser-qa.mjs`: reproducible local Playwright suite. Requires a running production build and a working browser. Optional MOBILE_QA_CHROMIUM and MOBILE_QA_ORIGIN select the browser and local server. Fixture screenshots/bundles are ignored under `.arena/mobile-review`.

The local preview has no production auth configuration and correctly shows sign-in unavailable; it is a visual preview, not a usable customer login. The fixture is explicitly labelled QA and never uses customer records. Pixel-exact reference matching and every specialist screen remain unverified.

## Shared dashboard/mobile branding and tighter geometry

Dashboard now uses the supplied MYLA mark and BRAND name/motto at all viewport sizes; mobile shortcuts reuse MobileActionTile. Shared scoped surface/control geometry now applies on desktop as well as mobile: 8px cards/panels and 6px buttons/inputs. Brand panels and confirmation panels use the same surface token rather than a hard-coded 20px radius. Mobile touch heights remain unchanged. TypeScript, mobile design/token checks, mobile wiring checks and diff validation passed. No deployment performed for this refinement.

## Mobile authentication and legal navigation

Sign-in/register now use a compact real MYLA logo header instead of the tall welcome panel, bringing fields higher on the screen. The view switch has an accessible pressed state; registration has name/company autofill and password guidance; email/password controls are labelled and password reveal has a full-height target. Recovery/security behaviour is retained.

Added Terms of use, Privacy notice and Contact footer links. Legal pages open in a new tab to preserve entered details. No existing approved policies were found: `/legal/terms` and `/legal/privacy` are explicitly labelled drafts pending operator approval, with noindex metadata. No binding acceptance wording, consent checkbox or acceptance logging was added. Operator/legal review must confirm legal entity, commercial terms, controller, retention, processors and other required disclosures before publication as final policies. The existing company contact is used rather than an invented address.

Build, TypeScript and CAPTCHA regression checks passed. `scripts/auth-legal-browser-qa.mjs` passed at 320/390/430px: no horizontal overflow, labelled registration fields, value retention when switching views/opening legal tabs, public legal pages (200/noindex) and unknown-document 404. No accounts were created and no live authentication was exercised. Not deployed.

### Legal-label and password-placeholder follow-up
At the user's request, removed draft/pending-approval wording from authentication and legal pages. Replaced internal review notes with concise usage/privacy information without inventing a legal entity, retention period, governing law or guarantees. This copy change is not legal review or compliance certification. Added Enter your password / Create a password placeholders; the password value remains empty. Build, TypeScript and browser checks at 320/390/430px pass, including empty password value, placeholders, no draft wording and preserved values across legal tabs. Not deployed.

## Authorised mobile-web rollout

Deployed commit `95a9df231dbc1e8e383a83930e1a5e6157536e4d` to production via Vercel deployment `dpl_2bhXTbkdoWcXFJNFy3GN4mJeSnXR`. Vercel confirmed READY/PROMOTED with myla.co.zw and app.myla.co.zw aliases assigned. Public login fetch succeeded and showed the connection-check status. This does not verify live CAPTCHA completion or authenticated workflows. No migration or auth-setting change was required. Installed Android binaries were not rebuilt/distributed; committed native recovery improvements still require a separate app release.
