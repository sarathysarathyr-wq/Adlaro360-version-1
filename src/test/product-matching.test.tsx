import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/lib/match/fetch-page", () => ({
  fetchProductPage: vi.fn(),
}));

vi.mock("@/lib/match.functions", () => ({
  runProductMatch: vi.fn(),
  checkMatchEngine: vi.fn(),
}));

import { fetchProductPage } from "@/lib/match/fetch-page";
import { matchProducts } from "@/lib/match/match";
import { runProductMatch } from "@/lib/match.functions";
import {
  buildResultsWorkbookSheets,
  buildShortReason,
  buildStyledWorkbookData,
  computeBulkMatchSummary,
  createStyledResultsWorkbookBlob,
  identifyWebsite,
  MATCH_EXCEL_COLORS,
  parseCompetitorSheetGrid,
  parseCsvGrid,
} from "@/lib/match/website";
import { BulkMatch, SingleMatch } from "@/components/matchqa/Matching";
import type { Project } from "@/lib/types";

const mockedFetch = vi.mocked(fetchProductPage);
const mockedRunProductMatch = vi.mocked(runProductMatch);

function productHtml(opts: {
  title: string;
  brand?: string;
  model?: string;
  upc?: string;
  color?: string;
  capacity?: string;
}) {
  return `<!doctype html><html><head>
    <title>${opts.title}</title>
    <meta property="og:type" content="product" />
    ${opts.brand ? `<meta property="product:brand" content="${opts.brand}" />` : ""}
    ${opts.model ? `<meta property="product:mpn" content="${opts.model}" />` : ""}
    ${opts.upc ? `<meta property="product:gtin" content="${opts.upc}" />` : ""}
    ${opts.color ? `<meta property="product:color" content="${opts.color}" />` : ""}
  </head><body>
    <h1>${opts.title}</h1>
    <div id="specs">Specifications: ${opts.capacity ? `Capacity: ${opts.capacity}` : ""}</div>
  </body></html>`;
}

