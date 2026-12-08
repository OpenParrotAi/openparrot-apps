// Theme colors are opaque six-digit hex values. Composite translucent surfaces
// before measuring them; comparing an rgba source directly misses hover failures.
export function mixColors(foreground: string, background: string, alpha: number): string {
  const channels = [1, 3, 5].map((index) => Math.round(
    Number.parseInt(foreground.slice(index, index + 2), 16) * alpha
    + Number.parseInt(background.slice(index, index + 2), 16) * (1 - alpha),
  ));
  return `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return channels[0]! * .2126 + channels[1]! * .7152 + channels[2]! * .0722;
  };
  const values = [luminance(a), luminance(b)];
  return (Math.max(...values) + .05) / (Math.min(...values) + .05);
}

/** Keep the hue, adjusting only as far toward black/white as readability needs. */
export function readableColor(color: string, backgrounds: readonly string[], direction: 'light' | 'dark', minimum = 4.6): string {
  const target = direction === 'light' ? '#000000' : '#ffffff';
  for (let step = 0; step <= 100; step += 1) {
    const candidate = mixColors(target, color, step / 100);
    if (backgrounds.every((background) => contrastRatio(candidate, background) >= minimum)) return candidate;
  }
  // The app only calls this with surfaces of the same brightness.
  return target;
}
