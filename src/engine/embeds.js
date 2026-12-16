/**
 * Embeds: YouTube, Vimeo, Lottie, Rive and video files as layers.
 *
 * An embed is a rectangle with `embed: { kind, url, id, autoplay, loop, muted }`.
 * On the canvas it shows a poster (YouTube thumbnail, or a labelled card);
 * in the prototype player and in exported code it plays for real.
 */

export const EMBED_KINDS = {
  youtube: { label: 'YouTube', color: '#ff0033' },
  vimeo: { label: 'Vimeo', color: '#1ab7ea' },
  lottie: { label: 'Lottie', color: '#00ddb3' },
  rive: { label: 'Rive', color: '#f0f0f0' },
  video: { label: 'Video', color: '#94a3b8' }
};

// Pinned player versions, loaded only when a prototype uses them.
export const PLAYER_SCRIPTS = {
  lottie: 'https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie_light.min.js',
  rive: 'https://cdn.jsdelivr.net/npm/@rive-app/canvas@2.21.6/rive.js'
};

/** Recognises an embeddable URL. Returns null for anything else. */
export function parseEmbedUrl(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/^www\.|^m\./, '');
  const path = url.pathname;

  if (host === 'youtu.be' || host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
    const id = host === 'youtu.be' ? path.slice(1).split('/')[0]
      : url.searchParams.get('v') || (path.match(/^\/(?:embed|shorts|live|v)\/([\w-]{6,})/) || [])[1];
    if (!id || !/^[\w-]{6,20}$/.test(id)) return null;
    const start = parseInt(url.searchParams.get('t') || url.searchParams.get('start') || '0', 10) || 0;
    return {
      kind: 'youtube', id, url: `https://www.youtube.com/watch?v=${id}`, start,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`,
      poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, aspect: 16 / 9
    };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = (path.match(/(\d{6,})/) || [])[1];
    if (!id) return null;
    return { kind: 'vimeo', id, url: `https://vimeo.com/${id}`, embedUrl: `https://player.vimeo.com/video/${id}`, poster: null, aspect: 16 / 9 };
  }
  if (/\.json(\?|$)/i.test(path) || /lottiefiles\.com$/.test(host) || /\.lottie(\?|$)/i.test(path)) {
    return { kind: 'lottie', url: url.href, embedUrl: url.href, poster: null, aspect: 1 };
  }
  if (/\.riv(\?|$)/i.test(path) || host.endsWith('rive.app')) {
    return { kind: 'rive', url: url.href, embedUrl: url.href, poster: null, aspect: 1 };
  }
  if (/\.(mp4|webm|mov|m4v|ogg)(\?|$)/i.test(path)) {
    return { kind: 'video', url: url.href, embedUrl: url.href, poster: null, aspect: 16 / 9 };
  }
  return null;
}

/** Node overrides for an embed layer of the given width, placed at (x, y). */
export function embedNodeSpec(info, { x = 0, y = 0, width = 560 } = {}) {
  const height = Math.round(width / (info.aspect || 16 / 9));
  const meta = EMBED_KINDS[info.kind];
  return {
    name: `${meta.label} embed`,
    transform: { x, y, width, height },
    style: {
      fills: info.poster
        ? [{ type: 'solid', color: '#000000', opacity: 1 }, { type: 'image', url: info.poster, scaleMode: 'fill', opacity: 1 }]
        : [{ type: 'solid', color: '#0b1220', opacity: 1 }],
      cornerRadius: 12
    },
    embed: {
      kind: info.kind, url: info.url, embedUrl: info.embedUrl, id: info.id || null, start: info.start || 0,
      autoplay: info.kind !== 'youtube' && info.kind !== 'vimeo', loop: info.kind === 'lottie' || info.kind === 'rive', muted: true
    }
  };
}

