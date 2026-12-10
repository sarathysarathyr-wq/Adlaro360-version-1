import type { ComparisonMethod, MatchStatusLabel, ProductAttributes, Verdict } from "./types";
import { resolveFieldModes, type RuleField, type RuleMode } from "./instruction-rules";

export interface Comparison {
  verdict: Verdict;
  statusLabel: MatchStatusLabel;
  comparisonMethod: ComparisonMethod;
  reason: string;
  feedback: string;
}

type CheckResult = "agreed" | "conflict" | "skipped";

interface Ctx {
  modes: Record<RuleField, RuleMode>;
  agreed: string[];
  blockers: string[];
  notes: string[];
  identifierMatch: boolean;
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const containsEither = (x: string, y: string) => x === y || x.includes(y) || y.includes(x);
const canonicalColor = (s: string) => s.toLowerCase().replace("grey", "gray").trim();

const GENERIC_TYPE_WORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "office",
  "supplies",
  "products",
  "product",
  "accessories",
  "home",
]);

const TITLE_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "for",
  "with",
  "and",
  "or",
  "of",
  "in",
  "by",
  "on",
  "to",
  "at",
  "from",
  "new",
  "item",
  "product",
  "pack",
  "set",
  "edition",
  "series",
  "original",
  "genuine",
  "official",
]);

const PLACEHOLDER_TOKENS = new Set([
  "unknown",
  "na",
  "n/a",
  "none",
  "tbd",
  "test",
  "sample",
  "untitled",
  "null",
  "undefined",
  "placeholder",
  "product",
  "item",
  "missing",
  "error",
  "blocked",
]);

const UNIT_MEASUREMENT_TOKEN =
  /^\d+(?:\.\d+)?(?:oz|ml|gal|gallon|gallons|qt|quart|quarts|lb|lbs|gb|tb|mb|kg|g|mm|cm|in|inch|inches|ft|pack|pk|ct|count|pc|pcs|w|v|mah|hz|k|p|st|nd|rd|th)$/i;

const sharesTypeWord = (x: string, y: string) => {
  const left = new Set(
    words(x)
      .split(" ")
      .filter((w) => w.length > 2 && !GENERIC_TYPE_WORDS.has(w)),
  );
  return words(y)
    .split(" ")
    .some((w) => left.has(w));
};

const CAPACITY_FACTORS: Array<[RegExp, number, string]> = [
  [/^gal(lons?)?$/, 3785.41, "vol"],
  [/^ml$/, 1, "vol"],
  [/^(l|liters?)$/, 1000, "vol"],
  [/^(oz|ounces?)$/, 29.5735, "vol"],
  [/^(qt|quarts?)$/, 946.353, "vol"],
  [/^(lbs?|pounds?)$/, 453.592, "wt"],
  [/^tb$/, 1024, "storage"],
  [/^gb$/, 1, "storage"],
  [/^mb$/, 1 / 1024, "storage"],
];

function normalizeCapacity(s: string): string {
  const m =
    /(\d+(?:\.\d+)?)\s*(gallons?|gal|oz|ounces?|liters?|l|ml|quarts?|qt|pounds?|lbs?|gb|tb|mb)\b/i.exec(
      s,
    );
  if (!m) return compact(s);
  const value = parseFloat(m[1] ?? "");
  const unit = (m[2] ?? "").toLowerCase();
  const entry = CAPACITY_FACTORS.find(([re]) => re.test(unit));
  if (!entry) return `${value} ${unit}`;
  const [, factor, kind] = entry;
  if (kind === "storage") {
    return `${Math.round(value * factor * 100) / 100} gb`;
  }
  if (kind === "wt") {
    return `${Math.round(value * factor)} g`;
  }
  return `${Math.round((value * factor) / 10) * 10} ml`;
}

function normalizePack(s: string): string {
  const m = /(\d+)/.exec(s);
  return m ? `${m[1]} pack` : words(s);
}

function normalizeSize(s: string): string {
  return words(s)
    .replace(/\b(inches|inch|in)\b/g, "in")
    .replace(/\b(feet|foot|ft)\b/g, "ft");
}

function meaningfulTokens(name?: string): Set<string> {
  if (!name) return new Set();
  const out = new Set<string>();
  for (const raw of words(name).split(" ")) {
    if (!raw || raw.length < 2) continue;
    if (TITLE_STOPWORDS.has(raw)) continue;
    out.add(raw);
  }
  return out;
}

