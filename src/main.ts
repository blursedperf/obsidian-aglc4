import { type App, type Editor, MarkdownView, type Menu, Modal, Notice, Platform, Plugin, Setting, SuggestModal, type TAbstractFile, TFile, type WorkspaceLeaf, normalizePath, setIcon } from 'obsidian';
import type { EditorView } from '@codemirror/view';
import { type DocumentAnalysis, analyseDocument, applyFixes } from './aglc/document';
import { suggestNext } from './aglc/citation';
import { withBibliography } from './aglc/bibliography';
import type { Issue } from './aglc/types';
import { footnoteKeys, remapCrossReferences, scanFootnotes, tidyFootnotes } from './footnotes';
import { citationJoin, footnoteAt, minimalChange, referenceFor } from './editor/context';
import { type AglcHost, buildExtension, refreshEffect } from './editor/extension';
import { type GuideAction, changeGuide, guideExtension, guideShown } from './editor/guide';
import { MaterialModal, NextElementModal, NextElementSuggest, footnoteTextBeforeCursor } from './editor/suggest';
import { insertTemplate, placeholderExtension } from './editor/snippet';
import { type ExportOptions, exportDocx } from './export/docx';
import { exportHtml } from './export/html';
import { type Pictures, pictureLine } from './export/pictures';
import { expandEmbeds, pagePicture } from './export/embeds';
import { ask } from './ui';
import { PAGE_PREVIEW_VIEW, PagePreviewView } from './layout/view';
import { importDocx } from './import/docx';
import { assignmentTemplate, withAssignmentProperties } from './template';
import { HistoryManager } from './history/manager';
import { ON_PROPERTY, headingsNumbered, noteEnabled, noteSettings } from './scope';
import { EXAMPLE_ESSAY, EXAMPLE_NAME } from './example';
import { CUSTOM_SET_PROPERTY, PROMPTS_PROPERTY, findSet, outline, parseCustomSet, setToNote } from './prompts/engine';
import { BUILT_IN_SETS, type PromptSet } from './prompts/sets';
import { PromptSetModal } from './prompts/ui';
import { HISTORY_VIEW, HistoryView, PromptModal, formatDay, formatTime } from './history/view';
import type { Entry } from './history/store';
import { type Aglc4Settings, Aglc4SettingTab, DEFAULT_SETTINGS } from './settings';

/** Obsidian's editor exposes its CodeMirror view as `cm`. */
function cmOf(editor: Editor): EditorView | null {
	const cm = (editor as unknown as { cm?: EditorView }).cm;
	return cm ?? null;
}

/** Replace the whole editor text with `next`, touching only the part that changed. */
function replaceText(editor: Editor, next: string): void {
	const current = editor.getValue();
	const change = minimalChange(current, next);
	if (!change) return;
	editor.replaceRange(change.insert, editor.offsetToPos(change.from), editor.offsetToPos(change.to));
}

/** The footnote pane's share of the height it splits with its note: a strip, as in Word. */
const FOOTNOTE_PANE_SHARE = 0.28;

/**
 * Give `below` (a pane just split off under `above`) `share` of their height. Obsidian has no public way to size
 * a split: this uses its panes' setDimension, and leaves the split even if that is not there.
 */
function shrinkBelow(above: WorkspaceLeaf, below: WorkspaceLeaf, share: number): void {
	type Sized = { setDimension?: (percent: number) => void };
	const a = above.parent as unknown as Sized | null;
	const b = below.parent as unknown as Sized | null;
	if (!a || !b || a === b || typeof a.setDimension !== 'function' || typeof b.setDimension !== 'function') return;
	a.setDimension((1 - share) * 100);
	b.setDimension(share * 100);
}

/** Offers a choice of actions. */
class ChoiceModal extends Modal {
	constructor(app: App, title: string, private message: string, private choices: { label: string; cta?: boolean; action: () => void }[]) {
		super(app);
		this.setTitle(title);
	}

	onOpen() {
		this.contentEl.createEl('p', { text: this.message });
		const row = new Setting(this.contentEl);
		row.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
		for (const c of this.choices) {
			row.addButton((b) => {
				b.setButtonText(c.label).onClick(() => { this.close(); c.action(); });
				if (c.cta) b.setCta();
			});
		}
	}

	onClose() {
		this.contentEl.empty();
	}
}

/** Picks a deleted note to restore from the history. */
class DeletedModal extends SuggestModal<Entry> {
	constructor(app: App, private entries: Entry[], private onChoose: (e: Entry) => void) {
		super(app);
		this.setPlaceholder('Restore a deleted note');
	}

	getSuggestions(query: string): Entry[] {
		const q = query.toLowerCase();
		return this.entries.filter((e) => e.path.toLowerCase().includes(q));
	}

	renderSuggestion(e: Entry, el: HTMLElement): void {
		el.createDiv({ text: e.path });
		const last = e.versions[e.versions.length - 1]!;
		el.createDiv({ cls: 'aglc-suggestion-hint', text: `Deleted ${formatDay(e.deleted ?? 0)}, ${formatTime(e.deleted ?? 0)} · ${e.versions.length} ${e.versions.length === 1 ? 'version' : 'versions'} · last saved ${formatDay(last.time)}, ${formatTime(last.time)}` });
	}

	onChooseSuggestion(e: Entry): void {
		this.onChoose(e);
	}
}

class IssueModal extends SuggestModal<Issue> {
	constructor(app: App, private editor: Editor, private issues: Issue[]) {
		super(app);
		this.setPlaceholder(`${issues.length} AGLC4 ${issues.length === 1 ? 'problem' : 'problems'} in this note`);
	}

	getSuggestions(query: string): Issue[] {
		const q = query.toLowerCase();
		return this.issues.filter((i) => `${i.message} ${i.rule} ${i.ref ?? ''}`.toLowerCase().includes(q));
	}

	renderSuggestion(i: Issue, el: HTMLElement): void {
		el.addClass('aglc-issue-row', `aglc-issue-row-${i.severity}`);
		const top = el.createDiv({ cls: 'aglc-suggestion-top' });
		const pos = this.editor.offsetToPos(i.from);
		top.createSpan({ cls: 'aglc-suggestion-label', text: i.message });
		el.createDiv({
			cls: 'aglc-suggestion-hint',
			text: `Line ${pos.line + 1} · ${this.editor.getValue().slice(i.from, Math.min(i.to, i.from + 60))}${i.ref ? ` · AGLC4 ${i.ref}` : ''}${i.fix ? ' · fixable' : ''}`,
		});
	}

	onChooseSuggestion(i: Issue): void {
		this.editor.setSelection(this.editor.offsetToPos(i.from), this.editor.offsetToPos(i.to));
		this.editor.scrollIntoView({ from: this.editor.offsetToPos(i.from), to: this.editor.offsetToPos(i.to) }, true);
		this.editor.focus();
	}
}

type ExportFormat = 'docx' | 'html';

export default class Aglc4Plugin extends Plugin {
	settings: Aglc4Settings = DEFAULT_SETTINGS;
	private statusEl: HTMLElement | null = null;
	private lastFile: TFile | null = null;
	/** Prompt sets defined in notes, by path. */
	private customSets = new Map<string, PromptSet>();
	readonly history = new HistoryManager(this.app, () => this.settings, (file) => this.settings.historyScope === 'all' || this.enabledFor(file));
	/** True while the status bar shows that the active note is off. */
	private statusOff = false;
	/** The bottom bar's Preview button, shown while an AGLC4 note (or its page preview) has the focus. */
	private previewBtn: HTMLElement | null = null;

