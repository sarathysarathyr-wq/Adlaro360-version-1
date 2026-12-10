export const STANDARD_ATTRIBUTES = [
  { emoji: "🏷️", label: "Product Name" },
  { emoji: "🏅", label: "Brand" },
  { emoji: "📁", label: "Category" },
  { emoji: "🎨", label: "Color" },
  { emoji: "🥣", label: "Flavour" },
  { emoji: "📏", label: "Size" },
  { emoji: "📦", label: "Pack" },
  { emoji: "🔢", label: "Quantity" },
] as const;

export function getOverviewGreeting(hour: number, userName?: string): string {
  const prefix = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const cleanName = userName?.trim();
  return cleanName ? `${prefix}, ${cleanName}` : prefix;
}