describe("Product matching classification & Title fallback", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("uses URL-first comparison and returns CORRECT MATCH when both pages retrieve matching attributes", async () => {
    mockedFetch
      .mockResolvedValueOnce({
        finalUrl: "https://www.amazon.com/dp/B09XS7JWHH",
        html: productHtml({
          title: "Sony WH-1000XM5 Wireless Noise Canceling Headphones, Black | Amazon.com",
          brand: "Sony",
          model: "WH-1000XM5",
          color: "Black",
        }),
      })
      .mockResolvedValueOnce({
        finalUrl: "https://www.bestbuy.com/site/sony-wh1000xm5/6505727.p",
        html: productHtml({
          title: "Sony WH-1000XM5 Wireless Headphones - Black - Best Buy",
          brand: "Sony",
          model: "WH-1000XM5",
          color: "Black",
        }),
      });

    const result = await matchProducts(
      "Brand, Model, and Color must match.",
      "https://www.amazon.com/dp/B09XS7JWHH",
      "https://www.bestbuy.com/site/sony-wh1000xm5/6505727.p",
    );

    expect(result.verdict).toBe("Correct");
    expect(result.statusLabel).toBe("CORRECT MATCH");
    expect(result.comparisonMethod).toBe("URL");
    expect(result.reason).toContain("URL");
    expect(result.feedback).toContain("CORRECT MATCH");
  });

  it("uses URL-first comparison and returns WRONG MATCH when required attributes conflict", async () => {
    mockedFetch
      .mockResolvedValueOnce({
        finalUrl: "https://www.amazon.com/dp/B001",
        html: productHtml({
          title: "Logitech MX Master 3S Wireless Mouse, Black",
          brand: "Logitech",
          model: "910-006556",
          color: "Black",
        }),
      })
      .mockResolvedValueOnce({
        finalUrl: "https://www.walmart.com/ip/1234",
        html: productHtml({
          title: "Logitech MX Master 3S Wireless Mouse, Pale Gray",
          brand: "Logitech",
          model: "910-006558",
          color: "Gray",
        }),
      });

    const result = await matchProducts(
      "Model and Color must match.",
      "https://www.amazon.com/dp/B001",
      "https://www.walmart.com/ip/1234",
    );

    expect(result.verdict).toBe("Wrong");
    expect(result.statusLabel).toBe("WRONG MATCH");
    expect(result.comparisonMethod).toBe("URL");
    expect(result.feedback).toContain("WRONG MATCH");
  });

  it("falls back to Product Title comparison when one URL is bot-blocked and returns CORRECT MATCH", async () => {
    mockedFetch
      .mockResolvedValueOnce({
        finalUrl: "https://www.amazon.com/dp/B09XS7JWHH",
        html: "<html><head><title>Robot Check</title></head><body>Enter the characters you see below</body></html>",
      })
      .mockResolvedValueOnce({
        finalUrl: "https://www.walmart.com/ip/555111",
        html: productHtml({
          title: "HP 67XL High Yield Black Original Ink Cartridge (3YM57AN) | Walmart.com",
          brand: "HP",
          model: "3YM57AN",
        }),
      });

    const result = await matchProducts(
      "Brand and Model must match.",
      "https://www.amazon.com/dp/B09XS7JWHH",
      "https://www.walmart.com/ip/555111",
      {
        title1: "HP 67XL Black High-Yield Ink Cartridge 3YM57AN",
        title2: "HP 67XL High Yield Black Original Ink Cartridge (3YM57AN)",
      },
    );

    expect(result.verdict).toBe("Correct");
    expect(result.statusLabel).toBe("CORRECT MATCH");
    expect(result.comparisonMethod).toBe("Title");
    expect(result.reason).toContain("Title fallback");
    expect(result.feedback).toContain("CORRECT MATCH");
  });

  it("falls back to Product Title comparison when both URLs fail and correctly detects WRONG MATCH", async () => {
    mockedFetch.mockResolvedValue(null);

    const diffBrand = await matchProducts(
      "Brand and Model must match.",
      "https://www.amazon.com/dp/B01",
      "https://www.target.com/p/A-1",
      {
        title1: "Apple iPhone 15 Pro Max 256GB Titanium",
        title2: "Samsung Galaxy S24 Ultra 256GB Titanium",
      },
    );
    expect(diffBrand.verdict).toBe("Wrong");
    expect(diffBrand.statusLabel).toBe("WRONG MATCH");
    expect(diffBrand.comparisonMethod).toBe("Title");

    const diffModel = await matchProducts(
      "Model must match.",
      "https://www.amazon.com/dp/B02",
      "https://www.bestbuy.com/site/p2",
      {
        title1: "Sony WH-1000XM5 Wireless Headphones",
        title2: "Sony WH-1000XM4 Wireless Headphones",
      },
    );
    expect(diffModel.verdict).toBe("Wrong");
    expect(diffModel.statusLabel).toBe("WRONG MATCH");
    expect(diffModel.comparisonMethod).toBe("Title");

    const diffGen = await matchProducts(
      "Model must match.",
      "https://www.amazon.com/dp/B03",
      "https://www.walmart.com/ip/333",
      {
        title1: "Apple AirPods Pro (2nd Generation)",
        title2: "Apple AirPods Pro (3rd Generation)",
      },
    );
    expect(diffGen.verdict).toBe("Wrong");
    expect(diffGen.statusLabel).toBe("WRONG MATCH");
  });

  it("returns UNVERIFIED only when neither URL nor Title provides sufficient evidence, without affecting other items", async () => {
    mockedFetch.mockResolvedValue(null);

    const r1 = await matchProducts(
      "",
      "https://www.amazon.com/dp/1",
      "https://www.walmart.com/ip/1",
      {
        title1: "Unknown",
        title2: "N/A",
      },
    );
    const r2 = await matchProducts(
      "",
      "https://www.amazon.com/dp/2",
      "https://www.walmart.com/ip/2",
      {
        title1: "SanDisk 128GB Extreme PRO SDXC Memory Card",
        title2: "SanDisk Extreme PRO 128GB SDXC UHS-I Memory Card",
      },
    );
    const r3 = await matchProducts(
      "",
      "https://www.amazon.com/dp/3",
      "https://www.walmart.com/ip/3",
      {
        title1: "Apple iPad Air 11-inch M2 128GB",
        title2: "Microsoft Surface Pro 11 256GB",
      },
    );

    expect(r1.verdict).toBe("Not Verified");
    expect(r1.statusLabel).toBe("UNABLE TO VERIFY");
    expect(r2.verdict).toBe("Correct");
    expect(r2.statusLabel).toBe("CORRECT MATCH");
    expect(r3.verdict).toBe("Wrong");
    expect(r3.statusLabel).toBe("WRONG MATCH");
  });
});

