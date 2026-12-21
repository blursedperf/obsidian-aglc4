/**
 * CodeMirror extension: underlines AGLC4 problems in footnotes, shows the next required element after
 * the cursor, explains problems on hover with one-click fixes, and keeps "(n X)" cross-references
 * pointing at the right footnotes.
 */
import { type Extension, Prec, StateEffect, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType, closeHoverTooltips, hoverTooltip, keymap } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import { nextRequired } from '../aglc/citation';
import { type DocumentAnalysis, analyseDocument } from '../aglc/document';
import type { Issue } from '../aglc/types';
import { excludedRanges, footnoteKeys, relabelKeys, remapCrossReferences, renumberInPlace, scanFootnotes, type FootnoteScan, type Note } from '../footnotes';
import { type TopLevel, backMatterIndex, hasTypedNumber, numberHeadings } from '../layout/headings';
import type { PromptSet } from '../prompts/sets';
import type { Aglc4Settings } from '../settings';
import { atFinishedFootnote, footnoteAt, minimalChange, referenceFor } from './context';

export interface AglcHost {
	settings: Aglc4Settings;
	/** Whether the plugin works in the note at `path`, and the note's settings (with its own properties). */
	forPath(path: string | null): { enabled: boolean; settings: Aglc4Settings; numbered: boolean };
	/** Called after each analysis of the focused editor, for the status bar; null in a note that is off. */
	report(analysis: DocumentAnalysis | null, next: string | null, view: EditorView): void;
	disableRule(rule: string): void;
	/**
	 * Go back from the footnote at the cursor to its reference. `finished` is true when the footnote was
	 * finished with Enter (the footnote pane may then close). Returns false if there is no reference.
	 */
	returnFromFootnote(view: EditorView, finished: boolean): boolean;
	/** True when Vim key bindings are on, so Escape is left to Vim. */
	vimMode(): boolean;
	/** The paragraph prompts chosen for the note at `path`, or null for none. */
	promptSet(path: string | null): PromptSet | null;
	/** The cursor moved, or the text changed, in an editor that has the keyboard (for the page preview and footnote pane). */
	cursorMoved(view: EditorView): void;
	/** Edit the footnote whose text starts at `offset` in the note shown in `view`. */
	editFootnote(view: EditorView, offset: number): void;
}

/** Dispatch to make every editor re-run the analysis (eg after settings change). */
export const refreshEffect = StateEffect.define<null>();

class HintWidget extends WidgetType {
	constructor(readonly label: string, readonly hint: string) { super(); }
	eq(other: HintWidget): boolean { return other.label === this.label; }
	toDOM(): HTMLElement {
		const el = createSpan({ cls: 'aglc-hint', text: `‹${this.label}›` });
		el.setAttribute('aria-label', this.hint);
		return el;
	}
	ignoreEvent(): boolean { return true; }
}

/** A heading's AGLC4 number, shown faintly before the heading text. */
class HeadingNumberWidget extends WidgetType {
	constructor(readonly number: string) { super(); }
	eq(other: HeadingNumberWidget): boolean { return other.number === this.number; }
	toDOM(): HTMLElement {
		const el = createSpan({ cls: 'aglc-heading-num', text: this.number });
		el.setAttribute('aria-label', 'AGLC4 heading number, added on export');
		return el;
	}
	ignoreEvent(): boolean { return true; }
}

/** Positions and AGLC4 numbers of the headings in a note. */
function headingNumbers(text: string, top: TopLevel): { at: number; number: string }[] {
	const excluded = excludedRanges(text);
	const found: { level: number; at: number; text: string }[] = [];
	const re = /^(#{1,6})[ \t]+(.*)$/gm;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		const at = m.index;
		if (excluded.some(([a, b]) => at >= a && at < b)) continue;
		found.push({ level: m[1]!.length, at: at + m[0].length - m[2]!.length, text: m[2]! });
	}
	const numbers = numberHeadings(found.map((f) => f.level), top, backMatterIndex(found.map((f) => f.text)));
	return found.flatMap((f, i) => {
		const n = numbers[i]!.number;
		return n && !hasTypedNumber(f.text) ? [{ at: f.at, number: n }] : [];
	});
}

