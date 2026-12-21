/**
 * Built-in marker icons: white glyphs on a 24×24 grid, drawn inside the coloured marker circle.
 * A file at `_worldbuilder/assets/icons/<name>.svg` (or .png) replaces one for that world only,
 * and a file with a new name adds an icon that schemas can use (design §4.9).
 */
const S = (body: string, fill = false) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="${fill ? "#fff" : "none"}" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const BUILTIN_ICONS: Record<string, string> = {
  pin: S(`<path d="M12 21s-6-6.2-6-11a6 6 0 0 1 12 0c0 4.8-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>`),
  flag: S(`<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>`),
  city: S(`<path d="M3 21h18"/><path d="M5 21V10l4-3v14"/><path d="M9 21V5h6v16"/><path d="M15 21V11h4v10"/>`),
  castle: S(`<path d="M4 21V9h2V6h2v3h2V6h4v3h2V6h2v3h2v12z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>`),
  crown: S(`<path d="M3 8l4 5 5-8 5 8 4-5-2 11H5z"/>`),
  tower: S(`<path d="M8 21l1-12h6l1 12z"/><path d="M7 9V5h2v2h2V5h2v2h2V5h2v4z"/>`),
  ruin: S(`<path d="M4 21h16"/><path d="M6 21V9l2 2V7"/><path d="M12 21v-6"/><path d="M16 21V8l2-2v15"/>`),
  mountain: S(`<path d="M2 20l7-12 4 6 3-4 6 10z"/>`),
  tree: S(`<path d="M12 3l6 9h-3l4 6H5l4-6H6z"/><path d="M12 18v3"/>`),
  anchor: S(`<circle cx="12" cy="5" r="2"/><path d="M12 7v14"/><path d="M5 13a7 7 0 0 0 14 0"/><path d="M9 10h6"/>`),
  skull: S(`<path d="M5 11a7 7 0 1 1 14 0v3l-2 1v4H7v-4l-2-1z"/><circle cx="9.5" cy="11" r="1.5"/><circle cx="14.5" cy="11" r="1.5"/>`),
  person: S(`<circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>`),
  banner: S(`<path d="M6 3h12v15l-6-3-6 3z"/>`),
  swords: S(`<path d="M4 4l10 10"/><path d="M20 4L10 14"/><path d="M6 16l-2 2 2 2 2-2"/><path d="M18 16l2 2-2 2-2-2"/>`),
  star: S(`<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>`),
  scroll: S(`<path d="M7 4h11a2 2 0 0 1 0 4h-2v10a2 2 0 0 1-2 2H6a2 2 0 0 1 0-4h1z"/><path d="M10 9h4"/><path d="M10 13h4"/>`),
  map: S(`<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14"/><path d="M15 6v14"/>`),
  gem: S(`<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18"/>`),
  paw: S(`<circle cx="7" cy="9" r="1.6"/><circle cx="11" cy="6" r="1.6"/><circle cx="15" cy="6.5" r="1.6"/><circle cx="18" cy="10" r="1.6"/><path d="M8 18c0-3 2-6 4.5-6s4.5 3 4.5 5.5c0 2-2 2.5-4.5 1.5-2 1-4.5 1-4.5-1z"/>`),
  shield: S(`<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>`),
  dice: S(`<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1" fill="#fff"/><circle cx="15" cy="15" r="1" fill="#fff"/><circle cx="12" cy="12" r="1" fill="#fff"/>`),
  boot: S(`<path d="M7 3h6v9l6 3v5H5v-4l2-1z"/>`),
  wave: S(`<path d="M2 12c3-4 5-4 8 0s5 4 8 0 3-2 4-1"/><path d="M2 18c3-4 5-4 8 0s5 4 8 0 3-2 4-1"/>`),
  temple: S(`<path d="M3 9l9-5 9 5z"/><path d="M5 9v9"/><path d="M10 9v9"/><path d="M14 9v9"/><path d="M19 9v9"/><path d="M3 21h18"/>`),
  mug: S(`<path d="M5 6h11v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M16 9h2a2 2 0 0 1 0 6h-2"/>`),
  gate: S(`<path d="M4 21V7l8-4 8 4v14"/><path d="M9 21v-6a3 3 0 0 1 6 0v6"/>`),
  fish: S(`<path d="M3 12c4-5 10-5 14 0-4 5-10 5-14 0z"/><path d="M17 12l4-3v6z"/>`),
  house: S(`<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>`),
  tent: S(`<path d="M3 20L12 4l9 16z"/><path d="M12 20l-3-6h6z"/>`),
  cave: S(`<path d="M2 20c2-9 6-14 10-14s8 5 10 14z"/><path d="M9 20c0-4 1.5-6 3-6s3 2 3 6"/>`),
  dot: S(`<circle cx="12" cy="12" r="3" fill="#fff"/>`),
  link: S(`<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>`),
  rings: S(`<circle cx="9" cy="14" r="5"/><circle cx="15" cy="10" r="5"/>`),
};

export const BUILTIN_ICON_NAMES = Object.keys(BUILTIN_ICONS).sort();

export const ICON_FOLDER = "_worldbuilder/assets/icons";

/** Icon file names override built-ins by name: castle.svg or castle.png. */
export const iconNameOf = (path: string) => path.split("/").pop()!.replace(/\.(svg|png|webp|jpe?g)$/i, "");

const builtinUrl = new Map<string, string>();
export function builtinIconUrl(name: string): string | undefined {
  const svg = BUILTIN_ICONS[name];
  if (!svg) return undefined;
  let u = builtinUrl.get(name);
  if (!u) { u = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); builtinUrl.set(name, u); }
  return u;
}