describe("Website-based Seed identification & Competitor sheet parsing", () => {
  it("normalizes project website domains and names without treating them as product URLs", () => {
    expect(identifyWebsite("https://www.amazon.com/")).toEqual({
      key: "amazon",
      displayName: "Amazon",
      domain: "amazon.com",
    });
    expect(identifyWebsite("Staples.com")).toEqual({
      key: "staples",
      displayName: "Staples",
      domain: "staples.com",
    });
    expect(identifyWebsite("Best Buy")).toEqual({
      key: "bestbuy",
      displayName: "Best Buy",
      domain: "bestbuy.com",
    });
  });

  it("detects vertical Account ID groups and pairs Seed website products with Competitor products strictly within the same group", () => {
    const csv = [
      "Account ID,Website,Product Title,Product URL",
      "ACC-101,Walmart,Logitech MX Master 3S Wireless Mouse,https://www.walmart.com/ip/101",
      "ACC-101,Amazon,Logitech MX Master 3S Mouse,https://www.amazon.com/dp/B09HM94VDS",
      "ACC-102,Target,Apple AirPods Pro 2nd Gen,https://www.target.com/p/A-99",
      "ACC-102,Amazon,Sony WH-1000XM5 Headphones,https://www.amazon.com/dp/B09XS7JWHH",
      "ACC-103,Best Buy,Samsung 27in Monitor,https://www.bestbuy.com/site/999.p",
    ].join("\n");

    const parsed = parseCompetitorSheetGrid(parseCsvGrid(csv), "https://www.amazon.com/");
    expect(parsed).not.toBeNull();
    expect(parsed!.layout).toBe("grouped");
    expect(parsed!.pairs).toHaveLength(3);

    // ACC-101: Amazon becomes Seed even though Walmart row came first
    expect(parsed!.pairs[0]).toMatchObject({
      accountId: "ACC-101",
      seedWebsite: "Amazon",
      seedUrl: "https://www.amazon.com/dp/B09HM94VDS",
      competitorWebsite: "Walmart",
      competitorUrl: "https://www.walmart.com/ip/101",
    });
    // ACC-102: strictly paired within ACC-102
    expect(parsed!.pairs[1]).toMatchObject({
      accountId: "ACC-102",
      seedWebsite: "Amazon",
      seedTitle: "Sony WH-1000XM5 Headphones",
      competitorWebsite: "Target",
      competitorTitle: "Apple AirPods Pro 2nd Gen",
    });
    // ACC-103: no Seed product in ACC-103 -> flagged precheckUnverifiedReason without pairing against ACC-101/102
    expect(parsed!.pairs[2]!.accountId).toBe("ACC-103");
    expect(parsed!.pairs[2]!.precheckUnverifiedReason).toContain("ACC-103");
  });

  it("swaps horizontal paired columns when Project website matches the right column, and preserves legacy CD URL / Cluster URL sheets", () => {
    const pairedGrid = [
      ["Account ID", "URL 1", "Title 1", "URL 2", "Title 2"],
      [
        "PAIR-1",
        "https://www.walmart.com/ip/55",
        "Staples Copy Paper 8.5x11",
        "https://www.staples.com/product_1234",
        "Staples Copy Paper 8.5 x 11",
      ],
    ];
    const parsedPaired = parseCompetitorSheetGrid(pairedGrid, "Staples.com");
    expect(parsedPaired!.pairs[0]).toMatchObject({
      accountId: "PAIR-1",
      seedWebsite: "Staples",
      seedUrl: "https://www.staples.com/product_1234",
      competitorWebsite: "Walmart",
      competitorUrl: "https://www.walmart.com/ip/55",
    });

    const legacyGrid = [
      ["CD URL", "Cluster URL"],
      ["https://www.staples.com/p/1", "https://www.quill.com/p/2"],
    ];
    const parsedLegacy = parseCompetitorSheetGrid(legacyGrid, "Staples.com");
    expect(parsedLegacy!.layout).toBe("legacy");
    expect(parsedLegacy!.pairs[0]).toMatchObject({
      seedUrl: "https://www.staples.com/p/1",
      competitorUrl: "https://www.quill.com/p/2",
    });
  });

  it("calculates summary dashboard metrics accurately (excluding Unverified from Correct %) and puts Feedback after Matching Reason", async () => {
    const summary = computeBulkMatchSummary([
      { verdict: "Correct" },
      { verdict: "Correct" },
      { verdict: "Wrong" },
      { verdict: "Not Verified" },
    ]);
    expect(summary).toEqual({
      totalProcessed: 4,
      correctCount: 2,
      wrongCount: 1,
      unverifiedCount: 1,
      correctPct: 50,
      wrongPct: 25,
      unverifiedPct: 25,
      qualityPct: 50,
    });

    const parsed = parseCompetitorSheetGrid(
      [
        ["Account ID", "Seed URL", "Seed Title", "Competitor URL", "Competitor Title"],
        [
          "A1",
          "https://www.amazon.com/dp/1",
          "Sony Mouse",
          "https://www.walmart.com/ip/2",
          "Sony Mouse",
        ],
        [
          "A2",
          "https://www.amazon.com/dp/3",
          "Apple iPhone 15",
          "https://www.walmart.com/ip/4",
          "Samsung Galaxy S24",
        ],
        ["A3", "https://www.amazon.com/dp/5", "Unknown", "https://www.walmart.com/ip/6", "N/A"],
      ],
      "https://www.amazon.com/",
    )!;
    const rows = [
      {
        pair: parsed.pairs[0]!,
        verdict: "Correct" as const,
        statusLabel: "CORRECT MATCH" as const,
        comparisonMethod: "Title" as const,
        shortReason: "",
        reason: "Matched titles",
        feedback: "Confirmed CORRECT MATCH",
        result: { verdict: "Correct" as const, reason: "Matched titles", attributes: null },
      },
      {
        pair: parsed.pairs[1]!,
        verdict: "Wrong" as const,
        statusLabel: "WRONG MATCH" as const,
        comparisonMethod: "Title" as const,
        shortReason: buildShortReason(
          "Wrong",
          "Listing 1 URL could not be retrieved (HTTP 403) — automatically evaluated via Product Title fallback. Mismatch via Product Title fallback comparison: Brand differs",
        ),
        reason: "Brand differs",
        feedback: "Confirmed WRONG MATCH",
        result: { verdict: "Wrong" as const, reason: "Brand differs", attributes: null },
      },
      {
        pair: parsed.pairs[2]!,
        verdict: "Not Verified" as const,
        statusLabel: "UNABLE TO VERIFY" as const,
        comparisonMethod: "Title" as const,
        shortReason: buildShortReason("Not Verified", "Insufficient product details"),
        reason: "Insufficient product details",
        feedback: "Unable to verify",
        result: {
          verdict: "Not Verified" as const,
          reason: "Insufficient product details",
          attributes: null,
        },
      },
    ];
    const wb = buildResultsWorkbookSheets(parsed, rows, "Amazon QA");

    expect(rows[1]!.shortReason).toBe("Brand differs");
    expect(rows[2]!.shortReason).toBe("Insufficient product details");

    const correctIdx = wb.resultsHeaders.indexOf("CORRECT MATCH");
    const wrongIdx = wb.resultsHeaders.indexOf("WRONG MATCH");
    const unableIdx = wb.resultsHeaders.indexOf("UNABLE TO VERIFY");
    const shortReasonIdx = wb.resultsHeaders.indexOf("Short Reason");
    const reasonIdx = wb.resultsHeaders.indexOf("Matching Reason");
    const feedbackIdx = wb.resultsHeaders.indexOf("Feedback");

    expect(correctIdx).toBeGreaterThan(-1);
    expect(wrongIdx).toBe(correctIdx + 1);
    expect(unableIdx).toBe(wrongIdx + 1);
    expect(shortReasonIdx).toBe(unableIdx + 2);
    expect(feedbackIdx).toBe(reasonIdx + 1);

    // Every product stays on its own single row with only its matching status column filled
    expect(wb.resultsRows[0]![correctIdx]).toBe("CORRECT MATCH");
    expect(wb.resultsRows[0]![wrongIdx]).toBe("");
    expect(wb.resultsRows[0]![unableIdx]).toBe("");
    expect(wb.resultsRows[1]![correctIdx]).toBe("");
    expect(wb.resultsRows[1]![wrongIdx]).toBe("WRONG MATCH");
    expect(wb.resultsRows[1]![unableIdx]).toBe("");
    expect(wb.resultsRows[1]![shortReasonIdx]).toBe("Brand differs");
    expect(wb.resultsRows[2]![unableIdx]).toBe("UNABLE TO VERIFY");
    expect(wb.resultsRows[2]![shortReasonIdx]).toBe("Insufficient product details");
    expect(
      wb.summaryRows.some((r) => r[0] === "Overall Matching Quality %" && r[1] === "33.3%"),
    ).toBe(true);

    // Styled Excel data & real .xlsx binary generation preserve Green/Red/Yellow colors
    const styled = buildStyledWorkbookData(parsed, rows, "Amazon QA");
    expect(styled.resultsData[1]![correctIdx]).toMatchObject({
      value: "CORRECT MATCH",
      backgroundColor: MATCH_EXCEL_COLORS.correctBg,
      textColor: MATCH_EXCEL_COLORS.correctText,
    });
    expect(styled.resultsData[2]![wrongIdx]).toMatchObject({
      value: "WRONG MATCH",
      backgroundColor: MATCH_EXCEL_COLORS.wrongBg,
      textColor: MATCH_EXCEL_COLORS.wrongText,
    });
    expect(styled.resultsData[3]![unableIdx]).toMatchObject({
      value: "UNABLE TO VERIFY",
      backgroundColor: MATCH_EXCEL_COLORS.unableBg,
      textColor: MATCH_EXCEL_COLORS.unableText,
    });

    const blob = await createStyledResultsWorkbookBlob(parsed, rows, "Amazon QA");
    expect(blob.size).toBeGreaterThan(500);
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    const bytes = new Uint8Array(buffer);
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe("PK");
  });
});

