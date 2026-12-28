import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { normalizeHeader, type CsvRow } from "./csv.ts";

/** Read a CSV from disk one row at a time, so a large observations file is not held in memory. */
export function walkCsv(filePath: string, onRow: (row: CsvRow) => void): { emptyLines: number; rows: number } {
  const fd = openSync(filePath, "r");
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(1024 * 1024);
    const decoder = new StringDecoder("utf8");
    let offset = 0;
    let hold = "";
    let field = "";
    let row: string[] = [];
    let inQuotes = false;
    let line = 1;
    let fieldLine = 1;
    const lineAtFieldStart: number[] = [];
    let header: string[] | null = null;
    let emptyLines = 0;
    let rows = 0;
    let bomChecked = false;

    const pushField = () => {
      row.push(field);
      field = "";
    };
    const finishRow = () => {
      const startLine = lineAtFieldStart[0] ?? line;
      const isEmpty = row.every((value) => value.trim() === "");
      if (isEmpty) emptyLines += 1;
      else if (!header) header = row.map(normalizeHeader);
      else {
        const record: Record<string, string> = {};
        for (let c = 0; c < header.length; c += 1) {
          const key = header[c];
          if (!key || key in record) continue;
          record[key] = row[c] ?? "";
        }
        rows += 1;
        onRow({ line: startLine, record });
      }
      row = [];
      lineAtFieldStart.length = 0;
    };
    const feed = (source: string) => {
      for (let i = 0; i < source.length; i += 1) {
        const char = source[i]!;
        if (inQuotes) {
          if (char === '"') {
            if (source[i + 1] === '"') {
              field += '"';
              i += 1;
            } else inQuotes = false;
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
          finishRow();
          line += 1;
          fieldLine = line;
          continue;
        }
        if (field === "" && row.length === 0) fieldLine = line;
        field += char;
      }
    };

    while (offset < size) {
      const got = readSync(fd, buf, 0, buf.length, offset);
      if (got <= 0) break;
      offset += got;
      let chunk = decoder.write(buf.subarray(0, got));
      if (!bomChecked) {
        bomChecked = true;
        if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
      }
      const text = hold + chunk;
      if (text.endsWith("\r")) {
        hold = "\r";
        feed(text.slice(0, -1));
      } else {
        hold = "";
        feed(text);
      }
    }
    feed(hold + decoder.end());
    if (field.length > 0 || row.length > 0) {
      if (row.length === 0 && lineAtFieldStart.length === 0) lineAtFieldStart.push(fieldLine);
      pushField();
      finishRow();
    }
    return { emptyLines, rows };
  } finally {
    closeSync(fd);
  }
}
