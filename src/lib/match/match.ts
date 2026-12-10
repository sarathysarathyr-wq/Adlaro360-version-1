import { compareProducts, isInsufficientTitle } from "./compare";
import {
  extractAttributesFromTitle,
  extractProductAttributes,
  extractTitleFromUrlSlug,
} from "./extract-attributes";
import { fetchProductPage, type FetchedPage } from "./fetch-page";
import type { MatchOptions, MatchResult, ProductAttributes } from "./types";

async function safeFetchPage(url: string): Promise<FetchedPage | null> {
  if (!url.trim()) return null;
  try {
    return await fetchProductPage(url);
  } catch {
    return null;
  }
}

function buildFallbackAttributes(
  url: string,
  urlAttr: ProductAttributes,
  explicitTitle?: string,
): ProductAttributes {
  const trimmedTitle = explicitTitle?.trim() ?? "";

  if (trimmedTitle) {
    const titleParsed = extractAttributesFromTitle(trimmedTitle, url, "title");
    if (!urlAttr.retrievable) return titleParsed;
    return {
      ...titleParsed,
      source: "url",
      url: urlAttr.url || url,
      retrievable: true,
      name: urlAttr.name && !isInsufficientTitle(urlAttr.name) ? urlAttr.name : titleParsed.name,
      brand: urlAttr.brand ?? titleParsed.brand,
      model: urlAttr.model ?? titleParsed.model,
      upc: urlAttr.upc ?? titleParsed.upc,
      retailerSku: urlAttr.retailerSku ?? titleParsed.retailerSku,
      type: urlAttr.type ?? titleParsed.type,
      capacity: urlAttr.capacity ?? titleParsed.capacity,
      color: urlAttr.color ?? titleParsed.color,
      material: urlAttr.material ?? titleParsed.material,
      wheels: urlAttr.wheels ?? titleParsed.wheels,
      pack: urlAttr.pack ?? titleParsed.pack,
      size: urlAttr.size ?? titleParsed.size,
      gender: urlAttr.gender ?? titleParsed.gender,
      key_specs: urlAttr.key_specs,
      images: urlAttr.images,
    };
  }

  if (urlAttr.retrievable && !isInsufficientTitle(urlAttr.name)) {
    return urlAttr;
  }

  const slugTitle = extractTitleFromUrlSlug(url);
  if (slugTitle) {
    return extractAttributesFromTitle(slugTitle, url, "slug");
  }

  return urlAttr;
}

export async function matchProducts(
  instructions: string,
  url1: string,
  url2: string,
  options?: MatchOptions,
): Promise<MatchResult> {
  const cleanUrl1 = url1.trim();
  const cleanUrl2 = url2.trim();

  // Retrieve both product URLs independently so a failure on one never aborts the other.
  const [res1, res2] = await Promise.allSettled([
    safeFetchPage(cleanUrl1),
    safeFetchPage(cleanUrl2),
  ]);
  const page1 = res1.status === "fulfilled" ? res1.value : null;
  const page2 = res2.status === "fulfilled" ? res2.value : null;

  const attr1 = cleanUrl1
    ? extractProductAttributes(cleanUrl1, page1)
    : { url: "", retrievable: false, fetchError: "URL 1 was not provided" };
  const attr2 = cleanUrl2
    ? extractProductAttributes(cleanUrl2, page2)
    : { url: "", retrievable: false, fetchError: "URL 2 was not provided" };

  // 1. URL-FIRST COMPARISON
  if (attr1.retrievable && attr2.retrievable) {
    const urlComparison = compareProducts(attr1, attr2, instructions, "URL");
    if (urlComparison.verdict === "Correct" || urlComparison.verdict === "Wrong") {
      return {
        ...urlComparison,
        attributes: { url1: attr1, url2: attr2 },
      };
    }
  }

  // 2. TITLE-BASED FALLBACK
  const fb1 = buildFallbackAttributes(cleanUrl1, attr1, options?.title1);
  const fb2 = buildFallbackAttributes(cleanUrl2, attr2, options?.title2);

  const hasSufficientSide1 = !isInsufficientTitle(fb1.name) || Boolean(fb1.model || fb1.upc);
  const hasSufficientSide2 = !isInsufficientTitle(fb2.name) || Boolean(fb2.model || fb2.upc);

  if (hasSufficientSide1 && hasSufficientSide2) {
    const titleComparison = compareProducts(fb1, fb2, instructions, "Title");
    const urlFailureNotes: string[] = [];
    if (!attr1.retrievable) {
      urlFailureNotes.push(
        `Listing 1 URL could not be retrieved (${attr1.fetchError ?? "blocked/unavailable"})`,
      );
    }
    if (!attr2.retrievable) {
      urlFailureNotes.push(
        `Listing 2 URL could not be retrieved (${attr2.fetchError ?? "blocked/unavailable"})`,
      );
    }
    const urlPrefix =
      urlFailureNotes.length > 0
        ? `${urlFailureNotes.join("; ")} — automatically evaluated via Product Title fallback. `
        : "";

    return {
      ...titleComparison,
      reason: `${urlPrefix}${titleComparison.reason}`,
      attributes: { url1: fb1, url2: fb2 },
    };
  }

  // 3. UNVERIFIED (only when neither URL nor Title provides sufficient reliable information)
  const missingReasons: string[] = [];
  if (!attr1.retrievable && !hasSufficientSide1) {
    missingReasons.push(
      cleanUrl1
        ? `Listing 1 URL (${cleanUrl1}) could not be retrieved (${attr1.fetchError ?? "unavailable"}) and no sufficient product title was available`
        : "Listing 1 has neither a usable URL nor a descriptive product title",
    );
  }
  if (!attr2.retrievable && !hasSufficientSide2) {
    missingReasons.push(
      cleanUrl2
        ? `Listing 2 URL (${cleanUrl2}) could not be retrieved (${attr2.fetchError ?? "unavailable"}) and no sufficient product title was available`
        : "Listing 2 has neither a usable URL nor a descriptive product title",
    );
  }
  if (missingReasons.length === 0) {
    missingReasons.push(
      "URLs returned insufficient product attributes and available titles did not contain enough identifying details",
    );
  }

  const reason = `${missingReasons.join("; ")}.`;
  return {
    verdict: "Not Verified",
    statusLabel: "UNABLE TO VERIFY",
    comparisonMethod: "Title",
    reason,
    feedback:
      "Marked UNABLE TO VERIFY because neither URL retrieval nor Product Title comparison provided sufficient reliable product details to confirm a match or mismatch.",
    attributes: { url1: fb1, url2: fb2 },
  };
}