	async onload() {
		await this.loadSettings();
		this.history.register(this);
		this.registerView(HISTORY_VIEW, (leaf) => new HistoryView(leaf, {
			history: this.history,
			restore: (file, text, label) => this.restoreNote(file, text, label),
			restoreExport: (path, data, label) => this.restoreExport(path, data, label),
			exportPaths: (file) => (['docx', 'html'] as const).map((f) => this.exportPath(file, f)),
		}));
		this.addRibbonIcon('history', 'Show version history', () => { void this.openHistory(); });
		this.addSettingTab(new Aglc4SettingTab(this.app, this));

		const getSettings = () => this.settings;
		const host: AglcHost = {
			get settings() { return getSettings(); },
			forPath: (path) => this.forPath(path),
			report: (analysis, next, view) => this.report(analysis, next, view),
			disableRule: (rule) => { void this.disableRule(rule); },
			returnFromFootnote: (view, finished) => this.returnFromFootnote(view, finished),
			vimMode: () => this.vimMode(),
			promptSet: (path) => this.promptSetFor(path),
			cursorMoved: (view) => this.cursorMoved(view),
			editFootnote: (view, offset) => this.editFootnote(view, offset),
		};
		this.registerEditorExtension([buildExtension(host), guideExtension(host), placeholderExtension]);
		this.registerEditorSuggest(new NextElementSuggest(this.app, () => this.settings, (file) => this.enabledFor(file)));
		// A note's properties decide whether the plugin works in it, and its style.
		this.registerEvent(this.app.metadataCache.on('changed', (file, data, cache) => {
			if (cache.frontmatter?.[CUSTOM_SET_PROPERTY] !== undefined || this.customSets.has(file.path)) this.readCustomSet(file, data, cache.frontmatter);
			// Any note open in an editor, not only the active one: a new note's properties can arrive just before it
			// becomes active, and its headings would stay unnumbered until the next edit.
			const open = this.app.workspace.getLeavesOfType('markdown').some((l) => l.view instanceof MarkdownView && l.view.file === file);
			if (!open && file !== this.app.workspace.getActiveFile()) return;
			this.refreshEditors();
			for (const leaf of this.app.workspace.getLeavesOfType(PAGE_PREVIEW_VIEW)) {
				if (leaf.view instanceof PagePreviewView) leaf.view.rerender();
			}
		}));

		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass('aglc-status', 'mod-clickable');
		this.statusEl.setAttribute('role', 'button');
		this.statusEl.setAttribute('tabindex', '0');
		this.statusEl.setAttribute('aria-label', 'Show AGLC4 problems in this note');
		const statusClick = () => {
			const file = this.app.workspace.getActiveFile();
			if (this.statusOff && this.isMarkdown(file)) {
				void this.setNoteEnabled(file, true);
				return;
			}
			const editor = this.activeEditor();
			if (editor) this.showIssues(editor);
		};
		this.registerDomEvent(this.statusEl, 'click', statusClick);
		this.registerDomEvent(this.statusEl, 'keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); statusClick(); }
		});
		this.updateStatusVisibility();

