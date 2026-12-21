import { ItemView, MarkdownView, type TFile, type WorkspaceLeaf, debounce } from 'obsidian';
import { addToolbar } from '../ui';
import type { ExportOptions } from '../export/docx';
import { PAGE } from './metrics';
import { NotLaidOutError, type PreviewLayout, blockWords, layoutNote, renderPages } from './preview';
import { type PreviewTarget, noteSource, paragraphSource, plainWords, previewTarget } from './sync';

export const PAGE_PREVIEW_VIEW = 'aglc4-page-preview';

export interface PreviewHost {
	/** The note's text and options as its pages show it (embeds set inline, pictures loaded). */
	forPages(file: TFile, markdown: string): Promise<{ markdown: string; options: ExportOptions }>;
	/** Whether the plugin works in the note. */
	enabled(file: TFile): boolean;
	/** Go to `offset` in the note: in its footnote's text (in the footnote pane, if footnotes are written there) or in the body. */
	open(file: TFile, offset: number, inNote: boolean): void;
}

type Zoom = 'fit' | number;

/**
 * Shows the active note as Word will paginate it: A4 pages with footnotes at the bottom of each page.
 * Follows the active note and re-renders as you type.
 */
export class PagePreviewView extends ItemView {
	private file: TFile | null = null;
	private zoom: Zoom = 'fit';
	private pagesEl!: HTMLElement;
	private measureEl!: HTMLElement;
	private infoEl!: HTMLElement;
	private generation = 0;
	private readonly refresh = debounce(() => { void this.render(); }, 500, true);
	/** Watches for the pane to be laid out, when a render had to wait for it. */
	private waiting: ResizeObserver | null = null;
	/** The pages drawn last, and each paragraph's words (to match the cursor's paragraph). */
	private layout: PreviewLayout | null = null;
	private words: string[] = [];
	/** The place in the note the cursor was last at, shown once the pages are drawn. */
	private target: PreviewTarget | null = null;

	constructor(leaf: WorkspaceLeaf, private host: PreviewHost) {
		super(leaf);
	}

	getViewType(): string { return PAGE_PREVIEW_VIEW; }
	getDisplayText(): string { return this.file ? `Pages: ${this.file.basename}` : 'Page preview'; }
	getIcon(): string { return 'files'; }

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass('aglc-pv-view');

		// The shared toolbar, on the line under the tab: how many pages and footnotes, then zoom (as Bluebook's preview).
		const bar = addToolbar(root, 'Page preview');
		bar.el.addClass('aglc-pv-toolbar');
		this.infoEl = bar.addText('', 'aglc-pv-info');
		bar.addSpacer();
		const button = (icon: string, label: string, onClick: () => void) => bar.addButton({ icon, label, iconOnly: true, onClick });
		button('zoom-out', 'Zoom out', () => this.setZoom(this.currentScale() / 1.25));
		button('zoom-in', 'Zoom in', () => this.setZoom(this.currentScale() * 1.25));
		button('maximize', 'Fit the page width', () => this.setZoom('fit'));
		button('refresh-cw', 'Refresh', () => { void this.render(); });

