import type { FetchedPage } from "./fetch-page";
import { decodeEntities, extractPageMeta, htmlToText, type PageMeta } from "./page-parse";
import type { ProductAttributes } from "./types";

const GENERIC_WORDS = new Set([
  "number",
  "model",
  "item",
  "part",
  "manufacturer",
  "mfr",
  "code",
  "sku",
  "id",
  "product",
  "brand",
  "type",
  "category",
  "description",
  "specifications",
  "specification",
  "specs",
  "details",
  "none",
  "na",
  "n/a",
  "yes",
  "no",
  "true",
  "false",
  "unknown",
  "com",
  "org",
  "net",
]);

const MODEL_LABEL =
  /(?:Manufacturer\s*(?:#|Part(?:\s*Number)?)|Mfr\.?\s*#?|Model\s*(?:#|No\.?|Number)|MPN)\s*[:#]?\s*([A-Z0-9][A-Z0-9.-]{2,20})/gi;

const COLOR_WORDS = [
  "gray",
  "grey",
  "black",
  "blue",
  "red",
  "green",
  "white",
  "yellow",
  "brown",
  "orange",
  "beige",
  "clear",
  "silver",
  "gold",
  "navy",
  "pink",
  "purple",
  "titanium",
];

const MATERIAL_WORDS = [
  "stainless steel",
  "polyethylene",
  "polypropylene",
  "aluminum",
  "plastic",
  "resin",
  "rubber",
  "steel",
  "wood",
  "metal",
  "polymer",
  "silicone",
  "leather",
  "fabric",
];

const NON_BRAND_LEADING_WORDS = new Set([
  "the",
  "a",
  "an",
  "new",
  "original",
  "genuine",
  "authentic",
  "official",
  "pack",
  "set",
  "bundle",
  "lot",
  "multi",
  "mini",
  "pro",
  "ultra",
  "max",
  "plus",
  "super",
  "heavy",
  "duty",
  "high",
  "low",
  "small",
  "medium",
  "large",
  "xl",
  "xxl",
  "2xl",
  "men",
  "mens",
  "women",
  "womens",
  "kids",
  "unisex",
  "boys",
  "girls",
  "wireless",
  "wired",
  "portable",
  "digital",
  "smart",
  "electric",
  "manual",
  "universal",
  "generic",
  "amazon",
  "walmart",
  "target",
  "staples",
  "best",
  "buy",
]);

const RETAILER_SUFFIX_RE =
  /\s*(?:\||—|–|-|:)\s*(?:Amazon\.com|Amazon(?:\.[a-z.]+)?|Walmart\.com|Walmart|Target|Best\s*Buy|Staples(?:\.com)?|The\s*Home\s*Depot|Home\s*Depot|Lowe'?s|Office\s*Depot|Costco|eBay|Quill|Wayfair|B&H(?:\s*Photo)?)\s*$/i;

const RETAILER_PREFIX_RE =
  /^(?:Amazon\.com|Walmart\.com|Target|Best\s*Buy|Staples\.com)\s*[:|-]\s*/i;

const BOT_BLOCK_TITLE_RE =
  /^(?:robot check|access denied|just a moment\.{0,3}|attention required|verify (?:you are|your) (?:a )?human|pardon our interruption|403 forbidden|404 not found|page not found|error|service unavailable|sorry!? something went wrong)/i;

const KEY_SPECS_LENGTH = 500;

function isValidModelNumber(s: string): boolean {
  if (s.length < 3 || s.length > 25) return false;
  if (GENERIC_WORDS.has(s.toLowerCase())) return false;
  return /\d/.test(s) && /^[A-Z0-9][A-Z0-9.-]+$/i.test(s);
}

function findModelFromTitleTokens(name: string): string | undefined {
  const paren = /\(([A-Z0-9][A-Z0-9-]{3,20})\)/i.exec(name)?.[1];
  if (paren && isValidModelNumber(paren)) return paren;

  const candidates: string[] = [];
  const tokens = name.split(/[\s,/]+/);
  for (const raw of tokens) {
    const clean = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    if (!clean || clean.length < 4 || clean.length > 20) continue;
    // Skip pure capacity/measurement tokens like 64oz, 12gal, 256GB, 2nd
    if (
      /^\d+(?:oz|ml|gal|qt|lb|lbs|gb|tb|mb|kg|g|mm|cm|in|ft|pack|pk|ct|pc|pcs|st|nd|rd|th)$/i.test(
        clean,
      )
    ) {
      continue;
    }
    if (/^(?:20\d\d|19\d\d)$/.test(clean)) continue;
    // Must contain both letters and digits to be treated as an inline model number in a title.
    if (/[A-Za-z]/.test(clean) && /\d/.test(clean) && /^[A-Z0-9][A-Z0-9.-]+$/i.test(clean)) {
      candidates.push(clean);
    }
  }
  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => b.length - a.length);
  return candidates[0];
}

function findModel(text: string, meta: PageMeta, name: string): string | undefined {
  for (const m of text.matchAll(MODEL_LABEL)) {
    if (m[1] && isValidModelNumber(m[1])) return m[1];
  }
  const mpn = meta.values["product:mpn"];
  if (mpn && isValidModelNumber(mpn) && mpn !== meta.values["product:gtin"]) return mpn;
  return findModelFromTitleTokens(name);
}

function findRetailerSku(text: string, url: string, meta: PageMeta): string | undefined {
  const itemId = /Item\s*(?:#|No\.?|Number)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,20})/i.exec(text)?.[1];
  return (
    meta.values["product:sku"] ||
    /\/dp\/([A-Z0-9]{10})(?:[/?#]|$)/i.exec(url)?.[1] ||
    /\/ip\/(?:[^/]+\/)?(\d{6,15})(?:[/?#]|$)/i.exec(url)?.[1] ||
    /product_(\d+)/i.exec(url)?.[1] ||
    /\/Product\/Detail\/([A-Z]-\d+)/i.exec(url)?.[1] ||
    (itemId && /\d/.test(itemId) ? itemId : undefined)
  );
}

function findUpc(text: string, meta: PageMeta): string | undefined {
  return meta.values["product:gtin"] || /(?:UPC|GTIN|EAN)\s*[:#]?\s*(\d{8,14})/i.exec(text)?.[1];
}

function findSpecSection(text: string): string {
  const lower = text.toLowerCase();
  const specIdx = lower.indexOf("specification");
  const idx = specIdx >= 0 ? specIdx : lower.indexOf("product detail");
  return idx >= 0 ? text.substring(idx, idx + KEY_SPECS_LENGTH).trim() : "";
}

function findColor(name: string, keySpecs: string, meta?: PageMeta): string | undefined {
  if (meta?.values["product:color"]) return meta.values["product:color"];
  const labeled = /Colou?r\s*[:#]?\s*([A-Za-z]+)/i.exec(keySpecs)?.[1];
  if (labeled) return labeled;
  const fromName = COLOR_WORDS.find((c) => new RegExp(`\\b${c}\\b`, "i").test(name));
  return fromName ? fromName.charAt(0).toUpperCase() + fromName.slice(1) : undefined;
}

function findMaterial(name: string, keySpecs: string, meta?: PageMeta): string | undefined {
  if (meta?.values["product:material"]) return meta.values["product:material"];
  const labeled = /Material\s*[:#]?\s*([A-Za-z]+(?:\s[A-Za-z]+){0,2})/i.exec(keySpecs)?.[1];
  if (labeled) return labeled;
  const fromName = MATERIAL_WORDS.find((m) => new RegExp(`\\b${m}\\b`, "i").test(name));
  return fromName ? fromName.charAt(0).toUpperCase() + fromName.slice(1) : undefined;
}

function findCapacity(name: string, keySpecs: string): string | undefined {
  const unit = "(gallons?|gal|oz|ounces?|liters?|l|ml|quarts?|qt|pounds?|lbs?|gb|tb)";
  const fromName = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}\\b`, "i").exec(name);
  if (fromName) return `${fromName[1]} ${fromName[2]}`;
  const labeled = new RegExp(
    `(?:Capacity|Volume|Storage)\\s*[:#]?\\s*(\\d+(?:\\.\\d+)?)\\s*${unit}`,
    "i",
  ).exec(keySpecs);
  return labeled ? `${labeled[1]} ${labeled[2]}` : undefined;
}

function findWheels(name: string, keySpecs: string): string | undefined {
  const sources = `${name} ${keySpecs}`;
  if (/\bnon-?wheeled\b|\bno wheels\b/i.test(sources)) return "Non-wheeled";
  if (/\bwheeled\b|\bwheels?\b/i.test(sources)) return "Wheeled";
  return undefined;
}

function findPack(name: string, keySpecs: string): string | undefined {
  const source = `${name} ${keySpecs}`.toLowerCase();
  const m =
    /(\d+)\s*-?\s*pack\b/.exec(source) ??
    /pack\s*of\s*(\d+)/.exec(source) ??
    /(\d+)\s*(?:ct|count)\b/.exec(source);
  return m ? m[0] : undefined;
}

function findSize(name: string, keySpecs: string): string | undefined {
  return (
    /(?:Size(?:\s*\([^)]*\))?|Net Wt)\s*[:#]?\s*([0-9.]+\s*(?:oz|fl oz|ml|L|g|kg|lb|lbs|ct|count|sheets|rolls|pack|in|inch|inches|mm|cm))/i.exec(
      keySpecs,
    )?.[1] || /\b(\d+(?:\.\d+)?\s*(?:"|in\b|inch\b|inches\b|ft\b|mm\b|cm\b))/i.exec(name)?.[1]
  );
}

function findGender(name: string, type: string | undefined): string | undefined {
  const source = `${name} ${type ?? ""}`.toLowerCase();
  if (/\bwomen'?s?\b/.test(source)) return "Women's";
  if (/\bmen'?s?\b/.test(source)) return "Men's";
  if (/\bboys?\b/.test(source)) return "Boys'";
  if (/\bgirls?\b/.test(source)) return "Girls'";
  if (/\bunisex\b/.test(source)) return "Unisex";
  if (/\b(?:kids?|children)\b/.test(source)) return "Kids";
  return undefined;
}

function findImages(meta: PageMeta, finalUrl: string): string[] {
  const candidates = [meta.values["og:image"], meta.values["twitter:image"], ...meta.images];
  const resolved = candidates.flatMap((c) => {
    if (!c) return [];
    try {
      return [new URL(c, finalUrl).href];
    } catch {
      return [];
    }
  });
  return [...new Set(resolved)].slice(0, 3);
}

export function cleanProductTitle(raw: string | undefined): string {
  if (!raw) return "";
  let cleaned = decodeEntities(raw).replace(/\s+/g, " ").trim();
  cleaned = cleaned.replace(RETAILER_PREFIX_RE, "");
  cleaned = cleaned.replace(RETAILER_SUFFIX_RE, "");
  // Also strip "| Retailer" if trailing segment is short domain/brand
  const parts = cleaned.split(/\s*\|\s*/);
  if (parts.length >= 2) {
    cleaned = parts[0]!.trim();
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

export function isBotBlockedPage(html: string, rawTitle: string): boolean {
  const title = rawTitle.trim();
  if (BOT_BLOCK_TITLE_RE.test(title)) return true;
  if (
    /captcha|cf-browser-verification|g-recaptcha|robot check|enter the characters you see below/i.test(
      html,
    )
  ) {
    const hasSchemaProduct = /"@type"\s*:\s*"Product"/i.test(html);
    if (!hasSchemaProduct) return true;
  }
  return false;
}

export function findBrandFromTitle(title: string): string | undefined {
  const clean = cleanProductTitle(title);
  if (!clean) return undefined;
  const tokens = clean.split(/\s+/);
  for (const raw of tokens.slice(0, 3)) {
    const word = raw.replace(/^[^A-Za-z0-9&'-]+|[^A-Za-z0-9&'-]+$/g, "");
    if (!word || word.length < 2) continue;
    if (/^\d+$/.test(word)) continue;
    if (NON_BRAND_LEADING_WORDS.has(word.toLowerCase())) continue;
    return word;
  }
  return undefined;
}

export function extractTitleFromUrlSlug(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname
      .split("/")
      .map((s) => decodeURIComponent(s).trim())
      .filter(Boolean);

    const stopSegments = new Set([
      "dp",
      "gp",
      "product",
      "products",
      "ip",
      "site",
      "p",
      "pd",
      "item",
      "items",
      "detail",
      "details",
      "shop",
      "store",
      "en",
      "us",
      "catalog",
      "buy",
    ]);

    let bestSlug: string | undefined;
    let bestScore = 0;

    for (const seg of segments) {
      const cleanSeg = seg.replace(/\.(html?|p|aspx?)$/i, "");
      if (stopSegments.has(cleanSeg.toLowerCase())) continue;
      if (/^[B0-9][A-Z0-9]{7,}$/i.test(cleanSeg)) continue; // ASIN / numeric ID
      const words = cleanSeg
        .split(/[-_+]+/)
        .map((w) => w.trim())
        .filter((w) => w.length > 0);
      const alphaWords = words.filter((w) => /[a-z]/i.test(w));
      if (alphaWords.length >= 3 && words.length > bestScore) {
        bestScore = words.length;
        bestSlug = words.join(" ");
      }
    }

    return bestSlug;
  } catch {
    return undefined;
  }
}

export function extractAttributesFromTitle(
  rawTitle: string,
  url = "",
  source: ProductAttributes["source"] = "title",
): ProductAttributes {
  const name = cleanProductTitle(rawTitle);
  if (!name) {
    return {
      url,
      retrievable: false,
      source,
      fetchError: "No product title available",
    };
  }

  return {
    url,
    retrievable: true,
    source,
    name,
    brand: findBrandFromTitle(name),
    model: findModelFromTitleTokens(name),
    upc: /(?:UPC|GTIN|EAN)\s*[:#]?\s*(\d{8,14})/i.exec(name)?.[1],
    retailerSku: url ? findRetailerSku(name, url, { values: {}, images: [] }) : undefined,
    capacity: findCapacity(name, name),
    color: findColor(name, name),
    material: findMaterial(name, name),
    wheels: findWheels(name, name),
    pack: findPack(name, name),
    size: findSize(name, name),
    gender: findGender(name, undefined),
  };
}

export function extractProductAttributes(url: string, page: FetchedPage | null): ProductAttributes {
  if (!page) {
    return { url, retrievable: false, fetchError: "Could not retrieve the product page" };
  }
  const { html, finalUrl } = page;
  const meta = extractPageMeta(html);
  const rawHeading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  const h1Text = rawHeading ? htmlToText(rawHeading) : "";
  const rawTitle =
    meta.values["product:name"] || meta.values["og:title"] || h1Text || meta.values["title"] || "";

  if (isBotBlockedPage(html, rawTitle)) {
    return {
      url: finalUrl,
      retrievable: false,
      fetchError: "The site returned a verification or bot-protection page",
    };
  }

  const text = htmlToText(html);
  const name = cleanProductTitle(rawTitle);
  const keySpecs = findSpecSection(text);
  const type = meta.values["product:category"] || meta.values["breadcrumb:category"];
  const meaningfulTitleWords = name
    .split(/\s+/)
    .filter((w) => w.length > 1 && /[a-z0-9]/i.test(w)).length;

  const hasProductData = Boolean(
    meta.values["product:name"] ||
    meta.values["product:brand"] ||
    meta.values["product:mpn"] ||
    meta.values["product:sku"] ||
    meta.values["product:gtin"] ||
    meta.values["og:type"]?.toLowerCase() === "product" ||
    keySpecs ||
    meaningfulTitleWords >= 3,
  );
  if (!hasProductData) {
    return {
      url: finalUrl,
      retrievable: false,
      fetchError: "The page opened but contained no product details",
    };
  }

  return {
    url: finalUrl,
    retrievable: true,
    source: "url",
    name: name || undefined,
    brand: meta.values["product:brand"] || meta.values["brand"] || findBrandFromTitle(name),
    model: findModel(text, meta, name),
    upc: findUpc(text, meta),
    retailerSku: findRetailerSku(text, finalUrl, meta),
    type,
    capacity: findCapacity(name, keySpecs),
    color: findColor(name, keySpecs, meta),
    material: findMaterial(name, keySpecs, meta),
    wheels: findWheels(name, keySpecs),
    pack: findPack(name, keySpecs),
    size: findSize(name, keySpecs),
    gender: findGender(name, type),
    key_specs: keySpecs || undefined,
    images: findImages(meta, finalUrl),
  };
}
