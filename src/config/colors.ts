export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function parseHexRgb(hex: string): RgbColor | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 3 && /^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return {
      r: Number.parseInt(cleaned[0]! + cleaned[0]!, 16),
      g: Number.parseInt(cleaned[1]! + cleaned[1]!, 16),
      b: Number.parseInt(cleaned[2]! + cleaned[2]!, 16),
    };
  }
  if ((cleaned.length === 6 || cleaned.length === 8) && /^[0-9a-fA-F]+$/.test(cleaned)) {
    return {
      r: Number.parseInt(cleaned.slice(0, 2), 16),
      g: Number.parseInt(cleaned.slice(2, 4), 16),
      b: Number.parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return null;
}

export function relativeLuminance(hex: string): number | null {
  const rgb = parseHexRgb(hex);
  if (!rgb) return null;
  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function contrastRatio(hexA: string, hexB: string): number | null {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  if (lumA === null || lumB === null) return null;
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickContrastingTextColor(
  bgHex: string,
  darkFallback = "#111827",
  lightFallback = "#FFFFFF",
): string {
  const darkRatio = contrastRatio(bgHex, darkFallback);
  const lightRatio = contrastRatio(bgHex, lightFallback);
  if (darkRatio === null || lightRatio === null) {
    return lightFallback;
  }
  return darkRatio >= lightRatio ? darkFallback : lightFallback;
}