function pathOf(view: EditorView): string | null {
	return view.state.field(editorInfoField, false)?.file?.path ?? null;
}

function isConsistent(scan: FootnoteScan): boolean {
	return scan.notes.every((n) => n.label === null || n.def !== null) && scan.defs.every((d) => scan.notes.some((n) => n.def === d));
}

export function buildExtension(host: AglcHost): Extension {
	const plugin = ViewPlugin.fromClass(class {
		decorations: DecorationSet = Decoration.none;
		analysis: DocumentAnalysis | null = null;
		private cached: { doc: EditorView['state']['doc']; text: string; key: string; fnIdx: number; analysis: DocumentAnalysis } | null = null;
		private snapshot: string[] | null = null;
		/** Whether the note was edited in this editor since footnote order was last recorded. */
		private edited = false;
		private path: string | null = null;
		private timer: number | null = null;

		constructor(readonly view: EditorView) {
			this.compute();
			this.syncSnapshot(true);
		}

		update(u: ViewUpdate) {
			const refresh = u.transactions.some((t) => t.effects.some((e) => e.is(refreshEffect)));
			if (u.docChanged || u.selectionSet || u.focusChanged || refresh) this.compute();
			// Only the editor being worked in: another pane on the same note mirrors its changes.
			if ((u.selectionSet || u.docChanged) && u.view.contentDOM.contains(u.view.root.activeElement)) host.cursorMoved(u.view);
			const path = this.currentPath();
			if (path !== this.path) this.syncSnapshot(true);
			else if (u.docChanged && this.syncing()) {
				// Typed, pasted, dragged or deleted here, not mirrored from another pane on the note or read from disk:
				// only the editor the change was made in renumbers, so two panes never both do.
				if (u.transactions.some((t) => t.docChanged && (t.isUserEvent('input') || t.isUserEvent('delete') || t.isUserEvent('move')))) this.edited = true;
				this.scheduleSync();
			}
		}

		destroy() {
			if (this.timer !== null) window.clearTimeout(this.timer);
		}

		private currentPath(): string | null {
			return pathOf(this.view);
		}

		/** Whether footnote moves are followed here: cross-references kept in sync, footnotes renumbered, or both. */
		private syncing(): boolean {
			const n = host.forPath(this.currentPath());
			return n.enabled && (n.settings.syncCrossRefs || n.settings.renumber);
		}

		private scheduleSync() {
			if (this.timer !== null) window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => { this.timer = null; this.syncSnapshot(false); }, 600);
		}

		/**
		 * Record footnote order. If it changed since the last consistent state (a footnote number was moved,
		 * added or taken out), renumber the footnotes 1, 2, 3 … in reading order and fix "(n X)".
		 */
		private syncSnapshot(reset: boolean) {
			const text = this.view.state.doc.toString();
			const scan = scanFootnotes(text);
			if (!isConsistent(scan) && !reset) return;
			const keys = footnoteKeys(scan);
			const before = this.snapshot;
			const edited = this.edited;
			this.edited = false;
			this.snapshot = keys;
			this.path = this.currentPath();
			if (reset || !before || !this.syncing()) return;
			if (before.join('\n') === keys.join('\n')) return;
			const settings = host.forPath(this.path).settings;
			if (settings.renumber && edited) {
				const r = renumberInPlace(text);
				if (r) {
					// Each change is small and in place, so the cursor stays where it was.
					this.view.dispatch({ changes: r.changes, userEvent: 'input.aglc-renumber' });
					// "(n X)" is then fixed against the order before the move, under the new labels.
					this.snapshot = relabelKeys(before, r.relabelled);
					this.syncSnapshot(false);
					return;
				}
			}
			if (!settings.syncCrossRefs) return;
			const r = remapCrossReferences(text, before, keys);
			if (r.changed === 0) return;
			const change = minimalChange(text, r.text);
			if (change) this.view.dispatch({ changes: change, userEvent: 'input.aglc-crossref' });
		}

		private compute() {
			const note = host.forPath(this.currentPath());
			if (!note.enabled) {
				// A note the plugin does not work in: nothing is shown.
				this.analysis = null;
				this.decorations = Decoration.none;
				host.report(null, null, this.view);
				return;
			}
			const s = note.settings;
			const state = this.view.state;
			const cursor = state.selection.main.head;
			const key = `${[...s.disabledRules].sort().join(',')}|${s.showInfo}`;
			let text: string;
			let analysis: DocumentAnalysis;
			const prev = this.cached;
			const footnoteIndexAt = (a: DocumentAnalysis, pos: number) => a.scan.notes.findIndex((n) => pos >= n.contentFrom && pos <= n.contentFrom + n.content.length + 1);
			if (prev && prev.doc === state.doc && prev.key === key && footnoteIndexAt(prev.analysis, cursor) === prev.fnIdx) {
				text = prev.text;
				analysis = prev.analysis;
			} else {
				text = state.doc.toString();
				analysis = analyseDocument(text, { disabled: new Set(s.disabledRules), showInfo: s.showInfo, cursor });
				this.cached = { doc: state.doc, text, key, fnIdx: footnoteIndexAt(analysis, cursor), analysis };
			}
			this.analysis = analysis;

			const ranges = [];
			if (s.underline) {
				for (const i of analysis.issues) {
					const from = Math.max(0, Math.min(i.from, text.length));
					const to = Math.max(from, Math.min(i.to, text.length));
					if (to <= from) continue;
					ranges.push(Decoration.mark({ class: `aglc-issue aglc-${i.severity}` }).range(from, to));
				}
			}

			let next: string | null = null;
			const ctx = footnoteAt(text, cursor, analysis.scan);
			if (ctx) {
				const after = text.slice(cursor, ctx.contentTo);
				if (/^\s*(?:;|$)/.test(after)) {
					const hint = nextRequired(text.slice(ctx.contentFrom, cursor));
					if (hint) {
						next = hint.label;
						if (s.ghostHint && state.selection.main.empty) {
							ranges.push(Decoration.widget({ widget: new HintWidget(hint.label, hint.hint), side: 1 }).range(cursor));
						}
					}
				}
			}
			if (s.headingScheme === 'aglc' && note.numbered) {
				for (const h of headingNumbers(text, s.aglcTopLevel)) {
					ranges.push(Decoration.widget({ widget: new HeadingNumberWidget(h.number), side: -1 }).range(h.at));
				}
			}
			this.decorations = Decoration.set(ranges, true);
			host.report(analysis, next, this.view);
		}
	}, { decorations: (v) => v.decorations });

	const tooltip = hoverTooltip((view, pos) => {
		const note = host.forPath(pathOf(view));
		if (!note.enabled) return null;
		const analysis = view.plugin(plugin)?.analysis ?? null;
		// A footnote number: the footnote's text, and its problems.
		const footnote = analysis ? footnoteForRef(analysis, pos) : null;
		const issues = note.settings.underline ? analysis?.issues.filter((i) => pos >= i.from && pos <= i.to) ?? [] : [];
		if (!footnote && issues.length === 0) return null;
		const from = Math.min(...issues.map((i) => i.from), footnote?.ref.from ?? Infinity);
		const to = Math.max(...issues.map((i) => i.to), footnote?.ref.to ?? -Infinity);
		return {
			pos: from,
			end: to,
			above: true,
			create: () => {
				const dom = createDiv({ cls: 'aglc-tooltip' });
				// The drawn number's own "Footnote 3" tooltip would show on top of this box.
				if (footnote) view.contentDOM.querySelectorAll('.cm-lp-footnote[title]').forEach((el) => el.removeAttribute('title'));
				if (footnote) dom.appendChild(renderFootnote(view, footnote, analysis!, note.settings.underline, host));
				if (issues.length > 0) dom.appendChild(renderTooltip(view, issues, host));
				return { dom };
			},
		};
	}, { hoverTime: 350 });

	// Option: finish a footnote and go back to the text. Enter only after the closing full stop, where no
	// suggestion list can be open; Escape anywhere in a footnote, unless a suggestion list is open.
	const finishKeys = Prec.high(keymap.of([
		{
			key: 'Enter',
			run: (view) => {
				const note = host.forPath(pathOf(view));
				if (!note.enabled || !note.settings.returnOnFinish || !view.state.selection.main.empty) return false;
				const text = view.state.doc.toString();
				if (!atFinishedFootnote(text, view.state.selection.main.head)) return false;
				return host.returnFromFootnote(view, true);
			},
		},
		{
			key: 'Escape',
			run: (view) => {
				const note = host.forPath(pathOf(view));
				if (!note.enabled || !note.settings.returnOnFinish || host.vimMode()) return false;
				if (view.dom.ownerDocument.querySelector('.suggestion-container')) return false;
				const text = view.state.doc.toString();
				const head = view.state.selection.main.head;
				if (referenceFor(text, head) === null) return false;
				// Leaving a footnote with nothing written in it is done with it: the footnote pane may close.
				const ctx = footnoteAt(text, head);
				const empty = !!ctx && text.slice(ctx.contentFrom, ctx.contentTo).trim() === '';
				return host.returnFromFootnote(view, empty);
			},
		},
	]));

	return [plugin, tooltip, finishKeys];
}

