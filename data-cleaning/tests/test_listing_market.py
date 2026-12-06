import csv
import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from build_listing_market import build_bundle, normalize_row, resolve_model, resolve_listing_model, model_names, trim_key, valid_vin


class ListingMarketTests(unittest.TestCase):
    def setUp(self):
        self.catalog = {"toyota": {"Camry": {"camry"}, "Camry Solara": {"camrysolara"}}}
        self.today = date(2026, 12, 5)
        self.raw = dict(id="123", year="2020", manufacturer="toyota", model="camry se hybrid",
                        price="18000", odometer="75000", posting_date="2026-11-01T10:00:00-0400",
                        title="2020 Toyota Camry SE Hybrid", fuel="gas", type="sedan", VIN="")

    def clean(self, changes=None):
        return normalize_row({**self.raw, **(changes or {})}, self.catalog,
                             self.today - timedelta(days=180), self.today)

    def test_longest_model_wins_without_guessing(self):
        self.assertEqual(resolve_model("camry solara sle", self.catalog["toyota"]), ("Camry Solara", "sle"))
        self.assertIsNone(resolve_model("unknown sedan", self.catalog["toyota"]))

    def test_shorthand_is_derived_from_catalog_and_ambiguity_needs_a_headline(self):
        models = {name: model_names(name) for name in ["Discovery", "Discovery Sport", "Range Rover", "Range Rover Sport", "Range Rover Velar"]}
        self.assertEqual(resolve_listing_model("velar se", "", "landrover", models), ("Range Rover Velar", "se"))
        self.assertEqual(resolve_listing_model("range sport se", "", "landrover", models), ("Range Rover Sport", "se"))
        self.assertIsNone(resolve_listing_model("sport hse", "", "landrover", models))
        self.assertEqual(resolve_listing_model("sport hse", "2017 Land Rover Range Rover Sport HSE", "landrover", models), ("Range Rover Sport", "hse"))
        self.assertEqual(resolve_listing_model("sport se", "2017 Land Rover Discovery Sport SE", "landrover", models), ("Discovery Sport", "se"))

    def test_headline_recovery_and_family_refinement_work_across_brands(self):
        for make, base, specific, short, trim in [
            ("toyota", "Corolla", "Corolla Cross", "cross", "LE"),
            ("ford", "Bronco", "Bronco Sport", "sport", "Big Bend"),
            ("hyundai", "Santa Fe", "Santa Fe Sport", "sport", "AWD")]:
            models = {name: model_names(name) for name in [base, specific]}
            headline = "2022 " + make + " " + specific + " " + trim
            self.assertEqual(resolve_listing_model(short, headline, make, models)[0], specific)
            self.assertEqual(resolve_listing_model(base, headline, make, models)[0], specific)
            self.assertEqual(resolve_listing_model("", headline, make, models)[0], specific)

    def test_conflicting_explicit_models_are_not_silently_combined(self):
        models = {name: model_names(name) for name in ["Camry", "Corolla", "Camry Solara"]}
        self.assertIsNone(resolve_listing_model("camry se", "2018 Toyota Corolla LE", "toyota", models))
        self.assertIsNone(resolve_listing_model("camry se", "2018 Toyota Camry Solara SLE", "toyota", models))
        self.assertIsNone(resolve_listing_model("unknown", "Other vehicles for sale: Toyota Camry", "toyota", models))
        self.assertIsNone(resolve_listing_model("camry/corolla", "2018 Toyota Camry", "toyota", models))
        self.assertIsNone(resolve_listing_model("camry", "2019 Toyota Camry", "toyota", models, year=2018))

    def test_commercial_bodies_are_not_recovered_as_passenger_comparables(self):
        raw = {**self.raw, "manufacturer": "ford", "model": "f-450", "title": "2020 Ford F-450 4WD Flatbed"}
        value, reason = normalize_row(raw, {"ford": {"F-450": {"f450"}}}, self.today - timedelta(days=180), self.today)
        self.assertIsNone(value)
        self.assertEqual(reason, "unsupported_body")
        self.assertIsNotNone(self.clean({"title": "2020 Toyota Camry trade for flatbed"})[0])

    def test_headline_can_supply_missing_trim_without_using_sales_words(self):
        value, reason = self.clean({"model": "camry", "title": "2020 Toyota Camry SE Hybrid"})
        self.assertIsNone(reason)
        self.assertEqual(value[1][5], "se")
        self.assertEqual(self.clean({"model": "camry", "title": "2020 Toyota Camry excellent condition"})[0][1][5], "")
        for phrase in ["for sale", "106k miles", "low mileage", "loaded", "runs great"]:
            self.assertEqual(self.clean({"model": "camry", "title": "2020 Toyota Camry " + phrase})[0][1][5], "")

    def test_hybrid_overrides_generic_gas_label(self):
        value, reason = self.clean()
        self.assertIsNone(reason)
        self.assertEqual(value[1][5:7], ["se", "hybrid"])

    def test_titles_do_not_modify_price_or_eligibility(self):
        ordinary, _ = self.clean()
        rebuilt, _ = self.clean({"title_status": "rebuilt", "title": self.raw["title"] + " rebuilt title"})
        self.assertEqual(ordinary[1], rebuilt[1])

    def test_payment_headline_and_broken_odometer_are_rejected(self):
        self.assertEqual(self.clean({"title": "$999 down payment"})[1], "payment_in_headline")
        self.assertEqual(self.clean({"odometer_rolled_over": "true"})[1], "unreliable_odometer")

    def test_bad_numbers_and_old_snapshots_are_rejected(self):
        for changes in [{"price": "0"}, {"price": "NaN"}, {"odometer": "-10"}, {"year": "5000"}]:
            self.assertIsNone(self.clean(changes)[0])
        self.assertEqual(self.clean({"posting_date": "2021-05-01"})[1], "outside_recent_snapshot")

    def test_fake_vins_and_configuration_words(self):
        self.assertFalse(valid_vin("00000000000000000"))
        self.assertTrue(valid_vin("W1N4M4HB3MW111866"))
        self.assertEqual(trim_key("SE HYBRID AWD sedan"), "se")

    def test_build_collapses_repeated_vins_and_ids_without_shipping_raw_text(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            catalog = base / "catalog.json"
            catalog.write_text(json.dumps({"records": [[2020, "Toyota", "Camry", 18000, 75000, 20]]}))
            yesterday = (date.today() - timedelta(days=1)).isoformat()
            today = date.today().isoformat()
            rows = [
                {**self.raw, "id": "1", "VIN": "W1N4M4HB3MW111866", "posting_date": yesterday},
                {**self.raw, "id": "2", "VIN": "W1N4M4HB3MW111866", "price": "17500", "posting_date": today},
                {**self.raw, "id": "3", "price": "20000", "posting_date": yesterday},
                {**self.raw, "id": "3", "price": "19000", "posting_date": today},
            ]
            source = base / "vehicles.csv"
            with source.open("w", newline="") as file:
                writer = csv.DictWriter(file, fieldnames=rows[0].keys())
                writer.writeheader()
                writer.writerows(rows)
            output = base / "output"
            metadata = build_bundle(source, catalog, output)
            self.assertEqual(metadata["listingCount"], 2)
            self.assertEqual(metadata["quality"]["duplicateVehicleRows"], 2)
            records = json.loads((output / "toyota.json").read_text())["records"]
            self.assertEqual({row[3] for row in records}, {17500, 19000})
            self.assertNotIn("VIN", metadata["fields"])
            self.assertNotIn("title", metadata["fields"])


if __name__ == "__main__":
    unittest.main()
