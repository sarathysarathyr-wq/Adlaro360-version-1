export type RuleMode = "exact" | "similar" | "ignore";

export type RuleField = "type" | "model" | "upc" | "brand" | "color" | "capacity" | "material" | "pack" | "size" | "wheels";

const FIELD_PATTERNS: Array<[RuleField, RegExp]> = [
  ["type", /\b(product type|type)\b/i],
  ["model", /\b(model|mpn|part number)\b/i],
  ["upc", /\b(upc|gtin|ean|barcode)\b/i],
  ["color", /\bcolou?r\b/i],
  ["brand", /\bbrand\b(?!\s+colou?r)/i],
  ["capacity", /\b(ml|oz|ounces?|grams?|gal|gallons?|lit(?:er|re)s?|capacity|volume|weight)\b/i],
  ["material", /\bmaterial\b/i],
  ["pack", /\b(packs?|quantity|qty)\b/i],
  ["size", /\b(size|dimensions?|inch|inches)\b/i],
  ["wheels", /\b(wheels?|legs?)\b/i],
];

const IGNORE_RE = /\bigno\w*/i;
const EXACT_RE = /\b(exact\w*|must|same|need to match)\b/i;
const SIMILAR_RE = /\b(similar\w*|relax\w*|diff\w*|tolerance)\b|\+\s*\/\s*[-_]|±|\d\s*%/i;

const DEFAULT_MODES: Record<RuleField, RuleMode> = {
  type: "exact",
  model: "exact",
  upc: "exact",
  brand: "exact",
  color: "exact",
  capacity: "exact",
  material: "exact",
  pack: "similar",
  size: "similar",
  wheels: "similar",
};

const PRECEDENCE: Record<RuleMode, number> = { similar: 1, exact: 2, ignore: 3 };

function clauseMode(clause: string): RuleMode | null {
  if (IGNORE_RE.test(clause)) return "ignore";
  if (EXACT_RE.test(clause)) return "exact";
  if (SIMILAR_RE.test(clause)) return "similar";
  return null;
}

/* Resolves how each product field must be treated, from the project's instructions.
 * A field is ignored only when an instruction marks it Ignore; defaults apply otherwise. */
export function resolveFieldModes(instructions: string): Record<RuleField, RuleMode> {
  const explicit: Partial<Record<RuleField, RuleMode>> = {};
  const clauses = instructions.split(/\n|;|\.(?=\s|$)/);
  for (const clause of clauses) {
    const mode = clauseMode(clause);
    if (!mode) continue;
    for (const [field, pattern] of FIELD_PATTERNS) {
      if (!pattern.test(clause)) continue;
      const current = explicit[field];
      if (!current || PRECEDENCE[mode] > PRECEDENCE[current]) explicit[field] = mode;
    }
  }
  return Object.fromEntries(
    (Object.keys(DEFAULT_MODES) as RuleField[]).map((f) => [f, explicit[f] ?? DEFAULT_MODES[f]])
  ) as Record<RuleField, RuleMode>;
}
