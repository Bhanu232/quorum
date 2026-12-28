import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import report from "@/data/studio-report.json";
import { REASON_LABEL } from "@/pipeline/engine";
import { NOISE_BUDGET, NOISE_EPSILONS, type NoiseEpsilon } from "@/pipeline/noise";
import { runBreaks, type BreakCase } from "@/pipeline/stress";
import { HBA1C_LOINC } from "@/pipeline/units";
import { askQuorum, type AskResult } from "@/server/query-fn";

type ViewId = "question" | "ingestion" | "rules" | "privacy" | "query" | "breaks";

const NAV: { id: ViewId; label: string }[] = [
  { id: "question", label: "Question" },
  { id: "ingestion", label: "Ingestion" },
  { id: "rules", label: "Rules" },
  { id: "privacy", label: "Privacy" },
  { id: "query", label: "Query" },
  { id: "breaks", label: "Breaks" },
];

const OPS = [
  { id: "gt" as const, label: "above" },
  { id: "gte" as const, label: "at least" },
  { id: "lt" as const, label: "below" },
  { id: "lte" as const, label: "at most" },
];

/** Everyday names that the data spells differently, so search finds both. */
const LAB_ALIAS: Record<string, string> = { [HBA1C_LOINC]: "HbA1c" };

export function QuorumApp() {
  const [view, setView] = useState<ViewId>("question");
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("quorum-theme");
    const next = stored === "dark";
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    document.documentElement.style.colorScheme = next ? "dark" : "light";
  }, []);

  useEffect(() => {
    const node = document.getElementById("content");
    if (!node) return;
    node.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 1023px)").matches) {
      node.scrollIntoView({ block: "start" });
    }
  }, [view]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    document.documentElement.style.colorScheme = next ? "dark" : "light";
    localStorage.setItem("quorum-theme", next ? "dark" : "light");
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <div className="mx-auto grid w-full min-w-0 max-w-6xl gap-6 px-4 py-5 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:py-8">
        <header className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <div className="flex items-center justify-between gap-3 lg:block">
            <div>
              <p className="font-display text-3xl leading-none text-ink">Quorum</p>
              <p className="mt-2 text-sm text-muted">Counts only speak in groups of ten.</p>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={dark}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-card px-3 text-sm text-ink lift lg:mt-4"
            >
              {dark ? <Sun className="size-4" aria-hidden="true" /> : <Moon className="size-4" aria-hidden="true" />}
              {dark ? "Light" : "Dark"}
            </button>
          </div>
          <nav aria-label="Sections" className="mt-4 flex w-full min-w-0 gap-2 overflow-x-auto pb-1 lg:mt-8 lg:flex-col lg:overflow-visible">
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={view === item.id ? "page" : undefined}
                onClick={() => setView(item.id)}
                className={
                  "min-h-11 shrink-0 rounded-full px-4 text-left text-sm lg:rounded-xl " +
                  (view === item.id ? "bg-teal text-teal-soft" : "bg-card text-ink lift")
                }
              >
                {item.label}
              </button>
            ))}
          </nav>
        </header>
        <main id="content" tabIndex={-1} className="min-w-0 outline-none">
          {view === "question" && <QuestionView />}
          {view === "ingestion" && <IngestionView />}
          {view === "rules" && <RulesView />}
          {view === "privacy" && <PrivacyView />}
          {view === "query" && <QueryView />}
          {view === "breaks" && <BreaksView />}
        </main>
      </div>
    </div>
  );
}

