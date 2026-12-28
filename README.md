# Quorum

A small clinical data platform. It answers counts from a de-identified cohort of 3,539 synthetic patients. Counts under 10 are refused. So are counts that would reveal a small group by complement, or by differing from a count already released in the same session.

The cohort and the research answer are already in this repo. Nothing is hard-coded, and you do not need the source CSV files to run the app.

## Run

Node.js 22 or newer.

```bash
git clone https://github.com/Bhanu232/quorum.git
cd quorum
npm install
npm run dev
```

Open http://127.0.0.1:8080

## The question

How many patients aged 18 or over when they started metformin, with type 2 diabetes, had at least one HbA1c above 5.7% after their first metformin date?

Type 2 diabetes is SNOMED `44054006` (the word Diabetes only if the code is blank). Metformin is the earliest start of any metformin row. HbA1c is LOINC `4548-4`, in percent, on a later calendar day. Dates are taken as written, not shifted into UTC.

Data: Synthea sample and the [Coherent Data Set](https://registry.opendata.aws/synthea-coherent-data/), MITRE, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Synthetic patients only.
