/**
 * Device frame catalogue: real devices with their CSS viewport sizes
 * (logical points), used by the frame tool, the canvas panel and the
 * "resize to device" control of a selected frame.
 *
 * Sizes are in the device's natural orientation; devicePreset(id, 'landscape')
 * gives the rotated size.
 */

export const DEVICE_CATEGORIES = [
  { id: 'phone', label: 'Phones' },
  { id: 'tablet', label: 'Tablets' },
  { id: 'laptop', label: 'Laptops' },
  { id: 'desktop', label: 'Desktops & web' },
  { id: 'watch', label: 'Watches' },
  { id: 'tv', label: 'TV' },
  { id: 'social', label: 'Social & print' }
];

/**
 * id, name, category, platform, width, height (pt, the frame size), corner radius of the
 * screen, rotatable, and pxWidth × pxHeight: the true screen resolution in physical pixels
 * (for print, the page at 300 dpi). Both sizes are in the same orientation.
 */
export const DEVICE_PRESETS = [
  // Phones — Apple
  { id: 'iphone-16-pro-max', name: 'iPhone 16 Pro Max', category: 'phone', platform: 'iOS', width: 440, height: 956, radius: 55, pxWidth: 1320, pxHeight: 2868 },
  { id: 'iphone-16-pro', name: 'iPhone 16 Pro', category: 'phone', platform: 'iOS', width: 402, height: 874, radius: 55, pxWidth: 1206, pxHeight: 2622 },
  { id: 'iphone-16-plus', name: 'iPhone 16 Plus', category: 'phone', platform: 'iOS', width: 430, height: 932, radius: 55, pxWidth: 1290, pxHeight: 2796 },
  { id: 'iphone-16', name: 'iPhone 16', category: 'phone', platform: 'iOS', width: 393, height: 852, radius: 55, pxWidth: 1179, pxHeight: 2556 },
  { id: 'iphone-15', name: 'iPhone 15', category: 'phone', platform: 'iOS', width: 393, height: 852, radius: 55, pxWidth: 1179, pxHeight: 2556 },
  { id: 'iphone-se', name: 'iPhone SE', category: 'phone', platform: 'iOS', width: 375, height: 667, radius: 0, pxWidth: 750, pxHeight: 1334 },
  // Phones — Android
  { id: 'pixel-9-pro-xl', name: 'Google Pixel 9 Pro XL', category: 'phone', platform: 'Android', width: 412, height: 915, radius: 40, pxWidth: 1344, pxHeight: 2992 },
  { id: 'pixel-9', name: 'Google Pixel 9', category: 'phone', platform: 'Android', width: 412, height: 923, radius: 40, pxWidth: 1080, pxHeight: 2424 },
  { id: 'galaxy-s24-ultra', name: 'Samsung Galaxy S24 Ultra', category: 'phone', platform: 'Android', width: 384, height: 824, radius: 24, pxWidth: 1440, pxHeight: 3120 },
  { id: 'galaxy-s24', name: 'Samsung Galaxy S24', category: 'phone', platform: 'Android', width: 360, height: 780, radius: 32, pxWidth: 1080, pxHeight: 2340 },
  { id: 'galaxy-z-fold-6', name: 'Galaxy Z Fold 6 (open)', category: 'phone', platform: 'Android', width: 673, height: 783, radius: 16, pxWidth: 1856, pxHeight: 2160 },
  { id: 'android-compact', name: 'Android Compact', category: 'phone', platform: 'Android', width: 360, height: 800, radius: 28, pxWidth: 1080, pxHeight: 2400 },
  // Tablets
  { id: 'ipad-pro-13', name: 'iPad Pro 13"', category: 'tablet', platform: 'iPadOS', width: 1032, height: 1376, radius: 18, pxWidth: 2064, pxHeight: 2752 },
  { id: 'ipad-pro-11', name: 'iPad Pro 11"', category: 'tablet', platform: 'iPadOS', width: 834, height: 1210, radius: 18, pxWidth: 1668, pxHeight: 2420 },
  { id: 'ipad-air-11', name: 'iPad Air 11"', category: 'tablet', platform: 'iPadOS', width: 820, height: 1180, radius: 18, pxWidth: 1640, pxHeight: 2360 },
  { id: 'ipad-10', name: 'iPad (10th gen)', category: 'tablet', platform: 'iPadOS', width: 820, height: 1180, radius: 18, pxWidth: 1640, pxHeight: 2360 },
  { id: 'ipad-mini', name: 'iPad mini', category: 'tablet', platform: 'iPadOS', width: 744, height: 1133, radius: 18, pxWidth: 1488, pxHeight: 2266 },
  { id: 'galaxy-tab-s9', name: 'Samsung Galaxy Tab S9', category: 'tablet', platform: 'Android', width: 800, height: 1280, radius: 16, pxWidth: 1600, pxHeight: 2560 },
  { id: 'surface-pro', name: 'Microsoft Surface Pro', category: 'tablet', platform: 'Windows', width: 1440, height: 960, radius: 8, pxWidth: 2880, pxHeight: 1920 },
  // Laptops
  { id: 'macbook-air-13', name: 'MacBook Air 13"', category: 'laptop', platform: 'macOS', width: 1280, height: 832, radius: 0, pxWidth: 2560, pxHeight: 1664 },
  { id: 'macbook-air-15', name: 'MacBook Air 15"', category: 'laptop', platform: 'macOS', width: 1440, height: 932, radius: 0, pxWidth: 2880, pxHeight: 1864 },
  { id: 'macbook-pro-14', name: 'MacBook Pro 14"', category: 'laptop', platform: 'macOS', width: 1512, height: 982, radius: 0, pxWidth: 3024, pxHeight: 1964 },
  { id: 'macbook-pro-16', name: 'MacBook Pro 16"', category: 'laptop', platform: 'macOS', width: 1728, height: 1117, radius: 0, pxWidth: 3456, pxHeight: 2234 },
  { id: 'surface-laptop', name: 'Surface Laptop', category: 'laptop', platform: 'Windows', width: 1504, height: 1003, radius: 0, pxWidth: 2256, pxHeight: 1504 },
  { id: 'chromebook', name: 'Chromebook', category: 'laptop', platform: 'ChromeOS', width: 1366, height: 768, radius: 0, pxWidth: 1366, pxHeight: 768 },
  // Desktops & web
  { id: 'desktop-hd', name: 'Desktop HD', category: 'desktop', platform: 'Web', width: 1440, height: 1024, radius: 0, pxWidth: 1440, pxHeight: 1024 },
  { id: 'desktop-1080', name: 'Desktop 1080p', category: 'desktop', platform: 'Web', width: 1920, height: 1080, radius: 0, pxWidth: 1920, pxHeight: 1080 },
  { id: 'imac-24', name: 'iMac 24"', category: 'desktop', platform: 'macOS', width: 2240, height: 1260, radius: 0, pxWidth: 4480, pxHeight: 2520 },
  { id: 'desktop-1280', name: 'Web 1280', category: 'desktop', platform: 'Web', width: 1280, height: 800, radius: 0, pxWidth: 1280, pxHeight: 800 },
  // Watches
  { id: 'apple-watch-ultra', name: 'Apple Watch Ultra 2', category: 'watch', platform: 'watchOS', width: 205, height: 251, radius: 50, rotatable: false, pxWidth: 410, pxHeight: 502 },
  { id: 'apple-watch-46', name: 'Apple Watch 46mm', category: 'watch', platform: 'watchOS', width: 208, height: 248, radius: 50, rotatable: false, pxWidth: 416, pxHeight: 496 },
  { id: 'wear-os-round', name: 'Wear OS (round)', category: 'watch', platform: 'Wear OS', width: 227, height: 227, radius: 114, rotatable: false, pxWidth: 454, pxHeight: 454 },
  // TV
  { id: 'tv-1080', name: 'TV 1080p', category: 'tv', platform: 'TV', width: 1920, height: 1080, radius: 0, rotatable: false, pxWidth: 1920, pxHeight: 1080 },
  { id: 'tv-4k', name: 'TV 4K', category: 'tv', platform: 'TV', width: 3840, height: 2160, radius: 0, rotatable: false, pxWidth: 3840, pxHeight: 2160 },
  // Social & print
  { id: 'instagram-post', name: 'Instagram post', category: 'social', platform: 'Social', width: 1080, height: 1350, radius: 0, pxWidth: 1080, pxHeight: 1350 },
  { id: 'instagram-story', name: 'Story / Reel', category: 'social', platform: 'Social', width: 1080, height: 1920, radius: 0, pxWidth: 1080, pxHeight: 1920 },
  { id: 'social-landscape', name: 'Link preview (OG)', category: 'social', platform: 'Social', width: 1200, height: 630, radius: 0, pxWidth: 1200, pxHeight: 630 },
  { id: 'a4', name: 'A4 (96 dpi)', category: 'social', platform: 'Print', width: 794, height: 1123, radius: 0, pxWidth: 2480, pxHeight: 3508 },
  { id: 'letter', name: 'US Letter (96 dpi)', category: 'social', platform: 'Print', width: 816, height: 1056, radius: 0, pxWidth: 2550, pxHeight: 3300 }
];

