import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { BigQuery } from "@google-cloud/bigquery";

export const runtime = "nodejs";

type Subject = "math" | "reading" | "science";
type TimeMode = "latest" | "over_time";
type Mode = "aggregate" | "rank" | "unsupported";
type Sort = "asc" | "desc";

type FilterValue = string | number | string[] | number[] | null;

type Intent = {
  mode: Mode;
  subject: Subject | null;
  time_mode: TimeMode;
  filters: {
    country: string | string[] | null;
    test_year: number | null;
    gender: string | null;
    public_private_school: string | null;
    immigrant_status: string | null;
    language_at_home: string | null;
    highest_parental_education: string | null;
  };
  group_vars: string[];
  limit: number | null;
  sort: Sort | null;
  unsupported_reason: string | null;
};

const PROJECT_ID = process.env.BIGQUERY_PROJECT_ID!;
const DATASET = process.env.BIGQUERY_DATASET!;
const TABLE_NAME = process.env.BIGQUERY_TABLE!;
const TABLE = `\`${PROJECT_ID}.${DATASET}.${TABLE_NAME}\``;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const credentialsJson = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;

const bigquery = new BigQuery({
  projectId: PROJECT_ID,
  credentials: credentialsJson ? JSON.parse(credentialsJson) : undefined,
});

const ALLOWED_SUBJECTS = new Set(["math", "reading", "science"]);

const ALLOWED_FILTERS = new Set([
  "country",
  "test_year",
  "gender",
  "public_private_school",
  "immigrant_status",
  "language_at_home",
  "highest_parental_education",
]);

const ALLOWED_GROUPS = new Set([
  "country",
  "subject",
  "gender",
  "public_private_school",
  "immigrant_status",
  "language_at_home",
  "highest_parental_education",
]);

const ALLOWED_TIME_MODES = new Set(["latest", "over_time"]);

function validateColumn(col: string | null, allowed: Set<string>, label: string) {
  if (!col || !allowed.has(col)) {
    throw new Error(`Invalid ${label}: ${col}`);
  }
}

function buildFilterSql(filters: Record<string, FilterValue>) {
  const filterSql: string[] = [];
  const params: Record<string, FilterValue> = {};

  for (const [col, value] of Object.entries(filters)) {
    validateColumn(col, ALLOWED_FILTERS, "filter column");

    if (value === null || value === undefined) continue;

    const paramName = `filter_${col}`;

    if (Array.isArray(value)) {
      filterSql.push(`AND ${col} IN UNNEST(@${paramName})`);
      params[paramName] = value;
    } else {
      filterSql.push(`AND ${col} = @${paramName}`);
      params[paramName] = value;
    }
  }

  return {
    filterSql: filterSql.join("\n        "),
    params,
  };
}

function getLatestYearCte(subject: Subject | null) {
  const subjectFilter = subject === null ? "" : "WHERE subject = @subject";

  return `
    latest_year AS (
      SELECT MAX(test_year) AS year
      FROM ${TABLE}
      ${subjectFilter}
    )
  `;
}

function makeAggregateQuery({
  subject,
  timeMode = "latest",
  filters = {},
  groupVars = [],
}: {
  subject: Subject | null;
  timeMode?: TimeMode;
  filters?: Record<string, FilterValue>;
  groupVars?: string[];
}) {
  if (subject !== null && !ALLOWED_SUBJECTS.has(subject)) {
    throw new Error(`Invalid subject: ${subject}`);
  }

  if (!ALLOWED_TIME_MODES.has(timeMode)) {
    throw new Error(`Invalid time_mode: ${timeMode}`);
  }

  for (const g of groupVars) {
    validateColumn(g, ALLOWED_GROUPS, "group_var");
  }

  const { filterSql, params } = buildFilterSql(filters);

  if (subject !== null) {
    params.subject = subject;
  }

  const subjectFilterSql = subject !== null ? "AND subject = @subject" : "";

  const latestWhere =
    timeMode === "latest" ? "AND test_year = (SELECT year FROM latest_year)" : "";

  const withClause =
    timeMode === "latest" ? `${getLatestYearCte(subject)},` : "";

  const timeSelect = timeMode === "over_time" ? "test_year," : "";

  const innerGroupParts = [
    ...(timeMode === "over_time" ? ["test_year"] : []),
    ...groupVars,
    "pv",
  ];

  const outerSelectParts = [
    ...(timeMode === "over_time" ? ["test_year"] : []),
    ...groupVars,
    "AVG(pv_mean) AS score",
  ];

  const outerGroupParts = [
    ...(timeMode === "over_time" ? ["test_year"] : []),
    ...groupVars,
  ];

  const outerGroupSql =
    outerGroupParts.length > 0 ? `GROUP BY ${outerGroupParts.join(", ")}` : "";

  const orderSql =
    outerGroupParts.length > 0 ? `ORDER BY ${outerGroupParts.join(", ")}` : "";

  const groupSelectSql = groupVars.length > 0 ? `${groupVars.join(", ")},` : "";

  const sql = `
    WITH
    ${withClause}
    pv_means AS (
      SELECT
        ${timeSelect}
        ${groupSelectSql}
        pv,
        SUM(weight * score) / SUM(weight) AS pv_mean
      FROM ${TABLE}
      WHERE 1 = 1
        ${subjectFilterSql}
        ${latestWhere}
        ${filterSql}
      GROUP BY ${innerGroupParts.join(", ")}
    )

    SELECT
      ${outerSelectParts.join(", ")}
    FROM pv_means
    ${outerGroupSql}
    ${orderSql}
  `;

  return { sql, params };
}

