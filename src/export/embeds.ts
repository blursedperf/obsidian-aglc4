/**
 * Embeds set inline, for what lays a note out as pages (the page preview and every export): an embedded note,
 * section or block becomes its text, with its footnotes; a picture becomes `![[path]]` with the picture's own path
 * in the vault, on a line of its own, for the page to draw. Other embeds (a PDF, audio, a canvas) are left as
 * written. A note embedding itself, and embeds deeper than three, are left out. pagePicture loads a picture for
 * such a page.
 */
import { type App, TFile } from 'obsidian';

/** A line that is only an embed: `![[target|alias]]`. */
const EMBED_LINE = /^\s*!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]\s*$/;
/** A line that is only a Markdown picture: `![alt](path)`. */
const IMAGE_LINE = /^\s*!\[[^\]\n]*\]\(<?([^)>\n]+)>?\)\s*$/;
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']);
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** The note's text without its properties. */
function body(text: string): string {
	return text.replace(FRONTMATTER, '');
}

/** The section under `heading` (to the next heading of its level or higher), heading included. */
export function sectionOf(markdown: string, heading: string): string | null {
	const want = heading.trim().toLowerCase();
	const lines = markdown.split('\n');
	let fence: string | null = null;
	let start = -1;
	let level = 0;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const f = /^\s*(`{3,}|~{3,})/.exec(line);
		if (f) { fence = fence === null ? f[1]! : line.trim().startsWith(fence) ? null : fence; continue; }
		if (fence !== null) continue;
		const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
		if (!h) continue;
		if (start >= 0 && h[1]!.length <= level) return lines.slice(start, i).join('\n');
		if (start < 0 && h[2]!.trim().toLowerCase() === want) { start = i; level = h[1]!.length; }
	}
	return start >= 0 ? lines.slice(start).join('\n') : null;
}

/** The paragraph or list item tagged with `^id` at the end of a line. */
export function blockOf(markdown: string, id: string): string | null {
	if (!id) return null;
	const lines = markdown.split('\n');
	const re = new RegExp(`(?:^|\\s)\\^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
	const idx = lines.findIndex((l) => re.test(l));
	if (idx === -1) return null;
	let start = idx;
	while (start > 0 && lines[start - 1]!.trim() !== '' && !/^#{1,6}\s/.test(lines[start - 1]!)) start--;
	let end = idx;
	while (end + 1 < lines.length && lines[end + 1]!.trim() !== '' && !/^#{1,6}\s/.test(lines[end + 1]!)) end++;
	return lines.slice(start, end + 1).join('\n').replace(re, '').trim();
}

/** `part` of `whole` with the footnote definitions it refers to (from `whole`) added at its end. */
export function withFootnotes(part: string, whole: string): string {
	if (part === whole) return part;
	const ids = new Set<string>();
	for (const m of part.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) ids.add(m[1]!);
	if (ids.size === 0) return part;
	const lines = whole.split('\n');
	const defs: string[] = [];
	for (const id of ids) {
		if (part.split('\n').some((l) => l.startsWith(`[^${id}]:`))) continue;
		const i = lines.findIndex((l) => l.startsWith(`[^${id}]:`));
		if (i === -1) continue;
		let end = i + 1;
		while (end < lines.length && (/^(?: {2,}|\t)\S/.test(lines[end]!) || (lines[end]!.trim() === '' && /^(?: {2,}|\t)\S/.test(lines[end + 1] ?? '')))) end++;
		defs.push(lines.slice(i, end).join('\n'));
	}
	return defs.length ? `${part.trimEnd()}\n\n${defs.join('\n')}\n` : part;
}

/** `markdown` with each embed on a line of its own set inline (see above). */
export async function expandEmbeds(app: App, markdown: string, sourcePath: string): Promise<string> {
	let n = 0;
	const expand = async (text: string, from: string, depth: number, seen: Set<string>): Promise<string> => {
		const out: string[] = [];
		let fence: string | null = null;
		for (const line of text.split('\n')) {
			const f = /^\s*(`{3,}|~{3,})/.exec(line);
			if (f) fence = fence === null ? f[1]! : line.trim().startsWith(fence) ? null : fence;
			const m = fence === null && !f ? EMBED_LINE.exec(line) ?? IMAGE_LINE.exec(line) : null;
			if (!m) { out.push(line); continue; }
			let target: string;
			try { target = decodeURI(m[1]!.trim()); } catch { out.push(line); continue; }
			const hash = target.search(/[#^]/);
			const dest = app.metadataCache.getFirstLinkpathDest(hash === -1 ? target : target.slice(0, hash), from);
			if (!(dest instanceof TFile)) { out.push(line); continue; }
			if (IMAGE_EXTENSIONS.has(dest.extension.toLowerCase())) { out.push(`![[${dest.path}]]`); continue; }
			if (dest.extension !== 'md' || !EMBED_LINE.test(line)) { out.push(line); continue; }
			if (depth >= 3 || seen.has(dest.path)) continue;
			const whole = body(await app.vault.cachedRead(dest));
			let part: string | null = whole;
			if (hash !== -1 && target[hash + 1] === '^') part = blockOf(whole, target.slice(hash + 2).trim());
			else if (hash !== -1) part = sectionOf(whole, target.slice(hash + 1));
			if (part === null) continue;
			// Its footnotes take labels of their own, so they never meet the note's ("[^1]" in both).
			const tag = `e${++n}`;
			const inner = withFootnotes(part, whole).replace(/\[\^([^\]\s]+)\]/g, (_s, id: string) => `[^${tag}-${id}]`);
			out.push(await expand(inner.trim(), dest.path, depth + 1, new Set([...seen, dest.path])));
		}
		return out.join('\n');
	};
	return expand(markdown, sourcePath, 0, new Set([sourcePath]));
}

/** A picture as pages need it: PNG, JPEG or GIF bytes (other kinds turned into PNG) and its size in pixels. */
export interface PagePicture {
	data: Uint8Array;
	type: 'png' | 'jpg' | 'gif';
	width: number;
	height: number;
	/** The same bytes as a data: URL, for a page drawn in HTML (which must stand alone and is printed offline). */
	url: string;
}

/** Pictures loaded, by path, while unchanged (a page preview is drawn again as you type). */
const pictureCache = new Map<string, { mtime: number; picture: PagePicture | null }>();

/** A picture in the vault, for a page (Word takes PNG, JPEG and GIF); null if it cannot be read. */
export async function pagePicture(app: App, path: string): Promise<PagePicture | null> {
	const file = app.vault.getFileByPath(path);
	if (!file) return null;
	const cached = pictureCache.get(path);
	if (cached && cached.mtime === file.stat.mtime) return cached.picture;
	let picture: PagePicture | null = null;
	try {
		let data = new Uint8Array(await app.vault.readBinary(file));
		const ext = file.extension.toLowerCase();
		const bitmap = await createImageBitmap(new Blob([data]));
		let type: PagePicture['type'] = ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'gif' ? 'gif' : 'png';
		if (!['png', 'jpg', 'jpeg', 'gif'].includes(ext)) {
			// WebP, SVG, BMP and the rest: drawn again as PNG, which Word and every browser read.
			const canvas = document.createElement('canvas');
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
			if (!blob) throw new Error('it could not be drawn as PNG');
			data = new Uint8Array(await blob.arrayBuffer());
			type = 'png';
		}
		const blob = new Blob([data], { type: `image/${type === 'jpg' ? 'jpeg' : type}` });
		const url = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result as string);
			reader.onerror = () => reject(reader.error ?? new Error('read failed'));
			reader.readAsDataURL(blob);
		});
		picture = { data, type, width: bitmap.width, height: bitmap.height, url };
		bitmap.close();
	} catch (e) {
		console.warn(`The picture ${path} could not be read`, e);
	}
	pictureCache.set(path, { mtime: file.stat.mtime, picture });
	return picture;
}