export function isInsufficientTitle(name?: string): boolean {
  if (!name) return true;
  const rawWords = words(name).split(" ").filter(Boolean);
  if (rawWords.length === 0) return true;
  if (rawWords.every((w) => PLACEHOLDER_TOKENS.has(w) || TITLE_STOPWORDS.has(w))) return true;
  const meaningful = meaningfulTokens(name);
  return meaningful.size < 2;
}

function computeTokenSimilarity(
  t1: Set<string>,
  t2: Set<string>,
): {
  shared: number;
  jaccard: number;
  overlap: number;
} {
  if (t1.size === 0 || t2.size === 0) {
    return { shared: 0, jaccard: 0, overlap: 0 };
  }
  let shared = 0;
  for (const w of t1) {
    if (t2.has(w)) shared++;
  }
  const union = t1.size + t2.size - shared;
  const minSize = Math.min(t1.size, t2.size);
  return {
    shared,
    jaccard: union === 0 ? 0 : shared / union,
    overlap: minSize === 0 ? 0 : shared / minSize,
  };
}

function extractGenerationToken(name?: string): string | undefined {
  if (!name) return undefined;
  const m =
    /\b(\d+)(?:st|nd|rd|th)\s+gen(?:eration)?\b/i.exec(name) ??
    /\bgen(?:eration)?\s*(\d+)\b/i.exec(name);
  return m?.[1];
}

function extractVersionedNumbers(name?: string): Map<string, string> {
  const result = new Map<string, string>();
  if (!name) return result;
  const tokens = name.split(/[\s,/()-]+/).filter(Boolean);
  for (let i = 1; i < tokens.length; i++) {
    const prev = words(tokens[i - 1] ?? "");
    const currRaw = tokens[i] ?? "";
    const curr = currRaw.toLowerCase();
    if (!prev || prev.length < 2 || TITLE_STOPWORDS.has(prev)) continue;
    if (UNIT_MEASUREMENT_TOKEN.test(curr)) continue;
    // Match short model numbers or alphanumeric model codes directly following a product noun (e.g. "iPhone 15", "HP 67XL")
    if (/^\d{1,3}[a-z]{0,3}$/i.test(curr) && !/^(?:20\d\d|19\d\d)$/.test(curr)) {
      const next = (tokens[i + 1] ?? "").toLowerCase();
      if (
        /^(?:oz|ml|gal|gallons?|qt|lbs?|gb|tb|mb|kg|g|mm|cm|in|inch|inches|ft|pack|pk|ct|count|pc|pcs|w|v|hz)$/.test(
          next,
        )
      ) {
        continue;
      }
      result.set(prev, curr);
    }
  }
  return result;
}

function extractAlphaNumericCodes(name?: string): Set<string> {
  const out = new Set<string>();
  if (!name) return out;
  for (const raw of name.split(/[\s,/()]+/)) {
    const clean = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    if (clean.length < 3 || clean.length > 22) continue;
    if (UNIT_MEASUREMENT_TOKEN.test(clean)) continue;
    if (/^(?:20\d\d|19\d\d)$/.test(clean)) continue;
    if (/[A-Za-z]/.test(clean) && /\d/.test(clean)) {
      out.add(clean.toLowerCase());
    }
  }
  return out;
}

function recordConflict(ctx: Ctx, field: RuleField, detail: string) {
  const mode = ctx.modes[field];
  if (mode === "exact") ctx.blockers.push(detail);
  else if (mode === "similar") ctx.notes.push(detail);
}

function checkField(
  ctx: Ctx,
  field: RuleField,
  label: string,
  left: string | undefined,
  right: string | undefined,
  same: (x: string, y: string) => boolean,
  isIdentifier = false,
): CheckResult {
  if (!left || !right || ctx.modes[field] === "ignore") return "skipped";
  if (same(left, right)) {
    ctx.agreed.push(`${label} "${left}" matches "${right}"`);
    if (isIdentifier) ctx.identifierMatch = true;
    return "agreed";
  }
  recordConflict(ctx, field, `${label} differs (Listing 1: "${left}", Listing 2: "${right}")`);
  return "conflict";
}

function statusFromVerdict(verdict: Verdict): MatchStatusLabel {
  if (verdict === "Correct") return "CORRECT MATCH";
  if (verdict === "Wrong") return "WRONG MATCH";
  return "UNABLE TO VERIFY";
}