		this.previewBtn = this.addStatusBarItem();
		this.previewBtn.addClass('mod-clickable', 'aglc-status-preview');
		this.previewBtn.setAttribute('role', 'button');
		this.previewBtn.setAttribute('tabindex', '0');
		setIcon(this.previewBtn.createSpan({ cls: 'status-bar-item-icon' }), 'files');
		this.previewBtn.createSpan({ text: 'Preview' });
		this.previewBtn.hide();
		this.registerDomEvent(this.previewBtn, 'click', () => { void this.togglePreview(); });
		this.registerDomEvent(this.previewBtn, 'keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void this.togglePreview(); }
		});

		this.registerView(PAGE_PREVIEW_VIEW, (leaf) => new PagePreviewView(leaf, {
			forPages: (file, markdown) => this.forPages(file, markdown),
			enabled: (file) => this.enabledFor(file),
			open: (file, offset, inNote) => { void this.openAt(file, offset, inNote); },
		}));
		this.addRibbonIcon('files', 'Show or hide AGLC4 page preview', () => { void this.togglePreview(); });

		this.addCommands();

		this.registerEvent(this.app.workspace.on('active-leaf-change', () => { void this.onLeafChange(); this.updatePreviewButton(); this.updateStatusVisibility(); }));
		// Turning AGLC4 on or off for a note (its "aglc" property) shows or hides the Preview button.
		this.registerEvent(this.app.metadataCache.on('changed', (file: TFile) => { if (file === this.app.workspace.getActiveFile()) this.updatePreviewButton(); }));
		// The footnote pane serves one note: it closes when that note is closed or another opens in its place.
		this.registerEvent(this.app.workspace.on('layout-change', () => { this.checkFootnotePane(); this.updatePreviewButton(); }));
		this.registerEvent(this.app.workspace.on('file-open', () => this.checkFootnotePane()));
		this.registerEvent(this.app.workspace.on('file-menu', (menu: Menu, file: TAbstractFile) => {
			if (file instanceof TFile && file.extension === 'docx') {
				menu.addItem((item) => item.setTitle('Import as note with AGLC4 footnotes').setIcon('file-input').onClick(() => {
					void this.app.vault.readBinary(file).then((data) => this.importWord(new Uint8Array(data), file.basename, file.parent?.path ?? ''));
				}));
				return;
			}
			if (!this.isMarkdown(file)) return;
			menu.addItem((item) => item.setTitle('Version history').setIcon('history').onClick(() => { void this.openHistory(file); }));
			// The exports are for notes AGLC4 is on for.
			if (!this.enabledFor(file)) return;
			menu.addItem((item) => item.setTitle('Export to Word with AGLC4 footnotes').setIcon('file-output').onClick(() => { void this.exportFile(file, 'docx'); }));
			menu.addItem((item) => item.setTitle('Export to HTML with AGLC4 footnotes').setIcon('file-code').onClick(() => { void this.exportFile(file, 'html'); }));
		}));
		this.registerEvent(this.app.vault.on('delete', (file) => { if (this.customSets.delete(file.path)) this.refreshEditors(); }));
		this.registerEvent(this.app.vault.on('rename', (file, old) => {
			const set = this.customSets.get(old);
			if (!set || !(file instanceof TFile)) return;
			this.customSets.delete(old);
			this.customSets.set(file.path, { ...set, path: file.path, sources: [file.path], description: `Custom prompt set (${file.path})` });
		}));
		this.app.workspace.onLayoutReady(() => {
			this.updatePreviewButton();
			this.updateStatusVisibility();
			this.lastFile = this.app.workspace.getActiveFile();
			void this.loadCustomSets();
		});
	}

	private isMarkdown(file: TAbstractFile | null): file is TFile {
		return file instanceof TFile && file.extension === 'md';
	}

	private activeEditor(): Editor | null {
		return this.app.workspace.getActiveViewOfType(MarkdownView)?.editor ?? null;
	}

	private addCommands() {
		this.addCommand({
			id: 'insert-footnote',
			name: 'Insert footnote',
			editorCallback: (editor) => {
				void this.insertFootnote(editor).then((target) => {
					if (target && this.settings.chooseKindOnInsert) this.chooseKind(target);
				});
			},
		});
		this.addCommand({
			id: 'cite-kind-of-source',
			name: 'Cite a kind of source',
			editorCallback: (editor) => this.chooseKind(editor),
		});
		this.addCommand({
			id: 'suggest-next-element',
			name: 'Suggest next citation element',
			editorCallback: (editor) => {
				const ctx = footnoteTextBeforeCursor(editor);
				if (!ctx) {
					new Notice('Put the cursor at the end of the citation you are writing in a footnote.');
					return;
				}
				const items = suggestNext(ctx.before);
				if (items.length === 0) {
					new Notice('This does not look like a citation in progress.');
					return;
				}
				new NextElementModal(this.app, editor, items).open();
			},
		});
		this.addCommand({
			id: 'tidy-footnotes',
			name: 'Tidy and renumber footnotes',
			editorCallback: (editor, ctx) => {
				const r = tidyFootnotes(editor.getValue(), { renumber: this.settings.renumber, convertInline: this.settings.convertInline });
				if (r.unsafe) {
					new Notice('The footnotes were not moved: the result failed a safety check, so the note was left as it is.');
					return;
				}
				if (!r.changed) {
					new Notice('Footnotes are already tidy.');
					return;
				}
				this.backup(ctx.file, editor.getValue(), 'Before tidying footnotes');
				replaceText(editor, r.text);
				new Notice('Footnotes moved to the bottom of the note.');
			},
		});
		this.addCommand({
			id: 'show-issues',
			name: 'List AGLC4 problems',
			editorCallback: (editor) => this.showIssues(editor),
		});
		this.addCommand({
			id: 'fix-all',
			name: 'Fix all fixable AGLC4 problems',
			editorCallback: (editor, ctx) => {
				const text = editor.getValue();
				let current = text;
				let total = 0;
				// Fixes can reveal or resolve others, so repeat a few times.
				for (let pass = 0; pass < 4; pass++) {
					const a = analyseDocument(current, { disabled: new Set(this.settings.disabledRules), showInfo: false });
					const r = applyFixes(current, a.issues);
					if (r.applied === 0) break;
					current = r.text;
					total += r.applied;
				}
				if (total === 0) {
					new Notice('Nothing to fix automatically.');
					return;
				}
				this.backup(ctx.file, text, 'Before fixing all problems');
				replaceText(editor, current);
				const left = analyseDocument(current, { disabled: new Set(this.settings.disabledRules), showInfo: false }).issues.length;
				new Notice(`Applied ${total} ${total === 1 ? 'fix' : 'fixes'}.${left > 0 ? ` ${left} ${left === 1 ? 'problem needs' : 'problems need'} your attention.` : ''}`);
			},
		});
		this.addCommand({
			id: 'choose-paragraph-prompts',
			name: 'Choose paragraph prompts',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!this.isMarkdown(file)) return false;
				if (!checking) this.choosePrompts(file);
				return true;
			},
		});
		const guideCommand = (id: string, name: string, action: GuideAction) => this.addCommand({
			id,
			name,
			editorCheckCallback: (checking, editor) => {
				const cm = cmOf(editor);
				if (!cm || !guideShown(cm)) return false;
				if (!checking) changeGuide(cm, action);
				return true;
			},
		});
		guideCommand('guide-next-sentence', 'Paragraph guide: next sentence', { type: 'sentence', step: 1 });
		guideCommand('guide-previous-sentence', 'Paragraph guide: previous sentence', { type: 'sentence', step: -1 });
		guideCommand('guide-other-sentence', 'Paragraph guide: another kind of sentence', { type: 'alternative', step: 1 });
		guideCommand('guide-next-paragraph', 'Paragraph guide: next paragraph', { type: 'guide', step: 1 });
		guideCommand('guide-previous-paragraph', 'Paragraph guide: previous paragraph', { type: 'guide', step: -1 });
		this.addCommand({
			id: 'new-legal-essay',
			name: 'New essay or problem answer',
			callback: () => this.newLegalEssay(),
		});
		this.addCommand({
			id: 'copy-prompt-set',
			name: 'Copy a prompt set to edit',
			callback: () => this.copyPromptSet(),
		});
		// The AGLC4 assignment template: a new note with every property the plugin reads, or those properties added
		// to the note open (a property it already has keeps its value).
		this.addCommand({
			id: 'new-assignment',
			name: 'New AGLC4 assignment',
			callback: () => { void this.newAssignment(); },
		});
		this.addCommand({
			id: 'make-assignment',
			name: 'Make this note an AGLC4 assignment',
			editorCheckCallback: (checking, editor, ctx) => {
				if (!ctx.file) return false;
				if (!checking) {
					const file = ctx.file;
					void this.app.vault.process(file, (text) => withAssignmentProperties(text)).then(() => {
						new Notice(`${file.basename} is an AGLC4 assignment: its properties set its AGLC4 style.`);
					});
				}
				return true;
			},
		});
		this.addCommand({
			id: 'create-example-essay',
			name: 'Create AGLC4 example essay',
			callback: () => { void this.createExampleEssay(); },
		});
		this.addCommand({
			id: 'turn-on-for-note',
			name: 'Turn AGLC4 on for this note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!this.isMarkdown(file) || this.enabledFor(file)) return false;
				if (!checking) void this.setNoteEnabled(file, true);
				return true;
			},
		});
		this.addCommand({
			id: 'turn-off-for-note',
			name: 'Turn AGLC4 off for this note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!this.isMarkdown(file) || !this.enabledFor(file)) return false;
				if (!checking) void this.setNoteEnabled(file, false);
				return true;
			},
		});
		this.addCommand({
			id: 'show-version-history',
			name: 'Show version history',
			callback: () => { void this.openHistory(); },
		});
		this.addCommand({
			id: 'save-named-version',
			name: 'Save a named version',
			editorCallback: (editor, ctx) => {
				const file = ctx.file;
				if (!file) return;
				const text = editor.getValue();
				new PromptModal(this.app, 'Name this version', 'Name', '', (name) => {
					if (!name.trim()) return;
					void this.history.snapshot(file.path, text, { name: name.trim() }).then((ok) => {
						new Notice(ok ? `Version “${name.trim()}” saved.` : 'Version history is turned off in settings.');
					});
				}).open();
			},
		});
		this.addCommand({
			id: 'restore-deleted-note',
			name: 'Restore a deleted note',
			callback: () => { void this.restoreDeleted(); },
		});
		this.addCommand({
			id: 'insert-bibliography',
			name: 'Insert bibliography',
			editorCallback: (editor, ctx) => {
				const r = withBibliography(editor.getValue(), this.settings.aglcTopLevel);
				if (!r) {
					new Notice('No source is cited in full in the footnotes, so there is nothing to list in a bibliography.');
					return;
				}
				const apply = () => {
					this.backup(ctx.file, editor.getValue(), r.replaced ? 'Before replacing the bibliography' : 'Before inserting a bibliography');
					replaceText(editor, r.text);
					new Notice(`Bibliography ${r.replaced ? 'replaced' : 'added'}: ${r.sources} ${r.sources === 1 ? 'source' : 'sources'}. Add any sources you relied on but did not cite.`);
				};
				if (!r.replaced) {
					apply();
					return;
				}
				ask(this.app, {
					title: 'Replace the bibliography?',
					message: 'This note already has a bibliography. Replace it with one listing the sources cited in the footnotes? Entries you added or edited by hand will be lost (Undo restores them).',
					choices: { text: 'Replace', danger: true, run: apply },
				});
			},
		});
		this.addCommand({
			id: 'return-from-footnote',
			name: 'Return to footnote reference',
			editorCheckCallback: (checking, editor) => {
				const cm = cmOf(editor);
				if (!cm || referenceFor(editor.getValue(), editor.posToOffset(editor.getCursor())) === null) return false;
				if (!checking) this.returnFromFootnote(cm, false);
				return true;
			},
		});
		this.addCommand({
			id: 'jump-footnote',
			name: 'Jump between footnote and reference',
			editorCallback: (editor) => { void this.jumpFootnote(editor); },
		});
		this.addCommand({
			id: 'import-docx',
			name: 'Import Word document',
			callback: () => this.pickWordFile(),
		});
		this.addCommand({
			id: 'page-preview',
			name: 'Show or hide AGLC4 page preview',
			callback: () => { void this.togglePreview(); },
		});
		this.addCommand({
			id: 'close-footnote-pane',
			name: 'Close footnote pane',
			checkCallback: (checking) => {
				if (!this.isOpen(this.footnotePane)) return false;
				if (!checking) this.closeFootnotePane(true);
				return true;
			},
		});
		this.addCommand({
			id: 'export-docx',
			name: 'Export to Word with AGLC4 footnotes',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!this.isMarkdown(file)) return false;
				if (!checking) void this.exportFile(file, 'docx');
				return true;
			},
		});
		this.addCommand({
			id: 'export-html',
			name: 'Export to HTML with AGLC4 footnotes',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!this.isMarkdown(file)) return false;
				if (!checking) void this.exportFile(file, 'html');
				return true;
			},
		});
	}

	// -----------------------------------------------------------------------------------------------------

	private report(analysis: DocumentAnalysis | null, next: string | null, view: EditorView) {
		const editor = this.activeEditor();
		if (!editor || cmOf(editor) !== view) return;
		this.statusOff = analysis === null;
		if (!this.statusEl || !this.settings.statusBar) return;
		this.statusEl.toggleClass('aglc-status-off', analysis === null);
		if (analysis === null) {
			this.statusEl.setText('AGLC4 off');
			this.statusEl.setAttribute('aria-label', 'AGLC4 is off for this note. Click to turn it on.');
			this.statusEl.toggleClass('aglc-status-errors', false);
			return;
		}
		this.statusEl.setAttribute('aria-label', 'Show AGLC4 problems in this note');
		const count = (s: Issue['severity']) => analysis.issues.filter((i) => i.severity === s).length;
		const errors = count('error');
		const warnings = count('warning');
		// Each reading an icon and its figure, spaced apart, as the rest of the status bar has.
		const el = this.statusEl;
		el.empty();
		const part = (icon: string | null, text: string, cls = '') => {
			const p = el.createSpan({ cls: `status-bar-part ${cls}`.trim() });
			if (icon) setIcon(p.createSpan({ cls: 'status-bar-item-icon' }), icon);
			p.createSpan({ text });
		};
		// Always shown in a note AGLC4 works in, so it does not come and go: a tick when there is nothing to fix.
		part(null, 'AGLC4');
		if (errors + warnings === 0) part('check', '', 'aglc-status-clean');
		if (errors > 0) part('circle-x', String(errors), 'aglc-status-error-count');
		if (warnings > 0) part('triangle-alert', String(warnings), 'aglc-status-warning-count');
		if (errors + warnings > 0) el.setAttribute('aria-label', `Show AGLC4 problems in this note: ${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`);
		if (next) part(null, `next: ${next}`, 'aglc-status-next');
		this.statusEl.toggleClass('aglc-status-errors', errors > 0);
	}

	/**
	 * Show the Preview button while an AGLC4 note has the focus, or its page preview does (so the button can hide
	 * it again); mark it pressed while the preview is open.
	 */
	private updatePreviewButton() {
		const btn = this.previewBtn;
		if (!btn) return;
		const view = this.app.workspace.getActiveViewOfType(MarkdownView) ?? this.app.workspace.getActiveViewOfType(PagePreviewView);
		const open = this.app.workspace.getLeavesOfType(PAGE_PREVIEW_VIEW).length > 0;
		const show = (view instanceof MarkdownView && this.enabledFor(view.file)) || (open && view instanceof PagePreviewView);
		btn.toggle(show);
		btn.toggleClass('is-active', open);
		btn.setAttribute('aria-pressed', String(open));
		btn.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} the page preview`);
	}

	/**
	 * Shown only while a note, or the page preview, has the focus: in a planner, database or PDF the counts would
	 * be another note's.
	 */
	private updateStatusVisibility() {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView) ?? this.app.workspace.getActiveViewOfType(PagePreviewView);
		this.statusEl?.toggle(this.settings.statusBar && (view instanceof MarkdownView || view instanceof PagePreviewView));
	}

	private showIssues(editor: Editor) {
		const a = analyseDocument(editor.getValue(), { disabled: new Set(this.settings.disabledRules), showInfo: this.settings.showInfo });
		if (a.issues.length === 0) {
			new Notice(a.notes.length === 0 ? 'This note has no footnotes.' : 'No AGLC4 problems found.');
			return;
		}
		new IssueModal(this.app, editor, a.issues).open();
	}

	/** Open the list of kinds of source, and cite the one chosen at the cursor in `editor`. */
	private chooseKind(editor: Editor) {
		new MaterialModal(this.app, (m) => { void this.citeMaterial(editor, m.template); }).open();
	}

	/**
	 * Add a citation from `template` (with placeholders) to the footnote at the cursor, or to a new
	 * footnote when the cursor is not in one.
	 */
	private async citeMaterial(editor: Editor, template: string) {
		let target: Editor | null = editor;
		let ctx = footnoteAt(editor.getValue(), editor.posToOffset(editor.getCursor()));
		if (!ctx) {
			target = await this.insertFootnote(editor);
			if (!target) return;
			ctx = footnoteAt(target.getValue(), target.posToOffset(target.getCursor()));
			if (!ctx) return;
		}
		const cm = cmOf(target);
		if (!cm) return;
		const at = target.posToOffset(target.getCursor());
		const join = citationJoin(target.getValue().slice(ctx.contentFrom, at));
		insertTemplate(cm, at - join.replace, at, join.insert + template);
		target.focus();
	}

	/** Insert a footnote at the cursor and go to it; returns the editor it is written in. */
	private async insertFootnote(editor: Editor): Promise<Editor | null> {
		const text = editor.getValue();
		let at = editor.posToOffset(editor.getCursor());
		// AGLC4 r 1.1.2: the footnote number follows punctuation.
		while (at > 0 && /[ \t]/.test(text[at - 1]!)) at--;
		while (at < text.length && /[.,;:!?’”'"]/.test(text[at]!)) at++;

		const scan = scanFootnotes(text);
		const used = new Set([...scan.defs.map((d) => d.label), ...scan.refs.map((r) => r.label)]);
		let temp: string;
		if (this.settings.renumber) {
			temp = 'aglc-new';
			while (used.has(temp)) temp += '-';
		} else {
			let n = 1;
			while (used.has(String(n))) n++;
			temp = String(n);
		}
		let next = `${text.slice(0, at)}[^${temp}]${text.slice(at)}`;
		next = `${next.replace(/\s+$/, '')}\n\n[^${temp}]: \n`;
		if (this.settings.syncCrossRefs) {
			next = remapCrossReferences(next, footnoteKeys(scan), footnoteKeys(scanFootnotes(next))).text;
		}
		const tidy = tidyFootnotes(next, { renumber: this.settings.renumber, convertInline: this.settings.convertInline });
		next = tidy.text;
		const label = tidy.relabelled.get(temp) ?? temp;

		replaceText(editor, next);
		const def = scanFootnotes(next).defs.find((d) => d.label === label);
		if (!def) return null;

		const main = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (this.settings.footnoteEditing === 'pane' && !Platform.isPhone && main?.file && main.editor === editor && main.leaf !== this.footnotePane) {
			// Stay put in the text, just after the new footnote number, and write the footnote in the pane.
			const ref = scanFootnotes(next).notes.find((n) => n.label === label)?.refs[0];
			if (ref) editor.setCursor(editor.offsetToPos(ref.to));
			return await this.showInFootnotePane(main, def.contentFrom);
		}
		const pos = editor.offsetToPos(def.contentFrom);
		editor.setCursor(pos);
		editor.scrollIntoView({ from: pos, to: pos }, true);
		return editor;
	}

	// -----------------------------------------------------------------------------------------------------
	// Footnote pane

	/** The pane below a note where footnotes are written, and the pane of the note it serves. */
	private footnotePane: WorkspaceLeaf | null = null;
	private footnoteMain: WorkspaceLeaf | null = null;

	private isOpen(leaf: WorkspaceLeaf | null): leaf is WorkspaceLeaf {
		return !!leaf && this.app.workspace.getLeavesOfType('markdown').includes(leaf);
	}

	/** Show the note in the footnote pane at `offset` and put the cursor there. */
	private async showInFootnotePane(main: MarkdownView, offset: number): Promise<Editor | null> {
		const file = main.file;
		if (!file) return null;
		// The pane loads the note from disk: save the reference just inserted first.
		await main.save();
		this.openingPane = true;
		let pane = this.footnotePane;
		try {
			if (!this.isOpen(pane) || pane === main.leaf) {
				pane = this.app.workspace.createLeafBySplit(main.leaf, 'horizontal');
				this.footnotePane = pane;
				shrinkBelow(main.leaf, pane, FOOTNOTE_PANE_SHARE);
			}
			if (!(pane.view instanceof MarkdownView) || pane.view.file !== file) {
				await pane.openFile(file, { active: false });
			}
			this.footnoteMain = main.leaf;
			this.footnoteFile = file;
		} finally {
			this.openingPane = false;
		}
		const view = pane.view;
		if (!(view instanceof MarkdownView)) return null;
		this.app.workspace.setActiveLeaf(pane, { focus: true });
		const pos = view.editor.offsetToPos(offset);
		view.editor.setCursor(pos);
		view.editor.scrollIntoView({ from: pos, to: pos }, true);
		view.editor.focus();
		return view.editor;
	}

	/**
	 * Go back from the footnote at the cursor to just after its reference: in the note's main pane when
	 * writing in the footnote pane, otherwise in the same editor. When the footnote was finished with Enter
	 * in the footnote pane, the pane closes if the setting says so.
	 */
	private returnFromFootnote(cm: EditorView, finished: boolean): boolean {
		const view = this.viewOf(cm);
		if (!view) return false;
		const text = view.editor.getValue();
		const ref = referenceFor(text, view.editor.posToOffset(view.editor.getCursor()));
		if (ref === null) return false;

		let target: MarkdownView = view;
		const main = this.footnoteMain;
		let fromPane = false;
		if (view.leaf === this.footnotePane && this.isOpen(main) && main.view instanceof MarkdownView && main.view.file === view.file) {
			target = main.view;
			fromPane = true;
		}
		const pos = target.editor.offsetToPos(ref);
		this.app.workspace.setActiveLeaf(target.leaf, { focus: true });
		target.editor.setCursor(pos);
		target.editor.scrollIntoView({ from: pos, to: pos }, true);
		target.editor.focus();
		if (fromPane && finished && this.settings.closeFootnotePane) this.closeFootnotePane(false);
		return true;
	}

	/** True while the footnote pane is being opened, when its note is not in it yet. */
	private openingPane = false;

	/**
	 * Close the footnote pane. Closing waits until the key that asked for it has been handled, so the keystroke
	 * does not reach the closed pane; `focusMain` puts the keyboard back in the note's main pane.
	 */
	private closeFootnotePane(focusMain: boolean) {
		const pane = this.footnotePane;
		const main = this.footnoteMain;
		this.footnotePane = null;
		this.footnoteMain = null;
		this.footnoteFile = null;
		if (focusMain && this.isOpen(main)) this.app.workspace.setActiveLeaf(main, { focus: true });
		window.setTimeout(() => pane?.detach(), 0);
	}

	/** The note the footnote pane was opened for. */
	private footnoteFile: TFile | null = null;

	/**
	 * Close the footnote pane once the note it serves has closed, or another note has opened in its place. A pane
	 * where you opened another note yourself (by a link, say) is left open as an ordinary pane: it is just no longer
	 * the footnote pane.
	 */
	private checkFootnotePane() {
		const pane = this.footnotePane;
		if (this.openingPane || !pane) return;
		const forget = () => { this.footnotePane = null; this.footnoteMain = null; this.footnoteFile = null; };
		if (!this.isOpen(pane)) { forget(); return; }
		const main = this.footnoteMain;
		const paneFile = pane.view instanceof MarkdownView ? pane.view.file : null;
		const mainFile = this.isOpen(main) && main.view instanceof MarkdownView ? main.view.file : null;
		if (paneFile !== this.footnoteFile) { forget(); return; }
		if (!mainFile || mainFile !== paneFile) this.closeFootnotePane(false);
	}

	/** The markdown view whose editor is `cm`. */
	private viewOf(cm: EditorView): MarkdownView | null {
		let found: MarkdownView | null = null;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (!found && leaf.view instanceof MarkdownView && cmOf(leaf.view.editor) === cm) found = leaf.view;
		});
		return found;
	}

	private cursorTimer: number | null = null;

	/**
	 * The cursor moved in an editor the user is working in: show the place in the page preview, and when it is
	 * on a footnote number in the note's main pane, show that footnote in the footnote pane.
	 */
	private cursorMoved(cm: EditorView) {
		if (this.cursorTimer !== null) window.clearTimeout(this.cursorTimer);
		this.cursorTimer = window.setTimeout(() => {
			this.cursorTimer = null;
			const view = this.viewOf(cm);
			const file = view?.file;
			if (!view || !file || !this.enabledFor(file)) return;
			const text = view.editor.getValue();
			const offset = view.editor.posToOffset(view.editor.getCursor());
			for (const leaf of this.app.workspace.getLeavesOfType(PAGE_PREVIEW_VIEW)) {
				if (leaf.view instanceof PagePreviewView) leaf.view.follow(file, text, offset);
			}
			const pane = this.footnotePane;
			if (view.leaf !== this.footnoteMain || !this.isOpen(pane) || !(pane.view instanceof MarkdownView) || pane.view.file !== file) return;
			const scan = scanFootnotes(text);
			const ref = scan.refs.find((r) => offset >= r.from && offset <= r.to);
			const def = ref ? scan.notes.find((n) => n.label === ref.label)?.def : null;
			if (!def) return;
			// Scroll the pane to the footnote without taking the keyboard from the text.
			const ed = pane.view.editor;
			ed.scrollIntoView({ from: ed.offsetToPos(def.from), to: ed.offsetToPos(def.to) }, true);
		}, 120);
	}

	/** Edit the footnote whose text starts at `offset`, from a footnote number's hover box in `cm`. */
	private editFootnote(cm: EditorView, offset: number) {
		const view = this.viewOf(cm);
		if (!view?.file) return;
		void this.openAt(view.file, offset, true, view);
	}

	/**
	 * Go to `offset` in `file`: in the footnote pane when it is a footnote's text and footnotes are written
	 * there, otherwise in the note's main pane (opening the note if it is not open).
	 */
	private async openAt(file: TFile, offset: number, inNote: boolean, from?: MarkdownView) {
		let main: MarkdownView | null = from && from.leaf !== this.footnotePane ? from : null;
		if (!main && this.isOpen(this.footnoteMain) && this.footnoteMain.view instanceof MarkdownView && this.footnoteMain.view.file === file) main = this.footnoteMain.view;
		if (!main) {
			this.app.workspace.iterateAllLeaves((leaf) => {
				if (!main && leaf !== this.footnotePane && leaf.view instanceof MarkdownView && leaf.view.file === file) main = leaf.view;
			});
		}
		if (!main) {
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(file);
			main = leaf.view instanceof MarkdownView ? leaf.view : null;
		}
		const view: MarkdownView | null = main;
		if (!view) return;
		if (inNote && this.settings.footnoteEditing === 'pane' && !Platform.isPhone) {
			await this.showInFootnotePane(view, offset);
			return;
		}
		const pos = view.editor.offsetToPos(offset);
		this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
		view.editor.setCursor(pos);
		view.editor.scrollIntoView({ from: pos, to: pos }, true);
		view.editor.focus();
	}

	private vimMode(): boolean {
		const vault = this.app.vault as unknown as { getConfig?: (key: string) => unknown };
		return vault.getConfig?.('vimMode') === true;
	}

	/**
	 * From a footnote to its reference, or from the text to the footnote of the reference at or before the
	 * cursor. With the footnote pane in use, the footnote is shown there and the reference in the main pane.
	 */
	private async jumpFootnote(editor: Editor) {
		const text = editor.getValue();
		const offset = editor.posToOffset(editor.getCursor());
		const scan = scanFootnotes(text);
		const ctx = footnoteAt(text, offset, scan);
		const cm = cmOf(editor);
		const view = cm ? this.viewOf(cm) : null;
		let target: number | null = null;
		if (ctx && !ctx.inline) {
			if (cm && view?.leaf === this.footnotePane && this.returnFromFootnote(cm, false)) return;
			const note = scan.notes.find((n) => n.def && n.def.contentFrom === ctx.contentFrom);
			if (note?.refs[0]) target = note.refs[0].to;
		} else {
			const ref = scan.refs.find((r) => offset >= r.from && offset <= r.to)
				?? [...scan.refs].reverse().find((r) => r.to <= offset);
			const note = ref ? scan.notes.find((n) => n.label === ref.label) : null;
			if (note?.def) target = note.def.to;
			if (note?.def && view?.file && view.leaf !== this.footnotePane && this.settings.footnoteEditing === 'pane' && !Platform.isPhone && this.enabledFor(view.file)) {
				await this.showInFootnotePane(view, note.def.to);
				return;
			}
		}
		if (target === null) {
			new Notice('No footnote here.');
			return;
		}
		const pos = editor.offsetToPos(target);
		editor.setCursor(pos);
		editor.scrollIntoView({ from: pos, to: pos }, true);
	}

	/** Tidy the note we are leaving so its footnotes sit at the bottom. */
	private async onLeafChange() {
		const current = this.app.workspace.getActiveFile();
		const previous = this.lastFile;
		this.lastFile = current;
		if (previous && previous !== current) this.history.flush(previous);
		if (!this.settings.tidyOnLeave || !previous || previous === current || previous.extension !== 'md') return;
		// Notes the plugin does not work in are never changed automatically.
		if (!this.enabledFor(previous)) return;
		if (!this.app.vault.getAbstractFileByPath(previous.path)) return;
		const opts = { renumber: this.settings.renumber, convertInline: this.settings.convertInline };
		const tidy = (text: string): string => {
			// Leave notes with a footnote in mid-edit alone.
			if (scanFootnotes(text).notes.some((n) => n.label !== null && !n.def)) return text;
			return tidyFootnotes(text, opts).text;
		};
		// If the note is still open in another pane, edit it there so unsaved typing is not lost.
		let openEditor: Editor | null = null;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (!openEditor && leaf.view instanceof MarkdownView && leaf.view.file === previous) openEditor = leaf.view.editor;
		});
		if (openEditor) {
			const ed: Editor = openEditor;
			const before = ed.getValue();
			const after = tidy(before);
			if (after === before) return;
			this.backup(previous, before, 'Before tidying footnotes');
			replaceText(ed, after);
		} else {
			// Not open anywhere: the change cannot be undone in an editor, so it is only made once the
			// text before it is safely in the version history (or history is off).
			try {
				const before = await this.app.vault.read(previous);
				if (tidy(before) === before) return;
				if (this.history.enabled && !(await this.history.snapshot(previous.path, before, { label: 'Before tidying footnotes' }))) return;
				await this.app.vault.process(previous, tidy);
			} catch (e) {
				// Deleted as it was left (closed and deleted at once): nothing to tidy, and nothing went wrong.
				if (!this.app.vault.getAbstractFileByPath(previous.path) || !(await this.app.vault.adapter.exists(previous.path).catch(() => true))) return;
				throw e;
			}
		}
	}

	// -----------------------------------------------------------------------------------------------------
	// Import

	private pickWordFile() {
		const input = createEl('input', { attr: { type: 'file', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document' } });
		input.addEventListener('change', () => {
			const f = input.files?.[0];
			if (!f) return;
			const folder = this.app.workspace.getActiveFile()?.parent?.path ?? '';
			void f.arrayBuffer().then((data) => this.importWord(new Uint8Array(data), f.name.replace(/\.docx$/i, ''), folder));
		});
		input.click();
	}

	/**
	 * Import a Word document as a note. It is read first (so a file that cannot be read is said so at once), then
	 * the question: is it an AGLC4 assignment? If so the note gets every AGLC4 property, as the AGLC4 assignment
	 * template has them; if not, none, and it follows "Use AGLC4 in" as any note does. Cancel imports nothing.
	 */
	private importWord(data: Uint8Array, name: string, folder: string) {
		let result: ReturnType<typeof importDocx>;
		try {
			result = importDocx(data);
		} catch (e) {
			new Notice(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
			return;
		}
		new ChoiceModal(
			this.app,
			'Is this an AGLC4 assignment?',
			`An assignment gets every AGLC4 property (headings, bibliography, font, line spacing, page numbers and the rest), set to the defaults with AGLC4 headings, ready to change for this assignment, and AGLC4 checks it whatever “Use AGLC4 in” says. ${result.footnotes} ${result.footnotes === 1 ? 'footnote' : 'footnotes'} found.`,
			[
				{ label: 'Not an assignment', action: () => { void this.writeImport(result, name, folder, false); } },
				{ label: 'AGLC4 assignment', cta: true, action: () => { void this.writeImport(result, name, folder, true); } },
			],
		).open();
	}

	private async writeImport(result: ReturnType<typeof importDocx>, name: string, folder: string, assignment: boolean) {
		const base = normalizePath(`${folder}/${name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim() || 'Imported document'}`);
		let path = `${base}.md`;
		for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = `${base} ${n}.md`;
		const markdown = assignment ? withAssignmentProperties(result.markdown) : result.markdown;
		const file = await this.app.vault.create(path, markdown);
		await this.app.workspace.getLeaf('tab').openFile(file);

		const problems = analyseDocument(result.markdown, { disabled: new Set(this.settings.disabledRules), showInfo: false }).issues.length;
		const lines = [`Imported ${file.basename} with ${result.footnotes} ${result.footnotes === 1 ? 'footnote' : 'footnotes'}.`];
		if (problems > 0) lines.push(`${problems} AGLC4 ${problems === 1 ? 'problem' : 'problems'} found: run “List AGLC4 problems”.`);
		if (result.numberedHeadings > 0) {
			lines.push(assignment || this.settings.headingScheme === 'aglc'
				? 'Heading numbers were removed: AGLC4 headings number them automatically.'
				: 'Heading numbers were removed. To number headings I, A, 1, (a), (i), choose AGLC4 headings in settings.');
		}
		lines.push(...result.warnings);
		new Notice(lines.join('\n'), 10000);
	}

	// -----------------------------------------------------------------------------------------------------
	// Page preview

	/** Close the page preview if it is open; otherwise open it beside the note. */
	private async togglePreview() {
		const existing = this.app.workspace.getLeavesOfType(PAGE_PREVIEW_VIEW);
		if (existing.length > 0) {
			for (const leaf of existing) leaf.detach();
			return;
		}
		await this.openPreview();
	}

	/**
	 * Open the page preview in a pane of its own to the right of the note, never as a tab over another note.
	 * From the footnote pane it goes beside the note's main pane, not beside the footnote strip.
	 */
	private async openPreview() {
		const active = this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf ?? null;
		const note = active === this.footnotePane && this.isOpen(this.footnoteMain) ? this.footnoteMain : active;
		const leaf = note ? this.app.workspace.createLeafBySplit(note, 'vertical') : this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('split');
		await leaf.setViewState({ type: PAGE_PREVIEW_VIEW, active: false });
		await this.app.workspace.revealLeaf(leaf);
		// Show the cursor's place in the pages as soon as they are drawn.
		if (note) {
			const cm = note.view instanceof MarkdownView ? cmOf(note.view.editor) : null;
			if (cm) this.cursorMoved(cm);
		}
	}

	// -----------------------------------------------------------------------------------------------------
	// Export

	// -----------------------------------------------------------------------------------------------------
	// Which notes

	private frontmatterOf(path: string | null): Record<string, unknown> | null {
		if (!path) return null;
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? (this.app.metadataCache.getFileCache(f)?.frontmatter ?? null) : null;
	}

	/** Whether the plugin works in the note at `path`, and its settings with the note's own properties. */
	forPath(path: string | null): { enabled: boolean; settings: Aglc4Settings; numbered: boolean } {
		const fm = this.frontmatterOf(path);
		return { enabled: noteEnabled(this.settings, path, fm), settings: noteSettings(this.settings, fm), numbered: headingsNumbered(fm) };
	}

	enabledFor(file: TFile | null): boolean {
		return this.forPath(file?.path ?? null).enabled;
	}

	/** Turn the plugin on or off for a note, with its "aglc" property. */
	async setNoteEnabled(file: TFile, on: boolean) {
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm[ON_PROPERTY] = on; });
		new Notice(on ? `AGLC4 is on for ${file.basename}.` : `AGLC4 is off for ${file.basename}: it is not checked or changed automatically.`);
	}

	/**
	 * When the plugin is limited to assignment notes, offer to mark the notes that have footnotes, so that
	 * the notes it already worked in stay on.
	 */
	offerToMarkNotes() {
		const notes = this.app.vault.getMarkdownFiles().filter((f) => {
			const cache = this.app.metadataCache.getFileCache(f);
			return (cache?.footnotes?.length ?? 0) > 0 && cache?.frontmatter?.[ON_PROPERTY] === undefined && !this.enabledFor(f);
		});
		if (notes.length === 0) return;
		ask(this.app, {
			title: 'Mark your existing assignments?',
			message: `${notes.length} ${notes.length === 1 ? 'note has' : 'notes have'} footnotes and would now be off. Mark ${notes.length === 1 ? 'it' : 'them'} as assignment notes (property “aglc” ticked) so AGLC4 stays on? You can turn any note off later with “Turn AGLC4 off for this note”.`,
			choices: {
				text: 'Mark them',
				run: async () => {
					for (const f of notes) await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => { fm[ON_PROPERTY] = true; });
					new Notice(`Marked ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} as assignment notes.`);
				},
			},
		});
	}

	/** Create the example essay (never replacing a note) and open it. */
	async createExampleEssay() {
		let path = `${EXAMPLE_NAME}.md`;
		for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = `${EXAMPLE_NAME} ${n}.md`;
		const file = await this.app.vault.create(path, EXAMPLE_ESSAY);
		await this.app.workspace.getLeaf('tab').openFile(file);
		new Notice(`Created ${file.basename}. The comment at the top is a short tour of what to try.`, 8000);
	}

	// Paragraph prompts

	/** Every prompt set: the built-in sets, then those defined in notes. */
	promptSets(): PromptSet[] {
		return [...BUILT_IN_SETS, ...[...this.customSets.values()].sort((a, b) => a.name.localeCompare(b.name))];
	}

	/** The prompt set a note's property chooses, if prompts are on. */
	promptSetFor(path: string | null): PromptSet | null {
		if (!this.settings.paragraphPrompts) return null;
		return findSet(this.frontmatterOf(path)?.[PROMPTS_PROPERTY], [...this.customSets.values()]);
	}

	private readCustomSet(file: TFile, text: string, frontmatter: Record<string, unknown> | undefined) {
		const set = parseCustomSet(file.path, frontmatter, text);
		if (set) this.customSets.set(file.path, set);
		else this.customSets.delete(file.path);
		this.refreshEditors();
	}

	/** Find the notes that define prompt sets (by their property, from the metadata cache). */
	private async loadCustomSets() {
		for (const file of this.app.vault.getMarkdownFiles()) {
			const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (fm?.[CUSTOM_SET_PROPERTY] === undefined) continue;
			const set = parseCustomSet(file.path, fm, await this.app.vault.cachedRead(file));
			if (set) this.customSets.set(file.path, set);
		}
		if (this.customSets.size > 0) this.refreshEditors();
	}

	private choosePrompts(file: TFile) {
		new PromptSetModal(this.app, this.promptSets(), 'Paragraph prompts for this note', true, (set) => {
			void this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
				if (!set) { delete fm[PROMPTS_PROPERTY]; return; }
				fm[PROMPTS_PROPERTY] = set.custom ? set.name : set.id;
				if (!this.enabledFor(file)) fm[ON_PROPERTY] = true;
			}).then(() => {
				if (set && !this.settings.paragraphPrompts) new Notice('Paragraph prompts are turned off in settings: turn on “Show paragraph prompts” to see them.', 8000);
				else if (set) new Notice(`Paragraph prompts: ${set.name}. They show at an empty paragraph.`);
			});
		}).open();
	}

	private newLegalEssay() {
		new PromptSetModal(this.app, this.promptSets(), 'What kind of essay or answer?', false, (set) => {
			if (!set) return;
			new PromptModal(this.app, 'New legal essay', 'Title', set.kind === 'problem' ? 'Problem answer' : 'Essay', (title) => {
				void this.createFromOutline(set, title.trim() || 'Essay');
			}).open();
		}).open();
	}

	/** A file name that is free in `folder`, from `name`. */
	private newNotePath(folder: string, name: string): string {
		const base = name.replace(/[\\/:*?"<>|#^[\]]/g, '').trim() || 'Untitled';
		const at = (n: number) => normalizePath(`${folder ? `${folder}/` : ''}${base}${n > 1 ? ` ${n}` : ''}.md`);
		let n = 1;
		while (this.app.vault.getAbstractFileByPath(at(n))) n++;
		return at(n);
	}

	/** A new note from the AGLC4 assignment template, opened with the cursor under its first heading. */
	private async newAssignment() {
		const folder = this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? '').path;
		const path = this.newNotePath(folder === '/' ? '' : folder, 'Untitled assignment');
		const title = path.slice(path.lastIndexOf('/') + 1, -3);
		const template = assignmentTemplate().replace('{{title}}', title);
		const cursor = template.indexOf('{{cursor}}');
		const file = await this.app.vault.create(path, template.replace('{{cursor}}', ''));
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.openFile(file);
		if (leaf.view instanceof MarkdownView && cursor >= 0) {
			leaf.view.editor.setCursor(leaf.view.editor.offsetToPos(cursor));
			leaf.view.editor.focus();
		}
	}

	private async createFromOutline(set: PromptSet, title: string) {
		const folder = this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? '').path;
		const text = outline(set, title);
		const file = await this.app.vault.create(this.newNotePath(folder === '/' ? '' : folder, title), text);
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.openFile(file);
		// Start under the first section heading, where its first prompt shows.
		const view = leaf.view instanceof MarkdownView ? leaf.view : null;
		const first = /\n##+ [^\n]*\n/.exec(text);
		if (view && first) {
			const at = view.editor.offsetToPos(first.index + first[0].length);
			view.editor.setCursor(at);
			view.editor.focus();
		}
		if (!this.settings.paragraphPrompts) new Notice('Paragraph prompts are turned off in settings: turn on “Show paragraph prompts” to see them.', 8000);
	}

	private copyPromptSet() {
		new PromptSetModal(this.app, this.promptSets(), 'Copy which prompt set?', false, (set) => {
			if (!set) return;
			new PromptModal(this.app, 'Copy prompt set', 'Name of your set', `My ${set.name.replace(/^(?:Problem question|Essay): /, '')}`, (name) => {
				const n = name.trim();
				if (!n) return;
				if (this.promptSets().some((s) => s.name.toLowerCase() === n.toLowerCase())) {
					new Notice(`There is already a prompt set called “${n}”.`);
					return;
				}
				void this.app.vault.create(this.newNotePath('', `Prompts - ${n}`), setToNote(set, n)).then((file) => this.app.workspace.getLeaf('tab').openFile(file));
			}).open();
		}).open();
	}

	exportOptions(file: TFile): ExportOptions {
		const s = this.forPath(file.path).settings;
		return {
			font: s.font,
			fontSize: s.fontSize,
			footnoteSize: s.footnoteSize,
			lineSpacing: s.lineSpacing,
			smartQuotes: s.smartQuotes,
			pageNumbers: s.pageNumbers,
			title: s.useTitle ? file.basename : undefined,
			headingScheme: s.headingScheme,
			aglcTopLevel: s.aglcTopLevel,
			keepFootnotesTogether: s.keepFootnotesTogether,
			bibliography: s.bibliography,
		};
	}

	/**
	 * A note's text and options as the pages show it (the preview and every export): its embedded notes set inline,
	 * and the pictures it shows on lines of their own loaded.
	 */
	async forPages(file: TFile, markdown: string): Promise<{ markdown: string; options: ExportOptions }> {
		const expanded = await expandEmbeds(this.app, markdown, file.path);
		const pictures: Pictures = {};
		for (const line of expanded.split('\n')) {
			const path = pictureLine(line);
			if (path && !(path in pictures)) {
				const pic = await pagePicture(this.app, path);
				if (pic) pictures[path] = pic;
			}
		}
		return { markdown: expanded, options: { ...this.exportOptions(file), pictures } };
	}

	/** Where a note's export is written. */
	exportPath(file: TFile, format: ExportFormat): string {
		const folder = this.settings.exportFolder || file.parent?.path || '';
		return normalizePath(`${folder}/${file.basename}.${format}`);
	}

	/** The first free path like `path` ("Essay 2.docx", "Essay 3.docx" …). */
	private freePath(path: string): string {
		const dot = path.lastIndexOf('.');
		const base = path.slice(0, dot);
		const ext = path.slice(dot);
		let n = 2;
		while (this.app.vault.getAbstractFileByPath(`${base} ${n}${ext}`)) n++;
		return `${base} ${n}${ext}`;
	}

	/** True when an exported file was changed (eg edited in Word) since the plugin last wrote it. */
	private async changedSinceExport(path: string): Promise<boolean> {
		const stat = await this.app.vault.adapter.stat(path);
		if (!stat) return false;
		const written = this.history.enabled ? await this.history.getWritten(path).catch(() => null) : null;
		return !written || written.mtime !== stat.mtime || written.size !== stat.size;
	}

	private async exportFile(file: TFile, format: ExportFormat) {
		const folder = this.settings.exportFolder || file.parent?.path || '';
		if (this.settings.exportFolder && !this.app.vault.getAbstractFileByPath(folder)) {
			await this.app.vault.createFolder(folder);
		}
		const path = this.exportPath(file, format);
		if (this.app.vault.getAbstractFileByPath(path) instanceof TFile && (await this.changedSinceExport(path))) {
			const kept = this.history.enabled ? ' If you replace it, the current file is kept in the note\'s version history and can be restored.' : '';
			new ChoiceModal(
				this.app,
				`${file.basename}.${format} already exists`,
				`${path} has changed since it was last exported from this note (it may have been edited in Word), or it was not exported by this plugin.${kept}`,
				[
					{ label: 'Save as a new file', action: () => { void this.writeExport(file, format, this.freePath(path)); } },
					{ label: 'Replace it', cta: true, action: () => { void this.writeExport(file, format, path); } },
				],
			).open();
			return;
		}
		await this.writeExport(file, format, path);
	}

	private async writeExport(file: TFile, format: ExportFormat, path: string) {
		// The text as it is in an open editor, which may not be saved yet.
		const open = this.app.workspace.getLeavesOfType('markdown').map((l) => l.view).find((v): v is MarkdownView => v instanceof MarkdownView && v.file === file);
		const markdown = open ? open.editor.getValue() : await this.app.vault.cachedRead(file);
		const analysis = analyseDocument(markdown, { disabled: new Set(this.settings.disabledRules), showInfo: false });
		const errors = analysis.issues.filter((i) => i.severity === 'error').length;
		try {
			let footnotes: number;
			let warnings: string[] = [];
			let data: string | ArrayBuffer;
			if (format === 'docx') {
				const pages = await this.forPages(file, markdown);
				const r = await exportDocx(pages.markdown, pages.options);
				footnotes = r.footnotes;
				warnings = r.warnings;
				data = r.data;
			} else {
				const pages = await this.forPages(file, markdown);
				const r = exportHtml(pages.markdown, { ...pages.options, title: pages.options.title ?? file.basename });
				footnotes = r.footnotes;
				data = r.html;
			}
			const existing = this.app.vault.getAbstractFileByPath(path);
			let kept = false;
			if (existing instanceof TFile) {
				// Keep the file being replaced. If that fails, do not replace it.
				if (this.history.enabled) {
					const old = format === 'docx' ? await this.app.vault.readBinary(existing) : await this.app.vault.read(existing);
					if (!(await this.history.snapshot(path, old, { label: 'Before exporting again' }))) {
						new Notice(`Export cancelled: a copy of the existing ${path} could not be kept, so it was not replaced.`);
						return;
					}
					kept = true;
				}
				if (typeof data === 'string') await this.app.vault.modify(existing, data);
				else await this.app.vault.modifyBinary(existing, data);
			} else if (typeof data === 'string') {
				await this.app.vault.create(path, data);
			} else {
				await this.app.vault.createBinary(path, data);
			}
			await this.recordWritten(path);
			const notes = [`Exported ${path} with ${footnotes} ${footnotes === 1 ? 'footnote' : 'footnotes'}.`];
			if (kept) notes.push('The file it replaced is kept in the note\'s version history.');
			if (errors > 0) notes.push(`${errors} AGLC4 ${errors === 1 ? 'error was' : 'errors were'} exported as written.`);
			notes.push(...warnings);
			new Notice(notes.join('\n'), 8000);
		} catch (e) {
			console.error('AGLC4 export failed', e);
			new Notice(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/** Remember an exported file's state, to notice if it is later changed elsewhere. */
	private async recordWritten(path: string) {
		if (!this.history.enabled) return;
		const stat = await this.app.vault.adapter.stat(path);
		if (stat) await this.history.setWritten(path, { mtime: stat.mtime, size: stat.size }).catch(() => undefined);
	}

	// -----------------------------------------------------------------------------------------------------
	// Version history

	/** Keep the text before a change the plugin makes in an editor (which Undo can also reverse). */
	private backup(file: TFile | null, text: string, label: string) {
		if (file && this.history.enabled) void this.history.snapshot(file.path, text, { label });
	}

	private editorFor(file: TFile): Editor | null {
		let found: Editor | null = null;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (!found && leaf.view instanceof MarkdownView && leaf.view.file === file) found = leaf.view.editor;
		});
		return found;
	}

	/** Restore a note's text, keeping the current text in the history first. */
	private async restoreNote(file: TFile, text: string, label: string) {
		const editor = this.editorFor(file);
		const current = editor ? editor.getValue() : await this.app.vault.read(file);
		if (current === text) return;
		if (this.history.enabled && !(await this.history.snapshot(file.path, current, { label }))) {
			new Notice('Not restored: the current text could not be kept in the version history first.');
			return;
		}
		if (editor) replaceText(editor, text);
		else await this.app.vault.modify(file, text);
	}

	/** Restore an earlier copy of an exported file, keeping the current one in the history first. */
	private async restoreExport(path: string, data: string | ArrayBuffer, label: string) {
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			const old = typeof data === 'string' ? await this.app.vault.read(existing) : await this.app.vault.readBinary(existing);
			if (!(await this.history.snapshot(path, old, { label }))) {
				new Notice('Not restored: the current file could not be kept in the version history first.');
				return;
			}
			if (typeof data === 'string') await this.app.vault.modify(existing, data);
			else await this.app.vault.modifyBinary(existing, data);
		} else if (typeof data === 'string') {
			await this.app.vault.create(path, data);
		} else {
			await this.app.vault.createBinary(path, data);
		}
		await this.recordWritten(path);
		new Notice(`Restored ${path}.`);
	}

	private async openHistory(file?: TFile) {
		if (file && this.app.workspace.getActiveFile() !== file) await this.app.workspace.getLeaf(false).openFile(file);
		const existing = this.app.workspace.getLeavesOfType(HISTORY_VIEW)[0];
		if (existing) {
			await this.app.workspace.revealLeaf(existing);
			return;
		}
		const leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('split');
		await leaf.setViewState({ type: HISTORY_VIEW, active: false });
		await this.app.workspace.revealLeaf(leaf);
	}

	private async restoreDeleted() {
		if (!this.history.enabled) {
			new Notice('Version history is turned off in settings.');
			return;
		}
		const entries = (await this.history.deleted()).filter((e) => e.path.endsWith('.md'));
		if (entries.length === 0) {
			new Notice('No deleted notes in the version history.');
			return;
		}
		new DeletedModal(this.app, entries, (e) => {
			void (async () => {
				const newest = e.versions[e.versions.length - 1]!;
				let text: string | ArrayBuffer;
				try {
					text = await this.history.readDeleted(e, newest);
				} catch (err) {
					new Notice(err instanceof Error ? err.message : String(err));
					return;
				}
				if (typeof text !== 'string') return;
				const path = this.app.vault.getAbstractFileByPath(e.path) ? this.freePath(e.path) : e.path;
				const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
				if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
				await this.history.undelete(e, path);
				const file = await this.app.vault.create(path, text);
				await this.app.workspace.getLeaf('tab').openFile(file);
				new Notice(`Restored ${path} as last saved ${formatDay(newest.time)}, ${formatTime(newest.time)}. Its earlier versions are in its version history.`);
			})();
		}).open();
	}

	// -----------------------------------------------------------------------------------------------------
	// Settings

	onunload() {
		this.history.flushAll();
	}

	async loadSettings() {
		const data = (await this.loadData()) as Partial<Aglc4Settings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data ?? {});
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.updateStatusVisibility();
		this.updatePreviewButton();
		this.refreshEditors();
		for (const leaf of this.app.workspace.getLeavesOfType(PAGE_PREVIEW_VIEW)) {
			if (leaf.view instanceof PagePreviewView) leaf.view.rerender();
		}
	}

	private async disableRule(rule: string) {
		if (!this.settings.disabledRules.includes(rule)) this.settings.disabledRules.push(rule);
		await this.saveSettings();
		new Notice(`AGLC4 rule “${rule}” disabled. Re-enable it in the plugin settings.`);
	}

	private refreshEditors() {
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView) {
				const cm = cmOf(leaf.view.editor);
				cm?.dispatch({ effects: refreshEffect.of(null) });
			}
		});
	}
}
