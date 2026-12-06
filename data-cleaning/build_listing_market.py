"""Build small, offline price-comparison files from the recent Craigslist CSV.

Run from the repository root. No downloads or third-party packages are needed.
The CSV stays local; only numeric prices/specs and hashed vehicle IDs are bundled.
"""

import argparse
import csv
import hashlib
import json
import re
from collections import Counter, defaultdict
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path


FIELDS = ["id", "year", "model", "price", "mileage", "trim", "fuel", "drive",
          "transmission", "body", "seller", "vehicleHash"]
MAKE_ALIASES = {"chevy": "chevrolet", "vw": "volkswagen", "rover": "landrover",
                "mercedes": "mercedesbenz", "landrover": "landrover"}


def key(text):
    return re.sub(r"[^a-z0-9]", "", str(text).lower())


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def valid_vin(text):
    vin = text.strip().upper()
    return vin if re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", vin) and len(set(vin)) > 4 else ""


def model_names(name):
    names = {key(name)}
    names.add(key(re.sub(r"[-\s]+class$", "", name, flags=re.I)))
    names.add(key(re.sub(r"^model\s+", "", name, flags=re.I)))
    return names


def load_catalog(path):
    catalog = defaultdict(dict)
    for year, make, model, *_ in json.loads(path.read_text())["records"]:
        catalog[key(make)][model] = model_names(model)
    return catalog


def resolve_model(text, catalog):
    # Longest catalog prefix keeps Camry Solara separate from Camry, for example.
    prefix = ""
    best = None
    for word in re.finditer(r"[a-z0-9]+", text.lower()):
        prefix += word[0]
        matches = [name for name, aliases in catalog.items() if prefix in aliases]
        if len(matches) == 1:
            best = (matches[0], text[word.end():].strip())
    return best


@lru_cache(maxsize=128)
def shortened_models(names):
    # Derive abbreviations from catalog words, not a list of brand exceptions.
    aliases = defaultdict(set)
    for name in names:
        words = re.findall(r"[a-z0-9]+", name.lower())
        forms = [words[start:] for start in range(1, len(words))]
        forms += [words[:index] + words[index + 1:] for index in range(len(words))]
        for form in forms:
            alias = "".join(form)
            if len(alias) >= 3 and alias not in MAKE_ALIASES:
                aliases[alias].add(name)
    return aliases


def short_model_matches(text, catalog):
    aliases = shortened_models(tuple(sorted(catalog)))
    prefix = ""
    best = (set(), "")
    for word in re.finditer(r"[a-z0-9]+", text.lower()):
        prefix += word[0]
        if prefix in aliases:
            best = (aliases[prefix], text[word.end():].strip())
    return best


def headline_model(title, make, catalog):
    words = list(re.finditer(r"[a-z0-9]+", title.lower()))
    if not words:
        return None
    start = 1 if re.fullmatch(r"(?:19|20)\d{2}", words[0][0]) else 0
    if start >= len(words):
        return None
    # A headline can begin with the model, or with the make then model.
    match = resolve_model(title[words[start].start():], catalog)
    if match:
        return match
    prefix = ""
    for word in words[start:start + 4]:
        prefix += word[0]
        if MAKE_ALIASES.get(prefix, prefix) == make:
            return resolve_model(title[word.end():].strip(), catalog)
    return None


def resolve_listing_model(text, title, make, catalog, year=None):
    headline_year = re.match(r"^\W*((?:19|20)\d{2})\b", title)
    if year and headline_year and int(headline_year[1]) != year:
        return None
    alternatives = re.split(r"\s*(?:/|\bor\b)\s*", text, flags=re.I)
    if len(alternatives) > 1:
        named_models = set()
        for part in alternatives:
            match = resolve_model(part, catalog)
            if match:
                named_models.add(match[0])
        if len(named_models) > 1:
            return None
    exact = resolve_model(text, catalog)
    headline = headline_model(title, make, catalog)
    if exact:
        if headline and headline[0] != exact[0]:
            # A more specific headline can refine a bare family name.
            base = re.findall(r"[a-z0-9]+", exact[0].lower())
            specific = re.findall(r"[a-z0-9]+", headline[0].lower())
            if not trim_key(exact[1]) and specific[:len(base)] == base:
                return headline
            return None
        return (exact[0], exact[1] or (headline[1] if headline else ""))
    candidates, remainder = short_model_matches(text, catalog)
    if headline:
        if not candidates or headline[0] in candidates:
            return headline[0], remainder or headline[1]
        return None
    if len(candidates) == 1:
        return next(iter(candidates)), remainder
    return None


def trim_key(text):
    # Configuration words belong in their own fields, not in the trim comparison.
    text = re.sub(r"\b(?:hybrid|plug.in|awd|fwd|rwd|4wd|4x4|4matic|gas|diesel|electric)\b", " ", text.lower())
    words = re.findall(r"[a-z0-9]+", text)
    stop_words = {"sedan", "coupe", "convertible", "suv", "hatchback", "wagon", "pickup", "truck",
                  "automatic", "manual", "clean", "excellent", "like", "new", "good", "great", "low",
                  "mileage", "miles", "only", "runs", "drives", "sale", "for", "with", "loaded",
                  "warranty", "financing", "condition", "nice", "well", "maintained", "call"}
    return words[0] if words and not words[0][0].isdigit() and words[0] not in stop_words else ""


