import writeXlsxFile, { type Row as ExcelRow } from "write-excel-file/universal-single-thread";
import type { ComparisonMethod, MatchResult, MatchStatusLabel, Verdict } from "./types";

export interface WebsiteIdentity {
  key: string;
  displayName: string;
  domain: string;
}

export interface CompetitorPair {
  id: string;
  rowIndex: number;
  accountId: string;
  seedWebsite: string;
  seedTitle: string;
  seedUrl: string;
  competitorWebsite: string;
  competitorTitle: string;
  competitorUrl: string;
  originalRowValues: string[];
  /** Set when a row/group cannot be paired cleanly (e.g. missing opposite side in group) */
  precheckUnverifiedReason?: string | undefined;
}

export interface ParsedCompetitorSheet {
  layout: "paired" | "grouped" | "landscape-sectioned" | "legacy";
  projectWebsite: WebsiteIdentity;
  originalHeaders: string[];
  pairs: CompetitorPair[];
}

export interface BulkProcessedRow {
  pair: CompetitorPair;
  verdict: Verdict;
  statusLabel: MatchStatusLabel;
  comparisonMethod: ComparisonMethod;
  shortReason: string;
  reason: string;
  feedback: string;
  result: MatchResult;
}

export interface BulkMatchSummary {
  totalProcessed: number;
  correctCount: number;
  wrongCount: number;
  unverifiedCount: number;
  correctPct: number;
  wrongPct: number;
  unverifiedPct: number;
  qualityPct: number;
}

interface KnownRetailer {
  key: string;
  displayName: string;
  domain: string;
  aliases: string[];
}

const KNOWN_RETAILERS: KnownRetailer[] = [
  { key: "amazon", displayName: "Amazon", domain: "amazon.com", aliases: ["amazon", "amzn"] },
  { key: "walmart", displayName: "Walmart", domain: "walmart.com", aliases: ["walmart"] },
  { key: "target", displayName: "Target", domain: "target.com", aliases: ["target"] },
  {
    key: "bestbuy",
    displayName: "Best Buy",
    domain: "bestbuy.com",
    aliases: ["bestbuy", "best buy"],
  },
  { key: "staples", displayName: "Staples", domain: "staples.com", aliases: ["staples"] },
  {
    key: "homedepot",
    displayName: "Home Depot",
    domain: "homedepot.com",
    aliases: ["homedepot", "home depot"],
  },
  { key: "lowes", displayName: "Lowe's", domain: "lowes.com", aliases: ["lowes", "lowe's"] },
  {
    key: "officedepot",
    displayName: "Office Depot",
    domain: "officedepot.com",
    aliases: ["officedepot", "office depot", "officemax"],
  },
  { key: "costco", displayName: "Costco", domain: "costco.com", aliases: ["costco"] },
  { key: "quill", displayName: "Quill", domain: "quill.com", aliases: ["quill"] },
  { key: "wayfair", displayName: "Wayfair", domain: "wayfair.com", aliases: ["wayfair"] },
  { key: "ebay", displayName: "eBay", domain: "ebay.com", aliases: ["ebay"] },
  {
    key: "bhphoto",
    displayName: "B&H Photo",
    domain: "bhphotovideo.com",
    aliases: ["bhphotovideo", "b&h", "bh photo"],
  },
  { key: "newegg", displayName: "Newegg", domain: "newegg.com", aliases: ["newegg"] },
  { key: "uline", displayName: "Uline", domain: "uline.com", aliases: ["uline"] },
  { key: "grainger", displayName: "Grainger", domain: "grainger.com", aliases: ["grainger"] },
];

function extractHostname(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : trimmed.includes(".") && !/\s/.test(trimmed)
        ? `https://${trimmed}`
        : "";
    if (!withProto) return "";
    const parsed = new URL(withProto);
    return parsed.hostname.toLowerCase().replace(/^(?:www|m|shop|store|smile)\./, "");
  } catch {
    return "";
  }
}

