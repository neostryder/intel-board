import type { RequestScope } from './gate';
import { reject, representation, requireItem } from './http';
import { escape, registry, setting } from './ports';
import type { Row } from './ports';
import { Reader } from './read';

const guide = '# Intel\n\nIntel tracks technologies, concepts, sources, and assessments.\n\n- Public board: /\n- Source directory: /sources\n- Arena directory: /arenas\n- API: /api/v1/entries\n- Client tools: /mcp\n';
const detailGuide = '\nEntry representations are available at /e/{slug}.json and /e/{slug}.md. The service endpoints require scoped credentials. The API returns caller-scoped data and requires sign-in or human verification.\n';
const encode = (value: unknown) => encodeURIComponent(String(value));
const jsonType = 'application/json; charset=utf-8';
const htmlType = 'text/html; charset=utf-8';
const publicPrincipal = { tier: 'public' as const };

interface PageMeta { title: string; description: string; canonical: string; image?: string; schema: Row }
interface Renderer {
  page(meta: PageMeta): string;
  card(title: string, description: string, site: string, kind: string, tokens: string): string;
  markdown(entry: Row): string;
}

const lines = (text: string, width: number, max: number) => {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = '';
      if (lines.length >= max) break;
    }
    line += (line ? ' ' : '') + word.slice(0, width);
  }
  if (line && lines.length < max) lines.push(line);
  return lines;
};

export const renderers = registry<Renderer, RequestScope>();
renderers.register('codex', () => ({
  page(meta) {
    const name = escape(meta.title);
    const description = escape(meta.description);
    const canonical = escape(meta.canonical);
    const image = meta.image ? '<meta property="og:image" content="' + escape(meta.image) + '"><meta name="twitter:image" content="' + escape(meta.image) + '">' : '';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title><meta name="description" content="${description}"><link rel="canonical" href="${canonical}"><meta property="og:type" content="website"><meta property="og:title" content="${name}"><meta property="og:description" content="${description}"><meta property="og:url" content="${canonical}"><meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${name}"><meta name="twitter:description" content="${description}">${image}<script type="application/ld+json">${JSON.stringify(meta.schema).replace(/</g, '\\u003c')}</script></head><body></body></html>`;
  },
  card(title, description, site, kind, tokens) {
    const dark = tokens.match(/\[data-theme="dark"\]\s*\{([^}]+)\}/)?.[1] ?? '';
    const colors = new Map([...dark.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([, key, value]) => [key, value]));
    const font = (name: string, fallback: string) => tokens.match(new RegExp('--' + name + ':\\s*([\\w ,"_-]+);'))?.[1] ?? fallback;
    const text = (values: string[], y: number, gap: number) => values.map((line, i) => `<tspan x="86" y="${y + i * gap}">${escape(line)}</tspan>`).join('');
    const color = (name: string) => colors.get(name) ?? 'CanvasText';
    const heading = lines(title, 20, 2);
    const rule = 236 + (heading.length - 1) * 80 + 42;
    // The radar motif repeats the board's ring order, so the artwork reads as Intel without a screenshot.
    const rings = [64, 112, 150, 182, 206].map((r, i) => `<circle cx="960" cy="315" r="${r}" class="ring${i % 2 ? ' dash' : ''}"/>`).join('');
    const points = [[912, 282, 9], [1006, 344, 6], [884, 380, 6], [1050, 222, 5], [858, 196, 5], [1094, 402, 4], [990, 150, 4]]
      .map(([x, y, r], i) => i ? `<circle cx="${x}" cy="${y}" r="${r}" class="${i < 3 ? 'point' : 'point hollow'}"/>` : `<circle cx="${x}" cy="${y}" r="17" class="halo"/><circle cx="${x}" cy="${y}" r="${r}" class="point"/>`).join('');
    const mark = '<g transform="translate(86 92) scale(1.25)"><rect width="30" height="30" rx="5" class="tile"/><circle cx="15" cy="15" r="11" class="mark"/><circle cx="15" cy="15" r="7" class="mark dash"/><path d="M15 3v24M3 15h24" class="mark"/><circle cx="15" cy="15" r="3.2" class="core"/></g>';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" role="img" aria-label="${escape(title)}"><defs><radialGradient id="glow" cx="80%" cy="50%" r="55%"><stop offset="0" stop-color="${color('accent')}" stop-opacity=".16"/><stop offset="1" stop-color="${color('accent')}" stop-opacity="0"/></radialGradient><clipPath id="inside"><rect x="47" y="47" width="1106" height="536"/></clipPath></defs><style>.background{fill:${colors.get('bg') ?? 'Canvas'}}.frame{stroke:${colors.get('line') ?? 'CanvasText'};fill:none}.title{fill:${colors.get('fg') ?? 'CanvasText'};font:italic 600 74px ${font('serif', 'serif')}}.body{fill:${colors.get('muted') ?? 'CanvasText'};font:32px ${font('body', 'sans-serif')}}.label{fill:${colors.get('accent') ?? 'CanvasText'};font:600 22px ${font('mono', 'monospace')};letter-spacing:4px}.ring,.axis{fill:none;stroke:${color('line')};stroke-width:2}.dash{stroke-dasharray:6 8}.point{fill:${color('accent')}}.hollow{fill:none;stroke:${color('accent')};stroke-width:3}.halo{fill:none;stroke:${color('accent')};stroke-width:3;opacity:.55}.gem{fill:${color('accent')}}.rule{stroke:${color('accent')};stroke-width:2}.tile{fill:${color('accent-fill')}}.mark{fill:none;stroke:${color('on-fill')};stroke-width:1.4}.core{fill:${color('on-fill')}}</style><rect width="1200" height="630" class="background"/><g clip-path="url(#inside)"><rect width="1200" height="630" fill="url(#glow)"/>${rings}<path d="M960 95v440M740 315h440" class="axis"/>${points}</g><rect x="38" y="38" width="1124" height="554" class="frame"/><rect x="47" y="47" width="1106" height="536" class="frame"/><path d="m600 31 7 7-7 7-7-7z" class="gem"/><path d="m600 585 7 7-7 7-7-7z" class="gem"/>${mark}<text x="138" y="122" class="label">${escape(site.toUpperCase() + ' / ' + kind.toUpperCase().replaceAll('_', ' '))}</text><text class="title">${text(heading, 236, 80)}</text><path d="M86 ${rule}h120M262 ${rule}h120" class="rule"/><path d="m234 ${rule - 9} 9 9-9 9-9-9z" class="gem"/><circle cx="214" cy="${rule}" r="3" class="gem"/><circle cx="254" cy="${rule}" r="3" class="gem"/><text class="body">${text(lines(description, 38, 3), rule + 64, 44)}</text></svg>`;
  },
  markdown(entry) {
    const facts = (entry.facts as Row[]).map(fact => '- ' + fact.key + ': ' + fact.value + ' (' + fact.verification + ')').join('\n');
    return '# ' + entry.name + '\n\n' + entry.summary + '\n\n' + entry.body_md + (facts ? '\n\n## Facts\n\n' + facts : '') + '\n';
  },
}));

