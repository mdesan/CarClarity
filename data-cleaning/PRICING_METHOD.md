# Asking-price comparison

The primary source is the locally supplied September–November 2026 Craigslist
snapshot (`datasets/archive/vehicles.csv`). The 2021 snapshot is not used.
These are advertised prices, not completed transactions or appraisals.

## Build

From the repository root:

```sh
python3 data-cleaning/build_listing_market.py datasets/archive/vehicles.csv
```

This produces `extension/data/listing-market/index.json` and one compact JSON
file per make. The panel reads only the selected make. No network request to
Craigslist is needed for pricing, and the original CSV stays outside Git.
The index records the source, dates, field order, and cleaning counts.
The project owner identified the source as
[Austin Reese's Used Cars Dataset on Kaggle](https://www.kaggle.com/datasets/austinreese/craigslist-carstrucks-data).
The index records that source URL. No license notice accompanied the local CSV;
ForCar's CC BY 4.0 attribution applies to the ForCar data only.
The panel has a small visible credits footer for ForCar, Austin Reese/Kaggle,
and the NIST statistical reference; full comparison details stay in the dropdown.

The builder accepts supported catalog models from the existing ForCar bundle,
using the longest matching model name to separate models from trim text. It
derives shorthand from catalog words (suffixes and a single omitted word),
requires a unique model or a consistent full model at the start of the listing
headline, and rejects conflicting explicit model names. A bare family name can
be refined by a more specific headline. Missing model or trim fields can be
recovered from that headline; generic sales wording is not treated as trim.
Conflicting headline years and explicit alternative models are not silently
combined. Commercial-body descriptions are excluded from passenger comparisons.
It rejects missing required vehicle fields, years outside 1984–next year, prices
outside $500–$200,000, mileage outside 0–500,000, explicitly broken/rolled-over
odometers, buses/offroad vehicles, and payment headlines. These are application
limits, not universal definitions of a valid vehicle. Ambiguous model names
are excluded instead of guessed. Prices are not filtered to make the result
agree with the user's asking price.

Repeated VINs are collapsed to the most recent dated advertisement. Repeated
listing IDs and identical normalized price/spec combinations are collapsed too.
VINs are hashed; descriptions, images, addresses and coordinates are not bundled.
Identical price/spec deduplication may collapse different but indistinguishable
cars; the count measures distinct observations after cleaning, not market size.

## Selecting comparable listings

1. Match the canonical make/model and exclude this listing ID or matching VIN.
   If a confirmed model plus trim exactly identifies a separate catalog model,
   compare that variant (for example Civic + Type R) rather than the base model.
   The ForCar fallback uses the same explicit variant and normalizes company
   suffixes in make names. It does not invent a variant from a similar spelling.
2. Reject known conflicts in fuel, drivetrain, transmission, and body style.
   Hybrid/plug-in/electric wording is checked before a seller's generic gas label.
   Body-style synonyms are normalized; matching VIN body information takes
   priority over seller body labels. Unknown labels do not become false conflicts.
3. Search the exact model year within 20,000, 35,000 and 50,000 miles. Use the
   nearest window supplying at least eight, or retain the largest smaller sample
   for fallback. Do not widen a useful sample simply to remove a confidence warning.
4. When trim is supplied, search same-trim/same-year records first, then other
   trims in that exact year. Only if neither supplies eight records, try the
   matching trim in adjacent years and finally other trims in adjacent years,
   within 25,000 and 50,000 miles. Mixed trims and adjacent years are disclosed.
   Larger sample counts never remove an existing mileage or configuration warning.
5. Retain up to 40 nearest odometers, preferring the exact year. At least five
   records are required for the primary estimate. No extrapolated per-mile
   discount is applied.

Unknown configuration fields can remain in the sample; debug shows the selected
records and filters. Small samples, adjacent years, missing mileage, a remaining
mileage gap, broad price spread, or uncertain fuel/trim lower confidence.
The snapshot is lower confidence after 180 days and is not used after 365 days.
These cutoffs and the search windows are CarClarity rules, not NIST guidance.

## Range and rating

Use the median comparable asking price as the midpoint. The range is the 25th
through 75th percentiles, expanded when needed to at least 5% either side of
the median and rounded outward to $50. Linear interpolation between sorted
observations calculates the percentiles.

The interquartile range is an established measure of spread that is less
affected by extreme observations than standard deviation. See
[NIST: Interquartile Range](https://www.itl.nist.gov/div898/software/dataplot/refman2/auxillar/iqrange.htm).
NIST supports the statistic, not CarClarity's vehicle-matching rules or ratings.
The middle 50% is a typical asking-price interval, **not** a 95% confidence or
prediction interval and not a guarantee that half of future sales fall within it.

- More than 25% below the range's lower end: unusually low price, with caution.
- Otherwise below the range: good deal, or "Lower asking price" when less certain.
- Inside the range: fair deal compared with the selected advertisements.
- Above the range: a little pricey.
- More than 7.5% of the median above the upper end: overpriced.
- Within 2% of a rating boundary: use the existing boundary wording.

The 5% floor, $50 rounding, 7.5% rating step and 2% boundary wording are explicit
CarClarity presentation rules. They are not published ForCar deal bands.

The gauge uses 10% grey, 35% green, 30% yellow, and 25% red. Grey ends at
75% of the lower price boundary, green ends at the lower boundary, yellow
ends at the overpriced cutoff, and red covers higher prices. The pointer
is interpolated within each segment. Fair and slightly pricey both occupy
yellow; their text labels remain distinct. This changes the presentation,
not the estimated range. Lower confidence appears as a yellow caution icon
beside the heading, with a short message on hover or keyboard focus. Detailed
reasons remain inside How we compared prices and Debug.

Listing red flags uses the same gauge thresholds for unusually low and
overpriced asking prices. Limited comparisons retain these checks with
explicitly qualified wording. Missing/mismatched price results and advertised
payment amounts do not produce price flags. These are price cautions, not
evidence of fraud or a mechanical problem.

Mileage cautions use the full same-model, same-year sample after configuration
filters and self-exclusion, before applying the pricing mileage window. At
least 20 observations and a snapshot no older than 180 days are required. Flag
readings outside the 10th–90th percentiles only when they also differ from the
median by at least 20,000 miles. These are CarClarity caution thresholds, not
manufacturer service-life limits. Different brands receive the same rules
applied to their own data. Debug includes counts, percentiles, and skip reasons.
An unusual reading suggests checking records; it does not establish wear,
odometer fraud, reliability, or how much life the car has left. Sparse samples
do not receive a model-specific claim. The older extremely-low-for-age check
remains a fallback when no usable model distribution exists.

The brief Clarity report opens with a plain-sentence deal verdict compared with
similar cars. It waits for the completed red-flag result and preserves the
displayed rating's meaning, range, and confidence from Deal analysis. It names
detected flags or states that none were detected in the available checks.
Buyer observations remain included; generated repair costs do not. Report
inputs are captured for that listing so later lookups cannot mix their results.
Driving range in miles is excluded from odometer-conflict checks.
Seller analysis uses status to separate current problems from positive claims
and completed repairs; verification severity does not turn a claim into a
current problem. Only current problems enter the report's seller-concern text.
Claims and past repairs retain their quotes and verification advice separately.

Title status never filters, discounts, or changes the price rating. Explicit
title problems appear separately under Listing red flags. Seller types and
locations are mixed; unobserved condition, trim and title differences remain
limitations. Review comparable records in Debug before treating a surprising
estimate as meaningful.

## Fallback

When fewer than five useful individual listings are available, use the existing
[ForCar model-year aggregate](https://forcar.org/open-data/) (CC BY 4.0), first
for the exact year and then within two years. ForCar's averages are not mixed
with the individual listings. Show a ±12.5% CarClarity range and always label
the fallback lower confidence. The old fixed mileage penalty is removed: an
aggregate average cannot establish a model-specific mileage relationship.

No match or a wildly implausible asking price leaves the rating unavailable.
If only one to four close listings exist and ForCar has no usable fallback,
retain the existing Show me anyway option with a very rough reference range,
expanded to at least ±20%. This is a CarClarity uncertainty rule, not a measured
interval; it stays hidden until the user asks to see it.
Missing source files fail independently; one working source can still supply
the comparison. Request tokens prevent an older lookup updating a new listing.

## Validation

Run these locally from the repository root:

```sh
(cd data-cleaning && python3 -B -m unittest discover -s tests -v)
node --test data-cleaning/tests/test_market_pricing.cjs
node data-cleaning/evaluate_listing_market.cjs 1000
node data-cleaning/check_market_release.cjs
```

The evaluation deterministically selects advertisements by hashed listing ID,
holds each one out by ID/VIN, and compares its advertised price with the
remaining comparables. It reports coverage, median absolute percentage error,
and the fraction falling inside the displayed range, separately for stronger
and limited samples. This checks consistency within the same snapshot, not
accuracy against independent sold prices. The target asking price never enters
the comparable-selection or range calculation.

The release check covers every bundled make/model and supported ForCar fallback
model, using its most represented year. It checks missing inputs, gauge
boundaries, report/red-flag agreement, and explicit model/trim variants. It uses
local data and a simulated DOM; it does not certify every model year or replace
native Chrome/Edge rendering checks and live NHTSA/Gemini integration checks.
