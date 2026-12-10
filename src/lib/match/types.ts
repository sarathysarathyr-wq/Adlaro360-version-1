export interface ProductAttributes {
  url: string;
  retrievable: boolean;
  fetchError?: string | undefined;
  source?: "url" | "title" | "slug" | undefined;
  name?: string | undefined;
  brand?: string | undefined;
  model?: string | undefined;
  upc?: string | undefined;
  retailerSku?: string | undefined;
  type?: string | undefined;
  capacity?: string | undefined;
  color?: string | undefined;
  material?: string | undefined;
  wheels?: string | undefined;
  pack?: string | undefined;
  size?: string | undefined;
  gender?: string | undefined;
  key_specs?: string | undefined;
  images?: string[] | undefined;
}

export type Verdict = "Correct" | "Wrong" | "Not Verified";

export type MatchStatusLabel = "CORRECT MATCH" | "WRONG MATCH" | "UNABLE TO VERIFY";

export type ComparisonMethod = "URL" | "Title";

export interface MatchOptions {
  title1?: string | undefined;
  title2?: string | undefined;
}

export interface MatchResult {
  verdict: Verdict;
  statusLabel?: MatchStatusLabel | undefined;
  comparisonMethod?: ComparisonMethod | undefined;
  reason: string;
  feedback?: string | undefined;
  attributes: { url1: ProductAttributes; url2: ProductAttributes } | null;
}
