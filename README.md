# CarClarity

**Car shopping with some clarity.**

CarClarity is a browser extension aimed at removing guesswork from browsing online used-car listings, with Craigslist as its primary source. It brings automatic page detection, listing extraction, external automotive API data, and deal evaluation into the browsing workflow.

The project translates technical terms into plain English and organizes vehicle research and market comparisons so shoppers can make informed, confident decisions without cross-referencing multiple tabs.

Developed as a group project for **CISC 3171**.

**Team:** Michael Desantos, Kevins Cadet, Rashard Isaac, Samin Azad

## Features

- Automatic page detection and extraction of available vehicle details from supported Craigslist listings.
- User review and correction of extracted vehicle information.
- Vehicle specifications, recall information, complaints, and fuel economy from NHTSA and FuelEconomy.gov.
- Issue explanations and red-flag warnings to help buyers understand possible risks.
- Market-price comparisons using public used-car listing datasets.
- A Clarity Report that summarizes the findings in a side panel.
- Saved reports and comparison of two saved vehicles.

## Install locally

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Turn on **Developer mode**.
4. Choose **Load unpacked** and select the repository's `extension` folder.
5. Pin CarClarity to the toolbar if you want easy access.

After changing extension files, reload CarClarity on the extensions page and refresh the Craigslist tab.

## Use

Open a supported Craigslist car listing and click CarClarity, or right-click a listing link and choose **Analyze with CarClarity**. Review the vehicle details, confirm your observations, and generate the Clarity Report. The **1-Click Clarity Report** option uses automatically selected details, so review its results carefully.

Use the bookmark icon to save or unsave a completed report. Open **Settings > View saved reports** to revisit or compare saved cars. Saved reports stay in that browser profile; they do not sync between devices.

## Project structure

| Folder | Purpose |
| --- | --- |
| `extension/` | Unpacked browser extension, including the panel, background scripts, extraction, and research lookups. |
| `extension/data/` | Bundled data used by the extension. |
| `worker/` | Cloudflare Worker that handles Gemini requests. |
| `data-cleaning/` | Python data preparation scripts, methodology notes, and tests. |
| `datasets/` | Local source datasets used to build the pricing data. |

The interface uses HTML, CSS, and JavaScript with Manifest V3. Research and AI features require an internet connection and available external services. Gemini requests use the configured Cloudflare Worker; API keys belong in Worker secrets, not in the extension.

## Data and limitations

Vehicle research comes from NHTSA and FuelEconomy.gov. Price comparisons use Craigslist listing data from Kaggle and ForCar Open Data. See [Pricing methodology](data-cleaning/PRICING_METHOD.md) for matching rules, source attribution, and limitations, and [Data preparation](data-cleaning/README.md) for build instructions.

Price ranges compare asking prices and are estimates, not appraisals. Model-wide complaints and recalls do not establish that a particular car has a problem or an unrepaired recall. CarClarity reads listing text and details; it does not inspect photos or replace an independent vehicle inspection.
