# Deal-analysis release check

Checked December 5, 2026 against the locally bundled September–November 2026
asking-price data. This is an offline functional and data-consistency check.

## Coverage

- 145,217 cleaned individual observations across 36 bundled makes.
- 723 bundled make/model pairs, plus supported-make ForCar catalog models.
- 790 representative model cases across 54 make names, using each model's
  most represented year. This does not test every year or configuration.
- 484 cases used individual listings; 299 used the lower-confidence ForCar
  fallback; seven had no usable comparison for the tested year.
- 3,114 price-boundary checks and 3,904 brief-report checks passed.
- 73 explicit catalog family/model-plus-trim checks passed.
- 22 Python and 48 JavaScript regression tests passed.

The seven unavailable sample cases were BMW 228 (2026), BMW 328Ic (1997),
BMW 325Is (1995), BMW 328Is (1997), Chevrolet 4500 (2025), Chrysler New Yorker
(1993), and Volvo Vnl (1999). Chevrolet 4500 and Volvo Vnl are outside the intended
passenger-vehicle scope. A catalog entry alone does not guarantee a useful
market comparison or make a vehicle supported by the extension.

763 representative cases carried at least one lower-confidence warning.
Small samples, mixed/unknown trims, adjacent model years and missing fields
remain real limitations; the audit does not relax these warnings to improve
the pass rate.

## General fixes verified

- Explicit model-plus-trim identities such as Civic + Si, Civic + Type R,
  and Prius + Prime use the corresponding catalog variant when available.
  A sparse performance/hybrid variant does not silently use the base model's
  ForCar fallback.
- Equivalent body labels are normalized, including truck/pickup and
  Sedan/Saloon. Matching VIN body information takes priority over seller labels.
- Corporate make-name suffixes are normalized without merging distinct brands
  such as BMW and BMW Alpina.
- Invalid years, malformed numeric observations and invalid price ranges cannot
  produce a rating.
- Gauge classifications, price red flags and report wording agree at tested
  boundaries. Missing price/mileage and absent data are handled explicitly.
- Regression checks cover independent source failures, listing switches during
  loading, seller-claim classification and stale report prevention.

## Asking-price consistency

The deterministic 1,000-advertisement holdout check excluded each target by
listing ID/VIN. Of 974 matches, 878 had at least five comparisons. Their median
absolute percentage difference from the advertised price was 16.93%; 64.92%
were within 25%. Stronger matches numbered 54 with a median difference of
12.60%. The displayed interval contained 45.56% of targets with five or more
comparisons; it is a middle-price interval, not a 95% prediction interval.

This measures consistency with other asking prices in the same snapshot.
It does not establish accuracy against independent completed-sale prices.

## Reproduce

```sh
(cd data-cleaning && python3 -B -m unittest discover -s tests -v)
node --test data-cleaning/tests/test_market_pricing.cjs
node data-cleaning/check_market_release.cjs
node data-cleaning/evaluate_listing_market.cjs 1000
```

## Remaining manual checks

The release script uses a simulated DOM and local files. It does not exercise
native Chrome/Edge side-panel rendering, current live NHTSA/FuelEconomy.gov
responses, or Gemini. Browser inventory was checked, but the unpacked extension
was not connected through the browser automation provider. A native Chrome/Edge
smoke test remains before treating the whole extension as release-verified.
