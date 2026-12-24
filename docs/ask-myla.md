# Ask Myla

> Home, December 2026. Myla Assistant has a box on Home, under the greeting (`src/components/HomeAssistant.tsx`).
> - A question is handed to the assistant page in memory (`src/lib/myla-start.ts`), never in the address, and is asked there at once. Files wait in the assistant's box so a question can be added.
> - It shows only where the assistant itself opens. During a free trial, Owners and Admins see what it does with a link to the plans, and everyone else sees nothing.

> Documents, December 2026. Myla reads PDFs, photos, Word and Excel files in the chat and on the quotation page.
> - **Path:** the device sends each file straight to Storage (`ai/documents`, signed upload), because a Vercel function accepts about 4.5 MB. `ai/read` then opens it, `src/lib/doc-parts.ts` cuts it into parts (2 pages, one photo or about 7,000 characters), and `src/lib/doc-reader.ts` reads six parts at a time through the `ai-quotation` function (`task: "read"`).
> - **Exact Excel:** a sheet with clear headings is read by `boq.ts`. The AI service only sees the document for its title, names and any question.
> - **Checks:** `src/lib/doc-read.ts` compares quantity, price and amount, and the lines with the printed total. A part that failed, a line left out or a line that is hard to read is always named. Nothing is corrected quietly.
> - **Kept files:** each file becomes a draft in the document register, in the folder "Not in a job yet". Clients and subcontractors never see drafts. When the client accepts a quotation, its files move to the job. Staff limited to their own jobs cannot open such files, so theirs are read without being kept, and attached to the quotation on saving.
> - **Results:** a BOQ or quotation opens in the quotation editor, a supplier's price as an order, an invoice as a bill. The person saves it there. A saved chat keeps the summary, not the lines.
> - **Limits:** 10 files, 40 pages and 12 MB at a time. One document counts once against the daily allowance.
> - **Privacy:** the same two models and `zdr` providers. The model reads PDFs itself (`engine: native`), so no other parser receives them.
> - **Rollout order:** the `ai-quotation` function first, then the web app. There is no migration. Reading real documents has not been tried with the live models yet; the tests use scripted answers (`scripts/doc-read-qa.ts`).

> Conversation over the company's records, December 2026. This replaces the single-lookup design described further down, which now applies only to the suggested searches.
> - **How it works:** `src/lib/myla-agent.ts` holds the loop. The AI model asks for lookups, `src/lib/myla-tools.ts` runs them, and the results go back until the model answers (7 steps and 100 seconds at most). The `ai-quotation` function only forwards each step (`task: "chat"`).
> - **What leaves Myla:** the question, up to six earlier turns of the same chat, and the records each lookup returned. National ID numbers, emergency contacts and bank account numbers are never read by a tool. Requests go only to endpoints with `data_collection: deny` and `zdr: true` (no training, no retention).
> - **Access:** every lookup uses `rowsForScoped`, the visible fields of the person's role, and the module settings. Job costs follow the Job costs page, and a figure that needs a register the person cannot open is left out, not shown as zero.
> - **Figures:** counts and totals are calculated in code and kept apart by currency. A figure of 100 or more in an answer that no lookup returned is sent back once, then marked for the reader to verify. Smaller figures are not checked.
> - **Changes:** `request_change` only opens the existing review. Typed values must appear in the person's own words. Dates, yes/no and listed options may be interpreted, and the person sees them before approving.
> - **Saved answers:** a chat now keeps the text of a written answer and what it relied on. It is hidden when the person has lost any of that access.
> - **Models:** `anthropic/claude-haiku-5.5`, with `openai/gpt-6-luna` as backup, for every AI task. `openai/gpt-4.1-mini` is shut down on 14 January 2027.
> - **Allowance:** one question counts once. `20261227000000_ai_daily_limit.sql` raises the limit from 20 to 200 a day for each company.
> - **Rollout order:** the migration, then the `ai-quotation` function, then the web app. The new function still serves the old web app.

> Chats, December 2026. The Ask tab is now a conversation with saved history.
> - **Storage:** `myla_chats` and `myla_chat_turns` (migration `20261226000000_myla_chats.sql`). Row rules let only the author read, rename or delete a chat; there is no owner or administrator view. A turn keeps the question, the heading, the search that ran and record ids, never record contents. Reopening a chat reads the records again under current permissions. Deleting a chat is permanent.
> - **Without the migration** the page still answers questions and says that history is unavailable.
> - **Follow-ups:** up to three earlier questions of the same chat, with the search each led to, are sent to the AI function as `history`. No record is sent. An `ai-quotation` version without `history` support ignores it and reads each question alone.
> - **Progress:** with `Accept: application/x-ndjson` the ask route streams each step as it starts, then the answer. Steps are never invented by the page. Stopping a question saves nothing.
> - **Changes:** a turn links to its proposal, and a reopened chat shows the outcome recorded there. It cannot be approved from history.