describe("SingleMatch and BulkMatch UI components", () => {
  const project: Project = {
    id: "proj-1",
    name: "Amazon Competitive QA",
    website: "https://www.amazon.com/",
    instructions: "Brand, Model, and Color must match.",
  };

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("SingleMatch displays WRONG MATCH reason and feedback instead of hiding Wrong reasons", async () => {
    mockedRunProductMatch.mockResolvedValueOnce({
      verdict: "Wrong",
      statusLabel: "WRONG MATCH",
      comparisonMethod: "Title",
      reason: "Mismatch via Product Title fallback comparison: Brand differs",
      feedback: "Marked WRONG MATCH via Title comparison because Brand differs.",
      attributes: null,
    });

    render(<SingleMatch project={project} showToast={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText("Optional product title for Product 1"), {
      target: { value: "Apple iPhone 15" },
    });
    fireEvent.change(screen.getByPlaceholderText("Optional product title for Product 2"), {
      target: { value: "Samsung Galaxy S24" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));

    await waitFor(() => {
      expect(screen.getAllByText(/WRONG MATCH/).length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText("Comparison Method: Title")).toBeInTheDocument();
      expect(
        screen.getByText(/Mismatch via Product Title fallback comparison: Brand differs/),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Marked WRONG MATCH via Title comparison because Brand differs/),
      ).toBeInTheDocument();
    });
  });

  it("BulkMatch processes CSV competitor sheet, shows 3 separate colored same-row status columns + Short Reason", async () => {
    mockedRunProductMatch
      .mockResolvedValueOnce({
        verdict: "Correct",
        statusLabel: "CORRECT MATCH",
        comparisonMethod: "URL",
        reason: "Matched via URL attribute comparison",
        feedback: "Confirmed CORRECT MATCH from URLs.",
        attributes: null,
      })
      .mockResolvedValueOnce({
        verdict: "Wrong",
        statusLabel: "WRONG MATCH",
        comparisonMethod: "Title",
        reason: "Model differs via Title fallback",
        feedback: "Marked WRONG MATCH because model differs.",
        attributes: null,
      });

    render(<BulkMatch project={project} />);

    expect(screen.getByText("Amazon")).toBeInTheDocument();

    const csvContent = [
      "Account ID,Website,Product Title,Product URL",
      "ACC-1,Amazon,Sony WH-1000XM5,https://www.amazon.com/dp/B09XS7JWHH",
      "ACC-1,Walmart,Sony WH-1000XM5,https://www.walmart.com/ip/1001",
      "ACC-2,Amazon,Apple AirPods Pro 2nd Gen,https://www.amazon.com/dp/B0BDHWDR12",
      "ACC-2,Target,Apple AirPods Pro 3rd Gen,https://www.target.com/p/A-2002",
      "ACC-3,Best Buy,Orphan Product,https://www.bestbuy.com/site/3003.p",
    ].join("\n");

    const file = new File([csvContent], "competitors.csv", { type: "text/csv" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/3 comparison pairs detected/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

    await waitFor(() => {
      expect(screen.getByText("Done")).toBeInTheDocument();
    });

    const dashboard = screen.getByLabelText("Matching summary dashboard");
    expect(within(dashboard).getByText("Total Products Processed")).toBeInTheDocument();
    expect(within(dashboard).getByText("Correct Matches (33.3%)")).toBeInTheDocument();
    expect(within(dashboard).getByText("Wrong Matches (33.3%)")).toBeInTheDocument();
    expect(within(dashboard).getByText("Unable to Verify (33.3%)")).toBeInTheDocument();
    expect(within(dashboard).getByText("33.3%")).toBeInTheDocument();

    const table = screen.getByRole("table");
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent);
    expect(headers).toEqual([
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
    ]);

    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(3);

    const row1Cells = within(bodyRows[0]!).getAllByRole("cell");
    expect(row1Cells[7]).toHaveClass("bulk-status-cell-correct");
    expect(row1Cells[7]!.textContent).toBe("CORRECT MATCH");
    expect(row1Cells[8]!.textContent).toBe("");
    expect(row1Cells[9]!.textContent).toBe("");

    const row2Cells = within(bodyRows[1]!).getAllByRole("cell");
    expect(row2Cells[7]!.textContent).toBe("");
    expect(row2Cells[8]).toHaveClass("bulk-status-cell-wrong");
    expect(row2Cells[8]!.textContent).toBe("WRONG MATCH");
    expect(row2Cells[9]!.textContent).toBe("");
    expect(row2Cells[11]!.textContent).toContain("Model differs via Title fallback");

    const row3Cells = within(bodyRows[2]!).getAllByRole("cell");
    expect(row3Cells[9]).toHaveClass("bulk-status-cell-unable");
    expect(row3Cells[9]!.textContent).toBe("UNABLE TO VERIFY");
    expect(row3Cells[11]!.textContent).toContain(
      'No Seed product matching project website "Amazon"',
    );

    expect(screen.getByRole("button", { name: "Download Results" })).toBeInTheDocument();
  });

  it("handles dynamic Landscape Excel grids with different column positions, adjacent Titles, and variable upper-Seed / lower-Cluster row counts", () => {
    // 1. Shifted columns (Col A blank, URL in Col C, Title adjacent in Col B) with SEED above CLUSTER
    const shiftedSectionGrid: unknown[][] = [
      [],
      ["", "Batch Report"],
      ["", "SEED"],
      ["", "Product Title", "Product URL"],
      ["", "Sony WH-1000XM5 Headphones", "https://www.retailer-a.com/p/sony-xm5"],
      ["", "CLUSTER"],
      ["", "Product Title", "Product URL"],
      ["", "Sony WH-1000XM5 Wireless Headphones", "https://www.retailer-b.com/p/101"],
      ["", "Sony WH-1000XM4 Wireless Headphones", "https://www.retailer-c.com/p/102"],
      ["", "Bose QuietComfort Ultra", "https://www.retailer-d.com/p/103"],
    ];

    const parsedSection = parseCompetitorSheetGrid(shiftedSectionGrid, "https://www.amazon.com/");
    expect(parsedSection).not.toBeNull();
    expect(parsedSection!.layout).toBe("landscape-sectioned");
    expect(parsedSection!.pairs).toHaveLength(3);
    expect(parsedSection!.pairs[0]).toMatchObject({
      seedTitle: "Sony WH-1000XM5 Headphones",
      seedUrl: "https://www.retailer-a.com/p/sony-xm5",
      competitorTitle: "Sony WH-1000XM5 Wireless Headphones",
      competitorUrl: "https://www.retailer-b.com/p/101",
    });
    expect(parsedSection!.pairs[2]).toMatchObject({
      seedTitle: "Sony WH-1000XM5 Headphones",
      competitorTitle: "Bose QuietComfort Ultra",
      competitorUrl: "https://www.retailer-d.com/p/103",
    });

    // 2. Different column positions without explicit headers: Col B blank, URL in Col C, Title adjacent in Col D, blank row separating upper Seed vs lower Cluster
    const headerlessSplitGrid: unknown[][] = [
      ["", "", "https://www.shop1.com/dp/abc", "Logitech MX Master 3S"],
      ["", "", "", ""],
      ["", "", "https://www.shop2.com/ip/xyz", "Logitech MX Master 3S Mouse"],
      ["", "", "https://www.shop3.com/ip/uvw", "Apple Magic Mouse"],
    ];

    const parsedSplit = parseCompetitorSheetGrid(headerlessSplitGrid, "");
    expect(parsedSplit).not.toBeNull();
    expect(parsedSplit!.layout).toBe("landscape-sectioned");
    expect(parsedSplit!.pairs).toHaveLength(2);
    expect(parsedSplit!.pairs[0]).toMatchObject({
      seedUrl: "https://www.shop1.com/dp/abc",
      seedTitle: "Logitech MX Master 3S",
      competitorUrl: "https://www.shop2.com/ip/xyz",
      competitorTitle: "Logitech MX Master 3S Mouse",
    });
    expect(parsedSplit!.pairs[1]).toMatchObject({
      seedUrl: "https://www.shop1.com/dp/abc",
      competitorUrl: "https://www.shop3.com/ip/uvw",
      competitorTitle: "Apple Magic Mouse",
    });

    // 3. Landscape paired columns shifted to Col D/E and Col F/G where Title is adjacent without an explicit Title header
    const shiftedPairedGrid: unknown[][] = [
      ["", "Batch", "Ref URL", "", "Cluster URL", ""],
      [
        "",
        "B-10",
        "https://www.amazon.com/dp/B10",
        "Apple AirPods Pro 2",
        "https://www.walmart.com/ip/999",
        "Apple AirPods Pro 2nd Gen",
      ],
    ];
    const parsedPairedShifted = parseCompetitorSheetGrid(
      shiftedPairedGrid,
      "https://www.amazon.com/",
    );
    expect(parsedPairedShifted).not.toBeNull();
    expect(parsedPairedShifted!.layout).toBe("paired");
    expect(parsedPairedShifted!.pairs[0]).toMatchObject({
      seedUrl: "https://www.amazon.com/dp/B10",
      seedTitle: "Apple AirPods Pro 2",
      competitorUrl: "https://www.walmart.com/ip/999",
      competitorTitle: "Apple AirPods Pro 2nd Gen",
    });
  });

  it("runs complete Excel (.xlsx) upload -> URL-first/Title-fallback processing -> Summary, Reasons, Feedback -> Styled Excel download workflow", async () => {
    const win = window as unknown as {
      XLSX?: {
        read: (
          d: ArrayBuffer,
          o: { type: string },
        ) => {
          SheetNames: string[];
          Sheets: Record<string, unknown>;
        };
        utils: {
          sheet_to_json: (s: unknown, o: { header: number; defval?: string }) => unknown[][];
        };
      };
    };
    const origXlsx = win.XLSX;
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;

    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      downloadedBlob = blob;
      return "blob:mock-xlsx-url";
    });
    URL.revokeObjectURL = vi.fn();

    win.XLSX = {
      read: () => ({ SheetNames: ["QC"], Sheets: { QC: {} } }),
      utils: {
        sheet_to_json: () => [
          ["", "SEED"],
          ["", "URL", "Title"],
          ["", "https://www.amazon.com/dp/B09XS7JWHH", "Sony WH-1000XM5 Headphones"],
          ["", "CLUSTER"],
          ["", "https://www.bestbuy.com/site/6505727.p", "Sony WH-1000XM5 Headphones"],
          ["", "https://www.target.com/p/A-999", "Sony WH-1000XM4 Headphones"],
        ],
      },
    };

    try {
      mockedRunProductMatch
        .mockResolvedValueOnce({
          verdict: "Correct",
          statusLabel: "CORRECT MATCH",
          comparisonMethod: "URL",
          reason: "Confirmed via URL attribute comparison: Brand and Model match.",
          feedback: "Verified CORRECT MATCH via URL inspection.",
          attributes: null,
        })
        .mockResolvedValueOnce({
          verdict: "Wrong",
          statusLabel: "WRONG MATCH",
          comparisonMethod: "Title",
          reason:
            "Listing 2 URL could not be retrieved (HTTP 403) — automatically evaluated via Product Title fallback. Mismatch via Product Title fallback comparison: Model differs (WH-1000XM5 vs WH-1000XM4)",
          feedback: "Marked WRONG MATCH via Title fallback because Model differs.",
          attributes: null,
        });

      render(<BulkMatch project={project} />);

      const xlsxFile = new File(["mock-xlsx-bytes"], "landscape-qc.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input, { target: { files: [xlsxFile] } });

      await waitFor(() => {
        expect(screen.getByText(/2 comparison pairs detected/)).toBeInTheDocument();
        expect(screen.getByText(/Dynamic Landscape Seed-to-Cluster sheet/)).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Start matching" }));

      await waitFor(() => {
        expect(screen.getByText("Done")).toBeInTheDocument();
      });

      expect(mockedRunProductMatch).toHaveBeenCalledTimes(2);
      expect(mockedRunProductMatch).toHaveBeenNthCalledWith(1, {
        data: {
          projectId: "proj-1",
          url1: "https://www.amazon.com/dp/B09XS7JWHH",
          url2: "https://www.bestbuy.com/site/6505727.p",
          title1: "Sony WH-1000XM5 Headphones",
          title2: "Sony WH-1000XM5 Headphones",
        },
      });
      expect(mockedRunProductMatch).toHaveBeenNthCalledWith(2, {
        data: {
          projectId: "proj-1",
          url1: "https://www.amazon.com/dp/B09XS7JWHH",
          url2: "https://www.target.com/p/A-999",
          title1: "Sony WH-1000XM5 Headphones",
          title2: "Sony WH-1000XM4 Headphones",
        },
      });

      const dashboard = screen.getByLabelText("Matching summary dashboard");
      expect(within(dashboard).getByText("Correct Matches (50%)")).toBeInTheDocument();
      expect(within(dashboard).getByText("Wrong Matches (50%)")).toBeInTheDocument();
      expect(within(dashboard).getByText("Matching Accuracy Percentage")).toBeInTheDocument();

      const table = screen.getByRole("table");
      const headers = within(table)
        .getAllByRole("columnheader")
        .map((th) => th.textContent);
      expect(headers.indexOf("Feedback")).toBe(headers.indexOf("Matching Reason") + 1);

      const rows = within(table).getAllByRole("row").slice(1);
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getAllByRole("cell")[13]!.textContent).toBe(
        "Verified CORRECT MATCH via URL inspection.",
      );
      expect(within(rows[1]!).getAllByRole("cell")[13]!.textContent).toBe(
        "Marked WRONG MATCH via Title fallback because Model differs.",
      );

      fireEvent.click(screen.getByRole("button", { name: "Download Results" }));
      await waitFor(() => {
        expect(downloadedBlob).not.toBeNull();
      });
      expect(downloadedBlob!.size).toBeGreaterThan(500);
      expect(downloadedBlob!.type).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
    } finally {
      if (origXlsx === undefined) delete win.XLSX;
      else win.XLSX = origXlsx;
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it("parses horizontal 1-Seed-to-N-Cluster Landscape sheets, 2D SEED/CLUSTER matrices, and guarantees non-blank Feedback", async () => {
    // 1. Horizontal multi-cluster Landscape sheet (explicit Seed + 2 Clusters on same row)
    const horizontalMultiGrid: unknown[][] = [
      [
        "Account ID",
        "Seed URL",
        "Seed Title",
        "Cluster 1 URL",
        "Cluster 1 Title",
        "Cluster 2 URL",
        "Cluster 2 Title",
      ],
      [
        "H-1",
        "https://www.amazon.com/dp/B1",
        "Sony WH-1000XM5",
        "https://www.walmart.com/ip/2",
        "Sony WH-1000XM5 Headphones",
        "https://www.target.com/p/3",
        "Sony WH-1000XM4 Headphones",
      ],
    ];
    const parsedMulti = parseCompetitorSheetGrid(horizontalMultiGrid, "https://www.amazon.com/");
    expect(parsedMulti).not.toBeNull();
    expect(parsedMulti!.pairs).toHaveLength(2);
    expect(parsedMulti!.pairs[0]).toMatchObject({
      accountId: "H-1",
      seedUrl: "https://www.amazon.com/dp/B1",
      competitorUrl: "https://www.walmart.com/ip/2",
      competitorTitle: "Sony WH-1000XM5 Headphones",
    });
    expect(parsedMulti!.pairs[1]).toMatchObject({
      accountId: "H-1",
      seedUrl: "https://www.amazon.com/dp/B1",
      competitorUrl: "https://www.target.com/p/3",
      competitorTitle: "Sony WH-1000XM4 Headphones",
    });

    // 2. Unlabeled multi-URL horizontal columns (Website detection assigns Seed col dynamically)
    const unlabeledMultiUrl: unknown[][] = [
      [
        "https://www.bestbuy.com/site/1.p",
        "Logitech MX Master 3S",
        "https://www.amazon.com/dp/B09",
        "Logitech MX Master 3S Mouse",
        "https://www.walmart.com/ip/99",
        "Logitech MX Anywhere 3",
      ],
    ];
    const parsedUnlabeled = parseCompetitorSheetGrid(unlabeledMultiUrl, "https://www.amazon.com/");
    expect(parsedUnlabeled).not.toBeNull();
    expect(parsedUnlabeled!.pairs).toHaveLength(2);
    expect(parsedUnlabeled!.pairs[0]!.seedUrl).toBe("https://www.amazon.com/dp/B09");
    expect(parsedUnlabeled!.pairs[0]!.competitorUrl).toBe("https://www.bestbuy.com/site/1.p");
    expect(parsedUnlabeled!.pairs[1]!.competitorUrl).toBe("https://www.walmart.com/ip/99");

    // 3. 2D stacked SEED / CLUSTER matrix across 2 column pairs (Cols A/B and Cols C/D)
    const matrixGrid: unknown[][] = [
      ["SEED"],
      [
        "https://www.amazon.com/dp/S1",
        "Apple AirPods Pro 2",
        "https://www.amazon.com/dp/S2",
        "Sony WH-1000XM5",
      ],
      ["CLUSTER"],
      [
        "https://www.walmart.com/ip/C1",
        "Apple AirPods Pro 2nd Gen",
        "https://www.target.com/p/C2",
        "Bose QC Ultra",
      ],
      ["https://www.bestbuy.com/site/C3.p", "Apple AirPods 3", "", ""],
    ];
    const parsedMatrix = parseCompetitorSheetGrid(matrixGrid, "https://www.amazon.com/");
    expect(parsedMatrix).not.toBeNull();
    expect(parsedMatrix!.layout).toBe("landscape-sectioned");
    expect(parsedMatrix!.pairs).toHaveLength(3);
    expect(parsedMatrix!.pairs[0]).toMatchObject({
      seedUrl: "https://www.amazon.com/dp/S1",
      competitorUrl: "https://www.walmart.com/ip/C1",
    });
    expect(parsedMatrix!.pairs[1]).toMatchObject({
      seedUrl: "https://www.amazon.com/dp/S1",
      competitorUrl: "https://www.bestbuy.com/site/C3.p",
    });
    expect(parsedMatrix!.pairs[2]).toMatchObject({
      seedUrl: "https://www.amazon.com/dp/S2",
      competitorUrl: "https://www.target.com/p/C2",
    });

    // 4. Non-blank Feedback guarantee in BulkMatch table and Excel export even when result.feedback is ""
    mockedRunProductMatch.mockResolvedValueOnce({
      verdict: "Correct",
      statusLabel: "CORRECT MATCH",
      comparisonMethod: "URL",
      reason: "Matched via URL attributes.",
      feedback: "",
      attributes: null,
    });

    render(<BulkMatch project={project} />);
    const csv = [
      "Seed URL,Seed Title,Competitor URL,Competitor Title",
      "https://www.amazon.com/dp/B1,Sony WH-1000XM5,https://www.walmart.com/ip/2,Sony WH-1000XM5",
    ].join("\n");
    const file = new File([csv], "feedback-check.csv", { type: "text/csv" });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });
    await waitFor(() => {
      expect(screen.getByText(/1 comparison pairs detected/)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Start matching" }));
    await waitFor(() => {
      expect(screen.getByText("Done")).toBeInTheDocument();
    });
    expect(
      within(screen.getByLabelText("Matching summary dashboard")).getByText(
        "Matching Accuracy Percentage",
      ),
    ).toBeInTheDocument();

    const bodyRow = within(screen.getByRole("table")).getAllByRole("row")[1]!;
    const feedbackCell = within(bodyRow).getAllByRole("cell")[13]!;
    expect(feedbackCell.textContent?.trim()).toBe("Matched via URL attributes.");

    const wb = buildResultsWorkbookSheets(
      parsedMulti!,
      [
        {
          pair: parsedMulti!.pairs[0]!,
          verdict: "Correct",
          statusLabel: "CORRECT MATCH",
          comparisonMethod: "URL",
          shortReason: "",
          reason: "",
          feedback: "",
          result: { verdict: "Correct", reason: "", attributes: null },
        },
      ],
      "Amazon QA",
    );
    const fbIdx = wb.resultsHeaders.indexOf("Feedback");
    expect(wb.resultsRows[0]![fbIdx]).toBe("Marked CORRECT MATCH via URL comparison.");
  });
});