function QuestionView() {
  const research = report.research;
  const max = Math.max(...research.funnel.map((step) => step.count ?? 0), 1);
  return (
    <article className="space-y-8">
      <p className="text-sm font-medium text-teal">Research question</p>
      <h1 className="font-display text-4xl leading-tight text-ink sm:text-5xl">
        How many patients aged 18 or over when they started metformin, with type 2 diabetes, had at least one HbA1c above 5.7% after their first metformin date?
      </h1>
      <p className="max-w-2xl text-pretty text-muted">
        {report.source.label}. Type 2 diabetes is code 44054006, on any date. The metformin date is the earliest start. The HbA1c has to be above 5.7% on a later calendar day.
      </p>
      <div className="rounded-2xl bg-card p-6 lift sm:p-8">
        <p className="text-sm text-muted">Patients who match</p>
        <p className="mt-2 font-display text-7xl tabular-nums leading-none text-ink sm:text-8xl">
          {research.released && research.count != null ? research.count.toLocaleString() : "—"}
        </p>
        <p className="mt-4 max-w-xl text-pretty text-muted">
          {research.released
            ? "This count is released because at least 10 people match, and the people left out are not a small group either."
            : "The count is withheld. Fewer than 10 people match, or almost everyone matches."}
        </p>
        <p className="mt-4 text-sm text-ink">
          {research.dateShift.unchanged
            ? `Check: every date for a person was moved by the same number of days, in all four files. The count stayed ${research.dateShift.shifted ?? research.count}.`
            : "The date shift changed the count. That is a bug, not a result."}
        </p>
      </div>
      <section aria-labelledby="funnel-heading">
        <h2 id="funnel-heading" className="font-display text-2xl">How that number is reached</h2>
        <p className="mt-2 max-w-2xl text-sm text-pretty text-muted">Each step keeps only the people from the step above. The last step is the answer.</p>
        <ol className="mt-4 space-y-3">
          {research.funnel.map((step) => (
            <li key={step.id} className="rounded-2xl bg-card p-4 lift">
              <div className="flex items-baseline justify-between gap-4">
                <p className="font-medium">{step.label}</p>
                <p className="font-display text-2xl tabular-nums">{step.released && step.count != null ? step.count : "Withheld"}</p>
              </div>
              <p className="mt-1 text-sm text-muted">{step.detail}</p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-paper" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-teal"
                  style={{ width: step.count != null ? `${Math.max(4, (step.count / max) * 100)}%` : "0%" }}
                />
              </div>
            </li>
          ))}
        </ol>
      </section>
      <p className="text-sm text-pretty text-muted">{report.source.note}</p>
    </article>
  );
}