> Screen change, December 2026: suggested questions run at once, because they never use the AI service. Answers show a plain heading, the linked client, job or supplier, the stored amount (only when its currency is recorded) and what was checked. Tabs stay open in the background, so the discard warning is gone. A quotation draft is reviewed in the quotation editor, without a separate tick box.

Myla Assistant keeps the existing /[org]/ai-assistant route and adds Ask Myla as the first/default tab. Other drafting tabs remain permission-filtered. Read-capable users can use Ask without record-create permission; read-only billing can use it while account access is allowed. Fully blocked billing, disabled resources, unknown roles and temporary-password accounts are rejected server-side.

## Supported scope

Find recent or named quotations, invoices, jobs and tasks; overdue invoices/tasks; invoice statuses ISSUED/PARTIALLY_PAID/OVERDUE; and quotations in SUBMITTED/INTERNAL_REVIEW. Each question is independent (no conversation memory). Examples populate the question field; nothing submits without the consent checkbox and Ask Myla action. Results link to the existing full-detail pages or registers.

Only the user's question is sent to OpenRouter via the existing private ai-quotation function with task=ask. The provider returns a constrained resource/filter/query plan, not SQL or narrative answers. Unsupported/ambiguous/multi-resource/action/aggregate requests should return resource=null; MYLA asks the user to narrow the request. Parsed resource and filter values are allowlisted, incompatible combinations rejected, and the search string is bounded and stripped of wildcard/control punctuation. Invalid plans never run arbitrary queries.

The Next.js API independently validates permissions, applies organization and soft-delete filters on the cookie/bearer-bound RLS Supabase client, and performs the existing rowAllowed scope check. The service role is used only for the private provider proxy/quota call, never to retrieve the user's records. Provider output cannot choose URLs, organization IDs or record IDs. Titles, references and links are built only from scoped database rows. No retrieved records are sent back to the provider. No user record write tools are exposed; only the existing quota counter is mutated.

## Accuracy boundaries

The endpoint reads at most 201 candidate rows, evaluates up to 200 recent candidates, and returns at most 12 matches. Status/date filtering is applied to the scoped window. The response explicitly warns this is not a complete register; zero matches do not claim there are no matching records elsewhere. Invoices are identified by stored status, not an AI-calculated balance. No financial sums, mixed-currency totals, forecasts or customer balance assertions are returned. Overdue means a supported open status and due date before today in UTC. Full-register links are labelled View all, not falsely presented as filtered links. No pagination is provided inside Ask in this increment.

This is a useful navigation-first release, not unrestricted chat over every module. Account/team/member scope and actual provider interpretation need staging acceptance. If a provider misinterprets a question within the allowed schema, the generated answer describes the filter actually applied and the user can rephrase or inspect the register.

## UX

One question box, examples filtered to enabled/readable resources, concise opt-in and expandable help. Results focus automatically for keyboard users. Inline errors and inline tab-discard controls replace browser alerts/confirmations. Draft modes retain review/consent and task-creation approval. The previous UI cleanup is included: concise labels, secondary information in How AI works, draft-first quotation results and shorter task-copy.

## Verification and rollout

Passed locally: scripts/ask-myla-qa.ts (actual route executed with mocked auth/storage/provider), expanded Edge-handler tests in scripts/ai-quotation-qa.ts, scripts/ai-tasks-qa.ts, scripts/ai-ux-qa.ts, TypeScript and Next.js production build. These are not live authenticated browser tests. No customer records were changed or sent to a live provider during implementation.

Deploy the updated Supabase ai-quotation function first (new task=ask protocol), then deploy the web application. No new migration or secrets are needed; Ask shares the existing 20-attempt/workspace/UTC-day limit. The old function rejects ask requests rather than giving ungrounded answers. Neither deployment has been performed in this implementation pass.

Staging acceptance: owner, viewer, scoped staff and external users; disabled modules; foreign-tenant/project records; quota failure; unsupported questions; empty/multiple results; long questions; tab switches; keyboard/mobile layout; live model plan interpretation; invoice status versus receipt allocation state. Keep all money/record mutations in the established reviewed workflows.
