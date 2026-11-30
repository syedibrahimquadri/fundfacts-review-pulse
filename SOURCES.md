# Sources

All checked on 2026-11-30.

## Official sources used in the fee explainers

| # | Source | Used for |
|---|--------|----------|
| 1 | [Groww pricing](https://groww.in/pricing) | Brokerage (0.1% or ₹20, whichever is lower, min ₹5), DP charges, statutory charges, 18% GST, ₹0 account opening and maintenance, MTF interest (14.95% a year), pledge (₹20 per ISIN), auto square-off (₹50), DDPI (₹100 + GST) |
| 2 | [Groww Help: What are DP charges?](https://groww.in/help/stocks,-f&o,-ipo-&-mtf/sx-margin/what-are-dp-charges-depository-participant-charges-1) | DP charge per sale: ₹20 (₹3.50 depository + ₹16.50 Groww), ₹19.75 for women investors, depository part only below ₹100 |
| 3 | [Groww pricing: stocks](https://groww.in/pricing/stocks) | Stock and MTF charge details |
| 4 | [Groww Help: What are the charges for mutual fund investments?](https://groww.in/help/mutual-funds/searchable/what-are-the-charges-for-mutual-fund-investments--93) | Groww charges nothing for direct mutual funds; the fund house may charge expense ratio, exit load, stamp duty, taxes |
| 5 | [Groww Help: Are there any charges for withdrawing/redeeming?](https://groww.in/help/mutual-funds/order/are-there-any-charges-for-withdrawing-redeeming) | No Groww fee on redemption; exit load may apply |
| 6 | [AMFI: What is Total Expense Ratio?](https://amfiindia.com/investor-corner/knowledge-center/Expense-Ratio.html) | Expense ratio definition and daily disclosure |

The explainer for the fee identified this week (trade charges) cites sources 1 and 2.

## Review data

| Source | Notes |
|--------|-------|
| [Groww on Google Play](https://play.google.com/store/apps/details?id=com.nextbillion.groww) | Public reviews, 7 Sep to 29 Nov 2026, pulled via the Play Store web endpoint (hosted app) or `scripts/fetch_reviews.py`. Saved in `data/groww_playstore_reviews_12w.csv` without reviewer names. |

## Milestone 4 product

| Source | Notes |
|--------|-------|
| [FundFacts](https://newai-iota-indol.vercel.app/) | Facts-only mutual fund assistant (15 HDFC funds, Groww scheme pages + SEBI/AMFI). This milestone analyses the Groww app those funds are bought through. |
