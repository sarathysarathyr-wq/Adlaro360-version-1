import { describe, expect, it } from "vitest";
import { isValidElement } from "react";
import { linkify } from "@/lib/linkify";

describe("linkify", () => {
  it("turns a URL into a link and keeps trailing punctuation as text", () => {
    const parts = linkify("See https://www.staples.com/p/123. Thanks");
    const link = parts.find(isValidElement) as { props: { href: string } } | undefined;
    expect(link?.props.href).toBe("https://www.staples.com/p/123");
    expect(parts.at(-1)).toBe(". Thanks");
  });
  it("adds https to www links", () => {
    const link = linkify("www.example.com").find(isValidElement) as { props: { href: string } } | undefined;
    expect(link?.props.href).toBe("https://www.example.com");
  });
});
