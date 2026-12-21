# AI connection repair

User supplied production support code MYLA_CONNECTION. The web mapping identifies an HTTP 401/403 from the backend path, before model generation; it does not distinguish gateway rejection from function rejection.

## Configuration action

Retrieved the correct project's service-role credential using the authorized Supabase connector and replaced the existing Vercel SUPABASE_SERVICE_ROLE_KEY value. Kept the variable sensitive and preserved its existing environment targets (production, preview and development). No credential was written to repository files. No public/browser variable or AI-provider secret was changed. The prior sensitive Vercel value was not inspected, so its type and exact mismatch cannot be established.

Triggered a production deployment of unchanged application commit 24d654785764d661509591a714e8c2e747b54ee9 to load the updated environment. Deployment ID: dpl_4mLtHfBaXAwPwi5fWj4thvBTboR6.

This is a targeted authentication-configuration repair, not proof of end-to-end generation. Confirm deployment readiness and a real authenticated AI result before signing off. Do not weaken access controls or introduce a paid-model fallback to compensate for unrelated failures.

## Follow-up: repeated MYLA_CONNECTION after Ask-only release

Compared the project credential configured in Vercel with live Supabase secret metadata: its SHA-256 does not match the built-in Edge SUPABASE_SERVICE_ROLE_KEY digest. The previous exact-equality assumption was therefore invalid for these two credentials.

Configured MYLA_BACKEND_KEY in Supabase to explicitly trust the same project service-role credential. Verified its returned digest matches locally without writing the credential to any repository file. Edge now accepts this explicit credential as well as its existing trusted project credentials. Usage reservation uses the exact validated incoming project credential instead of substituting the mismatched built-in one. Public and unrelated credentials remain rejected.

Deployed backend ACTIVE version 7. Added regression coverage for different runtime/explicit keys and verified the RPC uses the validated credential. Ask-only UI remains unchanged. Live successful generation is still unconfirmed; deployment and fingerprint checks establish configuration alignment, not an end-to-end result.

## Provider-error classification (Edge v8)

The user's MYLA_GENERATION evidence corresponds to a non-success HTTP response from OpenRouter, not the earlier backend authentication failure. Previous code discarded upstream status. Version 8 returns only fixed MYLA_PROVIDER_* labels for HTTP 400/401/402/403/404/408/429 and a generic unavailable label otherwise. The web proxy maps these labels to fixed messages, ignoring arbitrary upstream body/code content. No provider body, prompt or credential is logged or exposed. Provider key, model, free-only cap, privacy policy and retry behaviour are unchanged.

Mocked Edge failure sweeps, including each HTTP category, pass. This is not a verified provider repair. Available connectors do not provide function invocation or runtime log tools; the sandbox does not have outbound access to Supabase/OpenRouter. A signed-in custom lookup (e.g. “Find quotation EST-0001”) is required to obtain the actual safe failure code. The financial-summary limitation and built-in presets deliberately do not invoke the model and cannot prove inference. Do not change credentials, paid-model settings or privacy policy solely from a successful deployment.

## Approved paid-primary routing (Edge v9)

User explicitly replaced the free-only requirement with paid primary/free fallback, then approved the recommended GPT-4.1 Mini model and price ceilings. Deployed `ai-quotation` version 9, confirmed ACTIVE by Supabase.

- Primary `openai/gpt-4.1-mini`: endpoint caps USD 0.40 per million input tokens and USD 1.60 per million output tokens.
- Fallback `nvidia/nemotron-3.5-super-vl:free`: prompt/completion price caps zero.
- Approved model pair is explicit in code. Legacy `OPENROUTER_MODEL` is ignored so an existing free-model secret cannot override paid-first selection. No keys or secrets were retrieved or changed.
- One quota reservation per user request, retaining 20 requests/workspace/UTC day and 2,500 maximum output tokens. This is not a monthly dollar budget.
- At most one primary call (25s timeout), then one free fallback (20s timeout) on transport errors or HTTP 402/404/408/429/500/502/503/504. No fallback for 400/401/403, invalid JSON, truncated content or schema failure. No repeated paid calls. A timed-out paid request may still incur provider usage.
- Both attempts preserve data_collection=deny, require_parameters=true, allow_fallbacks=false; automatic provider retries are disabled. Explicit application fallback changes the model, not the privacy rules.
- Paid endpoint metadata advertised JSON support and the approved prices at inspection. Account-specific privacy/guardrail compatibility is not proved by public metadata; the free endpoint may remain unavailable under the account policy.

Verification: actual Edge handler executed with mocked fetch for paid success, eligible/ineligible fallback statuses, bounded failure, quota once, privacy/price caps, backend credentials and safe errors. AI quotation, diagnostics, Ask Myla suites and TypeScript passed. Deployment ACTIVE is not successful inference evidence. No live model call or authenticated browser retest was possible through the available tools. Retest with a custom lookup, not a built-in preset or intentionally refused financial-summary request.

## Backup model replacement and drafting time limits

This section supersedes the free fallback described above. It is not live until `ai-quotation` is redeployed.

- First confirmed live answer: 21 December 2026, 20:09 UTC. The free-text question "Find quotation EST-0001" returned HTTP 200 from function version 10 and reserved one request. The four drafting modes are still untested live.
- The free backup, `nvidia/nemotron-3.5-super-vl:free`, conflicts with `data_collection: deny`. OpenRouter lists NVIDIA, its only provider, as training on and retaining prompts.
- New backup: `mistralai/mistral-small-2603`, capped at USD 0.15 per million input tokens and USD 0.60 per million output tokens. OpenRouter lists its endpoint as not training on or retaining prompts. The privacy setting is unchanged.
- The backup is now paid and shares the OpenRouter balance, so HTTP 402 no longer triggers it.
- The function can take about 55 seconds (10s usage check, 25s primary, 20s backup). The drafting routes now wait 65 seconds and the browser waits 75 seconds, so a slow valid draft is not cut off.

## Quotation drafting switched on

`RELEASED_AI_DRAFT_MODES` now contains `quotation` only. Project plans, work reports and customer messages stay hidden. Existing role, module, billing and review checks still apply, and only the quotation editor's Save action creates a record. The function and database need no change for this step.

Quotation drafting still needs one live acceptance test: generate a draft, open it in the editor, add prices and save it as a draft. To switch it off again, remove `quotation` from that list and deploy.

## First live quotation draft, and the fixes it led to

Two live drafts succeeded on 21 December 2026 (20:46 and 20:48 UTC, 10.0s and 8.5s, function version 11). They showed that internal review notes reached text that prints on the client's PDF.

- Questions, assumptions and pricing notes no longer go into the quotation's scope or line details. They stay in a panel above the editor and are not saved.
- The editor counts only items with a price as priced, and says how many still need one instead of calling the quotation clean.
- The prompt now asks about gate, door and window openings, and requires an empty quantity when a dimension is missing. This part needs `ai-quotation` redeployed.