export function compareProducts(
  a1: ProductAttributes,
  a2: ProductAttributes,
  instructions: string,
  comparisonMethod: ComparisonMethod = "URL",
): Comparison {
  const ctx: Ctx = {
    modes: resolveFieldModes(instructions),
    agreed: [],
    blockers: [],
    notes: [],
    identifierMatch: false,
  };

  checkField(ctx, "type", "Product type", a1.type, a2.type, sharesTypeWord);
  checkField(
    ctx,
    "model",
    "Manufacturer model",
    a1.model,
    a2.model,
    (x, y) => {
      if (compact(x) === compact(y)) return true;
      const n1 = a1.name ? compact(a1.name) : "";
      const n2 = a2.name ? compact(a2.name) : "";
      const cx = compact(x);
      const cy = compact(y);
      return Boolean(
        n1 && n2 && cx.length >= 4 && cy.length >= 4 && n1.includes(cy) && n2.includes(cx),
      );
    },
    true,
  );
  checkField(ctx, "upc", "UPC", a1.upc, a2.upc, (x, y) => compact(x) === compact(y), true);
  const brand = checkField(ctx, "brand", "Brand", a1.brand, a2.brand, (x, y) =>
    containsEither(words(x), words(y)),
  );
  checkField(
    ctx,
    "capacity",
    "Capacity",
    a1.capacity,
    a2.capacity,
    (x, y) => normalizeCapacity(x) === normalizeCapacity(y),
  );
  checkField(
    ctx,
    "color",
    "Color",
    a1.color,
    a2.color,
    (x, y) => canonicalColor(x) === canonicalColor(y),
  );
  checkField(ctx, "material", "Material", a1.material, a2.material, (x, y) =>
    containsEither(words(x), words(y)),
  );
  checkField(ctx, "wheels", "Wheels", a1.wheels, a2.wheels, (x, y) => words(x) === words(y));
  checkField(
    ctx,
    "pack",
    "Pack",
    a1.pack,
    a2.pack,
    (x, y) => normalizePack(x) === normalizePack(y),
  );
  checkField(
    ctx,
    "size",
    "Size",
    a1.size,
    a2.size,
    (x, y) => normalizeSize(x) === normalizeSize(y),
  );

  // Check wheels mismatch from product titles only when wheels attribute didn't already confirm both
  const wheeledInName = (n?: string) => /\bwheeled\b/i.test(n ?? "");
  const nonWheeledInName = (n?: string) => /\bnon-?wheeled\b|\bno wheels\b/i.test(n ?? "");
  if (
    a1.name &&
    a2.name &&
    !a1.wheels &&
    !a2.wheels &&
    (wheeledInName(a1.name) !== wheeledInName(a2.name) ||
      nonWheeledInName(a1.name) !== nonWheeledInName(a2.name))
  ) {
    const side = wheeledInName(a1.name) ? "Listing 1" : "Listing 2";
    recordConflict(
      ctx,
      "wheels",
      `Wheels configuration differs (the product name of ${side} specifies "Wheeled" and the other does not)`,
    );
  }

  // Check generation / model version conflicts inside titles (e.g., 2nd Gen vs 3rd Gen, iPhone 15 vs 14, HP 67XL vs 67)
  if (a1.name && a2.name && ctx.modes.model !== "ignore") {
    const gen1 = extractGenerationToken(a1.name);
    const gen2 = extractGenerationToken(a2.name);
    if (gen1 && gen2 && gen1 !== gen2) {
      recordConflict(
        ctx,
        "model",
        `Generation differs (Listing 1: "Gen ${gen1}", Listing 2: "Gen ${gen2}")`,
      );
    }

    const v1 = extractVersionedNumbers(a1.name);
    const v2 = extractVersionedNumbers(a2.name);
    for (const [base, num1] of v1.entries()) {
      const num2 = v2.get(base);
      if (num2 && num1 !== num2) {
        recordConflict(
          ctx,
          "model",
          `Model variant differs after "${base}" (Listing 1: "${num1}", Listing 2: "${num2}")`,
        );
      }
    }

    if (!a1.model || !a2.model) {
      const codes1 = extractAlphaNumericCodes(a1.name);
      const codes2 = extractAlphaNumericCodes(a2.name);
      if (codes1.size > 0 && codes2.size > 0) {
        const sharedCode = [...codes1].find((c) => codes2.has(c));
        if (sharedCode) {
          ctx.identifierMatch = true;
          ctx.agreed.push(`Model token "${sharedCode.toUpperCase()}" matches`);
        } else {
          const leftCode = [...codes1][0]!;
          const rightCode = [...codes2][0]!;
          recordConflict(
            ctx,
            "model",
            `Model/variant code differs (Listing 1: "${leftCode.toUpperCase()}", Listing 2: "${rightCode.toUpperCase()}")`,
          );
        }
      }
    }
  }

  const t1 = meaningfulTokens(a1.name);
  const t2 = meaningfulTokens(a2.name);
  const sim = computeTokenSimilarity(t1, t2);
  const insufficient1 = isInsufficientTitle(a1.name);
  const insufficient2 = isInsufficientTitle(a2.name);

  const brandInTitle = (value: string | undefined, name: string | undefined) =>
    Boolean(value && name && words(name).split(" ").includes(words(value)));
  const brandAgrees =
    brand === "agreed" ||
    (!a1.brand && brandInTitle(a2.brand, a1.name)) ||
    (!a2.brand && brandInTitle(a1.brand, a2.name));

  // Count shared meaningful tokens excluding the brand word itself so two different Sony products aren't treated as identical
  const brandWordSet = new Set(
    [a1.brand, a2.brand].flatMap((b) => (b ? words(b).split(" ").filter(Boolean) : [])),
  );
  const nonBrand1 = new Set([...t1].filter((w) => !brandWordSet.has(w)));
  const nonBrand2 = new Set([...t2].filter((w) => !brandWordSet.has(w)));
  const nonBrandSim = computeTokenSimilarity(nonBrand1, nonBrand2);

  if (
    ctx.blockers.length === 0 &&
    !insufficient1 &&
    !insufficient2 &&
    ((brandAgrees &&
      ctx.modes.brand !== "ignore" &&
      (sim.jaccard >= 0.42 || (sim.overlap >= 0.65 && sim.shared >= 3))) ||
      (brand !== "conflict" &&
        sim.shared >= 3 &&
        (sim.jaccard >= 0.55 || (sim.jaccard >= 0.45 && sim.overlap >= 0.72))))
  ) {
    ctx.identifierMatch = true;
    if (ctx.agreed.length === 0) {
      ctx.agreed.push(
        `Product titles strongly match (${Math.round(sim.jaccard * 100)}% keyword overlap)`,
      );
    }
  }

  // Detect clearly different products even when both share the same brand or generic category word
  if (
    !ctx.identifierMatch &&
    ctx.blockers.length === 0 &&
    !insufficient1 &&
    !insufficient2 &&
    t1.size >= 2 &&
    t2.size >= 2 &&
    (sim.jaccard < 0.25 || (nonBrand1.size >= 2 && nonBrand2.size >= 2 && nonBrandSim.shared === 0))
  ) {
    recordConflict(
      ctx,
      "type",
      `Product titles describe different items ("${a1.name}" vs "${a2.name}")`,
    );
  }

  const evidence =
    ctx.agreed.length > 0 ? ctx.agreed.join("; ") : "no decisive matching attributes";
  const notes =
    ctx.notes.length > 0 ? ` Allowed tolerances/similar differences: ${ctx.notes.join("; ")}.` : "";
  const methodText =
    comparisonMethod === "URL" ? "URL attribute comparison" : "Product Title fallback comparison";

  if (ctx.blockers.length > 0) {
    const verdict: Verdict = "Wrong";
    return {
      verdict,
      statusLabel: statusFromVerdict(verdict),
      comparisonMethod,
      reason: `Mismatch via ${methodText}: ${ctx.blockers.join("; ")}.${ctx.agreed.length > 0 ? ` Matched attributes: ${evidence}.` : ""}${notes}`,
      feedback: `Marked WRONG MATCH via ${comparisonMethod} comparison because required attributes conflict: ${ctx.blockers[0]}.`,
    };
  }

  if (ctx.identifierMatch) {
    const verdict: Verdict = "Correct";
    return {
      verdict,
      statusLabel: statusFromVerdict(verdict),
      comparisonMethod,
      reason: `Matched via ${methodText}: ${evidence}.${notes}`,
      feedback:
        comparisonMethod === "URL"
          ? `Confirmed CORRECT MATCH from product URLs: ${ctx.agreed.slice(0, 3).join(", ")} satisfy the matching rules.`
          : `Confirmed CORRECT MATCH via Product Title fallback: ${ctx.agreed.slice(0, 3).join(", ")} with consistent product titles ("${a1.name}" ↔ "${a2.name}").`,
    };
  }

  const verdict: Verdict = "Not Verified";
  const missingDetail =
    insufficient1 || insufficient2
      ? "One or both products lack a descriptive product title and identifying attributes (brand, model, or UPC)."
      : "No shared model number, UPC, or conclusive title/attribute overlap was found.";

  return {
    verdict,
    statusLabel: statusFromVerdict(verdict),
    comparisonMethod,
    reason: `Unable to verify after ${methodText}: ${missingDetail} Evidence checked: ${evidence}.${notes}`,
    feedback: `Marked UNABLE TO VERIFY because neither URL retrieval nor Product Title comparison provided enough reliable information to confirm a match or mismatch.`,
  };
}
