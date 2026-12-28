# Quorum

A small clinical data platform. It reads four Synthea-style CSV files (`patients.csv`, `conditions.csv`, `medications.csv`, `observations.csv`), records every row it removes, normalizes dates, drug names, and lab units, drops names and id numbers, and answers counts only. Counts under 10 are refused. So are counts that would reveal a small group by complement or by differing from a count already released in the same session.

The studio shows the Coherent extract from the brief (3,539 patients). The answer is computed by the pipeline. It is not hard-coded. The same command runs on any folder with the same four files.

## Run

```bash
npm install
npm run pipeline -- --data path/to/folder --out reports
```

`reports/summary.json` is the released report. `reports/rejections.jsonl` is every removed row: file, line, reason. No names and no id numbers.

`reports/cohort/` is the clean dataset. Each person has a stable pseudonym. Every date for that person has been moved by the same number of days. Drug names are generic. Lab units are canonical. Written results and source ids are not in the files.

Optional flags: `--key` (study key, also `QUORUM_STUDY_KEY`), `--studio`, `--matrix`.

```bash
npm run dev
```

## The question

How many patients aged 18 or over when they started metformin, with type 2 diabetes, had at least one HbA1c above 5.7% after their first metformin date?

Type 2 diabetes is SNOMED `44054006` (the word Diabetes only if the code is blank). Metformin is the earliest start of any metformin row. HbA1c is LOINC `4548-4`, in percent, on a later calendar day. Dates are taken as written, not shifted into UTC.

Data: Synthea sample and the [Coherent Data Set](https://registry.opendata.aws/synthea-coherent-data/), MITRE, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Synthetic patients only.
