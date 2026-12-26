# Review: holiday-notice, round 1

<!-- Kept for the record. The tool only reads REVIEW.md. The fingerprint belongs to the first draft, which is not in this folder. -->

Reviewer: chat B (reviewer)
Reviewed: 5d0c1e7a92bf
Verdict: return

## Checked

Read notice.txt line by line and compared the weekdays with a calendar.

## Findings

- [P0] notice.txt line 4 | it says Thursday 1 January 2027, but that day is a Friday | change the weekday
- [P1] notice.txt last line | the order deadline has a time but no date | add Wednesday 30 December
