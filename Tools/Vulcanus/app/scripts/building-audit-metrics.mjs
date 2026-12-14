// Measure at the sprite's native resolution. The mask contains only visible wall posts.
export function measureSprite({ data, width, height }, postMask) {
  const light = (i) => (54 * data[i * 4] + 183 * data[i * 4 + 1] + 19 * data[i * 4 + 2]) / 256;
  const opaque = (i) => data[i * 4 + 3] === 255;
  const edges = { left: { sampled: 0, dark: 0, longestGap: 0 }, right: { sampled: 0, dark: 0, longestGap: 0 } };
  const gaps = { left: new Map(), right: new Map() };
  const misses = [];
  let interior = 0;
  let isolated = 0;
  let contrastPairs = 0;
  let postDrops = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const neighbors = [i - 1, i + 1, i - width, i + width];
      if (!opaque(i) || !neighbors.every(opaque)) continue;
      const differences = neighbors.map((n) => light(i) - light(n));
      interior++;
      contrastPairs += differences.filter((d) => Math.abs(d) >= 24).length;
      if (differences.every((d) => d >= 24) || differences.every((d) => d <= -24)) isolated++;
    }
    for (let x = 0; x < width; x++) {
      if (!postMask[row + x]) continue;
      const start = x;
      while (x + 1 < width && postMask[row + x + 1]) x++;
      if (x - start < 2) continue;
      for (const [side, edge, step] of [['left', start, 1], ['right', x, -1]]) {
        const i = row + edge;
        // Ignore horizontal caps and partial rows where another piece cuts across the post.
        if (![i - width, i + width].every((n) => postMask[n] && !postMask[n - step])) continue;
        edges[side].sampled++;
        postDrops += light(i + step) - light(i);
        if (light(i + step) - light(i) >= 8) edges[side].dark++;
        else {
          misses.push(i);
          const previous = gaps[side].get(edge);
          const length = previous?.y === y - 1 ? previous.length + 1 : 1;
          gaps[side].set(edge, { y, length });
          edges[side].longestGap = Math.max(edges[side].longestGap, length);
        }
      }
    }
  }
  if (!interior) throw new Error('Game-camera render contains no measurable opaque interior.');
  const sampled = edges.left.sampled + edges.right.sampled;
  return { edges, misses, isolatedPixelFraction: isolated / interior, highContrastNeighborFraction: contrastPairs / (4 * interior),
    // How much darker a post's outline is than the post beside it, in lightness steps (0-255).
    postOutlineDrop: sampled ? postDrops / sampled : 0 };
}

/** How many distinct colours the opaque pixels of the render use. */
export function countColors({ data }) {
  const colors = new Set();
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  return colors.size;
}

/** How much darker the silhouette ink is than the house pixels it borders. The mask marks the ink pixels. */
export function measureInk({ data, width, height }, inkMask) {
  const light = (i) => (54 * data[i * 4] + 183 * data[i * 4 + 1] + 19 * data[i * 4 + 2]) / 256;
  let pixels = 0, drops = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (!inkMask[i]) continue;
    const house = [i - 1, i + 1, i - width, i + width].filter((n) => !inkMask[n] && data[n * 4 + 3] === 255);
    if (!house.length) continue;
    pixels++;
    drops += house.reduce((sum, n) => sum + light(n), 0) / house.length - light(i);
  }
  return { pixels, meanDrop: pixels ? drops / pixels : 0 };
}
