import { useEffect, useState } from "react";
import { download } from "./storage";
import { ext, pretty, size, type Entry } from "./model";
import s from "./studio.module.css";

export function DataTable({ rows }: { rows: string[][] }) {
  return (
    <div className="overflow-auto">
      <table className={s.table}>
        <thead>
          <tr>
            {rows[0]?.map((v, i) => (
              <th key={i}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(1, 101).map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Chart({ values, bar = false }: { values: number[]; bar?: boolean }) {
  const max = Math.max(...values.map(Math.abs), 1);
  return (
    <svg
      role="img"
      aria-label={"Series " + values.join(", ")}
      viewBox="0 0 400 106"
      className="w-full max-w-md p-1"
    >
      {[12, 40, 68, 96].map((y) => (
        <path key={y} d={"M0 " + y + " H400"} stroke="currentColor" opacity=".16" />
      ))}
      {bar ? (
        values.map((v, i) => (
          <rect
            key={i}
            x={(i * 400) / values.length + 1}
            y={96 - (Math.abs(v) * 85) / max}
            height={(Math.abs(v) * 85) / max}
            width={380 / values.length}
            fill="#2bb3a0"
          >
            <title>{v}</title>
          </rect>
        ))
      ) : (
        <polyline
          points={values
            .map((v, i) => (i * 396) / Math.max(1, values.length - 1) + 2 + "," + (96 - (Math.abs(v) * 85) / max))
            .join(" ")}
          stroke="#2bb3a0"
          fill="none"
          strokeWidth="3"
        />
      )}
    </svg>
  );
}
function parseTable(text: string) {
  const rows: string[][] = [];
  let quoted = false,
    row: string[] = [],
    val = "";
  for (let i = 0; i <= text.length && rows.length < 101; i++) {
    const ch = text[i] ?? "\n";
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        val += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (ch === "," || ch === "\n")) {
      if (row.length < 60) row.push(val.trim().slice(0, 500));
      val = "";
      if (ch === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else val += ch;
  }
  return rows;
}
export function DataView({ entry }: { entry: Entry }) {
  const [url, setUrl] = useState("");
  const [column, setColumn] = useState(1);
  const [bar, setBar] = useState(true);
  const suffix = ext(entry.path);
  useEffect(() => {
    if (!entry.data || !["png", "jpg", "jpeg", "webp", "gif"].includes(suffix)) return;
    const src = URL.createObjectURL(
      entry.data.slice(0, entry.data.size, "image/" + (suffix === "jpg" ? "jpeg" : suffix)),
    );
    Promise.resolve().then(() => setUrl(src));
    return () => URL.revokeObjectURL(src);
  }, [entry.data, suffix]);
  if (entry.data)
    return (
      <div className="p-4">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={entry.path} className="max-h-96" />
        ) : (
          "Binary or large file · " + pretty(size(entry))
        )}
        <button className={s.tool} onClick={() => download(entry.path, entry.data!)}>
          Download
        </button>
      </div>
    );
  if (suffix === "csv") {
    const rows = parseTable(entry.text);
    const values = rows
      .slice(1)
      .map((r) => Number(r[column]))
      .filter(Number.isFinite);
    return (
      <div className="p-4 space-y-4">
        <h3>Dashboard preview · first 100 rows / 60 columns</h3>
        <select
          className={s.field}
          aria-label="Chart column"
          value={column}
          onChange={(e) => setColumn(Number(e.target.value))}
        >
          {rows[0]?.map((v, i) => (
            <option key={i} value={i}>
              {v}
            </option>
          ))}
        </select>
        <button className={s.tool} onClick={() => setBar(!bar)}>
          {bar ? "Line chart" : "Bar chart"}
        </button>
        {values.length ? <Chart values={values} bar={bar} /> : <p>Choose a numeric column.</p>}
        <DataTable rows={rows} />
      </div>
    );
  }
  let text = entry.text;
  if (suffix === "json")
    try {
      text = JSON.stringify(JSON.parse(entry.text), null, 2);
    } catch {
      return <p>Invalid JSON. Use Edit to correct it.</p>;
    }
  return <pre className="whitespace-pre-wrap break-all p-4">{text.slice(0, 30000)}</pre>;
}
