"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const SUBJECT_LABELS: Record<string, string> = {
  math: "Math",
  reading: "Reading",
  science: "Science",
};

const COLORS = [
  "#6366F1",
  "#94A3B8",
  "#D4D4D8",
  "#A855F7",
  "#10B981",
  "#F59E0B",
];

type QueryResult = {
  prompt: string;
  intent: any;
  sql: string;
  rows: Record<string, any>[];
  error?: string;
};

type ChartData = {
  chartRows: Record<string, any>[];
  series: string[];
  yDomain: [number, number];
};

type BarData = {
  chartRows: Record<string, any>[];
  xKey: string;
  yKey: string;
  yDomain: [number, number];
};

type SubjectPanel = ChartData & {
  subject: string;
};

function cleanLabel(x: string) {
  const labels: Record<string, string> = {
    test_year: "Year",
    score: "Score",
    country: "Country",
    subject: "Subject",
    gender: "Gender",
    public_private_school: "School Type",
    immigrant_status: "Immigrant Status",
    language_at_home: "Language at Home",
    highest_parental_education: "Parental Education",
    n_books_at_home: "Number of Books at Home",
    group: "Group",
    value: "Score",
  };

  return (
    labels[x] ??
    x.replaceAll("_", " ").replace(/\b\w/g, (l) => l.toUpperCase())
  );
}