function IngestionView() {
  const removed = report.files.reduce((sum, file) => sum + file.rejected, 0);
  return (
    <article className="space-y-8">
      <div>
        <p className="text-sm font-medium text-teal">Ingestion</p>
        <h1 className="mt-2 font-display text-4xl">Four files, one store, nothing dropped in silence</h1>
        <p className="mt-3 max-w-2xl text-pretty text-muted">
          {report.population.toLocaleString()} people stayed in the cohort. {removed.toLocaleString()} rows were removed, and each one has a reason.
        </p>
      </div>
      <ul className="space-y-3">
        {report.files.map((file) => (
          <li key={file.file} className="rounded-2xl bg-card p-4 lift">
            <p className="font-medium">{file.file}</p>
            <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
              <Stat label="Read" value={file.read} />
              <Stat label="Kept" value={file.accepted} />
              <Stat label="Removed" value={file.rejected} />
            </dl>
          </li>
        ))}
      </ul>
      <section>
        <h2 className="font-display text-2xl">Why rows left</h2>
        {report.rejections.length === 0 ? (
          <p className="mt-3 text-muted">Nothing was removed from this folder.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line rounded-2xl bg-card lift">
            {report.rejections.map((item) => (
              <li key={`${item.file}-${item.reason}`} className="flex items-baseline justify-between gap-4 px-4 py-3">
                <div>
                  <p>{REASON_LABEL[item.reason] ?? item.reason}</p>
                  <p className="text-sm text-muted">{item.file}</p>
                </div>
                <p className="tabular-nums font-medium">{item.count.toLocaleString()}</p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-sm text-pretty text-muted">
          The full ledger — file, line number, and reason, with no names and no id numbers — is written when the pipeline runs with an output folder. This screen shows the totals.
        </p>
      </section>
    </article>
  );
}

function RulesView() {
  return (
    <article className="space-y-6">
      <div>
        <p className="text-sm font-medium text-teal">Normalization</p>
        <h1 className="mt-2 font-display text-4xl">The rules, and how much each one touched</h1>
      </div>
      <ul className="space-y-3">
        {report.rules.map((rule) => (
          <li key={rule.id} className="rounded-2xl bg-card p-4 lift sm:p-5">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-display text-xl">{rule.title}</h2>
              <p className="shrink-0 tabular-nums text-sm text-teal">{rule.affected.toLocaleString()} {rule.counts}</p>
            </div>
            <p className="mt-2 text-pretty text-sm text-muted">{rule.detail}</p>
          </li>
        ))}
      </ul>
      {report.warnings.map((warning) => (
        <aside key={warning.id} className="rounded-2xl bg-teal-soft p-4 text-sm">
          <p className="font-medium text-ink">{warning.title}</p>
          <p className="mt-1 text-pretty text-muted">{warning.detail}</p>
          <p className="mt-2 tabular-nums text-ink">{warning.count.toLocaleString()} values</p>
        </aside>
      ))}
    </article>
  );
}

function PrivacyView() {
  return (
    <article className="space-y-6">
      <div>
        <p className="text-sm font-medium text-teal">Privacy</p>
        <h1 className="mt-2 font-display text-4xl">No name, no address, no id, and no small count</h1>
      </div>
      <div className="space-y-4 text-pretty">
        <p>
          Names, maiden names, addresses, birthplaces, Social Security numbers, driver licenses, passports, ZIP codes, and map coordinates are discarded while the files are read. They are not stored and they are not shown.
        </p>
        <p>
          A stable pseudonym replaces each source id in the clean cohort the pipeline writes. This studio’s query store leaves that pseudonym out too. A count does not need one. The study key that would rebuild a pseudonym is not written into the output. The demo key is public, which is a limit: a real study keeps that key offline.
        </p>
        <p>
          Written results — HIV status, housing, smoking, and the rest — are not copied out. A phrase next to a record is still a disclosure, even after the name is gone.
        </p>
      </div>
      <section className="rounded-2xl bg-card p-5 lift">
        <h2 className="font-display text-2xl">What several questions can do together</h2>
        <div className="mt-3 space-y-3 text-pretty text-sm text-muted">
          <p>Refusing a count under 10 is not enough on its own. Three patterns still name someone.</p>
          <p>
            <span className="text-ink">The complement.</span> If {report.population.toLocaleString()} people are in the cohort and a question matches all but a few, those few are identified as a set. Any count whose remainder is under 10 is refused, even when the count itself is large.
          </p>
          <p>
            <span className="text-ink">The difference.</span> “HbA1c above 6.4” and then “above 6.5” can isolate the people in that thin slice, even when both counts are large. This session remembers every group it has released and refuses a new one when the two groups differ by fewer than 10 people. A new count is also checked against the counts already on screen, even in a new session.
          </p>
          <p>
            <span className="text-ink">A new session.</span> Nothing here stops someone from starting over, or from splitting the questions across two people. A real deployment would bind the ledger to a named researcher and a project, keep it for the life of the approval, and review questions that overlap. Accounts were left out on purpose. The “new session” control on the query screen exists so that hole is visible, not hidden.
          </p>
          <p>Random noise is a second mode on the query screen. It is not used for the number on the question screen, which stays exact so the date-shift check still holds. In that mode each new question adds a discrete Laplace integer and spends ε. Repeating the question returns the same draw. A count under 10 is still refused. The budget resets with New session so this studio stays usable. A real release would spend one budget for the dataset and would not offer a reset. A refusal of an exact count still tells a determined person that the hidden number is under 10. That channel remains on the exact mode.</p>
        </div>
      </section>
    </article>
  );
}

function QueryView() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState("");
  const [drug, setDrug] = useState("");
  const [labCode, setLabCode] = useState("");
  const [op, setOp] = useState<(typeof OPS)[number]["id"]>("gt");
  const [threshold, setThreshold] = useState("5.7");
  const [find, setFind] = useState("");
  const [mode, setMode] = useState<"exact" | "noisy">("exact");
  const [epsilon, setEpsilon] = useState<NoiseEpsilon>(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AskResult | null>(null);
  const [ledger, setLedger] = useState<{ ask: string; result: AskResult }[]>([]);
  const answer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const existing = sessionStorage.getItem("quorum-session");
    if (existing) {
      setSessionId(existing);
      return;
    }
    const next = crypto.randomUUID();
    sessionStorage.setItem("quorum-session", next);
    setSessionId(next);
  }, []);

  // The answer sits below the form, so bring it into view. Otherwise a click on a button above seems to do nothing.
  useEffect(() => {
    if (result || error) answer.current?.scrollIntoView({ block: "nearest" });
  }, [result, error]);

  const needle = find.trim().toLowerCase();
  const matchedDiagnoses = useMemo(
    () => report.catalog.diagnoses.filter((item) => !needle || `${item.name} ${item.code}`.toLowerCase().includes(needle)),
    [needle],
  );
  const matchedDrugs = useMemo(
    () => report.catalog.drugs.filter((item) => !needle || item.name.includes(needle)),
    [needle],
  );
  const matchedLabs = useMemo(
    () => report.catalog.labs.filter((item) => !needle || `${item.name} ${item.code} ${LAB_ALIAS[item.code] ?? ""}`.toLowerCase().includes(needle)),
    [needle],
  );
  const diagnoses = matchedDiagnoses.slice(0, 8);
  const drugs = matchedDrugs.slice(0, 8);
  const labs = matchedLabs.slice(0, 8);
  const selectedLab = report.catalog.labs.find((item) => item.code === labCode);

  async function run(next: {
    kind: "facet" | "research";
    diagnosis?: string;
    drug?: string;
    lab?: { code: string; op: "gt" | "gte" | "lt" | "lte"; value: number };
    ask: string;
  }) {
    if (!sessionId) return;
    setPending(true);
    setError(null);
    try {
      const response = await askQuorum({
        data: {
          sessionId,
          kind: next.kind,
          diagnosis: next.diagnosis,
          drug: next.drug,
          lab: next.lab,
          mode,
          epsilon: mode === "noisy" ? epsilon : undefined,
        },
      });
      setResult(response);
      setLedger((items) => [{ ask: next.ask, result: response }, ...items].slice(0, 8));
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "The count could not be run.";
      setError(message);
    } finally {
      setPending(false);
    }
  }

  function runFacet() {
    const value = Number(threshold);
    const lab = labCode ? { code: labCode, op, value } : undefined;
    if (lab && !Number.isFinite(value)) {
      setError("The threshold needs to be a number.");
      return;
    }
    const ask = [
      diagnosis ? `diagnosis ${diagnosis}` : "",
      drug ? `drug ${drug}` : "",
      lab ? `${lab.code} ${op} ${value}${selectedLab ? ` ${selectedLab.unit}` : ""}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    void run({ kind: "facet", diagnosis: diagnosis || undefined, drug: drug || undefined, lab, ask: ask || "empty" });
  }

  function resetSession() {
    const next = crypto.randomUUID();
    sessionStorage.setItem("quorum-session", next);
    setSessionId(next);
    setLedger([]);
    setResult(null);
    setError(null);
  }

  const demo = report.differencingDemo;

  return (
    <article className="space-y-6">
      <div>
        <p className="text-sm font-medium text-teal">Query</p>
        <h1 className="mt-2 font-display text-4xl">Ask for a count. Never a person.</h1>
        <p className="mt-3 max-w-2xl text-pretty text-muted">
          These are lifetime counts: any date, any value that qualifies. They are not the research question. The research question also cares about age and which day came first. That one has its own button, and it is computed from the dates, not by stacking the three lifetime filters.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="How the count is released">
        <Chip pressed={mode === "exact"} onClick={() => { setMode("exact"); setResult(null); }}>Exact, or withheld</Chip>
        <Chip pressed={mode === "noisy"} onClick={() => { setMode("noisy"); setResult(null); }}>Private noise</Chip>
      </div>
      {mode === "noisy" && (
        <div className="rounded-2xl bg-card p-4 lift">
          <p className="text-sm text-muted">Privacy budget for this session</p>
          <p className="mt-1 font-display text-2xl tabular-nums">
            ε {result?.epsilonSpent ?? 0} of {NOISE_BUDGET} spent
          </p>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Epsilon">
            {NOISE_EPSILONS.map((value) => (
              <Chip key={value} pressed={epsilon === value} onClick={() => setEpsilon(value)}>ε = {value}</Chip>
            ))}
          </div>
          <p className="mt-3 text-sm text-pretty text-muted">
            A new question adds a random integer and spends the ε you picked. The same question returns the same draw. A count under 10 is still refused. The number on the question screen stays exact. This budget resets with New session so the studio stays usable. A real release would not offer that.
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Chip disabled={pending || !sessionId} onClick={() => void run({ kind: "research", ask: "Research question" })}>Research question</Chip>
        <Chip disabled={pending || !sessionId} onClick={() => void run({ kind: "facet", diagnosis: "44054006", ask: "Type 2 diabetes" })}>Type 2 diabetes</Chip>
        <Chip disabled={pending || !sessionId} onClick={() => void run({ kind: "facet", drug: "metformin", ask: "Metformin" })}>Metformin</Chip>
        {demo && mode === "exact" && (
          <Chip
            disabled={pending || !sessionId}
            onClick={() => {
              void (async () => {
                await run({
                  kind: "facet",
                  lab: { code: demo.code, op: "gt", value: demo.first },
                  ask: `${demo.name} above ${demo.first}`,
                });
                await run({
                  kind: "facet",
                  lab: { code: demo.code, op: "gt", value: demo.second },
                  ask: `${demo.name} above ${demo.second}`,
                });
              })();
            }}
          >
            Try a thin slice
          </Chip>
        )}
      </div>

      <form
        className="space-y-4 rounded-2xl bg-card p-4 lift sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          runFacet();
        }}
      >
        <label className="block text-sm">
          <span className="text-muted">Find a released code</span>
          <input
            value={find}
            onChange={(event) => setFind(event.target.value)}
            placeholder="Diabetes, metformin, HbA1c"
            className="mt-1 min-h-11 w-full rounded-xl border border-line bg-paper px-3 text-ink"
          />
        </label>
        <Picker
          label="Diagnosis"
          value={diagnosis}
          display={report.catalog.diagnoses.find((item) => item.code === diagnosis)?.name}
          onClear={() => setDiagnosis("")}
          options={diagnoses.map((item) => ({ id: item.code, label: item.name, detail: `${item.patients.toLocaleString()} patients` }))}
          onPick={setDiagnosis}
          empty={needle.length > 0 && matchedDiagnoses.length === 0 ? "No released diagnosis matches." : undefined}
          more={matchedDiagnoses.length > diagnoses.length ? `${diagnoses.length} of ${matchedDiagnoses.length}. Search to narrow.` : undefined}
        />
        <Picker
          label="Drug"
          value={drug}
          onClear={() => setDrug("")}
          options={drugs.map((item) => ({ id: item.name, label: item.name, detail: `${item.patients.toLocaleString()} patients` }))}
          onPick={setDrug}
          empty={needle.length > 0 && matchedDrugs.length === 0 ? "No released drug matches." : undefined}
          more={matchedDrugs.length > drugs.length ? `${drugs.length} of ${matchedDrugs.length}. Search to narrow.` : undefined}
        />
        <div>
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted">Lab</p>
            {labCode && (
              <button type="button" className="min-h-11 text-sm text-teal" onClick={() => setLabCode("")}>
                Clear
              </button>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {labs.map((item) => (
              <button
                key={item.code}
                type="button"
                aria-pressed={labCode === item.code}
                onClick={() => setLabCode(item.code)}
                className={"min-h-11 rounded-full px-3 text-left text-sm " + (labCode === item.code ? "bg-teal text-teal-soft" : "bg-paper text-ink")}
              >
                {item.name}
                <span className={labCode === item.code ? "text-teal-soft" : "text-muted"}> · {item.unit}</span>
              </button>
            ))}
          </div>
          {needle && matchedLabs.length === 0 && <p className="mt-2 text-sm text-muted">No released lab matches.</p>}
          {matchedLabs.length > labs.length && (
            <p className="mt-2 text-sm text-muted">{labs.length} of {matchedLabs.length}. Search to narrow.</p>
          )}
          <div className="mt-3 grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <label className="text-sm">
              <span className="sr-only">Comparison</span>
              <select
                value={op}
                onChange={(event) => setOp(event.target.value as (typeof OPS)[number]["id"])}
                className="min-h-11 w-full rounded-xl border border-line bg-paper px-3"
              >
                {OPS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="sr-only">Threshold{selectedLab ? ` in ${selectedLab.unit}` : ""}</span>
              <input
                inputMode="decimal"
                value={threshold}
                onChange={(event) => setThreshold(event.target.value)}
                aria-describedby={selectedLab ? "lab-unit" : undefined}
                className="min-h-11 w-full rounded-xl border border-line bg-paper px-3 tabular-nums"
              />
            </label>
          </div>
          {selectedLab && (
            <p id="lab-unit" className="mt-2 text-sm text-muted">
              Threshold is in {selectedLab.unit}, the unit this lab was normalized to. {selectedLab.patients.toLocaleString()} patients have a numeric result.
            </p>
          )}
        </div>
        <button type="submit" disabled={pending || !sessionId} className="min-h-11 rounded-full bg-teal px-5 text-sm font-medium text-teal-soft disabled:opacity-60">
          {pending ? "Counting…" : "Count patients"}
        </button>
      </form>

      <div ref={answer} className="scroll-my-6">
        <ResultPanel result={result} error={error} pending={pending} mode={mode} />
      </div>

      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-2xl">This session</h2>
        <button type="button" onClick={resetSession} className="min-h-11 rounded-full px-3 text-sm text-teal">
          New session
        </button>
      </div>
      <p className="text-sm text-muted">A new session forgets the questions you already asked. A real study would not offer that.</p>
      {ledger.length === 0 ? (
        <p className="text-sm text-muted">No questions yet.</p>
      ) : (
        <ol className="space-y-2">
          {ledger.map((item, index) => (
            <li key={`${item.ask}-${index}`} className="rounded-2xl bg-card px-4 py-3 lift">
              <p className="text-sm text-muted">{item.ask}</p>
              <p className="mt-1">
                {item.result.status === "released" && item.result.count != null
                  ? `${item.result.count.toLocaleString()} patients`
                  : item.result.title}
              </p>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

function Picker({
  label,
  value,
  display,
  options,
  onPick,
  onClear,
  empty,
  more,
}: {
  label: string;
  value: string;
  display?: string;
  options: { id: string; label: string; detail?: string }[];
  onPick: (id: string) => void;
  onClear: () => void;
  empty?: string;
  more?: string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted">{label}{value ? `: ${display || value}` : ""}</p>
        {value && (
          <button type="button" className="min-h-11 text-sm text-teal" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
      {options.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {options.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={value === item.id}
              onClick={() => onPick(item.id)}
              className={"min-h-11 rounded-full px-3 text-left text-sm " + (value === item.id ? "bg-teal text-teal-soft" : "bg-paper text-ink")}
            >
              {item.label}
              {item.detail && <span className={value === item.id ? "text-teal-soft" : "text-muted"}> · {item.detail}</span>}
            </button>
          ))}
        </div>
      )}
      {empty && <p className="mt-2 text-sm text-muted">{empty}</p>}
      {more && <p className="mt-2 text-sm text-muted">{more}</p>}
    </div>
  );
}

function ResultPanel({ result, error, pending, mode }: { result: AskResult | null; error: string | null; pending: boolean; mode: "exact" | "noisy" }) {
  return (
    <section aria-live="polite" className="rounded-2xl bg-teal-soft p-5">
      {pending && <p>Counting, without opening a record.</p>}
      {!pending && error && (
        <>
          <h2 className="font-display text-2xl">That question did not run</h2>
          <p className="mt-2 text-sm">{error}</p>
        </>
      )}
      {!pending && !error && !result && (
        <p className="text-sm">
          {mode === "noisy"
            ? "Choose a diagnosis, a drug, or a lab. The answer will be a noisy count, not the true one."
            : "Choose a diagnosis, a drug, or a lab. The answer will be a count, or a refusal."}
        </p>
      )}
      {!pending && !error && result?.status === "released" && (
        <>
          <p className="text-sm">{result.title}</p>
          <p className="mt-1 font-display text-6xl tabular-nums">{result.count}</p>
          <p className="mt-2 text-sm">{result.detail}</p>
          {result.mode === "noisy" && result.epsilonBudget != null && (
            <p className="mt-2 text-sm">ε {result.epsilonSpent} of {result.epsilonBudget} spent in this session.</p>
          )}
        </>
      )}
      {!pending && !error && result && result.status !== "released" && (
        <>
          <h2 className="font-display text-2xl">{result.title}</h2>
          <p className="mt-2 text-pretty text-sm">{result.detail}</p>
          {result.reason === "no_data" && (
            <a href="https://github.com/Bhanu232/quorum#run" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-teal underline">
              Setup steps on GitHub
            </a>
          )}
        </>
      )}
    </section>
  );
}

function BreaksView() {
  const [cases, setCases] = useState<BreakCase[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    runBreaks()
      .then((items) => {
        if (alive) setCases(items);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <article className="space-y-6">
      <div>
        <p className="text-sm font-medium text-teal">Breaks</p>
        <h1 className="mt-2 font-display text-4xl">Bad rows, and a question built to name one person</h1>
        <p className="mt-3 max-w-2xl text-pretty text-muted">
          These rows were invented. They are not from the study file. The same pipeline that cleaned the cohort is running on them in this browser.
        </p>
      </div>
      {failed && <p>The fixture could not be run. Reload and try this section again.</p>}
      {!failed && !cases && <p>Running the bad rows…</p>}
      <ul className="space-y-3">
        {(cases ?? []).map((item) => (
          <li key={item.id} className="rounded-2xl bg-card p-4 lift sm:p-5">
            <h2 className="font-display text-xl">{item.title}</h2>
            <p className="mt-2 text-pretty text-sm text-muted">{item.setup}</p>
            <p className="mt-3 text-sm text-ink">{item.input}</p>
            <p className="mt-3 text-pretty text-sm">{item.outcome}</p>
          </li>
        ))}
      </ul>
    </article>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 font-display text-2xl tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}

function Chip({
  children,
  onClick,
  disabled,
  pressed,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className={
        "min-h-11 rounded-full px-4 text-sm disabled:opacity-60 " +
        (pressed ? "bg-teal text-teal-soft" : "bg-card text-ink lift")
      }
    >
      {children}
    </button>
  );
}