function makeRankQuery({
  subject,
  filters = {},
  groupVars = ["country"],
  limit = 10,
  sort = "desc",
}: {
  subject: Subject | null;
  filters?: Record<string, FilterValue>;
  groupVars?: string[];
  limit?: number;
  sort?: Sort;
}) {
  const base = makeAggregateQuery({
    subject,
    timeMode: "latest",
    filters,
    groupVars,
  });

  const direction = sort === "asc" ? "ASC" : "DESC";

  return {
    sql: `
      WITH ranked AS (
        ${base.sql}
      )
      SELECT *
      FROM ranked
      ORDER BY score ${direction}
      LIMIT @limit
    `,
    params: {
      ...base.params,
      limit,
    },
  };
}

async function parseUserRequest(userText: string): Promise<Intent> {
  const response = await openai.responses.create({
    model: "gpt-4.1-mini",
    input: `
Convert this user request into structured JSON for a PISA data query.

User request: ${userText}

Available columns:
- country
- test_year
- subject
- gender
- public_private_school
- immigrant_status
- language_at_home
- highest_parental_education

Available subjects:
- math
- reading
- science

Supported request types:
- average PISA scores
- score trends over time
- rankings / top / bottom countries or groups
- grouped scores by available variables
- filtered scores using available variables

Rules:
- If the request is nonsense, unrelated to PISA/education scores, or not a data request, set mode = unsupported.
- If the user asks for a variable that is not available, set mode = unsupported.
- If the user asks for an unsupported metric, such as GDP, school funding, lunch quality, teacher salary, happiness, crime, or "pb sandwich", set mode = unsupported.
- Do not silently replace an unavailable variable with a default query.
- Never average across subjects.
- If the user specifies one subject, set subject to that subject.
- If the user asks for "scores", "all subjects", "different subjects", "by subject", or "math vs reading vs science", set subject = null and include "subject" in group_vars.
- If the user asks for scores but does not specify math, reading, or science, either default subject to math OR set subject = null and include "subject" in group_vars.
- If subject = null, group_vars must include subject.
- Default time_mode to latest if unclear.
- Default year is latest available year, not explicitly 2022.
- If the user asks for multiple countries, e.g. "New Zealand or USA", set filters.country to a list of full country names.
- "USA", "US", and "United States" mean "United States of America".
- "boys vs girls" means group by gender. Set group_vars to include gender. Do not compute a gap.
- "by gender" means group_vars includes gender.
- "public vs private" means group_vars includes public_private_school. Do not compute a gap.
- "by country" means group_vars includes country.
- "over time" means time_mode = over_time.
- "top" or "highest" means mode = rank, sort = desc.
- "bottom" or "lowest" means mode = rank, sort = asc.
- If the user asks for a gap, difference, comparison, "versus", or "vs", return grouped scores rather than subtracting one group from another.
- If user asks for top/bottom/ranking, use mode = rank.
- Otherwise use mode = aggregate.
- Use filters for phrases like "among immigrants", "for public schools", "in USA".
- Use multiple group_vars when the request asks for multiple breakdowns.
- For unsupported requests, set all filters to null, group_vars to [], subject to null, time_mode to latest, limit to null, sort to null, and unsupported_reason to a short user-facing explanation.
- For supported requests, unsupported_reason must be null.

Examples:
User request: pb sandwich
Output mode: unsupported

User request: scores by lunch quality
Output mode: unsupported

User request: USA math scores over time
Output mode: aggregate

User request: top 10 countries in science
Output mode: rank

User request: scores by immigrant status over time
Valid output pattern 1: subject = "math", group_vars = ["immigrant_status"]
Valid output pattern 2: subject = null, group_vars = ["subject", "immigrant_status"]
Invalid output pattern: subject = null, group_vars = ["immigrant_status"]
`,
    text: {
      format: {
        type: "json_schema",
        name: "pisa_query_intent",
        strict: true,
        schema: {
          type: "object",
          properties: {
            mode: {
              type: "string",
              enum: ["aggregate", "rank", "unsupported"],
            },
            subject: {
              type: ["string", "null"],
              enum: ["math", "reading", "science", null],
            },
            time_mode: {
              type: "string",
              enum: ["latest", "over_time"],
            },
            filters: {
              type: "object",
              properties: {
                country: {
                  anyOf: [
                    { type: "string" },
                    { type: "array", items: { type: "string" } },
                    { type: "null" },
                  ],
                },
                test_year: { type: ["integer", "null"] },
                gender: { type: ["string", "null"] },
                public_private_school: { type: ["string", "null"] },
                immigrant_status: { type: ["string", "null"] },
                language_at_home: { type: ["string", "null"] },
                highest_parental_education: { type: ["string", "null"] },
              },
              required: [
                "country",
                "test_year",
                "gender",
                "public_private_school",
                "immigrant_status",
                "language_at_home",
                "highest_parental_education",
              ],
              additionalProperties: false,
            },
            group_vars: {
              type: "array",
              items: {
                type: "string",
                enum: [
                  "country",
                  "subject",
                  "gender",
                  "public_private_school",
                  "immigrant_status",
                  "language_at_home",
                  "highest_parental_education",
                ],
              },
            },
            limit: { type: ["integer", "null"] },
            sort: {
              type: ["string", "null"],
              enum: ["asc", "desc", null],
            },
            unsupported_reason: {
              type: ["string", "null"],
            },
          },
          required: [
            "mode",
            "subject",
            "time_mode",
            "filters",
            "group_vars",
            "limit",
            "sort",
            "unsupported_reason",
          ],
          additionalProperties: false,
        },
      },
    },
  });

  return JSON.parse(response.output_text) as Intent;
}