const SEVERITY_LABEL: Record<Issue['severity'], string> = { error: 'Error', warning: 'Warning', info: 'Suggestion' };

/**
 * The change a Fix button makes, or null when the note has changed since the button was shown: its
 * positions would then point at other text (pressing it again after a fix would delete more).
 */
export function fixChange(doc: Text, shownWith: Text, fix: NonNullable<Issue['fix']>): { from: number; to: number; insert: string } | null {
	if (doc !== shownWith) return null;
	return { from: fix.from, to: fix.to, insert: fix.insert };
}

/** What a Fix button says it will do: "Remove “,”", "Add “,”", or the replacement. */
export function fixLabel(doc: Text, fix: NonNullable<Issue['fix']>): string {
	if (fix.label) return fix.label;
	const quote = (s: string) => `“${s.length > 40 ? `${s.slice(0, 40)}…` : s}”`;
	if (fix.insert === '') {
		const removed = doc.sliceString(fix.from, fix.to).trim();
		return removed ? `Remove ${quote(removed)}` : 'Remove the space';
	}
	if (fix.from === fix.to) return `Add ${quote(fix.insert)}`;
	return `Fix: ${quote(fix.insert)}`;
}

/** The footnote a footnote number at `pos` refers to, with that number's place. */
function footnoteForRef(a: DocumentAnalysis, pos: number): { ref: { from: number; to: number }; note: Note } | null {
	const ref = a.scan.refs.find((r) => pos >= r.from && pos <= r.to);
	const note = ref ? a.scan.notes.find((n) => n.label === ref.label && n.def) : null;
	return ref && note ? { ref, note } : null;
}

