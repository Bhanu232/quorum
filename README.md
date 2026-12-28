# Quorum

A small clinical data platform. It reads four Synthea-style CSV files, cleans them, removes names and ID numbers, and answers questions with counts only. Counts under 10 are refused, zero included. So are counts that would reveal a small group by complement, or by sitting too close to a count that is already on screen or was released in the same session.

[Watch the demo](demo/Quorum-Demo.mp4) (1 min 41 s, captions, no sound).

## Run

You need Node.js 22.12 or newer, and a folder that holds `patients.csv`, `conditions.csv`, `medications.csv` and `observations.csv`.

```bash
git clone https://github.com/Bhanu232/quorum.git
cd quorum
npm install
npm run pipeline -- --data path/to/folder
npm run dev
```

Then open http://127.0.0.1:8080

The pipeline command runs on any folder with the same four files. On the official data it takes about 30 seconds and up to 4 GB of memory. It prints the answer and why each row was removed, and the app then shows that data. If a file or a column it needs is missing, it stops and names it.

It writes:

- `reports/summary.json`: the released totals.
- `reports/rejections.jsonl`: every removed row, with its file, line and reason. No names and no ID numbers.
- `reports/withheld.jsonl`: every written result (such as HIV status) left out of the clean dataset, in the same format.
- `reports/cohort/`: the clean dataset. Each person has a stable made-up ID, and all of their dates are moved by the same number of days.
- `src/data/matrix.json`: what the Query screen counts from. It has one row per person, with no ID, name or date. Git ignores it, so patient-level data stays on your computer.
- `src/data/studio-report.json`: the released totals that the other screens show.

If you skip the pipeline step, the app still opens and shows the released totals for the official data. The Query screen will ask you to run the pipeline first.

Optional flags: `--out` (folder for the reports) and `--key` (the secret behind the made-up IDs and date shifts, also `QUORUM_STUDY_KEY`). The default key is public, so set your own for a real study.

## Bad input tests

Open the Breaks screen in the app. It runs made-up bad rows through the same pipeline: a wrong unit, an impossible date, an unknown patient, a repeated row, and two queries built to single out one person.

`npm test` checks the same cases, along with missing files, renamed columns, dates in the future, and the date, unit, drug name, privacy and query rules. It needs no data.

## The question

How many patients aged 18 or over when they started metformin, with type 2 diabetes, had at least one HbA1c above 5.7% after their first metformin date?

Type 2 diabetes is SNOMED `44054006` (the word Diabetes only if the code is blank). Metformin is the earliest start of any metformin row. HbA1c is LOINC `4548-4`, in percent, on a later calendar day. Dates are taken as written, not shifted into UTC.

Data: the [Coherent Data Set](https://registry.opendata.aws/synthea-coherent-data/), MITRE, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Synthetic patients only.