function normalizeIntent(intent: Intent): Intent {
  if (intent.mode === "unsupported") {
    return intent;
  }

  if (intent.subject === null && !intent.group_vars.includes("subject")) {
    return {
      ...intent,
      group_vars: ["subject", ...intent.group_vars],
    };
  }

  return intent;
}

function buildQueryFromIntent(intent: Intent) {
  const filters = Object.fromEntries(
    Object.entries(intent.filters).filter(([, v]) => v !== null)
  );

  if (intent.mode === "aggregate") {
    return makeAggregateQuery({
      subject: intent.subject,
      timeMode: intent.time_mode,
      filters,
      groupVars: intent.group_vars,
    });
  }

  if (intent.mode === "rank") {
    return makeRankQuery({
      subject: intent.subject,
      filters,
      groupVars: intent.group_vars.length ? intent.group_vars : ["country"],
      limit: intent.limit ?? 10,
      sort: intent.sort ?? "desc",
    });
  }

  throw new Error(`Unsupported mode: ${intent.mode}`);
}

export async function POST(req: NextRequest) {
  try {
    const { prompt } = await req.json();

    if (!prompt || typeof prompt !== "string") {
      return NextResponse.json({ error: "Missing prompt." }, { status: 400 });
    }

    const rawIntent = await parseUserRequest(prompt);
    const intent = normalizeIntent(rawIntent);

    if (intent.mode === "unsupported") {
      return NextResponse.json(
        {
          error:
            intent.unsupported_reason ??
            "I could not map that request to the available PISA data.",
          intent,
        },
        { status: 400 }
      );
    }

    const { sql, params } = buildQueryFromIntent(intent);

    const [rows] = await bigquery.query({
      query: sql,
      params,
      maximumBytesBilled: "1000000000",
    });

    return NextResponse.json({
      prompt,
      intent,
      sql,
      rows,
    });
  } catch (error: any) {
    console.error(error);

    return NextResponse.json(
      {
        error: error.message ?? "Something went wrong.",
      },
      { status: 500 }
    );
  }
}