def normalize_row(raw, catalog, earliest, latest):
    try:
        raw_year = float(raw.get("year", ""))
        year = int(raw_year)
        price = float(raw.get("price", ""))
        mileage = float(raw.get("odometer", ""))
        posted = date.fromisoformat(raw.get("posting_date", "")[:10])
    except (ValueError, TypeError, OverflowError):
        return None, "missing_or_invalid_numbers_or_date"
    if raw_year != year or not 1984 <= year <= latest.year + 1 or not 500 <= price <= 200000 or not 0 <= mileage <= 500000:
        return None, "outside_supported_price_year_or_mileage"
    if not earliest <= posted <= latest:
        return None, "outside_recent_snapshot"
    title = raw.get("title", "")
    if re.search(r"\b(?:down payment|\$[\d,]+\s*down|\$[\d,]+\s*/\s*mo|monthly payment)\b", title, re.I):
        return None, "payment_in_headline"
    if raw.get("odometer_broken", "").lower() in ("true", "1", "yes") or raw.get("odometer_rolled_over", "").lower() in ("true", "1", "yes"):
        return None, "unreliable_odometer"
    if raw.get("type", "").lower() in ("bus", "offroad"):
        return None, "unsupported_body"
    commercial = r"\b(?:box truck|dump truck|tow truck|flatbed|semi[- ]truck|tractor[- ]trailer|commercial truck|cargo van|chassis cab|cab and chassis|motorhome|school bus)\b"
    advertised_title = re.split(r"\b(?:trade for|trades? welcome|will trade|swap for)\b", title, flags=re.I)[0]
    if re.search(commercial, raw.get("model", "") + " " + advertised_title, re.I):
        return None, "unsupported_body"
    make = MAKE_ALIASES.get(key(raw.get("manufacturer", "")), key(raw.get("manufacturer", "")))
    text = raw.get("model", "").strip()
    if not make or make not in catalog:
        return None, "unknown_make"
    match = resolve_listing_model(text, title, make, catalog[make], year)
    if not match:
        return None, "unresolved_model"
    model, remainder = match
    identity = text + " " + title
    fuel = raw.get("fuel", "").lower()
    if re.search(r"\b(?:plug.in hybrid|phev|prime(?!\s+(?:condition|shape)))\b", identity, re.I):
        fuel = "plug-in hybrid"
    elif re.search(r"\bhybrid\b", identity, re.I):
        fuel = "hybrid"
    fuel = fuel if fuel in ("gas", "diesel", "hybrid", "plug-in hybrid", "electric") else ""
    vin = valid_vin(raw.get("VIN", ""))
    listing_id = raw.get("id", "").strip()
    row = [listing_id, year, model, round(price), round(mileage), trim_key(remainder), fuel,
           raw.get("drive", "").lower(), raw.get("transmission", "").lower(),
           raw.get("type", "").lower(), raw.get("seller_type", "").lower(), digest(vin) if vin else ""]
    return (make, row, posted), None


def build_bundle(source, catalog_path, output):
    catalog = load_catalog(catalog_path)
    # A recent snapshot is bounded by the build date, not an arbitrary date in a row.
    latest = date.today()
    earliest = latest - timedelta(days=180)
    counts = Counter()
    vehicles = {}
    csv.field_size_limit(20000000)
    with source.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        required = {"id", "year", "manufacturer", "model", "price", "odometer", "posting_date"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Expected the recent Craigslist vehicles CSV.")
        for raw in reader:
            counts["inputRows"] += 1
            value, reason = normalize_row(raw, catalog, earliest, latest)
            if reason:
                counts[reason] += 1
                continue
            make, row, posted = value
            # Prefer the latest advertisement for a VIN. Without a VIN, repeated
            # IDs are removed; identical price/spec combinations are collapsed below.
            fallback = json.dumps([make, *row[1:11], raw.get("state"), key(raw.get("title", ""))])
            vehicle_id = row[11] or row[0] or digest(fallback)
            if vehicle_id in vehicles:
                counts["duplicateVehicleRows"] += 1
                if posted <= vehicles[vehicle_id][2]:
                    continue
            vehicles[vehicle_id] = (make, row, posted)
    groups = defaultdict(list)
    fingerprints = set()
    dates = []
    for make, row, posted in sorted(vehicles.values(), key=lambda item: item[2], reverse=True):
        fingerprint = (make, *row[1:11])
        if fingerprint in fingerprints:
            counts["duplicatePriceSpecRows"] += 1
            continue
        fingerprints.add(fingerprint)
        groups[make].append(row)
        dates.append(posted.isoformat())
    if not groups:
        raise ValueError("No usable recent listings. Refresh the source CSV.")
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    for make, rows in sorted(groups.items()):
        filename = make + ".json"
        (output / filename).write_text(json.dumps({"records": rows}, separators=(",", ":")) + "\n", encoding="utf-8")
        files[make] = filename
    metadata = {
        "version": 1, "source": "Craigslist listings via Austin Reese / Kaggle", "sourceFile": str(source),
        "sourceUrl": "https://www.kaggle.com/datasets/austinreese/craigslist-carstrucks-data",
        "license": "Not supplied with the local CSV",
        "builtAt": latest.isoformat(), "dateRange": [min(dates), max(dates)],
        "fields": FIELDS, "files": files, "listingCount": sum(map(len, groups.values())),
        "quality": dict(counts), "method": "Same model/year and similar mileage; median and 25th–75th percentiles",
        "modelMatching": "Catalog names, unambiguous shorthand, and consistent headline identities",
        "methodUrl": "https://www.itl.nist.gov/div898/software/dataplot/refman2/auxillar/iqrange.htm",
        "titleAdjustment": False,
    }
    (output / "index.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--catalog", type=Path, default=Path("extension/data/forcar-market.json"))
    parser.add_argument("--output", type=Path, default=Path("extension/data/listing-market"))
    args = parser.parse_args()
    result = build_bundle(args.source, args.catalog, args.output)
    print(json.dumps({key: result[key] for key in ["listingCount", "dateRange", "quality"]}, indent=2))
