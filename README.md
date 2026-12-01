# FundFacts Review Pulse

Milestone 5: an AI workflow that turns Groww Play Store reviews into a weekly product pulse and a support-ready fee explainer, then logs both to internal tools, but only after a person approves.

**Product:** Groww, the app behind [FundFacts](https://newai-iota-indol.vercel.app/) (Milestone 4). FundFacts answers questions on 15 HDFC Mutual Fund schemes using Groww scheme pages.

- **Working prototype:** https://syedibrahimquadri.github.io/fundfacts-review-pulse/ (runs in the browser on 1,333 real reviews; no login, no server)
- **Full version with live Play Store fetch (Hatchable):** https://fundfacts-review.hatchable.site
- **n8n workflow:** [`n8n/fundfacts_review_pulse_workflow.json`](n8n/fundfacts_review_pulse_workflow.json)

---

## What it does

```mermaid
flowchart LR
  A[Groww reviews<br/>last 12 weeks<br/>live or CSV] --> B[Review intelligence<br/>≤5 themes · top 3<br/>3 real quotes<br/>fee confusion]
  B --> C[AI summaries<br/>optional, validated]
  C --> D[Weekly pulse ≤250 words<br/>+ fee explainer]
  D --> E{Human approval}
  E -- Approve --> F[notes.append_entry<br/>Google Doc / Notes]
  F --> G[gmail.create_draft<br/>never sent]
  E -- Reject --> H[Nothing written]
```

| Step | What happens | Where in code |
|------|--------------|---------------|
| 1. Review intelligence | Cleans and de-duplicates reviews, keeps the last 12 weeks, groups them into 5 themes, ranks the top 3, picks 3 real quotes (verbatim excerpts with review IDs), and scores 4 Groww charge types for confusion | `engine/engine.js` → `analyze()` |
| 2. Weekly pulse | ≤250-word note: top themes, quotes, key observation, 3 action ideas. Shortens quotes automatically if it runs over | `buildPulse()` |
| 3. Fee explainer | ≤6 neutral bullets from Groww's official pricing, 2 official links, "Last checked" date | `buildExplainer()` + `FEES` |
| AI step (optional) | The LLM writes the theme summaries, observation and actions as JSON. Output is checked: right shape, and no numbers that aren't in the data. If it fails, rule-based text is used | `llmPrompt()`, `validateLLM()` |
| MCP actions | After approval: append the notes entry, then create the email draft | `app/lib/tools.js`, n8n Google Docs + Gmail nodes |

The same engine runs in both versions. `scripts/build_n8n.mjs` copies it into the n8n Code nodes.

---

## Fee issue identified from the reviews

**Brokerage and charges on stock trades:** 62 of 1,140 reviews mention it, and 33 of those use confusion or complaint words ("hidden", "not shown", "deducted", "contract note", "too high").

Users sell at a profit and then receive less money than they expected, because brokerage, the DP charge, statutory charges (STT, exchange, SEBI, stamp duty) and GST come out of the sale amount. Examples from the data:

> "Customers should be able to see the complete brokerage, transaction charges, taxes, and total deductions before confirming every order." (3★, 9 Nov 2026)

> "Grow charges excessively high fees for F&O trading, including brokerage, platform charges, and other hidden costs." (1★, 9 Nov 2026)

How the four charge types scored this run:

| Charge | Reviews mentioning it | With confusion words |
|--------|----------------------|----------------------|
| **Brokerage and charges on stock trades** | **62** | **33** |
| MTF interest and pledge charges | 11 | 3 |
| Account opening, maintenance and DDPI | 8 | 2 |
| Mutual fund charges (exit load, stamp duty, expense ratio) | 4 | 3 |

Exit load (the brief's example) barely appears in Groww reviews, so the workflow picked the charge users actually complain about. If mutual fund charges ever lead, the same workflow switches to the exit load / stamp duty / expense ratio explainer automatically.

---

## Where the approval happens

**Prototype:** Step 4 on the Run page. After the analysis, a yellow **Approval required** panel shows the exact JSON payloads for both tool calls. Nothing is written until you enter your name and click **Approve and run actions**. **Reject** ends the run with no writes. Each run can only be decided once, and every decision and tool call is recorded in the **Approval log** tab.

**n8n:** the **Approval gate** node (a Form page). The execution pauses there and shows the full pulse, explainer, themes and fee scores. Choose *Approve* or *Reject* and enter your name. Only *Approve* reaches the **MCP: Append to Google Doc** and **MCP: Create Gmail draft** nodes.

---

## How to run

### Option A: prototype in the browser (no setup)

1. Open https://syedibrahimquadri.github.io/fundfacts-review-pulse/
2. Click **Analyse Groww reviews (last 12 weeks)**, or upload your own reviews CSV
3. Review the themes, quotes, fee signal, pulse and explainer
4. Enter your name, then click **Approve and run actions**
5. Open the **Notes doc** tab (the appended entry) and the **Email drafts** tab (the draft, with Copy and Open-in-mail buttons)

This page (`index.html`) is a single file built by `scripts/build_static.mjs`. It runs the same engine as the other versions. Approvals, the notes doc and the email drafts are saved in your browser. The Hatchable version adds a live Google Play fetch and optional AI summaries.

### Option B: n8n (real Google Docs + Gmail)

1. In n8n: **Create workflow → ⋯ → Import from file →** `n8n/fundfacts_review_pulse_workflow.json`
2. **Config** node: paste your Google Doc URL into `google_doc_url` (create an empty doc first). Optionally set `email_to`.
3. **LLM: write summaries** node: create a *Header Auth* credential with Name `Authorization` and Value `Bearer YOUR_GEMINI_KEY` (get a key at https://aistudio.google.com/apikey). The default URL is Gemini's OpenAI-compatible endpoint and the default model is `gemini-3.5-flash`. For OpenAI, change `llm_base_url` to `https://api.openai.com/v1` and `llm_model` to an OpenAI model name.
4. Connect Google Docs OAuth2 and Gmail OAuth2 credentials on the two **MCP** nodes.
5. Click **Execute workflow**, open the test form URL (`/form-test/fundfacts-review-pulse`), or publish the workflow and use `/form/fundfacts-review-pulse`. Pick **Fetch live from Google Play** or **Upload CSV**, and submit.
6. Approve on the next page. The entry is appended to the end of your Google Doc and a Gmail draft is created.

If the LLM key is missing or the call fails, the workflow still finishes using rule-based summaries. If a Google step fails, the final page says which one and why.

**If n8n forms don't work on your account** (the form shows "There was a problem executing the workflow" even for a brand-new form), import `n8n/fundfacts_review_pulse_workflow_no_form.json` instead. It loads the reviews CSV from this repo and replaces the form pages with an **Approval gate** box: run once (decision `pending`, nothing is written), read the outputs in **Build pulse + explainer**, then set decision to `approve` and approved_by to your name and run again.

### Option C: locally, from the CSV

```bash
node scripts/run_local.mjs data/groww_playstore_reviews_12w.csv 2026-11-30T17:55:00Z   # writes outputs/
pip install google-play-scraper && python scripts/fetch_reviews.py --weeks 12          # refresh the CSV
node scripts/build_n8n.mjs                                                            # rebuild the n8n JSON after editing engine/engine.js
```

---

## Deliverables

| Deliverable | File |
|-------------|------|
| Working prototype | https://syedibrahimquadri.github.io/fundfacts-review-pulse/ |
| Weekly product pulse | [`outputs/weekly_pulse.md`](outputs/weekly_pulse.md) |
| Fee explainer | [`outputs/fee_explainer.md`](outputs/fee_explainer.md) |
| Notes/Doc entry (appended JSON) | [`screenshots/n8n_google_doc_entry.png.png`](screenshots/n8n_google_doc_entry.png.png) (real Google Doc), [`outputs/notes_entry.json`](outputs/notes_entry.json), [`screenshots/notes_doc_appended_entry.png`](screenshots/notes_doc_appended_entry.png) |
| Email draft | [`screenshots/n8n_gmail_draft.png.png`](screenshots/n8n_gmail_draft.png.png) (real Gmail draft), [`outputs/email_draft.txt`](outputs/email_draft.txt), [`screenshots/email_draft.png`](screenshots/email_draft.png) |
| Full run with the approval gate | [`screenshots/workflow_run_and_approval_gate.png`](screenshots/workflow_run_and_approval_gate.png) |
| Reviews CSV | [`data/groww_playstore_reviews_12w.csv`](data/groww_playstore_reviews_12w.csv) (1,333 public reviews, 7 Sep to 29 Nov 2026, no reviewer names) |
| Theme and fee analysis | [`outputs/review_insights.json`](outputs/review_insights.json) |
| Sources | [`SOURCES.md`](SOURCES.md) |
| n8n workflow | [`n8n/fundfacts_review_pulse_workflow.json`](n8n/fundfacts_review_pulse_workflow.json) (no-form variant: [`n8n/fundfacts_review_pulse_workflow_no_form.json`](n8n/fundfacts_review_pulse_workflow_no_form.json)) |

## Repo layout

```
index.html              browser-only prototype for GitHub Pages (generated)
engine/engine.js        shared logic: parsing, themes, quotes, fee detection, pulse, explainer
app/                    hosted prototype (Hatchable): api/, lib/, public/, migrations/
n8n/                    importable n8n workflow (generated)
scripts/                build_n8n.mjs, build_n8n_no_form.mjs, build_static.mjs, run_local.mjs, fetch_reviews.py
data/                   reviews CSV
outputs/                generated pulse, explainer, notes entry, email draft
screenshots/            prototype screenshots
```

## Testing done

- **Hosted:** live fetch (1,140 reviews), approve (both tools ran), second approve on the same run blocked (409), missing name rejected (400)
- **n8n Cloud (real run, 1 Dec 2026):** CSV upload through the form, approval page, **Approve** → *Google Doc append: done*, *Gmail draft: created, not sent*. Screenshots: [`screenshots/n8n_approved_result.png.png`](screenshots/n8n_approved_result.png.png), [`screenshots/n8n_google_doc_entry.png.png`](screenshots/n8n_google_doc_entry.png.png), [`screenshots/n8n_gmail_draft.png.png`](screenshots/n8n_gmail_draft.png.png)
- **n8n 2.49 (local):** imported, CSV upload through the form, approval page rendered, Approve and Reject paths both finished with status *success*. The AI step was tested against a mock OpenAI-compatible server. Google steps were reached with test credentials and failed only at sign-in, as expected without a real Google login.
- **Pulse checks:** word count ≤250 (241 this run), explainer has 6 bullets and 2 official links

## Limits

- Theme grouping uses keyword signals, so a review is assigned to the one theme it matches most. 312 short reviews ("good app", "nice") match no theme and are reported as untagged.
- Charge amounts come from Groww's pricing page as of 30 Nov 2026. Re-check them when "Last checked" gets old.