/** A footnote's text with its italics, for the footnote number's hover box. */
function footnoteText(parent: HTMLElement, text: string): void {
	for (const part of text.split(/(\*[^*\n]+\*|_[^_\n]+_)/)) {
		if (!part) continue;
		if (/^([*_]).+\1$/.test(part)) parent.createEl('em', { text: part.slice(1, -1) });
		else parent.appendText(part);
	}
}

/** The box for a footnote number: the footnote's text, how many problems it has, and a button to edit it. */
function renderFootnote(view: EditorView, f: { note: Note }, a: DocumentAnalysis, underline: boolean, host: AglcHost): HTMLElement {
	const item = createDiv({ cls: 'aglc-tooltip-item aglc-tooltip-footnote' });
	const head = item.createDiv({ cls: 'aglc-tooltip-head' });
	head.createSpan({ cls: 'aglc-tooltip-severity', text: `Footnote ${f.note.number}` });
	const def = f.note.def!;
	const problems = underline ? a.issues.filter((i) => i.from >= def.contentFrom && i.to <= def.to) : [];
	if (problems.length > 0) {
		const errors = problems.filter((i) => i.severity === 'error').length;
		head.createSpan({ cls: 'aglc-tooltip-ref', text: `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}${errors > 0 ? `, ${errors} ${errors === 1 ? 'error' : 'errors'}` : ''}` });
	}
	const body = item.createDiv({ cls: 'aglc-tooltip-message aglc-tooltip-note-text' });
	const content = f.note.content.trim();
	if (content) footnoteText(body, content.length > 400 ? `${content.slice(0, 400)}…` : content);
	else body.createSpan({ cls: 'aglc-tooltip-ref', text: 'Empty: nothing written yet.' });
	const actions = item.createDiv({ cls: 'aglc-tooltip-actions' });
	const edit = actions.createEl('button', { cls: 'mod-cta', text: 'Edit footnote' });
	edit.addEventListener('click', (e) => {
		e.preventDefault();
		view.dispatch({ effects: closeHoverTooltips });
		host.editFootnote(view, def.to);
	});
	return item;
}

