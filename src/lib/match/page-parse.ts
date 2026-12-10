export interface PageMeta {
  values: Record<string, string>;
  images: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&(reg|trade|copy);/g, "");
}

export function htmlToText(html: string): string {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(stripped).replace(/\s+/g, " ").trim();
}

function setIfEmpty(values: Record<string, string>, key: string, value: unknown) {
  if ((typeof value === "string" || typeof value === "number") && String(value).trim() && !values[key]) {
    values[key] = String(value).trim();
  }
}

function flattenJsonLd(node: unknown): Json[] {
  if (Array.isArray(node)) return node.flatMap(flattenJsonLd);
  if (node && typeof node === "object") {
    const obj = node as Json;
    return [obj, ...flattenJsonLd(obj["@graph"])];
  }
  return [];
}

function isProduct(item: Json): boolean {
  const type = item["@type"];
  return type === "Product" || (Array.isArray(type) && type.includes("Product"));
}

function imageUrls(image: unknown): string[] {
  if (typeof image === "string") return [image];
  if (Array.isArray(image)) return image.flatMap(imageUrls);
  if (image && typeof image === "object" && typeof (image as Json).url === "string") {
    return [(image as Json).url];
  }
  return [];
}

export function extractPageMeta(html: string): PageMeta {
  const values: Record<string, string> = {};
  const images: string[] = [];

  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /(?:property|name)=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /content=["']([^"']*)["']/i.exec(tag)?.[1];
    if (key && content) setIfEmpty(values, key, decodeEntities(content));
  }

  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
  setIfEmpty(values, "title", title ? decodeEntities(title) : undefined);

  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse((m[1] ?? "").trim());
    } catch {
      continue;
    }
    for (const item of flattenJsonLd(parsed)) {
      if (item["@type"] === "BreadcrumbList" && Array.isArray(item.itemListElement)) {
        const crumbs = item.itemListElement
          .map((c: Json) => c?.name ?? c?.item?.name)
          .filter((n: unknown): n is string => typeof n === "string" && n.trim() !== "");
        if (crumbs.length >= 2) setIfEmpty(values, "breadcrumb:category", crumbs[crumbs.length - 2]);
      }
      if (!isProduct(item)) continue;
      setIfEmpty(values, "product:name", item.name);
      setIfEmpty(values, "product:brand", typeof item.brand === "string" ? item.brand : item.brand?.name);
      setIfEmpty(values, "product:sku", item.sku);
      setIfEmpty(values, "product:mpn", item.mpn);
      setIfEmpty(values, "product:gtin", item.gtin13 ?? item.gtin12 ?? item.gtin);
      setIfEmpty(values, "product:color", item.color);
      setIfEmpty(values, "product:material", item.material);
      setIfEmpty(values, "product:category", item.category);
      images.push(...imageUrls(item.image));
    }
  }

  return { values, images };
}