export async function discovery(scope: RequestScope, reader: Reader) {
  const { request, url, ports, principal, meta } = scope;
  const pathname = url.pathname;
  const origin = new URL(setting(ports.env, 'SITE_ORIGIN', url.origin)).origin;
  const site = setting(ports.env, 'SITE_NAME', 'Intel');
  const renderer = renderers.select(setting(ports.env, 'RENDERER', 'codex'), scope);
  const send = (content: string, type: string) => representation(request, meta ? publicPrincipal : principal, content, type);
  const text = 'text/plain; charset=utf-8';
  if (pathname === '/robots.txt') return send('User-agent: *\nDisallow: /api/\nDisallow: /auth/\nDisallow: /me\nSitemap: ' + origin + '/sitemap.xml\n', text);
  if (pathname === '/llms.txt' || pathname === '/llms-full.txt') return send(guide + (pathname === '/llms-full.txt' ? detailGuide : ''), text);
  const publicReader = new Reader(ports.storage, publicPrincipal);
  if (pathname === '/sitemap.xml') {
    const board = await publicReader.board();
    const paths = ['/', '/sources', '/arenas', ...board.entries.filter(row => row.kind !== 'release').map(row => '/e/' + encode(row.slug)), ...board.arenas.map(row => '/arena/' + encode(row.slug))];
    return send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + paths.map(path => '<url><loc>' + escape(origin + path) + '</loc></url>').join('') + '</urlset>', 'application/xml; charset=utf-8');
  }
  const og = pathname.match(/^\/og\/([a-z0-9-]+)\.svg$/);
  if (og) {
    const row = requireItem((await publicReader.board()).entries.find(row => row.slug === og[1]));
    const asset = await ports.env.ASSETS?.fetch(new Request(new URL('/tokens.css', url)));
    const tokens = asset?.ok && asset.headers.get('Content-Type')?.includes('text/css') ? await asset.text() : '';
    return send(renderer.card(String(row.name), String(row.summary), site, String(row.kind), tokens), 'image/svg+xml; charset=utf-8');
  }
  const alternate = pathname.match(/^\/e\/([a-z0-9-]+)\.(json|md)$/);
  if (alternate) {
    if (meta) reject(404, 'Route not found');
    const row = requireItem((await reader.board()).entries.find(row => row.slug === alternate[1]));
    return alternate[2] === 'json' ? send(JSON.stringify(row), jsonType) : send(renderer.markdown(row), text);
  }
  const route = pathname.match(/^\/(e|arena)\/([a-z0-9-]+)$/);
  const topLevel = ['/', '/sources', '/arenas'].includes(pathname);
  if (meta && !topLevel && !route) reject(404, 'Route not found');
  if (!topLevel && !route) return undefined;
  const board = route ? await publicReader.board() : null;
  const item = route && board ? (route[1] === 'e' ? board.entries : board.arenas).find(row => row.slug === route[2]) : undefined;
  if (meta && route && !item) reject(404, 'Record not found');
  if (route && !item) return undefined;
  const title = String(item?.name ?? (pathname === '/sources' ? 'Sources' : pathname === '/arenas' ? 'Arenas' : site));
  const description = String(item?.summary ?? item?.description ?? 'A technology and idea tracker with sources, assessments, and changes.');
  const canonical = origin + pathname;
  const image = route?.[1] === 'e' ? origin + '/og/' + encode(item?.slug) + '.svg' : undefined;
  const schema = { '@context': 'https://schema.org', '@type': route?.[1] === 'e' ? 'TechArticle' : 'WebPage', name: title, description, url: canonical, ...(image ? { image } : {}) };
  if (meta) return send(renderer.page({ title: title === site ? site : title + ' | ' + site, description, canonical, image, schema }), htmlType);
  if (!ports.env.ASSETS) return undefined;
  const index = await ports.env.ASSETS.fetch(new Request(new URL('/index.html', url), { method: 'GET' }));
  if (!index.ok || !index.headers.get('Content-Type')?.includes('text/html')) return undefined;
  const fallback = await index.text();
  const head = renderer.page({ title: title === site ? site : title + ' | ' + site, description, canonical, image, schema }).match(/<head>([\s\S]*)<\/head>/)?.[1] ?? '';
  return send(fallback.replace(/<title>[\s\S]*?<\/title>\s*<meta name="description" content="[^"]*">/, () => head.replace('<meta charset="utf-8">', '')), htmlType);
}