const BY_ID = new Map(DEVICE_PRESETS.map(d => [d.id, d]));

/** A preset's natural orientation: phones and tablets portrait, screens landscape. */
export function naturalOrientation(preset) {
  return preset.height >= preset.width ? 'portrait' : 'landscape';
}

/**
 * The preset sized for `orientation` ('portrait' = tall, 'landscape' = wide);
 * without one, its natural orientation. Watches and TVs do not rotate.
 */
export function devicePreset(id, orientation) {
  const d = BY_ID.get(id);
  if (!d) return null;
  const want = d.rotatable === false ? naturalOrientation(d) : (orientation || naturalOrientation(d));
  const long = Math.max(d.width, d.height), short = Math.min(d.width, d.height);
  const pxLong = Math.max(d.pxWidth, d.pxHeight), pxShort = Math.min(d.pxWidth, d.pxHeight);
  const portrait = want === 'portrait';
  return {
    ...d, orientation: want,
    width: portrait ? short : long, height: portrait ? long : short,
    pxWidth: portrait ? pxShort : pxLong, pxHeight: portrait ? pxLong : pxShort
  };
}

/** The frame size and the true screen resolution, e.g. "402×874 pt · 1206×2622 px @3x". */
export function deviceSizeLabel(d) {
  if (!d) return '';
  if (d.platform === 'Print') return `${d.width}×${d.height} px · ${d.pxWidth}×${d.pxHeight} at 300 dpi`;
  // From the long sides, so both orientations show the same ratio.
  const ratio = Math.max(d.pxWidth, d.pxHeight) / Math.max(d.width, d.height);
  if (Math.abs(ratio - 1) < 0.01) return `${d.width}×${d.height} px`;
  const scale = Math.abs(ratio - Math.round(ratio)) < 0.02 ? String(Math.round(ratio)) : String(Number(ratio.toFixed(2)));
  return `${d.width}×${d.height} pt · ${d.pxWidth}×${d.pxHeight} px @${scale}x`;
}

/** Presets grouped by category, optionally filtered by a search string. */
export function groupedDevicePresets(query = '') {
  const q = String(query).trim().toLowerCase();
  return DEVICE_CATEGORIES.map(c => ({
    ...c,
    items: DEVICE_PRESETS.filter(d => d.category === c.id && (!q || `${d.name} ${d.platform} ${d.width}x${d.height} ${d.pxWidth}x${d.pxHeight}`.toLowerCase().includes(q)))
  })).filter(g => g.items.length);
}

/** The preset whose size matches a frame (either orientation), if any. */
export function matchDevicePreset(width, height) {
  const w = Math.round(width), h = Math.round(height);
  for (const d of DEVICE_PRESETS) {
    if ((d.width === w && d.height === h) || (d.rotatable !== false && d.width === h && d.height === w)) {
      return { id: d.id, orientation: h >= w ? 'portrait' : 'landscape' };
    }
  }
  return null;
}