		const scroller = root.createDiv({ cls: 'aglc-pv-scroller' });
		this.pagesEl = scroller.createDiv({ cls: 'aglc-pv-pages' });
		this.pagesEl.setAttribute('aria-label', 'Pages. Click a paragraph or footnote to go to it in the note.');
		this.registerDomEvent(this.pagesEl, 'click', (e) => this.goTo(e));
		// Paragraphs are measured off screen at the real page width.
		this.measureEl = root.createDiv();

		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.followActive()));
		// Another note opened in the same tab (a link followed, say) changes no tab, but is the note to show.
		this.registerEvent(this.app.workspace.on('file-open', () => this.followActive()));
		this.registerEvent(this.app.workspace.on('editor-change', (_e, info) => {
			if (info.file && info.file === this.file) this.refresh();
		}));
		this.registerEvent(this.app.vault.on('modify', (f) => { if (f === this.file) this.refresh(); }));
		this.registerEvent(this.app.vault.on('delete', (f) => { if (this.file && f === this.file) this.moveOn(this.file); }));
		this.registerEvent(this.app.vault.on('rename', (f) => { if (f === this.file) (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.(); }));
		// The note closed everywhere: its pages are no longer shown, and another open note's are.
		this.registerEvent(this.app.workspace.on('layout-change', () => {
			if (this.file && !this.isOpen(this.file)) this.moveOn(this.file);
		}));
		this.registerEvent(this.app.workspace.on('resize', () => this.applyZoom()));
		this.followActive();
	}

	async onClose(): Promise<void> {
		this.refresh.cancel();
		this.waiting?.disconnect();
		this.waiting = null;
		this.contentEl.empty();
	}

	private followActive() {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file ?? null;
		if (file && file !== this.file) {
			this.file = file;
			this.target = null;
			void this.render();
		} else if (!this.file) {
			this.clear();
		}
	}

	/**
	 * The note shown has closed or been deleted: show the open note used most recently instead, or no pages if
	 * there is none.
	 */
	private moveOn(gone: TFile) {
		let next: MarkdownView | null = null;
		let time = -1;
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			const at = (leaf as unknown as { activeTime?: number }).activeTime ?? 0;
			if (leaf.view instanceof MarkdownView && leaf.view.file && leaf.view.file !== gone && at > time) { next = leaf.view; time = at; }
		}
		this.clear();
		if (next?.file) {
			this.file = next.file;
			void this.render();
		}
	}

	private isOpen(file: TFile): boolean {
		return this.app.workspace.getLeavesOfType('markdown').some((l) => l.view instanceof MarkdownView && l.view.file === file);
	}

	/** Show no pages, with a word on why. */
	private clear(message = 'Open a note to preview its pages.') {
		this.file = null;
		this.layout = null;
		this.target = null;
		this.pagesEl.empty();
		this.infoEl.setText(message);
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
	}

	/**
	 * The cursor moved to `offset` in `file` (with text `text`): show that place in the pages, scrolling only
	 * if it is out of sight.
	 */
	follow(file: TFile, text: string, offset: number) {
		if (file !== this.file) return;
		this.target = previewTarget(text, offset);
		this.reveal();
	}

	/** The window (paragraph or footnote) for the cursor's place, scrolled into view and marked. */
	private reveal() {
		const t = this.target;
		if (!t || !this.layout) return;
		let el: HTMLElement | null = null;
		if (t.inNote && t.note !== null) {
			el = this.pagesEl.querySelector<HTMLElement>(`.aglc-pv-clip[data-note="${t.note}"]`);
		} else {
			const want = t.words?.slice(0, 40);
			// The paragraph whose words start with the line's; a shorter one (a heading, say) only if it is the whole line.
			const block = want ? this.words.findIndex((w) => w.length > 0 && (w.startsWith(want) || (t.words === w))) : -1;
			if (block >= 0) el = this.pagesEl.querySelector<HTMLElement>(`.aglc-pv-clip[data-block="${block}"]`);
			// A paragraph not found by its words: its last footnote reference.
			if (!el && t.note !== null) el = this.pagesEl.querySelector<HTMLElement>(`.aglc-pv-ref[data-note="${t.note}"]`)?.closest<HTMLElement>('.aglc-pv-clip') ?? null;
		}
		this.pagesEl.querySelectorAll('.aglc-pv-current').forEach((x) => x.removeClass('aglc-pv-current'));
		if (!el) return;
		el.addClass('aglc-pv-current');
		const box = el.getBoundingClientRect();
		const view = this.pagesEl.parentElement!.getBoundingClientRect();
		if (box.top < view.top || box.bottom > view.bottom) el.scrollIntoView({ block: box.height > view.height ? 'start' : 'center' });
	}

	/** A click on the pages: go to that paragraph or footnote in the note. */
	private goTo(e: MouseEvent) {
		const file = this.file;
		const node = e.target as Node | null;
		const target = node?.instanceOf(HTMLElement) ? node : null;
		if (!file || !target) return;
		let text: string | null = null;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (text === null && leaf.view instanceof MarkdownView && leaf.view.file === file) text = leaf.view.editor.getValue();
		});
		if (text === null) return;
		const md: string = text;
		const ref = target.closest<HTMLElement>('.aglc-pv-ref');
		const clip = target.closest<HTMLElement>('.aglc-pv-clip');
		if (ref?.dataset.note !== undefined) {
			const at = noteSource(md, Number(ref.dataset.note));
			if (at) this.host.open(file, at.ref, false);
		} else if (clip?.dataset.note !== undefined) {
			const at = noteSource(md, Number(clip.dataset.note));
			if (at) this.host.open(file, at.content, true);
		} else if (clip?.dataset.block !== undefined) {
			const words = this.words[Number(clip.dataset.block)];
			const at = words ? paragraphSource(md, words) : null;
			if (at !== null) this.host.open(file, at, false);
		}
	}

	/** Re-render after settings change. */
	rerender() {
		void this.render();
	}

	private async render() {
		const file = this.file;
		if (!file) return;
		if (!this.host.enabled(file)) {
			this.clear('AGLC4 is off for this note. Run “Turn AGLC4 on for this note” to preview its pages.');
			// Still the note in view: turning AGLC4 on shows its pages.
			this.file = file;
			return;
		}
		const gen = ++this.generation;
		// Prefer the editor's text, which may not be saved yet.
		let text: string | null = null;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (text === null && leaf.view instanceof MarkdownView && leaf.view.file === file) text = leaf.view.editor.getValue();
		});
		const markdown = text ?? await this.app.vault.cachedRead(file);
		let layout;
		try {
			const pages = await this.host.forPages(file, markdown);
			if (gen !== this.generation) return;
			layout = await layoutNote(pages.markdown, pages.options, this.measureEl);
		} catch (e) {
			if (!(e instanceof NotLaidOutError)) throw e;
			// The pane is hidden or still opening: draw the pages once it has a size.
			if (gen === this.generation) this.renderWhenLaidOut();
			return;
		}
		if (gen !== this.generation) return;
		this.retries = 5;

		const scroller = this.pagesEl.parentElement!;
		const ratio = scroller.scrollHeight > 0 ? scroller.scrollTop / scroller.scrollHeight : 0;
		renderPages(layout, this.pagesEl);
		this.layout = layout;
		this.words = layout.blocks.map((b) => plainWords(blockWords(b)));
		const footnotes = layout.notes.length;
		this.infoEl.setText(`${layout.pages.length} ${layout.pages.length === 1 ? 'page' : 'pages'} · ${footnotes} ${footnotes === 1 ? 'footnote' : 'footnotes'}`);
		this.applyZoom();
		scroller.scrollTop = ratio * scroller.scrollHeight;
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.reveal();
	}

	/** Retries left for a pane that has a size but could not be measured yet. */
	private retries = 5;

	/** Render again as soon as the pane is laid out (it is hidden, or was still opening). */
	private renderWhenLaidOut() {
		if (this.waiting) return;
		this.infoEl.setText('Preparing pages…');
		const sized = () => this.contentEl.clientWidth > 0 && this.contentEl.clientHeight > 0;
		if (sized() && this.retries > 0) {
			// Sized but not measurable yet (still opening): try again on the next frames, a few times.
			this.retries--;
			window.requestAnimationFrame(() => { void this.render(); });
			return;
		}
		// Hidden: wait until the pane gets a new size.
		const from = `${this.contentEl.clientWidth}x${this.contentEl.clientHeight}`;
		this.waiting = new ResizeObserver(() => {
			if (!sized() || `${this.contentEl.clientWidth}x${this.contentEl.clientHeight}` === from) return;
			this.waiting?.disconnect();
			this.waiting = null;
			this.retries = 5;
			void this.render();
		});
		this.waiting.observe(this.contentEl);
	}

	private currentScale(): number {
		if (this.zoom !== 'fit') return this.zoom;
		const width = this.pagesEl.parentElement?.clientWidth ?? 0;
		const pagePx = PAGE.width * (96 / 72);
		return Math.max(0.2, Math.min(2, (width - 32) / pagePx));
	}

	private setZoom(z: Zoom) {
		this.zoom = z === 'fit' ? 'fit' : Math.max(0.25, Math.min(3, z));
		this.applyZoom();
	}

	private applyZoom() {
		if (!this.pagesEl) return;
		this.pagesEl.setCssStyles({ zoom: String(this.currentScale()) });
	}
}