/** The HTML that plays an embed (prototype player, Copy as React, exports). */
export function embedHtml(embed, { jsx = false } = {}) {
  const e = embed || {};
  const attr = jsx ? { cls: 'className', allow: 'allow', full: 'allowFullScreen', style: 'style={{ width: "100%", height: "100%", border: 0 }}' } : { cls: 'class', allow: 'allow', full: 'allowfullscreen', style: 'style="width:100%;height:100%;border:0"' };
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  if (e.kind === 'youtube' || e.kind === 'vimeo') {
    const sep = e.embedUrl.includes('?') ? '&' : '?';
    const params = [e.autoplay ? 'autoplay=1' : '', e.muted ? 'mute=1&muted=1' : '', e.loop && e.id ? `loop=1&playlist=${e.id}` : ''].filter(Boolean).join('&');
    return `<iframe src="${esc(e.embedUrl + (params ? sep + params : ''))}" title="${esc(EMBED_KINDS[e.kind].label)} video" ${attr.allow}="autoplay; encrypted-media; picture-in-picture; fullscreen" ${attr.full} ${attr.style}></iframe>`;
  }
  if (e.kind === 'video') {
    return `<video src="${esc(e.url)}" ${e.autoplay ? 'autoPlay ' : ''}${e.loop ? 'loop ' : ''}${e.muted ? 'muted ' : ''}playsInline controls ${jsx ? 'style={{ width: "100%", height: "100%", objectFit: "cover" }}' : 'style="width:100%;height:100%;object-fit:cover"'}></video>`.replace(/autoPlay/g, jsx ? 'autoPlay' : 'autoplay').replace(/playsInline/g, jsx ? 'playsInline' : 'playsinline');
  }
  if (e.kind === 'lottie') {
    return jsx
      ? `{/* npm i lottie-react */}\n<Lottie path="${esc(e.url)}" loop={${!!e.loop}} autoplay={${e.autoplay !== false}} style={{ width: "100%", height: "100%" }} />`
      : `<div data-lottie="${esc(e.url)}" data-loop="${!!e.loop}" data-autoplay="${e.autoplay !== false}" style="width:100%;height:100%"></div>`;
  }
  if (e.kind === 'rive') {
    return jsx
      ? `{/* npm i @rive-app/react-canvas */}\n<RiveComponent src="${esc(e.url)}" style={{ width: "100%", height: "100%" }} />`
      : `<canvas data-rive="${esc(e.url)}" style="width:100%;height:100%"></canvas>`;
  }
  return '';
}

/**
 * Runs inside the prototype player: mounts real players for embed layers.
 * Kept as a plain function so it can be stringified into the player page.
 */
export function embedPlayerRuntime(scripts) {
  const loaded = {};
  const load = (src) => loaded[src] || (loaded[src] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(s);
  }));
  window.mountEmbed = function mountEmbed(element, embed, html) {
    element.style.overflow = 'hidden';
    element.innerHTML = html;
    if (embed.kind === 'lottie') {
      const box = element.querySelector('[data-lottie]');
      load(scripts.lottie).then(() => {
        window.lottie.loadAnimation({ container: box, renderer: 'svg', loop: !!embed.loop, autoplay: embed.autoplay !== false, path: embed.url });
      }).catch(() => { box.textContent = 'Lottie animation could not load (offline?)'; });
    } else if (embed.kind === 'rive') {
      const canvas = element.querySelector('canvas');
      canvas.width = element.clientWidth * (window.devicePixelRatio || 1);
      canvas.height = element.clientHeight * (window.devicePixelRatio || 1);
      load(scripts.rive).then(() => {
        const r = new window.rive.Rive({ src: embed.url, canvas, autoplay: embed.autoplay !== false, onLoad: () => r.resizeDrawingSurfaceToCanvas() });
      }).catch(() => { canvas.replaceWith(Object.assign(document.createElement('div'), { textContent: 'Rive animation could not load (offline?)' })); });
    }
  };
}
