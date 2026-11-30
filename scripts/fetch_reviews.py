"""Download public Groww Play Store reviews from the last N weeks into a CSV.

Usage:
    pip install google-play-scraper
    python scripts/fetch_reviews.py --weeks 12 --out data/groww_playstore_reviews_12w.csv

Pulls "most relevant" reviews (long, upvoted, spread across months) plus the newest ones,
removes duplicates, and keeps only reviews from the last N weeks. No reviewer names are saved.
"""
import argparse
import csv
from datetime import datetime, timedelta, timezone

from google_play_scraper import Sort, reviews

APP_ID = "com.nextbillion.groww"


def pull(sort, pages, per_page=150):
    out, token = [], None
    for _ in range(pages):
        batch, token = reviews(APP_ID, lang="en", country="in", sort=sort, count=per_page, continuation_token=token)
        out.extend(batch)
        if not token or not batch:
            break
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weeks", type=int, default=12)
    ap.add_argument("--out", default="data/groww_playstore_reviews_12w.csv")
    args = ap.parse_args()

    cutoff = datetime.now(timezone.utc) - timedelta(weeks=args.weeks)
    seen = {}
    for r in pull(Sort.MOST_RELEVANT, 10) + pull(Sort.NEWEST, 3):
        at = r["at"].replace(tzinfo=timezone.utc)
        if r.get("content") and at >= cutoff:
            seen[r["reviewId"]] = r

    rows = sorted(seen.values(), key=lambda r: r["at"], reverse=True)
    with open(args.out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["review_id", "date", "rating", "thumbs_up", "app_version", "review_text"])
        for r in rows:
            w.writerow([r["reviewId"], r["at"].date().isoformat(), r["score"], r.get("thumbsUpCount", 0),
                        r.get("reviewCreatedVersion") or "", r["content"].replace("\n", " ")])
    print(f"Saved {len(rows)} reviews to {args.out}")


if __name__ == "__main__":
    main()
