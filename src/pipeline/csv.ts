export type CsvRow = { line: number; record: Record<string, string> };

export function parseCsv(text: string): { rows: CsvRow[]; emptyLines: number } {
  const rows: CsvRow[] = [];
  let emptyLines = 0;
  const records: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  let line = 1;
  const lineAtFieldStart: number[] = [];
  let fieldLine = 1;

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    const startLine = lineAtFieldStart[0] ?? line;
    const isEmpty = row.every((value) => value.trim() === "");
    if (isEmpty) emptyLines += 1;
    else records.push([String(startLine), ...row]);
    row = [];
    lineAtFieldStart.length = 0;
  };

  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line += 1;
        field += char;
      }
      continue;
    }
    if (char === '"') {
      if (field === "") fieldLine = line;
      inQuotes = true;
      if (row.length === 0 && field === "") lineAtFieldStart.push(line);
      continue;
    }
    if (char === ",") {
      if (row.length === 0 && lineAtFieldStart.length === 0) lineAtFieldStart.push(fieldLine);
      pushField();
      fieldLine = line;
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      if (row.length === 0 && lineAtFieldStart.length === 0) lineAtFieldStart.push(fieldLine);
      pushField();
      pushRow();
      line += 1;
      fieldLine = line;
      continue;
    }
    if (field === "" && row.length === 0) fieldLine = line;
    field += char;
  }
  if (field.length > 0 || row.length > 0) {
    if (row.length === 0 && lineAtFieldStart.length === 0) lineAtFieldStart.push(fieldLine);
    pushField();
    pushRow();
  }

  if (records.length === 0) return { rows, emptyLines };
  const header = records[0]!.slice(1).map(normalizeHeader);
  for (let r = 1; r < records.length; r += 1) {
    const cells = records[r]!;
    const record: Record<string, string> = {};
    for (let c = 0; c < header.length; c += 1) {
      const key = header[c];
      if (!key || key in record) continue;
      record[key] = cells[c + 1] ?? "";
    }
    rows.push({ line: Number(cells[0]), record });
  }
  return { rows, emptyLines };
}

export function normalizeHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").trim().toLowerCase();
}

/** First non-blank alias. Column names are already lowercased. */
export function pick(record: Record<string, string>, names: string[]): string {
  for (const name of names) {
    const value = record[name];
    if (value != null && value.trim() !== "") return value;
  }
  return "";
}