function renderTooltip(view: EditorView, issues: Issue[], host: AglcHost): HTMLElement {
	const dom = createDiv();
	// The note as it was when the box opened: a fix only applies to that text.
	const shownWith = view.state.doc;
	const fixButtons: HTMLButtonElement[] = [];
	const disableFixes = (label: string) => {
		for (const b of fixButtons) {
			b.disabled = true;
			b.setText(label);
		}
	};
	for (const i of issues) {
		const item = dom.createDiv({ cls: `aglc-tooltip-item aglc-tooltip-${i.severity}` });
		const head = item.createDiv({ cls: 'aglc-tooltip-head' });
		head.createSpan({ cls: 'aglc-tooltip-severity', text: SEVERITY_LABEL[i.severity] });
		// The rule's identifier, to look it up in the rules reference or name it under Disabled rules.
		const ref = head.createSpan({ cls: 'aglc-tooltip-ref', text: i.ref ? `AGLC4 ${i.ref} · ` : '' });
		ref.createEl('code', { cls: 'aglc-tooltip-rule', text: i.rule });
		item.createDiv({ cls: 'aglc-tooltip-message', text: i.message });
		const actions = item.createDiv({ cls: 'aglc-tooltip-actions' });
		if (i.fix) {
			const fix = i.fix;
			const btn = actions.createEl('button', { cls: 'mod-cta', text: fixLabel(shownWith, fix) });
			fixButtons.push(btn);
			btn.addEventListener('click', (e) => {
				e.preventDefault();
				const change = fixChange(view.state.doc, shownWith, fix);
				if (!change) {
					disableFixes('Text changed: hover again');
					return;
				}
				// One fix per box: the others' positions are out of date once the text changes.
				disableFixes('Fixed');
				view.dispatch({ changes: change, effects: closeHoverTooltips, userEvent: 'input.aglc-fix' });
				view.focus();
			});
		}
		const ignore = actions.createEl('button', { text: 'Ignore this rule' });
		ignore.setAttribute('aria-label', `Disable rule “${i.rule}” in settings`);
		ignore.addEventListener('click', (e) => {
			e.preventDefault();
			host.disableRule(i.rule);
		});
	}
	return dom;
}