function toNumber(value: any): number | null {
  if (value === null || value === undefined || value === "") return null;

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  if (typeof value === "object" && "value" in value) {
    const n = Number(value.value);
    return Number.isFinite(n) ? n : null;
  }

  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function displayValue(value: any) {
  const n = toNumber(value);

  if (n !== null) return Math.round(n * 10) / 10;
  if (value === null || value === undefined) return "";

  if (typeof value === "object" && "value" in value) {
    return String(value.value);
  }

  return String(value);
}

function makeYDomain(values: number[]): [number, number] {
  const cleanValues = values.filter((v) => Number.isFinite(v));

  if (!cleanValues.length) return [0, 100];

  const yMin = Math.min(...cleanValues);
  const yMax = Math.max(...cleanValues);

  if (yMin === yMax) {
    return [yMin - 10, yMax + 10];
  }

  const padding = Math.max(5, (yMax - yMin) * 0.12);

  return [yMin - padding, yMax + padding];
}

function downloadCsv(rows: Record<string, any>[]) {
  if (!rows.length) return;

  const headers = Object.keys(rows[0]);

  const csvRows = rows.map((row) =>
    headers
      .map((header) => {
        const value = row[header] ?? "";
        return `"${String(displayValue(value)).replaceAll('"', '""')}"`;
      })
      .join(",")
  );

  const csv = [headers.join(","), ...csvRows].join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = "pisa-query-results.csv";
  link.click();

  URL.revokeObjectURL(url);
}

function getNumericColumn(rows: Record<string, any>[]) {
  if (!rows.length) return "score";

  const cols = Object.keys(rows[0]);

  return (
    cols.find((col) => col.includes(" - ")) ??
    cols.find((col) => col === "score") ??
    "score"
  );
}

function getGroupingColumns(rows: Record<string, any>[]) {
  if (!rows.length) return [];

  const yCol = getNumericColumn(rows);

  return Object.keys(rows[0]).filter(
    (col) =>
      col !== "test_year" &&
      col !== yCol &&
      col !== "score" &&
      !col.toLowerCase().includes("score")
  );
}

function getSeriesLabel(row: Record<string, any>, groupCols: string[]) {
  if (!groupCols.length) return "Score";

  return groupCols
    .map((col) => {
      const value = row[col];

      if (col === "subject") {
        return SUBJECT_LABELS[String(value)] ?? String(value);
      }

      return displayValue(value);
    })
    .join(" | ");
}

function makeLineData(rows: Record<string, any>[]): ChartData {
  if (!rows.length) {
    return { chartRows: [], series: [], yDomain: [0, 100] };
  }

  const yCol = getNumericColumn(rows);
  const groupCols = getGroupingColumns(rows);

  const byYear = new Map<number, Record<string, any>>();
  const yValues: number[] = [];
  const seriesSet = new Set<string>();

  for (const row of rows) {
    const year = toNumber(row.test_year);
    const value = toNumber(row[yCol]);

    if (year === null || value === null) continue;

    const label = getSeriesLabel(row, groupCols);
    seriesSet.add(label);

    if (!byYear.has(year)) {
      byYear.set(year, { test_year: year });
    }

    byYear.get(year)![label] = value;
    yValues.push(value);
  }

  return {
    chartRows: Array.from(byYear.values()).sort(
      (a, b) => a.test_year - b.test_year
    ),
    series: Array.from(seriesSet),
    yDomain: makeYDomain(yValues),
  };
}

function makeBarData(rows: Record<string, any>[]): BarData {
  if (!rows.length) {
    return {
      chartRows: [],
      xKey: "group",
      yKey: "value",
      yDomain: [0, 100],
    };
  }

  const yCol = getNumericColumn(rows);

  const groupCols = Object.keys(rows[0]).filter(
    (col) =>
      col !== yCol &&
      col !== "score" &&
      !col.toLowerCase().includes("score")
  );

  const chartRows = rows
    .map((row) => {
      const value = toNumber(row[yCol]);

      return {
        ...row,
        group: groupCols.length
          ? groupCols.map((col) => displayValue(row[col])).join(" | ")
          : cleanLabel(yCol),
        value,
      };
    })
    .filter((row) => row.value !== null);

  const yValues = chartRows.map((row) => row.value as number);

  return {
    chartRows,
    xKey: "group",
    yKey: "value",
    yDomain: makeYDomain(yValues),
  };
}

function makeSubjectPanels(
  rows: Record<string, any>[],
  isOverTime: boolean
): SubjectPanel[] {
  if (!rows.length || !isOverTime) return [];

  const hasSubject = Object.prototype.hasOwnProperty.call(rows[0], "subject");
  if (!hasSubject) return [];

  const groupingCols = getGroupingColumns(rows);
  const otherGroupingCols = groupingCols.filter((col) => col !== "subject");

  // Facet by subject only when subject plus another grouping variable are present.
  // Example: subject + immigrant_status => three subject panels.
  // Example: subject only over time => one chart with three subject lines.
  if (otherGroupingCols.length === 0) return [];

  const subjects = Array.from(
    new Set(rows.map((row) => String(row.subject)).filter(Boolean))
  );

  if (subjects.length <= 1) return [];

  return subjects.map((subject) => {
    const panelRows = rows
      .filter((row) => String(row.subject) === subject)
      .map(({ subject: _subject, ...rest }) => rest);

    return {
      subject,
      ...makeLineData(panelRows),
    };
  });
}

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3 shadow-xl">
      <p className="mb-2 font-medium text-neutral-900">{label}</p>

      {payload.map((entry: any) => (
        <div key={entry.name} className="flex items-center gap-3 text-sm">
          <div
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: entry.color }}
          />
          <span className="text-neutral-500">{entry.name}:</span>
          <span className="font-mono font-medium text-neutral-900">
            {displayValue(entry.value)}
          </span>
        </div>
      ))}
    </div>
  );
}

function ChartPlaceholder({ heightClass = "h-[400px]" }: { heightClass?: string }) {
  return (
    <div
      className={`${heightClass} w-full rounded-2xl border border-dashed border-neutral-200 bg-neutral-50`}
    />
  );
}

