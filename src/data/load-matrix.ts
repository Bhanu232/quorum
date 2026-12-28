import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import type { CohortMatrix } from "../pipeline/types.ts";
import p00 from "./matrix-parts/p00.json" with { type: "json" };
import p01 from "./matrix-parts/p01.json" with { type: "json" };
import p02 from "./matrix-parts/p02.json" with { type: "json" };
import p03 from "./matrix-parts/p03.json" with { type: "json" };
import p04 from "./matrix-parts/p04.json" with { type: "json" };
import p05 from "./matrix-parts/p05.json" with { type: "json" };
import p06 from "./matrix-parts/p06.json" with { type: "json" };
import p07 from "./matrix-parts/p07.json" with { type: "json" };
import p08 from "./matrix-parts/p08.json" with { type: "json" };
import p09 from "./matrix-parts/p09.json" with { type: "json" };
import p10 from "./matrix-parts/p10.json" with { type: "json" };
import p11 from "./matrix-parts/p11.json" with { type: "json" };
import p12 from "./matrix-parts/p12.json" with { type: "json" };
import p13 from "./matrix-parts/p13.json" with { type: "json" };
import p14 from "./matrix-parts/p14.json" with { type: "json" };
import p15 from "./matrix-parts/p15.json" with { type: "json" };
import p16 from "./matrix-parts/p16.json" with { type: "json" };
import p17 from "./matrix-parts/p17.json" with { type: "json" };
import p18 from "./matrix-parts/p18.json" with { type: "json" };
import p19 from "./matrix-parts/p19.json" with { type: "json" };
import p20 from "./matrix-parts/p20.json" with { type: "json" };
import p21 from "./matrix-parts/p21.json" with { type: "json" };
import p22 from "./matrix-parts/p22.json" with { type: "json" };
import p23 from "./matrix-parts/p23.json" with { type: "json" };

const SHA256 = "15b72999586b2bdee2b13df9b1be088654032dd879fe5caa3a480f572a93cca0";

const gz = Buffer.from([p00, p01, p02, p03, p04, p05, p06, p07, p08, p09, p10, p11, p12, p13, p14, p15, p16, p17, p18, p19, p20, p21, p22, p23].join(""), "base64");
const actual = createHash("sha256").update(gz).digest("hex");
if (actual !== SHA256) {
  throw new Error("The cohort data in this checkout is incomplete. Clone the repo again.");
}

export const matrix = JSON.parse(gunzipSync(gz).toString("utf8")) as CohortMatrix;