function titleCaseWord(s: string): string {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Normalizes a Project.website value or retailer name/URL into a canonical website identity.
 * Project.website is strictly used as a website/retailer source and never treated as a product URL.
 */
export function identifyWebsite(rawWebsite?: string | null): WebsiteIdentity {
  const raw = (rawWebsite ?? "").trim();
  if (!raw) return { key: "", displayName: "", domain: "" };

  const hostname = extractHostname(raw);
  const lower = (hostname || raw).toLowerCase();

  for (const r of KNOWN_RETAILERS) {
    if (
      hostname &&
      (hostname === r.domain ||
        hostname.endsWith(`.${r.domain}`) ||
        hostname.startsWith(`${r.key}.`))
    ) {
      return { key: r.key, displayName: r.displayName, domain: hostname };
    }
    if (r.aliases.some((alias) => lower === alias || lower.includes(alias))) {
      return { key: r.key, displayName: r.displayName, domain: hostname || r.domain };
    }
  }

  if (hostname) {
    const parts = hostname.split(".").filter(Boolean);
    const base = parts.length >= 2 ? parts[parts.length - 2]! : parts[0]!;
    const cleanKey = base.replace(/[^a-z0-9]/g, "");
    return {
      key: cleanKey,
      displayName: titleCaseWord(base),
      domain: hostname,
    };
  }

  const cleanKey = lower.replace(/[^a-z0-9]/g, "");
  return {
    key: cleanKey,
    displayName: raw,
    domain: "",
  };
}

export function identifyRetailerFromRecord(websiteText?: string, url?: string): WebsiteIdentity {
  const fromUrl = url ? identifyWebsite(url) : { key: "", displayName: "", domain: "" };
  const fromText = websiteText
    ? identifyWebsite(websiteText)
    : { key: "", displayName: "", domain: "" };
  if (fromText.key && fromUrl.key && fromText.key === fromUrl.key) {
    return {
      key: fromText.key,
      displayName: fromText.displayName || fromUrl.displayName,
      domain: fromUrl.domain || fromText.domain,
    };
  }
  if (fromText.key) {
    return {
      key: fromText.key,
      displayName: fromText.displayName,
      domain: fromUrl.domain || fromText.domain,
    };
  }
  return fromUrl;
}

export function websitesMatch(a: WebsiteIdentity, b: WebsiteIdentity): boolean {
  if (!a.key || !b.key) return false;
  if (a.key === b.key) return true;
  if (a.domain && b.domain && a.domain === b.domain) return true;
  return false;
}

function normHeader(h: unknown): string {
  return String(h ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function findCol(headers: string[], candidates: string[]): number {
  for (const c of candidates) {
    const idx = headers.findIndex((h) => h === c);
    if (idx !== -1) return idx;
  }
  return -1;
}

function cellString(row: unknown[], col: number): string {
  if (col < 0 || col >= row.length) return "";
  const v = row[col];
  return v === null || v === undefined ? "" : String(v).trim();
}

export function parseCsvGrid(text: string): unknown[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  while (rows.length > 0 && !rows[0]!.some((c) => c.trim().length > 0)) {
    rows.shift();
  }
  while (rows.length > 0 && !rows[rows.length - 1]!.some((c) => c.trim().length > 0)) {
    rows.pop();
  }
  return rows;
}

function isHttpUrlString(v: string): boolean {
  return /^https?:\/\/\S+/i.test(v.trim());
}

function isSectionMarkerText(v: string, kind: "seed" | "cluster"): boolean {
  const n = normHeader(v);
  if (!n) return false;
  if (kind === "seed") {
    return /^(?:seed|seed product|seed products|seed list|seed section|seed records?|upper seed)$/.test(
      n,
    );
  }
  return /^(?:cluster|cluster product|cluster products|cluster list|cluster section|cluster records?|lower cluster|competitor|competitors|competitor products?)$/.test(
    n,
  );
}

function getRowMaxCols(grid: unknown[][]): number {
  let max = 0;
  for (const row of grid) {
    if (Array.isArray(row) && row.length > max) max = row.length;
  }
  return max;
}

const KNOWN_HEADER_SYNONYMS = new Set([
  "account id",
  "group id",
  "pair id",
  "cluster id",
  "match id",
  "product group",
  "sku id",
  "id",
  "row id",
  "cd url",
  "cd product url",
  "cluster url",
  "cluster product url",
  "cluster link",
  "seed url",
  "seed product url",
  "seed link",
  "source url",
  "reference url",
  "ref url",
  "url 1",
  "product url 1",
  "product 1 url",
  "competitor url",
  "competitor product url",
  "comp url",
  "target url",
  "comparison url",
  "url 2",
  "product url 2",
  "product 2 url",
  "seed title",
  "seed product title",
  "seed name",
  "cd title",
  "cd product title",
  "source title",
  "reference title",
  "title 1",
  "product title 1",
  "product 1 title",
  "competitor title",
  "competitor product title",
  "competitor name",
  "comp title",
  "cluster title",
  "cluster product title",
  "target title",
  "comparison title",
  "title 2",
  "product title 2",
  "product 2 title",
  "seed website",
  "seed site",
  "seed retailer",
  "cd website",
  "cd retailer",
  "source website",
  "reference website",
  "website 1",
  "retailer 1",
  "site 1",
  "competitor website",
  "competitor site",
  "competitor retailer",
  "comp website",
  "comp retailer",
  "cluster website",
  "cluster retailer",
  "target website",
  "comparison website",
  "website 2",
  "retailer 2",
  "site 2",
  "product url",
  "url",
  "link",
  "product link",
  "page url",
  "product title",
  "title",
  "product name",
  "name",
  "item name",
  "description",
  "website",
  "retailer",
  "site",
  "source",
  "store",
  "domain",
  "marketplace",
  "role",
  "type",
  "side",
  "classification",
  "section",
]);

function rowHeaderScore(row: unknown[]): number {
  let score = 0;
  for (const cell of row) {
    const n = normHeader(cell);
    if (!n || isHttpUrlString(String(cell ?? ""))) continue;
    if (KNOWN_HEADER_SYNONYMS.has(n)) score++;
  }
  return score;
}

function findBestHeaderRowIndex(grid: unknown[][]): number {
  const limit = Math.min(grid.length, 20);
  let bestIdx = -1;
  let bestScore = 0;
  for (let r = 0; r < limit; r++) {
    const row = (grid[r] ?? []) as unknown[];
    const score = rowHeaderScore(row);
    // Require >= 2 recognized header cells, OR 1 header cell that isn't a section banner like "Seed"/"Cluster"
    if (score >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = r;
    } else if (
      score === 1 &&
      bestScore === 0 &&
      !row.some(
        (c) =>
          isSectionMarkerText(String(c ?? ""), "seed") ||
          isSectionMarkerText(String(c ?? ""), "cluster"),
      )
    ) {
      bestScore = 1;
      bestIdx = r;
    }
  }
  return bestIdx;
}

function resolveAdjacentTitleCol(
  rows: unknown[][],
  urlCol: number,
  excludedCols: Set<number>,
  maxCols: number,
  normHeaders?: string[],
): number {
  if (urlCol < 0) return -1;
  const candidates = [urlCol + 1, urlCol - 1].filter(
    (c) => c >= 0 && c < maxCols && !excludedCols.has(c),
  );
  let bestCol = -1;
  let bestScore = 0;
  for (const c of candidates) {
    let textCount = 0;
    for (const row of rows) {
      const val = cellString(row, c);
      if (
        val &&
        !isHttpUrlString(val) &&
        !isSectionMarkerText(val, "seed") &&
        !isSectionMarkerText(val, "cluster")
      ) {
        textCount++;
      }
    }
    if (textCount === 0) continue;
    let score = textCount * 10;
    const hdr = normHeaders?.[c] ?? "";
    if (/^(?:|.*(?:title|name|product|desc|item).*)$/.test(hdr)) {
      score += 5;
    } else if (/(?:batch|id|code|sku|row|website|site|retailer)/.test(hdr)) {
      score -= 4;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCol = c;
    }
  }
  return bestCol;
}

function detectUrlColumnsByContent(rows: unknown[][], maxCols: number): number[] {
  const counts = Array.from({ length: maxCols }, () => 0);
  for (const row of rows) {
    for (let c = 0; c < maxCols; c++) {
      if (isHttpUrlString(cellString(row, c))) {
        counts[c] = (counts[c] ?? 0) + 1;
      }
    }
  }
  const cols: number[] = [];
  for (let c = 0; c < maxCols; c++) {
    if ((counts[c] ?? 0) > 0) cols.push(c);
  }
  return cols;
}

function isRowRepeatedHeader(row: unknown[]): boolean {
  return rowHeaderScore(row) >= 2 && !row.some((c) => isHttpUrlString(String(c ?? "")));
}

export function parseCompetitorSheetGrid(
  grid: unknown[][],
  projectWebsiteRaw: string,
): ParsedCompetitorSheet | null {
  if (!grid || grid.length === 0) return null;
  const maxCols = getRowMaxCols(grid);
  if (maxCols === 0) return null;

  const projectWebsite = identifyWebsite(projectWebsiteRaw);
  const detectedHeaderIdx = findBestHeaderRowIndex(grid);
  const hasExplicitHeaders = detectedHeaderIdx !== -1;

  const rawHeaderRow = hasExplicitHeaders ? ((grid[detectedHeaderIdx] ?? []) as unknown[]) : [];
  const originalHeaders = Array.from({ length: maxCols }, (_, colIdx) => {
    const h = hasExplicitHeaders ? String(rawHeaderRow[colIdx] ?? "").trim() : "";
    return h || (hasExplicitHeaders ? "" : `Column ${colIdx + 1}`);
  });
  // Trim trailing completely empty headers unless body rows use them
  while (
    originalHeaders.length > 0 &&
    !originalHeaders[originalHeaders.length - 1] &&
    grid.every((r) => !cellString(r ?? [], originalHeaders.length - 1))
  ) {
    originalHeaders.pop();
  }

  const effectiveCols = originalHeaders.length || maxCols;
  const normHeaders = originalHeaders.map(normHeader);
  const bodyStartIdx = hasExplicitHeaders ? detectedHeaderIdx + 1 : 0;
  const bodyRows = grid.slice(bodyStartIdx).map((r) => (r ?? []) as unknown[]);

  const accountIdCol = findCol(normHeaders, [
    "account id",
    "group id",
    "pair id",
    "cluster id",
    "match id",
    "product group",
    "sku id",
    "id",
    "row id",
  ]);

  // 1. Detect Legacy CD URL + Cluster URL
  const cdUrlCol = findCol(normHeaders, ["cd url", "cd product url"]);
  const clusterUrlCol = findCol(normHeaders, ["cluster url", "cluster product url"]);

  // 2. Detect Seed + Competitor explicit columns
  const seedUrlCol = findCol(normHeaders, [
    "seed url",
    "seed product url",
    "source url",
    "reference url",
    "url 1",
    "product url 1",
    "product 1 url",
  ]);
  const compUrlCol = findCol(normHeaders, [
    "competitor url",
    "competitor product url",
    "comp url",
    "target url",
    "comparison url",
    "url 2",
    "product url 2",
    "product 2 url",
  ]);

  const seedTitleCol = findCol(normHeaders, [
    "seed title",
    "seed product title",
    "seed name",
    "cd title",
    "cd product title",
    "source title",
    "reference title",
    "title 1",
    "product title 1",
    "product 1 title",
  ]);
  const compTitleCol = findCol(normHeaders, [
    "competitor title",
    "competitor product title",
    "competitor name",
    "comp title",
    "cluster title",
    "cluster product title",
    "target title",
    "comparison title",
    "title 2",
    "product title 2",
    "product 2 title",
  ]);

  const seedSiteCol = findCol(normHeaders, [
    "seed website",
    "seed site",
    "seed retailer",
    "cd website",
    "cd retailer",
    "source website",
    "reference website",
    "website 1",
    "retailer 1",
    "site 1",
  ]);
  const compSiteCol = findCol(normHeaders, [
    "competitor website",
    "competitor site",
    "competitor retailer",
    "comp website",
    "comp retailer",
    "cluster website",
    "cluster retailer",
    "target website",
    "comparison website",
    "website 2",
    "retailer 2",
    "site 2",
  ]);

  const isLegacy = cdUrlCol !== -1 && clusterUrlCol !== -1;
  const isPaired =
    !isLegacy &&
    (seedUrlCol !== -1 || seedTitleCol !== -1) &&
    (compUrlCol !== -1 || compTitleCol !== -1);

  if (isLegacy || isPaired) {
    const leftUrlCol = isLegacy ? cdUrlCol : seedUrlCol;
    const rightUrlCol = isLegacy ? clusterUrlCol : compUrlCol;
    const excludedCols = new Set(
      [accountIdCol, leftUrlCol, rightUrlCol, seedSiteCol, compSiteCol].filter((c) => c !== -1),
    );
    let leftTitleCol = isLegacy
      ? findCol(normHeaders, [
          "cd title",
          "cd product title",
          "cd name",
          "seed title",
          "seed product title",
          "title 1",
        ])
      : seedTitleCol;
    let rightTitleCol = isLegacy
      ? findCol(normHeaders, [
          "cluster title",
          "cluster product title",
          "cluster name",
          "competitor title",
          "competitor product title",
          "title 2",
        ])
      : compTitleCol;

    if (leftTitleCol === -1 && leftUrlCol !== -1) {
      leftTitleCol = resolveAdjacentTitleCol(
        bodyRows,
        leftUrlCol,
        excludedCols,
        effectiveCols,
        normHeaders,
      );
      if (leftTitleCol !== -1) excludedCols.add(leftTitleCol);
    }
    if (rightTitleCol === -1 && rightUrlCol !== -1) {
      rightTitleCol = resolveAdjacentTitleCol(
        bodyRows,
        rightUrlCol,
        excludedCols,
        effectiveCols,
        normHeaders,
      );
    }

    const leftSiteCol = isLegacy
      ? findCol(normHeaders, ["cd website", "cd retailer", "cd site", "seed website", "website 1"])
      : seedSiteCol;
    const rightSiteCol = isLegacy
      ? findCol(normHeaders, [
          "cluster website",
          "cluster retailer",
          "cluster site",
          "competitor website",
          "website 2",
        ])
      : compSiteCol;

    // Detect any additional Cluster URL + adjacent Title columns beyond the primary pair (horizontal multi-cluster Landscape rows)
    const extraUrlCols = detectUrlColumnsByContent(bodyRows, effectiveCols).filter(
      (c) => c !== leftUrlCol && c !== rightUrlCol,
    );
    const extraColsUsed = new Set(excludedCols);
    if (rightTitleCol !== -1) extraColsUsed.add(rightTitleCol);
    const extraClusters = extraUrlCols.map((uCol) => {
      extraColsUsed.add(uCol);
      const tCol = resolveAdjacentTitleCol(
        bodyRows,
        uCol,
        extraColsUsed,
        effectiveCols,
        normHeaders,
      );
      if (tCol !== -1) extraColsUsed.add(tCol);
      return { urlCol: uCol, titleCol: tCol };
    });

    const pairs: CompetitorPair[] = [];

    for (let r = bodyStartIdx; r < grid.length; r++) {
      const row = (grid[r] ?? []) as unknown[];
      if (isRowRepeatedHeader(row)) continue;
      const leftUrl = cellString(row, leftUrlCol);
      const rightUrl = cellString(row, rightUrlCol);
      const leftTitle = cellString(row, leftTitleCol);
      const rightTitle = cellString(row, rightTitleCol);
      const leftSiteRaw = cellString(row, leftSiteCol);
      const rightSiteRaw = cellString(row, rightSiteCol);

      if (!leftUrl && !rightUrl && !leftTitle && !rightTitle) continue;

      const leftSite = identifyRetailerFromRecord(leftSiteRaw, leftUrl);
      const rightSite = identifyRetailerFromRecord(rightSiteRaw, rightUrl);

      const leftMatchesProject = websitesMatch(leftSite, projectWebsite);
      const rightMatchesProject = websitesMatch(rightSite, projectWebsite);

      // Website-based Seed detection: if Project.website matches the right side and NOT the left side, swap so Seed is always the Project Website!
      const shouldSwap = Boolean(projectWebsite.key && rightMatchesProject && !leftMatchesProject);

      const seedUrl = shouldSwap ? rightUrl : leftUrl;
      const seedTitle = shouldSwap ? rightTitle : leftTitle;
      const seedSiteId = shouldSwap ? rightSite : leftSite;
      const compUrl = shouldSwap ? leftUrl : rightUrl;
      const compTitle = shouldSwap ? leftTitle : rightTitle;
      const compSiteId = shouldSwap ? leftSite : rightSite;

      const accountId =
        accountIdCol !== -1 && cellString(row, accountIdCol)
          ? cellString(row, accountIdCol)
          : `ROW-${r}`;

      pairs.push({
        id: `row-${r}`,
        rowIndex: r,
        accountId,
        seedWebsite: seedSiteId.displayName || projectWebsite.displayName || "Seed",
        seedTitle,
        seedUrl,
        competitorWebsite: compSiteId.displayName || "Competitor",
        competitorTitle: compTitle,
        competitorUrl: compUrl,
        originalRowValues: originalHeaders.map((_, colIdx) => cellString(row, colIdx)),
      });

      // Emit additional horizontal Cluster columns paired against the same Seed
      extraClusters.forEach((extra, idx) => {
        const extraUrl = cellString(row, extra.urlCol);
        const extraTitle = cellString(row, extra.titleCol);
        if (!extraUrl && !extraTitle) return;
        const extraSite = identifyRetailerFromRecord("", extraUrl);
        pairs.push({
          id: `row-${r}-c${idx + 2}`,
          rowIndex: r,
          accountId,
          seedWebsite: seedSiteId.displayName || projectWebsite.displayName || "Seed",
          seedTitle,
          seedUrl,
          competitorWebsite: extraSite.displayName || "Cluster",
          competitorTitle: extraTitle,
          competitorUrl: extraUrl,
          originalRowValues: originalHeaders.map((_, colIdx) => cellString(row, colIdx)),
        });
      });
    }

    if (pairs.length === 0) return null;
    return {
      layout: isLegacy ? "legacy" : "paired",
      projectWebsite,
      originalHeaders,
      pairs,
    };
  }

  // 3. Dynamic Landscape / Upper-Seed to Lower-Cluster / Vertical Grouped Layout
  let singleUrlCol = findCol(normHeaders, [
    "product url",
    "url",
    "link",
    "product link",
    "page url",
  ]);
  let singleTitleCol = findCol(normHeaders, [
    "product title",
    "title",
    "product name",
    "name",
    "item name",
    "description",
  ]);
  const singleSiteCol = findCol(normHeaders, [
    "website",
    "retailer",
    "site",
    "source",
    "store",
    "domain",
    "marketplace",
  ]);
  const roleCol = findCol(normHeaders, ["role", "type", "side", "classification", "section"]);

  // Dynamic fallback: detect URL column(s) by scanning actual sheet contents when headers are custom/absent or columns shifted
  const detectedUrlCols = detectUrlColumnsByContent(grid, effectiveCols);
  if (singleUrlCol === -1 && detectedUrlCols.length >= 2) {
    // Resolve adjacent Title column for every detected URL column dynamically
    const excluded = new Set(
      [accountIdCol, ...detectedUrlCols, singleSiteCol, roleCol].filter((c) => c !== -1),
    );
    const colPairs = detectedUrlCols.map((uCol) => {
      const tCol = resolveAdjacentTitleCol(bodyRows, uCol, excluded, effectiveCols, normHeaders);
      if (tCol !== -1) excluded.add(tCol);
      return { urlCol: uCol, titleCol: tCol };
    });

    // Check if explicit SEED / CLUSTER section markers split rows vertically across these columns (2D Landscape matrix)
    const hasSectionMarkers = bodyRows.some((row) => {
      const hasUrl = detectedUrlCols.some((c) => isHttpUrlString(cellString(row, c)));
      if (hasUrl) return false;
      return row.some(
        (cell) =>
          isSectionMarkerText(String(cell ?? ""), "seed") ||
          isSectionMarkerText(String(cell ?? ""), "cluster"),
      );
    });

    if (hasSectionMarkers) {
      const pairs: CompetitorPair[] = [];
      interface MatrixBlock {
        seeds: Array<{
          rowIndex: number;
          accountId: string;
          cells: Array<{ url: string; title: string }>;
          raw: string[];
        }>;
        clusters: Array<{
          rowIndex: number;
          accountId: string;
          cells: Array<{ url: string; title: string }>;
          raw: string[];
        }>;
      }
      const mBlocks: MatrixBlock[] = [{ seeds: [], clusters: [] }];
      let curSection: "seed" | "cluster" = "seed";

      for (let r = bodyStartIdx; r < grid.length; r++) {
        const row = (grid[r] ?? []) as unknown[];
        const nonEmpty = row.map((c) => String(c ?? "").trim()).filter(Boolean);
        if (nonEmpty.length === 0) continue;

        const hasUrl = detectedUrlCols.some((c) => isHttpUrlString(cellString(row, c)));
        if (!hasUrl) {
          const isSeedHdr = nonEmpty.some((c) => isSectionMarkerText(c, "seed"));
          const isClusterHdr = nonEmpty.some((c) => isSectionMarkerText(c, "cluster"));
          if (isSeedHdr && !isClusterHdr) {
            const last = mBlocks[mBlocks.length - 1]!;
            if (curSection === "cluster" && (last.seeds.length > 0 || last.clusters.length > 0)) {
              mBlocks.push({ seeds: [], clusters: [] });
            }
            curSection = "seed";
            continue;
          }
          if (isClusterHdr && !isSeedHdr) {
            curSection = "cluster";
            continue;
          }
        }
        if (isRowRepeatedHeader(row)) continue;

        const cells = colPairs.map((cp) => ({
          url: cellString(row, cp.urlCol),
          title: cellString(row, cp.titleCol),
        }));
        if (!cells.some((c) => c.url || c.title)) continue;

        const accountId =
          accountIdCol !== -1 && cellString(row, accountIdCol)
            ? cellString(row, accountIdCol)
            : `ROW-${r}`;
        const entry = {
          rowIndex: r,
          accountId,
          cells,
          raw: originalHeaders.map((_, colIdx) => cellString(row, colIdx)),
        };
        const target = mBlocks[mBlocks.length - 1]!;
        if (curSection === "seed") target.seeds.push(entry);
        else target.clusters.push(entry);
      }

      mBlocks.forEach((blk, bIdx) => {
        for (let cIdx = 0; cIdx < colPairs.length; cIdx++) {
          const seedCandidates = blk.seeds.filter(
            (s) => s.cells[cIdx]?.url || s.cells[cIdx]?.title,
          );
          const clusterCandidates = blk.clusters.filter(
            (cl) => cl.cells[cIdx]?.url || cl.cells[cIdx]?.title,
          );
          if (seedCandidates.length === 0 || clusterCandidates.length === 0) continue;
          const total =
            seedCandidates.length === 1
              ? clusterCandidates.length
              : Math.max(seedCandidates.length, clusterCandidates.length);
          for (let i = 0; i < total; i++) {
            const sRow =
              seedCandidates[seedCandidates.length === 1 ? 0 : i % seedCandidates.length]!;
            const cRow = clusterCandidates[i % clusterCandidates.length]!;
            const sCell = sRow.cells[cIdx]!;
            const cCell = cRow.cells[cIdx]!;
            pairs.push({
              id: `mtx-${bIdx}-col${cIdx}-${i}`,
              rowIndex: cRow.rowIndex,
              accountId: cRow.accountId,
              seedWebsite:
                identifyRetailerFromRecord("", sCell.url).displayName ||
                projectWebsite.displayName ||
                "Seed",
              seedTitle: sCell.title,
              seedUrl: sCell.url,
              competitorWebsite: identifyRetailerFromRecord("", cCell.url).displayName || "Cluster",
              competitorTitle: cCell.title,
              competitorUrl: cCell.url,
              originalRowValues: cRow.raw,
            });
          }
        }
      });

      if (pairs.length > 0) {
        return {
          layout: "landscape-sectioned",
          projectWebsite,
          originalHeaders,
          pairs,
        };
      }
    }

    // Horizontal multi-column Landscape rows (1 Seed column paired against 1 or more Cluster columns on each row)
    let seedPairIdx = colPairs.findIndex((cp) =>
      /(?:seed|cd|source|ref)/.test(normHeaders[cp.urlCol] ?? ""),
    );
    if (seedPairIdx === -1 && projectWebsite.key) {
      const matchCounts = colPairs.map((cp) =>
        bodyRows.reduce(
          (acc, row) =>
            acc +
            (websitesMatch(
              identifyRetailerFromRecord("", cellString(row, cp.urlCol)),
              projectWebsite,
            )
              ? 1
              : 0),
          0,
        ),
      );
      const maxMatches = Math.max(...matchCounts);
      if (maxMatches > 0) {
        seedPairIdx = matchCounts.indexOf(maxMatches);
      }
    }
    if (seedPairIdx === -1) seedPairIdx = 0;

    const seedCol = colPairs[seedPairIdx]!;
    const compCols = colPairs.filter((_, idx) => idx !== seedPairIdx);

    const pairs: CompetitorPair[] = [];
    for (let r = bodyStartIdx; r < grid.length; r++) {
      const row = (grid[r] ?? []) as unknown[];
      if (isRowRepeatedHeader(row)) continue;
      const seedUrl = cellString(row, seedCol.urlCol);
      const seedTitle = cellString(row, seedCol.titleCol);
      const seedSiteId = identifyRetailerFromRecord("", seedUrl);
      const accountId =
        accountIdCol !== -1 && cellString(row, accountIdCol)
          ? cellString(row, accountIdCol)
          : `ROW-${r}`;
      const origRaw = originalHeaders.map((_, colIdx) => cellString(row, colIdx));

      compCols.forEach((cc, cIdx) => {
        const compUrl = cellString(row, cc.urlCol);
        const compTitle = cellString(row, cc.titleCol);
        if (!seedUrl && !compUrl && !seedTitle && !compTitle) return;
        if (!compUrl && !compTitle && compCols.length > 1) return;
        const compSiteId = identifyRetailerFromRecord("", compUrl);
        pairs.push({
          id: compCols.length === 1 ? `row-${r}` : `row-${r}-c${cIdx + 1}`,
          rowIndex: r,
          accountId,
          seedWebsite: seedSiteId.displayName || projectWebsite.displayName || "Seed",
          seedTitle,
          seedUrl,
          competitorWebsite: compSiteId.displayName || "Cluster",
          competitorTitle: compTitle,
          competitorUrl: compUrl,
          originalRowValues: origRaw,
        });
      });
    }
    if (pairs.length > 0) {
      return {
        layout: "paired",
        projectWebsite,
        originalHeaders,
        pairs,
      };
    }
  }

  if (singleUrlCol === -1 && detectedUrlCols.length === 1) {
    singleUrlCol = detectedUrlCols[0]!;
  }
  if (singleTitleCol === -1 && singleUrlCol !== -1) {
    const excluded = new Set(
      [accountIdCol, singleUrlCol, singleSiteCol, roleCol].filter((c) => c !== -1),
    );
    singleTitleCol = resolveAdjacentTitleCol(bodyRows, singleUrlCol, excluded, effectiveCols);
  }

  if (singleUrlCol === -1 && singleTitleCol === -1) return null;
  if (accountIdCol === -1 && singleSiteCol === -1 && singleUrlCol === -1) return null;

  interface SingleRowRecord {
    rowIndex: number;
    rawAccountId: string;
    accountId: string;
    groupKey: string;
    site: WebsiteIdentity;
    roleHint: string;
    sectionMarker: "seed" | "cluster" | null;
    chunkIndex: number;
    title: string;
    url: string;
    originalRowValues: string[];
  }

  interface SectionBlock {
    chunkIndex: number;
    records: SingleRowRecord[];
  }

  const blocks: SectionBlock[] = [];
  let activeSection: "seed" | "cluster" | null = null;
  let chunkIndex = 0;
  let sawProductInCurrentChunk = false;
  let hasExplicitSectionMarkers = false;

  const ensureCurrentBlock = () => {
    if (blocks.length === 0) {
      blocks.push({ chunkIndex, records: [] });
    }
    return blocks[blocks.length - 1]!;
  };

  for (let r = bodyStartIdx; r < grid.length; r++) {
    const row = (grid[r] ?? []) as unknown[];
    const nonEmptyCells = row.map((cell) => String(cell ?? "").trim()).filter((s) => s.length > 0);

    if (nonEmptyCells.length === 0) {
      if (sawProductInCurrentChunk) {
        chunkIndex++;
        sawProductInCurrentChunk = false;
      }
      continue;
    }

    // Check if the entire row is a SEED or CLUSTER section marker row (no product URL on it)
    const rowHasUrl = isHttpUrlString(cellString(row, singleUrlCol));
    if (!rowHasUrl) {
      const seedLabel = nonEmptyCells.some((c) => isSectionMarkerText(c, "seed"));
      const clusterLabel = nonEmptyCells.some((c) => isSectionMarkerText(c, "cluster"));
      if (seedLabel && !clusterLabel) {
        hasExplicitSectionMarkers = true;
        if (activeSection === "cluster" && ensureCurrentBlock().records.length > 0) {
          chunkIndex++;
          blocks.push({ chunkIndex, records: [] });
        }
        activeSection = "seed";
        sawProductInCurrentChunk = false;
        continue;
      }
      if (clusterLabel && !seedLabel) {
        hasExplicitSectionMarkers = true;
        activeSection = "cluster";
        sawProductInCurrentChunk = false;
        continue;
      }
    }

    if (isRowRepeatedHeader(row)) {
      // Update column indices dynamically if a repeated Cluster/Seed header shifted columns
      const subNorm = row.map(normHeader);
      const subUrl = findCol(subNorm, ["product url", "url", "link", "product link", "page url"]);
      const subTitle = findCol(subNorm, [
        "product title",
        "title",
        "product name",
        "name",
        "item name",
        "description",
      ]);
      if (subUrl !== -1) singleUrlCol = subUrl;
      if (subTitle !== -1) singleTitleCol = subTitle;
      continue;
    }

    const url = cellString(row, singleUrlCol);
    const title = cellString(row, singleTitleCol);
    const siteRaw = cellString(row, singleSiteCol);
    const roleHint = cellString(row, roleCol).toLowerCase();
    if (!url && !title && !siteRaw) continue;
    // Skip single stray label rows with no URL and no Title
    if (!url && !title) continue;

    const rawAccountId = accountIdCol !== -1 ? cellString(row, accountIdCol) : "";
    const groupKey = rawAccountId ? `id:${rawAccountId.toLowerCase()}` : `ungrouped:${r}`;
    const displayAccountId = rawAccountId || `ROW-${r}`;

    if (roleHint === "seed" || roleHint === "cluster" || roleHint === "competitor") {
      hasExplicitSectionMarkers = true;
    }

    sawProductInCurrentChunk = true;
    ensureCurrentBlock().records.push({
      rowIndex: r,
      rawAccountId,
      accountId: displayAccountId,
      groupKey,
      site: identifyRetailerFromRecord(siteRaw, url),
      roleHint,
      sectionMarker: activeSection,
      chunkIndex,
      title,
      url,
      originalRowValues: originalHeaders.map((_, colIdx) => cellString(row, colIdx)),
    });
  }

  const allRecords = blocks.flatMap((b) => b.records);
  if (allRecords.length === 0) return null;

  const distinctChunks = new Set(allRecords.map((rec) => rec.chunkIndex));
  const hasBlankRowSplit = distinctChunks.size >= 2;
  const hasWebsiteColumn = singleSiteCol !== -1;

  // Determine whether this sheet should use Website-based Seed identification or Upper-Seed / Lower-Cluster identification
  const useWebsiteGrouping =
    !hasExplicitSectionMarkers &&
    hasWebsiteColumn &&
    Boolean(projectWebsite.key) &&
    !hasBlankRowSplit;

  const pairs: CompetitorPair[] = [];

  if (useWebsiteGrouping) {
    // Existing Website-based Seed vs Competitor Account ID grouping
    const groupOrder: string[] = [];
    const groups = new Map<string, SingleRowRecord[]>();
    for (const rec of allRecords) {
      if (!groups.has(rec.groupKey)) {
        groupOrder.push(rec.groupKey);
        groups.set(rec.groupKey, []);
      }
      groups.get(rec.groupKey)!.push(rec);
    }

    for (const gk of groupOrder) {
      const records = groups.get(gk)!;
      const seedRows: SingleRowRecord[] = [];
      const compRows: SingleRowRecord[] = [];

      for (const rec of records) {
        const isSeedByWebsite = websitesMatch(rec.site, projectWebsite);
        const isSeedByRole = rec.roleHint === "seed" || rec.roleHint === "reference";
        if (isSeedByWebsite || isSeedByRole) {
          seedRows.push(rec);
        } else {
          compRows.push(rec);
        }
      }

      if (seedRows.length === 0 && compRows.length > 0) {
        const first = compRows[0]!;
        pairs.push({
          id: `grp-${gk}-unpaired`,
          rowIndex: first.rowIndex,
          accountId: first.accountId,
          seedWebsite: projectWebsite.displayName || "Seed (Missing)",
          seedTitle: "",
          seedUrl: "",
          competitorWebsite: first.site.displayName || "Competitor",
          competitorTitle: first.title,
          competitorUrl: first.url,
          originalRowValues: first.originalRowValues,
          precheckUnverifiedReason: projectWebsite.displayName
            ? `No Seed product matching project website "${projectWebsite.displayName}" found in Account ID "${first.accountId}".`
            : `No Seed product found in Account ID "${first.accountId}". Configure a Project Website first.`,
        });
        continue;
      }

      if (seedRows.length > 0 && compRows.length === 0) {
        const seed = seedRows[0]!;
        pairs.push({
          id: `grp-${gk}-nocomp`,
          rowIndex: seed.rowIndex,
          accountId: seed.accountId,
          seedWebsite: seed.site.displayName || projectWebsite.displayName || "Seed",
          seedTitle: seed.title,
          seedUrl: seed.url,
          competitorWebsite: "Missing Competitor",
          competitorTitle: "",
          competitorUrl: "",
          originalRowValues: seed.originalRowValues,
          precheckUnverifiedReason: `No Competitor product found in Account ID "${seed.accountId}" to compare against the Seed product.`,
        });
        continue;
      }

      if (seedRows.length === 1) {
        const seed = seedRows[0]!;
        compRows.forEach((comp, idx) => {
          pairs.push({
            id: `grp-${gk}-${idx}`,
            rowIndex: comp.rowIndex,
            accountId: comp.accountId,
            seedWebsite: seed.site.displayName || projectWebsite.displayName || "Seed",
            seedTitle: seed.title,
            seedUrl: seed.url,
            competitorWebsite: comp.site.displayName || "Competitor",
            competitorTitle: comp.title,
            competitorUrl: comp.url,
            originalRowValues: comp.originalRowValues,
          });
        });
      } else {
        const count = Math.max(seedRows.length, compRows.length);
        for (let i = 0; i < count; i++) {
          const seed = seedRows[i % seedRows.length]!;
          const comp = compRows[i];
          if (!comp) continue;
          pairs.push({
            id: `grp-${gk}-${i}`,
            rowIndex: comp.rowIndex,
            accountId: comp.accountId,
            seedWebsite: seed.site.displayName || projectWebsite.displayName || "Seed",
            seedTitle: seed.title,
            seedUrl: seed.url,
            competitorWebsite: comp.site.displayName || "Competitor",
            competitorTitle: comp.title,
            competitorUrl: comp.url,
            originalRowValues: comp.originalRowValues,
          });
        }
      }
    }

    if (pairs.length === 0) return null;
    return {
      layout: "grouped",
      projectWebsite,
      originalHeaders,
      pairs,
    };
  }

  // Dynamic Upper-Seed to Lower-Cluster Section Pairing
  const emitSeedClusterPairs = (
    blockKey: string,
    seedRows: SingleRowRecord[],
    clusterRows: SingleRowRecord[],
  ) => {
    if (seedRows.length === 0 && clusterRows.length > 0) {
      for (const comp of clusterRows) {
        pairs.push({
          id: `sec-${blockKey}-unpaired-${comp.rowIndex}`,
          rowIndex: comp.rowIndex,
          accountId: comp.accountId,
          seedWebsite: projectWebsite.displayName || "Seed (Missing)",
          seedTitle: "",
          seedUrl: "",
          competitorWebsite: comp.site.displayName || "Cluster",
          competitorTitle: comp.title,
          competitorUrl: comp.url,
          originalRowValues: comp.originalRowValues,
          precheckUnverifiedReason: `No matching upper Seed product found for "${comp.accountId}".`,
        });
      }
      return;
    }

    if (seedRows.length > 0 && clusterRows.length === 0) {
      for (const seed of seedRows) {
        pairs.push({
          id: `sec-${blockKey}-nocluster-${seed.rowIndex}`,
          rowIndex: seed.rowIndex,
          accountId: seed.accountId,
          seedWebsite: seed.site.displayName || projectWebsite.displayName || "Seed",
          seedTitle: seed.title,
          seedUrl: seed.url,
          competitorWebsite: "Cluster (Missing)",
          competitorTitle: "",
          competitorUrl: "",
          originalRowValues: seed.originalRowValues,
          precheckUnverifiedReason: `No lower Cluster product found for Seed "${seed.accountId}".`,
        });
      }
      return;
    }

    // Check if records carry explicit Account/Group IDs to match Seed <-> Cluster strictly by ID
    const hasExplicitIds =
      seedRows.some((s) => Boolean(s.rawAccountId)) &&
      clusterRows.some((c) => Boolean(c.rawAccountId));

    if (hasExplicitIds) {
      const idOrder: string[] = [];
      const seedsById = new Map<string, SingleRowRecord[]>();
      const clustersById = new Map<string, SingleRowRecord[]>();
      for (const s of seedRows) {
        const key = s.rawAccountId.toLowerCase();
        if (!seedsById.has(key)) {
          seedsById.set(key, []);
          idOrder.push(key);
        }
        seedsById.get(key)!.push(s);
      }
      for (const c of clusterRows) {
        const key = c.rawAccountId.toLowerCase();
        if (!clustersById.has(key)) {
          clustersById.set(key, []);
          if (!seedsById.has(key)) idOrder.push(key);
        }
        clustersById.get(key)!.push(c);
      }
      for (const key of idOrder) {
        const sList = seedsById.get(key) ?? [];
        const cList = clustersById.get(key) ?? [];
        emitSeedClusterPairs(`${blockKey}-${key}`, sList, cList);
      }
      return;
    }

    if (seedRows.length === 1) {
      const seed = seedRows[0]!;
      clusterRows.forEach((comp, idx) => {
        pairs.push({
          id: `sec-${blockKey}-${idx}`,
          rowIndex: comp.rowIndex,
          accountId: comp.rawAccountId || seed.rawAccountId || comp.accountId,
          seedWebsite: seed.site.displayName || projectWebsite.displayName || "Seed",
          seedTitle: seed.title,
          seedUrl: seed.url,
          competitorWebsite: comp.site.displayName || "Cluster",
          competitorTitle: comp.title,
          competitorUrl: comp.url,
          originalRowValues: comp.originalRowValues,
        });
      });
      return;
    }

    const total = Math.max(seedRows.length, clusterRows.length);
    for (let i = 0; i < total; i++) {
      const seed = seedRows[i % seedRows.length]!;
      const comp = clusterRows[i % clusterRows.length]!;
      pairs.push({
        id: `sec-${blockKey}-${i}`,
        rowIndex: comp.rowIndex,
        accountId: comp.rawAccountId || seed.rawAccountId || `PAIR-${i + 1}`,
        seedWebsite: seed.site.displayName || projectWebsite.displayName || "Seed",
        seedTitle: seed.title,
        seedUrl: seed.url,
        competitorWebsite: comp.site.displayName || "Cluster",
        competitorTitle: comp.title,
        competitorUrl: comp.url,
        originalRowValues: comp.originalRowValues,
      });
    }
  };

  blocks.forEach((block, bIdx) => {
    const recs = block.records;
    if (recs.length === 0) return;

    if (hasExplicitSectionMarkers) {
      const seedRows: SingleRowRecord[] = [];
      const clusterRows: SingleRowRecord[] = [];
      for (const rec of recs) {
        const isSeedRole =
          rec.roleHint === "seed" || rec.roleHint === "reference" || rec.sectionMarker === "seed";
        const isClusterRole =
          rec.roleHint === "cluster" ||
          rec.roleHint === "competitor" ||
          rec.sectionMarker === "cluster";
        if (isSeedRole) seedRows.push(rec);
        else if (isClusterRole) clusterRows.push(rec);
        else if (seedRows.length === 0) seedRows.push(rec);
        else clusterRows.push(rec);
      }
      emitSeedClusterPairs(`blk-${bIdx}`, seedRows, clusterRows);
      return;
    }

    // Blank-row separated: first chunk = upper SEED products, remaining chunks = lower CLUSTER products
    if (hasBlankRowSplit && blocks.length === 1) {
      const firstChunk = recs[0]!.chunkIndex;
      const seedRows = recs.filter((rec) => rec.chunkIndex === firstChunk);
      const clusterRows = recs.filter((rec) => rec.chunkIndex !== firstChunk);
      emitSeedClusterPairs(`split-${bIdx}`, seedRows, clusterRows);
      return;
    }

    // Contiguous rows with Account IDs (no Website column, no explicit markers): upper row(s) per Account ID = Seed, lower rows = Cluster
    const hasExplicitIds = recs.some((r) => Boolean(r.rawAccountId));
    if (hasExplicitIds) {
      const idOrder: string[] = [];
      const byId = new Map<string, SingleRowRecord[]>();
      for (const rec of recs) {
        if (!byId.has(rec.groupKey)) {
          byId.set(rec.groupKey, []);
          idOrder.push(rec.groupKey);
        }
        byId.get(rec.groupKey)!.push(rec);
      }
      for (const gk of idOrder) {
        const group = byId.get(gk)!;
        if (group.length === 1) {
          emitSeedClusterPairs(`id-${gk}`, [], group);
        } else {
          emitSeedClusterPairs(`id-${gk}`, [group[0]!], group.slice(1));
        }
      }
      return;
    }

    // Contiguous URL + Title rows without markers, Website, or IDs: upper row (row 0) = Seed, lower rows = Cluster
    if (recs.length >= 2) {
      emitSeedClusterPairs(`upper-lower-${bIdx}`, [recs[0]!], recs.slice(1));
    }
  });

  if (pairs.length === 0) return null;
  return {
    layout: "landscape-sectioned",
    projectWebsite,
    originalHeaders,
    pairs,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computeBulkMatchSummary(rows: Array<{ verdict: Verdict }>): BulkMatchSummary {
  const totalProcessed = rows.length;
  let correctCount = 0;
  let wrongCount = 0;
  let unverifiedCount = 0;

  for (const r of rows) {
    if (r.verdict === "Correct") correctCount++;
    else if (r.verdict === "Wrong") wrongCount++;
    else unverifiedCount++;
  }

  return {
    totalProcessed,
    correctCount,
    wrongCount,
    unverifiedCount,
    correctPct: totalProcessed > 0 ? round1((correctCount / totalProcessed) * 100) : 0,
    wrongPct: totalProcessed > 0 ? round1((wrongCount / totalProcessed) * 100) : 0,
    unverifiedPct: totalProcessed > 0 ? round1((unverifiedCount / totalProcessed) * 100) : 0,
    // Strictly excludes Unverified from Correct Matches
    qualityPct: totalProcessed > 0 ? round1((correctCount / totalProcessed) * 100) : 0,
  };
}

export function buildShortReason(verdict: Verdict, fullReason: string): string {
  if (verdict === "Correct") return "";
  let text = fullReason.trim();
  // Strip verbose URL-fallback preamble so the short reason focuses on the actual cause
  text = text.replace(
    /^(?:Listing\s*\d+\s+URL could not be retrieved\s*\([^)]*\)\s*(?:;\s*Listing\s*\d+\s+URL could not be retrieved\s*\([^)]*\))?\s*—\s*automatically evaluated via Product Title fallback\.\s*)+/i,
    "",
  );
  text = text.replace(
    /^(?:Mismatch|Matched|Unable to verify|Unverified)\s+(?:via|after)\s+(?:URL attribute comparison|Product Title fallback comparison)\s*:\s*/i,
    "",
  );
  text = text.replace(/\.\s*Evidence checked:.*$/i, "");
  text = text.replace(/\.\s*Matched attributes:.*$/i, "");
  text = text.replace(/\.\s*Allowed tolerances.*$/i, "");
  const firstPart = text.split(/;\s+/)[0]?.trim() || text;
  const clean = firstPart.replace(/\.+$/, "").trim();
  if (!clean) {
    return verdict === "Wrong" ? "Product attributes do not match" : "Insufficient product details";
  }
  return clean.length > 110 ? `${clean.slice(0, 107)}…` : clean;
}

export function buildResultsWorkbookSheets(
  parsed: ParsedCompetitorSheet,
  processedRows: BulkProcessedRow[],
  projectName: string,
): {
  resultsHeaders: string[];
  resultsRows: string[][];
  summaryRows: Array<Array<string | number>>;
} {
  const summary = computeBulkMatchSummary(processedRows);

  const appendedHeaders = [
    "Account ID",
    "Seed Website",
    "Seed Product Title",
    "Seed Product URL",
    "Competitor Website",
    "Competitor Product Title",
    "Competitor Product URL",
    "CORRECT MATCH",
    "WRONG MATCH",
    "UNABLE TO VERIFY",
    "Comparison Method",
    "Short Reason",
    "Matching Reason",
    "Feedback",
  ];

  const resultsHeaders = [...parsed.originalHeaders, ...appendedHeaders];
  const resultsRows = processedRows.map((row) => {
    const orig = parsed.originalHeaders.map((_, idx) => row.pair.originalRowValues[idx] ?? "");
    const correctCell = row.verdict === "Correct" ? "CORRECT MATCH" : "";
    const wrongCell = row.verdict === "Wrong" ? "WRONG MATCH" : "";
    const unableCell = row.verdict === "Not Verified" ? "UNABLE TO VERIFY" : "";
    const shortReason =
      row.verdict === "Correct" ? "" : row.shortReason || buildShortReason(row.verdict, row.reason);
    const feedbackText =
      row.feedback?.trim() ||
      row.reason?.trim() ||
      `Marked ${row.statusLabel} via ${row.comparisonMethod} comparison.`;

    return [
      ...orig,
      row.pair.accountId,
      row.pair.seedWebsite,
      row.pair.seedTitle,
      row.pair.seedUrl,
      row.pair.competitorWebsite,
      row.pair.competitorTitle,
      row.pair.competitorUrl,
      correctCell,
      wrongCell,
      unableCell,
      row.comparisonMethod,
      shortReason,
      row.reason,
      feedbackText,
    ];
  });

  const summaryRows: Array<Array<string | number>> = [
    ["Metric", "Value"],
    ["Project Name", projectName],
    [
      "Seed Website Source",
      parsed.projectWebsite.displayName || parsed.projectWebsite.domain || "Not specified",
    ],
    ["Total Products Processed", summary.totalProcessed],
    ["Correct Matches", summary.correctCount],
    ["Wrong Matches", summary.wrongCount],
    ["Unable to Verify", summary.unverifiedCount],
    ["Correct Match %", `${summary.correctPct}%`],
    ["Wrong Match %", `${summary.wrongPct}%`],
    ["Unable to Verify %", `${summary.unverifiedPct}%`],
    ["Overall Matching Quality %", `${summary.qualityPct}%`],
  ];

  return { resultsHeaders, resultsRows, summaryRows };
}

export const MATCH_EXCEL_COLORS = {
  correctBg: "#DCFCE7",
  correctText: "#166534",
  correctBorder: "#86EFAC",
  wrongBg: "#FEE2E2",
  wrongText: "#991B1B",
  wrongBorder: "#FCA5A5",
  wrongSoftBg: "#FEF2F2",
  unableBg: "#FEF3C7",
  unableText: "#92400E",
  unableBorder: "#FCD34D",
  unableSoftBg: "#FFFBEB",
  headerBg: "#E2E8F0",
  headerText: "#0F172A",
  border: "#CBD5E1",
} as const;

export function buildStyledWorkbookData(
  parsed: ParsedCompetitorSheet,
  processedRows: BulkProcessedRow[],
  projectName: string,
): {
  resultsData: ExcelRow[];
  resultsColumns: Array<{ width: number }>;
  summaryData: ExcelRow[];
  summaryColumns: Array<{ width: number }>;
} {
  const { resultsHeaders, resultsRows, summaryRows } = buildResultsWorkbookSheets(
    parsed,
    processedRows,
    projectName,
  );

  const origLen = parsed.originalHeaders.length;
  const correctColIdx = origLen + 7;
  const wrongColIdx = origLen + 8;
  const unableColIdx = origLen + 9;
  const shortReasonColIdx = origLen + 11;

  const headerRow: ExcelRow = resultsHeaders.map((header, idx) => {
    if (idx === correctColIdx) {
      return {
        value: header,
        fontWeight: "bold",
        backgroundColor: MATCH_EXCEL_COLORS.correctBg,
        textColor: MATCH_EXCEL_COLORS.correctText,
        borderColor: MATCH_EXCEL_COLORS.correctBorder,
        borderStyle: "thin",
        align: "center",
        alignVertical: "center",
      };
    }
    if (idx === wrongColIdx) {
      return {
        value: header,
        fontWeight: "bold",
        backgroundColor: MATCH_EXCEL_COLORS.wrongBg,
        textColor: MATCH_EXCEL_COLORS.wrongText,
        borderColor: MATCH_EXCEL_COLORS.wrongBorder,
        borderStyle: "thin",
        align: "center",
        alignVertical: "center",
      };
    }
    if (idx === unableColIdx) {
      return {
        value: header,
        fontWeight: "bold",
        backgroundColor: MATCH_EXCEL_COLORS.unableBg,
        textColor: MATCH_EXCEL_COLORS.unableText,
        borderColor: MATCH_EXCEL_COLORS.unableBorder,
        borderStyle: "thin",
        align: "center",
        alignVertical: "center",
      };
    }
    return {
      value: header,
      fontWeight: "bold",
      backgroundColor: MATCH_EXCEL_COLORS.headerBg,
      textColor: MATCH_EXCEL_COLORS.headerText,
      borderColor: MATCH_EXCEL_COLORS.border,
      borderStyle: "thin",
      alignVertical: "center",
    };
  });

  const styledBodyRows: ExcelRow[] = resultsRows.map((cells, rowIndex) => {
    const verdict = processedRows[rowIndex]?.verdict ?? "Not Verified";
    return cells.map((val, colIdx) => {
      if (colIdx === correctColIdx && val) {
        return {
          value: val,
          fontWeight: "bold",
          backgroundColor: MATCH_EXCEL_COLORS.correctBg,
          textColor: MATCH_EXCEL_COLORS.correctText,
          borderColor: MATCH_EXCEL_COLORS.correctBorder,
          borderStyle: "thin",
          align: "center",
          alignVertical: "center",
        };
      }
      if (colIdx === wrongColIdx && val) {
        return {
          value: val,
          fontWeight: "bold",
          backgroundColor: MATCH_EXCEL_COLORS.wrongBg,
          textColor: MATCH_EXCEL_COLORS.wrongText,
          borderColor: MATCH_EXCEL_COLORS.wrongBorder,
          borderStyle: "thin",
          align: "center",
          alignVertical: "center",
        };
      }
      if (colIdx === unableColIdx && val) {
        return {
          value: val,
          fontWeight: "bold",
          backgroundColor: MATCH_EXCEL_COLORS.unableBg,
          textColor: MATCH_EXCEL_COLORS.unableText,
          borderColor: MATCH_EXCEL_COLORS.unableBorder,
          borderStyle: "thin",
          align: "center",
          alignVertical: "center",
        };
      }
      if (colIdx === shortReasonColIdx && val) {
        return {
          value: val,
          backgroundColor:
            verdict === "Wrong" ? MATCH_EXCEL_COLORS.wrongSoftBg : MATCH_EXCEL_COLORS.unableSoftBg,
          textColor:
            verdict === "Wrong" ? MATCH_EXCEL_COLORS.wrongText : MATCH_EXCEL_COLORS.unableText,
          borderColor: MATCH_EXCEL_COLORS.border,
          borderStyle: "thin",
          wrap: true,
          alignVertical: "top",
        };
      }
      return {
        value: val,
        borderColor: MATCH_EXCEL_COLORS.border,
        borderStyle: "thin",
        wrap: true,
        alignVertical: "top",
      };
    });
  });

  const resultsColumns = resultsHeaders.map((h, idx) => {
    if (idx === correctColIdx || idx === wrongColIdx || idx === unableColIdx) {
      return { width: 20 };
    }
    if (idx === shortReasonColIdx) return { width: 34 };
    if (h === "Matching Reason" || h === "Feedback") return { width: 42 };
    if (h.includes("Title")) return { width: 32 };
    if (h.includes("URL")) return { width: 30 };
    return { width: 18 };
  });

  const summaryData: ExcelRow[] = summaryRows.map(([metric, val], idx) => {
    if (idx === 0) {
      return [
        {
          value: String(metric),
          fontWeight: "bold",
          backgroundColor: MATCH_EXCEL_COLORS.headerBg,
          textColor: MATCH_EXCEL_COLORS.headerText,
          borderColor: MATCH_EXCEL_COLORS.border,
          borderStyle: "thin",
        },
        {
          value: String(val),
          fontWeight: "bold",
          backgroundColor: MATCH_EXCEL_COLORS.headerBg,
          textColor: MATCH_EXCEL_COLORS.headerText,
          borderColor: MATCH_EXCEL_COLORS.border,
          borderStyle: "thin",
        },
      ];
    }
    const label = String(metric);
    const isCorrect = label.startsWith("Correct Match");
    const isWrong = label.startsWith("Wrong Match");
    const isUnable = label.startsWith("Unable to Verify");
    const styleProps = isCorrect
      ? {
          backgroundColor: MATCH_EXCEL_COLORS.correctBg,
          textColor: MATCH_EXCEL_COLORS.correctText,
          fontWeight: "bold" as const,
        }
      : isWrong
        ? {
            backgroundColor: MATCH_EXCEL_COLORS.wrongBg,
            textColor: MATCH_EXCEL_COLORS.wrongText,
            fontWeight: "bold" as const,
          }
        : isUnable
          ? {
              backgroundColor: MATCH_EXCEL_COLORS.unableBg,
              textColor: MATCH_EXCEL_COLORS.unableText,
              fontWeight: "bold" as const,
            }
          : {};

    return [
      {
        value: label,
        ...styleProps,
        borderColor: MATCH_EXCEL_COLORS.border,
        borderStyle: "thin",
      },
      {
        value: typeof val === "number" ? val : String(val),
        ...styleProps,
        borderColor: MATCH_EXCEL_COLORS.border,
        borderStyle: "thin",
      },
    ];
  });

  return {
    resultsData: [headerRow, ...styledBodyRows],
    resultsColumns,
    summaryData,
    summaryColumns: [{ width: 28 }, { width: 24 }],
  };
}

export async function createStyledResultsWorkbookBlob(
  parsed: ParsedCompetitorSheet,
  processedRows: BulkProcessedRow[],
  projectName: string,
): Promise<Blob> {
  const { resultsData, resultsColumns, summaryData, summaryColumns } = buildStyledWorkbookData(
    parsed,
    processedRows,
    projectName,
  );
  return writeXlsxFile([
    {
      sheet: "Results",
      data: resultsData,
      columns: resultsColumns,
    },
    {
      sheet: "Summary",
      data: summaryData,
      columns: summaryColumns,
    },
  ]).toBlob();
}