function PisaLineChart({
  data,
  heightClass = "h-[400px]",
}: {
  data: ChartData;
  heightClass?: string;
}) {
  return (
    <div className={`${heightClass} w-full`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={data.chartRows}
          margin={{ top: 5, right: 10, left: -10, bottom: 5 }}
        >
          <CartesianGrid vertical={false} stroke="#F3F3F3" />

          <XAxis
            dataKey="test_year"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#A3A3A3", fontSize: 12 }}
            dy={10}
            type="number"
            domain={["dataMin", "dataMax"]}
            allowDecimals={false}
          />

          <YAxis
            domain={data.yDomain}
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#A3A3A3", fontSize: 12 }}
            tickFormatter={(value) => Number(value).toFixed(0)}
            width={45}
          />

          <Tooltip
            content={<CustomTooltip />}
            cursor={{ stroke: "#E5E5E5", strokeWidth: 1 }}
          />

          {data.series.map((series, i) => (
            <Line
              key={series}
              type="linear"
              dataKey={series}
              stroke={COLORS[i % COLORS.length]}
              strokeWidth={2.5}
              dot={{
                r: 3.5,
                strokeWidth: 0,
                fill: COLORS[i % COLORS.length],
              }}
              activeDot={{
                r: 6,
                strokeWidth: 0,
                fill: COLORS[i % COLORS.length],
              }}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function PisaBarChart({ data }: { data: BarData }) {
  return (
    <div className="h-[400px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data.chartRows}
          margin={{ top: 5, right: 10, left: -10, bottom: 70 }}
        >
          <CartesianGrid vertical={false} stroke="#F3F3F3" />

          <XAxis
            dataKey={data.xKey}
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#A3A3A3", fontSize: 11 }}
            angle={-35}
            textAnchor="end"
            interval={0}
          />

          <YAxis
            domain={data.yDomain}
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#A3A3A3", fontSize: 12 }}
            tickFormatter={(value) => Number(value).toFixed(0)}
            width={45}
          />

          <Tooltip content={<CustomTooltip />} />

          <Bar dataKey={data.yKey} fill="#6366F1" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function Home() {
  const [mounted, setMounted] = useState(false);
  const [prompt, setPrompt] = useState("New Zealand scores over time by subject");
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const rows = result?.rows ?? [];

  const isOverTime =
    rows.length > 0 &&
    Object.prototype.hasOwnProperty.call(rows[0], "test_year");

  const lineData = useMemo(() => makeLineData(rows), [rows]);
  const barData = useMemo(() => makeBarData(rows), [rows]);
  const subjectPanels = useMemo(
    () => makeSubjectPanels(rows, isOverTime),
    [rows, isOverTime]
  );

  async function runQuery() {
    setLoading(true);
    setResult(null);

    try {
      const response = await fetch("/api/query", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt }),
      });

      const json = await response.json();

      if (!response.ok) {
        setResult({
          prompt,
          intent: json.intent ?? null,
          sql: "",
          rows: [],
          error: json.error ?? "I could not map that request to the available PISA data.",
        });
      } else {
        setResult(json);
      }
    } catch (err: any) {
      setResult({
        prompt,
        intent: null,
        sql: "",
        rows: [],
        error: err.message ?? "Query failed.",
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#FAFAFA] text-neutral-900 selection:bg-neutral-200">
      <section className="mx-auto max-w-5xl px-6 py-16">
        <header className="mb-8">
          <h1 className="mb-6 text-5xl font-semibold tracking-tight text-neutral-950 md:text-6xl">
            Query PISA data <br />
            <span className="font-normal text-neutral-400">
              in plain English.
            </span>
          </h1>

          <p className="max-w-xl text-lg leading-relaxed text-neutral-500">
            A simple interface for exploring international education data. 
            The app turns plain-English questions into validated SQL queries, 
            runs them in BigQuery, and returns clear charts with the underlying data.
          </p>
        </header>

        <section className="overflow-hidden rounded-3xl border border-neutral-200 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <div className="border-b border-neutral-100 bg-neutral-50/50 p-8">
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-neutral-500">
                  Ask about the data...
                </label>
              </div>

              <div className="group relative flex items-center">
                <input
                  className="w-full rounded-2xl border border-neutral-200 bg-white px-5 py-4 pr-32 text-neutral-900 shadow-sm outline-none transition-all focus:border-neutral-400 focus:ring-4 focus:ring-neutral-100"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") runQuery();
                  }}
                />

                <button
                  onClick={runQuery}
                  disabled={loading}
                  className="absolute right-2 rounded-xl bg-neutral-950 px-6 py-2.5 text-sm font-medium text-white transition-all hover:bg-neutral-800 active:scale-95 disabled:cursor-not-allowed disabled:bg-neutral-400"
                >
                  {loading ? "Running" : "Execute"}
                </button>
              </div>

              <div className="flex flex-wrap gap-2 text-xs">
                {[
                  "USA math scores over time",
                  "USA math scores boys vs girls over time",
                  "Compare USA and Canada math scores over time",
                  "Latest math scores by country",
                ].map((example) => (
                  <button
                    key={example}
                    onClick={() => setPrompt(example)}
                    className="rounded-full border border-neutral-200 bg-white px-3 py-1 text-neutral-500 hover:border-neutral-300 hover:text-neutral-900"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="p-8">
            {result?.error && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                <div className="font-medium">I could not map that request onto available PISA data.</div>

                <div className="mt-3 text-xs text-amber-700">
                  Try asking for PISA scores by country, subject, year, gender, school type,
                  immigrant status, language at home, or parental education.
                </div>
              </div>
            )}

            {!result && !loading && (
              <div className="rounded-2xl border border-dashed border-neutral-200 bg-neutral-50 p-8 text-sm text-neutral-500">
                Run a query to generate a chart, table, and SQL.
              </div>
            )}

            {loading && (
              <div className="rounded-2xl border border-dashed border-neutral-200 bg-neutral-50 p-8 text-sm text-neutral-500">
                Interpreting request and querying BigQuery...
              </div>
            )}

            {rows.length > 0 && (
              <>
                <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                  <div>
                    <h3 className="text-lg font-medium text-neutral-900">
                      PISA query result
                    </h3>
                    <p className="text-sm font-light text-neutral-500">
                      {prompt}
                    </p>
                  </div>

                  {mounted &&
                    isOverTime &&
                    subjectPanels.length === 0 &&
                    lineData.series.length > 1 && (
                      <div className="flex flex-wrap gap-4 text-xs font-medium">
                        {lineData.series.map((series, i) => (
                          <div
                            key={series}
                            className="flex items-center gap-1.5"
                          >
                            <div
                              className="h-2 w-2 rounded-full"
                              style={{
                                backgroundColor: COLORS[i % COLORS.length],
                              }}
                            />
                            {series}
                          </div>
                        ))}
                      </div>
                    )}
                </div>

                {!mounted ? (
                  <ChartPlaceholder />
                ) : isOverTime && subjectPanels.length > 0 ? (
                  <div className="grid gap-6 md:grid-cols-3">
                    {subjectPanels.map((panel) => (
                      <div
                        key={panel.subject}
                        className="rounded-2xl border border-neutral-200 bg-white p-4"
                      >
                        <div className="mb-3">
                          <h4 className="text-sm font-semibold text-neutral-900">
                            {SUBJECT_LABELS[panel.subject] ?? panel.subject}
                          </h4>

                          {panel.series.length > 1 && (
                            <div className="mt-2 flex flex-wrap gap-3 text-xs text-neutral-600">
                              {panel.series.map((series, i) => (
                                <div
                                  key={series}
                                  className="flex items-center gap-1.5"
                                >
                                  <div
                                    className="h-2 w-2 rounded-full"
                                    style={{
                                      backgroundColor:
                                        COLORS[i % COLORS.length],
                                    }}
                                  />
                                  {series}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <PisaLineChart data={panel} heightClass="h-[280px]" />
                      </div>
                    ))}
                  </div>
                ) : isOverTime ? (
                  <PisaLineChart data={lineData} />
                ) : (
                  <PisaBarChart data={barData} />
                )}
              </>
            )}
          </div>

          {result && !result.error && rows.length > 0 && (
            <div className="grid border-t border-neutral-100 md:grid-cols-2">
              <details className="group border-b border-neutral-100 p-6 md:border-b-0 md:border-r">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-neutral-700">
                  <span>Generated SQL</span>
                  <span className="text-xs text-neutral-400 transition-transform group-open:rotate-180">
                    ↓
                  </span>
                </summary>

                <div className="mt-4 rounded-xl border border-neutral-200 bg-white p-4">
                  <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-neutral-700">
                    {result.sql}
                  </pre>
                </div>
              </details>

              <details className="group p-6">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-neutral-700">
                  <span>View data</span>
                  <span className="text-xs text-neutral-400 transition-transform group-open:rotate-180">
                    ↓
                  </span>
                </summary>

                <div className="mt-4">
                  <div className="max-h-56 overflow-auto rounded-xl border border-neutral-200">
                    <table className="w-full text-left text-[11px]">
                      <thead className="sticky top-0 bg-neutral-50 text-neutral-500">
                        <tr>
                          {Object.keys(rows[0]).map((col) => (
                            <th
                              key={col}
                              className="px-4 py-2 font-semibold"
                            >
                              {cleanLabel(col).toUpperCase()}
                            </th>
                          ))}
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-neutral-100">
                        {rows.map((row, i) => (
                          <tr key={i} className="hover:bg-neutral-50/50">
                            {Object.keys(rows[0]).map((col) => (
                              <td key={col} className="px-4 py-2">
                                {displayValue(row[col])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <button
                    onClick={() => downloadCsv(rows)}
                    className="mt-4 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                  >
                    Download CSV →
                  </button>
                </div>
              </details>
            </div>
          )}
        </section>

        <section className="mt-4 overflow-hidden rounded-3xl border border-neutral-200 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between p-6 font-medium text-neutral-700">
              <span>Available data</span>
              <span className="text-xs text-neutral-400 transition-transform group-open:rotate-180">
                ↓
              </span>
            </summary>

            <div className="border-t border-neutral-100 p-6">
              <div className="grid gap-8 text-sm leading-relaxed text-neutral-600 md:grid-cols-3">
                <div>
                  <h3 className="mb-2 text-xs font-semibold tracking-wider text-neutral-400">
                    Years
                  </h3>
                  <p>
                    PISA waves are available for 2003, 2006, 2009, 2012, 2015,
                    2018, and 2022.
                  </p>
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-semibold tracking-wider text-neutral-400">
                    Countries
                  </h3>
                  <p>
                  The data includes the OECD 23 countries with non-missing PISA scores
                  from 2003 to 2022, plus the United States. Countries include Australia,
                  Belgium, Canada, Czech Republic, Denmark, Finland, France, Germany, Greece,
                  Hungary, Iceland, Ireland, Italy, Japan, Korea, Latvia, Mexico, New Zealand,
                  Norway, Poland, Portugal, Sweden, Switzerland, and United States of America.
                  </p>
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-semibold tracking-wider text-neutral-400">
                    Variables
                  </h3>
                  <p>
                    Available breakdowns include subject (math, reading, and science), 
                    gender, school type (public and private), immigrant status, 
                    language at home, and parental education.
                  </p>
                </div>
              </div>
            </div>
          </details>
        </section>
        
        <section className="mt-4 overflow-hidden rounded-3xl border border-neutral-200 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between p-6 font-medium text-neutral-700">
              <span>How it works</span>
              <span className="text-xs text-neutral-400 transition-transform group-open:rotate-180">
                ↓
              </span>
            </summary>

            <div className="border-t border-neutral-100 p-6">
              <div className="max-w-3xl space-y-4 text-sm leading-relaxed text-neutral-600">
                <p>
                  This app uses GPT-4.1 mini to parse natural-language PISA questions into 
                  structured JSON: subject, country, year/time mode, filters, grouping 
                  variables, and query type. The model does not generate executable SQL. 
                  The backend validates the JSON intent, maps it to a fixed SQL template, 
                  and runs a query against BigQuery. The generated SQL and returned rows 
                  are shown alongside the output, so users can inspect how 
                  the result was produced.
                </p>
                
              </div>
            </div>
          </details>
        </section>

        <footer className="mt-4 flex flex-col items-center justify-between gap-4 border-t border-neutral-200 pt-8 text-xs font-medium text-neutral-400 md:flex-row">
          <p>
            Created by{" "}
            <a
              href="https://samstemper.com"
              target="_blank"
              rel="noreferrer"
              className="text-neutral-500 underline underline-offset-4 transition-colors hover:text-neutral-900"
            >
              Sam Stemper
            </a>
            .
          </p>

          <a
            href="https://github.com/samstemper/pisa-explorer"
            target="_blank"
            rel="noreferrer"
            className="text-neutral-500 underline underline-offset-4 transition-colors hover:text-neutral-900"
          >
            Documentation on GitHub
          </a>
        </footer>
      </section>
    </main>
  );
}