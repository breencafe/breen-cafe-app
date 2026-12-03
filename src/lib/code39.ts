/** Code 39 barcodes: every handheld scanner reads them, and they need no library. n = narrow bar, w = wide bar. */
export const CODE39: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw',
  E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww',
  L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn',
  S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', $: 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
};

/** Width of the encoded text in module units (narrow bar = 1, wide = `ratio`). */
export function code39Width(text: string, ratio = 3): number {
  const chars = `*${text.toUpperCase()}*`.split('');
  let w = 0;
  chars.forEach((c, i) => {
    const pat = CODE39[c];
    if (!pat) throw new Error(`Cannot put "${c}" in a barcode`);
    for (const e of pat) w += e === 'w' ? ratio : 1;
    if (i < chars.length - 1) w += 1;           // narrow gap between characters
  });
  return w;
}

/** An inline SVG barcode. `module` is the narrow bar width in px. */
export function code39Svg(text: string, opts: { height?: number; module?: number; ratio?: number; color?: string } = {}): string {
  const { height = 40, module = 1.5, ratio = 3, color = '#000' } = opts;
  const chars = `*${text.toUpperCase()}*`.split('');
  const total = code39Width(text, ratio) * module;
  let x = 0; let bars = '';
  chars.forEach((c, i) => {
    const pat = CODE39[c];
    [...pat].forEach((e, k) => {
      const w = (e === 'w' ? ratio : 1) * module;
      if (k % 2 === 0) bars += `<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}"/>`;
      x += w;
    });
    if (i < chars.length - 1) x += module;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total.toFixed(1)}" height="${height}" viewBox="0 0 ${total.toFixed(1)} ${height}" fill="${color}" role="img" aria-label="Barcode ${text.toUpperCase()}">${bars}</svg>`;
}
