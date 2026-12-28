/** Heuristic generic-name normalizer. Not a full RxNorm parse — see the rules page. */

const BRAND_TO_GENERIC: Record<string, string> = {
  glucophage: "metformin",
  fortamet: "metformin",
  glumetza: "metformin",
  riomet: "metformin",
  epogen: "epoetin alfa",
  procrit: "epoetin alfa",
  humulin: "insulin",
  humalog: "insulin lispro",
  novolog: "insulin aspart",
  lantus: "insulin glargine",
  levemir: "insulin detemir",
  glucotrol: "glipizide",
  diabeta: "glyburide",
  amaryl: "glimepiride",
  lipitor: "atorvastatin",
  crestor: "rosuvastatin",
  zocor: "simvastatin",
  norvasc: "amlodipine",
  prinivil: "lisinopril",
  zestril: "lisinopril",
  coumadin: "warfarin",
  plavix: "clopidogrel",
  lasix: "furosemide",
  tylenol: "acetaminophen",
  motrin: "ibuprofen",
  advil: "ibuprofen",
  ventolin: "albuterol",
  proair: "albuterol",
  camila: "norethindrone",
  errin: "norethindrone",
  jolivette: "norethindrone",
  kyleena: "levonorgestrel",
  liletta: "levonorgestrel",
  mirena: "levonorgestrel",
  levora: "ethinyl estradiol / levonorgestrel",
  seasonique: "ethinyl estradiol / levonorgestrel",
  natazia: "dienogest / estradiol",
  "norinyl 1+50": "mestranol / norethindrone",
  nuvaring: "ethinyl estradiol / etonogestrel",
  "ortho tri cyclen": "ethinyl estradiol / norgestimate",
  trinessa: "ethinyl estradiol / norgestimate",
  yaz: "drospirenone / ethinyl estradiol",
  verzenio: "abemaciclib",
  "estrostep fe": "ethinyl estradiol / norethindrone",
  "pulmozyme dornase alfa": "dornase alfa",
  "vitamin b": "vitamin b12",
};

/** In these the salt is the drug. Stripping it would leave "chloride" and merge two different drugs. */
const SALT_IS_THE_DRUG = [
  "sodium chloride",
  "potassium chloride",
  "calcium chloride",
  "calcium carbonate",
  "calcium gluconate",
  "calcium acetate",
  "calcium citrate",
  "potassium citrate",
  "potassium phosphate",
  "sodium phosphate",
  "sodium bicarbonate",
  "ferrous sulfate",
  "magnesium sulfate",
];

const DROP_WORDS = new Set([
  "oral",
  "tablet",
  "tablets",
  "capsule",
  "capsules",
  "injection",
  "injectable",
  "suspension",
  "solution",
  "inhaler",
  "spray",
  "powder",
  "cream",
  "gel",
  "patch",
  "syrup",
  "elixir",
  "lozenge",
  "film",
  "drops",
  "drop",
  "ointment",
  "lotion",
  "foam",
  "suppository",
  "implant",
  "pen",
  "vial",
  "syringe",
  "metered",
  "dose",
  "dry",
  "mucosal",
  "ophthalmic",
  "topical",
  "nasal",
  "rectal",
  "subcutaneous",
  "intravenous",
  "intramuscular",
  "transdermal",
  "extended",
  "release",
  "delayed",
  "immediate",
  "regular",
  "human",
  "isophane",
  "actuat",
  "actuations",
  "hr",
  "hour",
  "hours",
  "ml",
  "mg",
  "mcg",
  "unt",
  "unit",
  "units",
  "iu",
  "meq",
  "hydrochloride",
  "hcl",
  "sodium",
  "potassium",
  "calcium",
  "sulfate",
  "sulphate",
  "phosphate",
  "acetate",
  "citrate",
  "maleate",
  "tartrate",
  "mesylate",
  "besylate",
  "besilate",
  "succinate",
  "fumarate",
  "hydrobromide",
  "dihydrochloride",
  "monohydrate",
  "trihydrate",
  "bitartrate",
  "propionate",
  "furoate",
  "valerate",
  "dipropionate",
  "er",
  "xr",
  "sr",
  "cr",
  "dr",
  "bromide",
  "hydrocholoride", // spelled this way in the source file
  "porcine",
  "macrocrystals",
  "chewable",
  "prefilled",
  "auto",
  "injector",
  "drug",
  "day",
  "pack",
  "per",
  "vaginal",
  "ring",
  "intrauterine",
  "system",
  "abuse",
  "deterrent",
  "modified",
  "inhalation",
  "inhalant",
]);

const METFORMIN_BRAND = /\b(glucophage|fortamet|glumetza|riomet)\b/i;

function cleanPart(part: string): string {
  const whole = SALT_IS_THE_DRUG.find((name) => part.includes(name));
  if (whole) return whole;
  const words = part
    .replace(/[^a-z0-9.+]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .filter((word) => !DROP_WORDS.has(word) && !/^\d+(\.\d+)?$/.test(word));
  return words.join(" ");
}

export function genericDrugName(description: string, code: string): string {
  const raw = description.trim();
  if (!raw && code.trim()) return `rx:${code.trim()}`;
  if (!raw) return "";

  let text = raw.toLowerCase();
  const brands: string[] = [];
  text = text.replace(/\[([^\]]+)\]/g, (_, brand: string) => {
    brands.push(brand.trim().toLowerCase());
    return " ";
  });
  text = text.replace(/\b(nda|ndc)\s*\d+\b/g, " ");
  // Quantity + unit, including compound units like mg/actuat and unt/ml.
  text = text.replace(
    /\b\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|g|ml|unt|unit|units|meq|iu|actuat|hr|%)(?:\s*\/\s*(?:mg|mcg|g|ml|unt|unit|units|meq|iu|actuat|hr|%))?\b/g,
    " ",
  );

  const parts = text
    .split("/")
    .map(cleanPart)
    .filter(Boolean);

  if (parts.length === 0 && brands.length > 0) {
    const mapped = brands.map((brand) => BRAND_TO_GENERIC[brand] ?? brand);
    return uniqueJoin(mapped);
  }

  const named = parts.map((part) => {
    if (part.includes("metformin") || METFORMIN_BRAND.test(part)) return "metformin";
    return BRAND_TO_GENERIC[part] ?? part;
  });

  for (const brand of brands) {
    const mapped = BRAND_TO_GENERIC[brand];
    if (mapped && !named.includes(mapped) && named.length === 0) named.push(mapped);
  }

  return uniqueJoin(named);
}

function uniqueJoin(parts: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out.join(" / ");
}

export function containsMetformin(description: string, generic: string): boolean {
  if (generic.split(" / ").includes("metformin")) return true;
  const raw = description.toLowerCase();
  return /\bmetformin\b/.test(raw) || METFORMIN_BRAND.test(raw);
}
