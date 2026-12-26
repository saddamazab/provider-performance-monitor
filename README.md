# Signal · Provider performance monitor

[![Build and test](https://github.com/saddamazab/provider-performance-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/saddamazab/provider-performance-monitor/actions/workflows/ci.yml)

**A provider can reject an application and still have a healthy API.** Signal separates valid business decisions from technical failures, then shows which provider and interval account for a change.

The application generates 48 hours of fictional insurance traffic in memory. It uses Node.js, a small HTTP API and a responsive SVG chart. No external data, credentials, database or third-party packages are required.

![Signal showing a latency spike, failure categories and five provider rows](preview.png)

## Run locally

Use Node.js 24 with npm. From the repository root, run

```sh
npm ci --ignore-scripts
npm run build
npm test
npm start
```

Open [127.0.0.1:4190](http://127.0.0.1:4190). The build checks JavaScript syntax. No transpilation is needed. For Docker, use

```sh
docker build -t signal-monitor .
docker run --rm -p 127.0.0.1:4190:4190 signal-monitor
```

## Investigate two incidents

The replay ends at **18:00 UTC on 16 September 2026**. The same inputs return the same results on every run.

1. **Find the slow provider.** Leave the six-hour view selected. The overall P95 is 648 ms, yet the 15:30–15:40 bucket reaches 2,187 ms. Select Cedar. The six-hour P95 rises to 1,968 ms and the technical failure count is 120. Choose **Failures** and inspect the same interval.
2. **Separate the business signal.** Select Maple, then **Declines**. The eligibility spike starts at 16:50. Maple still returns valid responses for 99.23% of attempts. Check the applicable eligibility rules and input mix before treating this as a connectivity incident.
3. **Check the arithmetic.** Choose **Show all**. The six-hour window contains 15,058 attempts. Of these, 14,106 produced quotes, 708 resulted in business declines and 244 failed technically. The 952 unquoted attempts include both categories.

Choose a metric to highlight its highest bucket. Move the pointer over the chart, tap a point, or focus it and use the arrow keys, Home and End. The comparison table stays network-wide while the chart, cards, reasons and CSV follow the selected provider. Select a column heading to sort.

## Metric definitions

| Measure | Calculation | Why it matters |
| --- | --- | --- |
| Availability | (quotes + valid declines) ÷ attempts | A valid decline is a successful exchange. |
| Technical failure rate | (timeouts + upstream 5xx + invalid replies) ÷ attempts | Count failed exchanges even if an HTTP response exists. |
| Business decline rate | declines ÷ (quotes + declines) | Missing decisions do not enter the denominator. |
| P95 latency | Sort observed durations. Take position ceil(0.95 × count), starting at 1. | The tail includes elapsed time for failures and the 3,000 ms timeout cap. |

An empty denominator produces a missing value, displayed as a dash. A period with only timeouts has zero availability and no decline rate. The chart leaves a gap where there is no measurement.

Card deltas use the preceding window of equal length. Rate changes use percentage points. The comparison table highlights availability under 98% or P95 over 1,000 ms. These are illustrative thresholds. Each trend point sits at its bucket midpoint. The y-axis rescales for each selection.

## Data flow

```mermaid
flowchart LR
  A[Seeded attempt replay] --> B[Filter and divide by UTC time]
  B --> C[Current and prior totals]
  B --> D[Trend buckets]
  B --> E[Provider comparison]
  C --> F[Bounded response cache]
  D --> F
  E --> F
  F --> G[Dashboard and CSV]
```

- [replay.js](replay.js) creates 90,547 deterministic attempts across five fictional providers. Each attempt has one terminal outcome. There are no real insurer calls.
- [metrics.js](metrics.js) builds current and previous windows using inclusive starts and exclusive ends. It computes P95 from individual observations at each level. Averaging provider percentiles would make a small provider as influential as a high-volume one.
- [server.js](server.js) validates two query parameters and caches at most 18 distinct responses. This is safe for the immutable snapshot. A live system would need a data watermark and invalidation.
- [dashboard.js](dashboard.js) skips stale fetch results when a user switches filters quickly. It exports one CSV row for each visible bucket, with UTC boundaries and unrounded rates.

### API

```sh
curl 'http://127.0.0.1:4190/api/metrics?hours=6&provider=Cedar'
```

| Window | Bucket size | CSV data rows |
| --- | --- | --- |
| 3 hours | 5 minutes | 36 |
| 6 hours | 10 minutes | 36 |
| 24 hours | 30 minutes | 48 |

Provider values are `all`, `Cedar`, `Maple`, `Birch`, `Aspen` and `Willow`. The defaults are `6` and `all`. Unknown or duplicate parameters return 400. The JSON exposes summaries, the trend and comparison rows. It omits individual events.

## Verification and limits

[metrics.test.js](metrics.test.js) exercises the formulas, boundary timestamps, invalid records, scope isolation, HTTP responses and reconciliation across all ranges. It also checks the two fictional incidents against their expected outputs.

This is an offline replay. There is no live ingestion, authentication or alert delivery. Exact sorting is reasonable at this volume. A larger deployment could maintain mergeable latency histograms, retain raw events for investigations and separate retries from customer journeys. A single attempt here cannot tell you how many customers ultimately received a quote.
