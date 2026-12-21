/**
 * Small pieces of interface the plugin shares: one way to ask before acting, and the toolbar at the top of its
 * views (the page preview and version history).
 */
import { type App, Modal, setIcon } from 'obsidian';

export interface Choice {
	text: string;
	/** Deletes or replaces something: drawn red, and Enter cancels instead. */
	danger?: boolean;
	run(): unknown;
}

export interface AskOptions {
	title: string;
	message: string;
	/** One choice, or several (the last is the main one). */
	choices: Choice | Choice[];
	/** The button that does nothing ("Cancel" unless given). */
	cancel?: string;
}

/**
 * Asks before acting, so every question looks and answers the same: Cancel first (on the left), then the
 * choices; a choice that deletes or replaces is red. Enter answers with the safe choice: Cancel when any choice
 * is red, otherwise the main (last) choice.
 */
class AskModal extends Modal {
	constructor(app: App, private opts: AskOptions) {
		super(app);
		this.setTitle(opts.title);
	}

	onOpen(): void {
		this.contentEl.createEl('p', { text: this.opts.message });
		const choices = Array.isArray(this.opts.choices) ? this.opts.choices : [this.opts.choices];
		const row = this.contentEl.createDiv({ cls: 'modal-button-container' });
		const no = row.createEl('button', { text: this.opts.cancel ?? 'Cancel', attr: { type: 'button' } });
		no.addEventListener('click', () => this.close());
		let main: HTMLButtonElement = no;
		choices.forEach((c, i) => {
			const last = i === choices.length - 1;
			const b = row.createEl('button', { text: c.text, cls: c.danger ? 'mod-warning' : last ? 'mod-cta' : '', attr: { type: 'button' } });
			b.addEventListener('click', () => { this.close(); void c.run(); });
			if (last) main = b;
		});
		(choices.some((c) => c.danger) ? no : main).focus();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Ask `opts.title`, and run the choice picked (nothing on Cancel). */
export function ask(app: App, opts: AskOptions): void {
	new AskModal(app, opts).open();
}

export interface ToolbarButton {
	icon: string;
	label: string;
	/** Show only the icon (the label becomes its tooltip). */
	iconOnly?: boolean;
	onClick(): void;
}

export interface Toolbar {
	el: HTMLElement;
	addText(text: string, cls?: string): HTMLElement;
	addSpacer(): void;
	addButton(b: ToolbarButton): HTMLButtonElement;
}

/** A toolbar as the first row of `parent`: readings on the left, actions on the right. */
export function addToolbar(parent: HTMLElement, label: string): Toolbar {
	const el = parent.createDiv({ cls: 'aglc-toolbar', attr: { role: 'toolbar', 'aria-label': label } });
	return {
		el,
		addText: (text, cls) => el.createSpan({ cls: `aglc-toolbar-text ${cls ?? ''}`.trim(), text }),
		addSpacer: () => { el.createDiv({ cls: 'aglc-toolbar-spacer' }); },
		addButton: (b) => {
			const btn = el.createEl('button', { cls: b.iconOnly ? 'clickable-icon' : '', attr: { type: 'button', 'aria-label': b.label } });
			setIcon(btn.createSpan({ cls: 'aglc-toolbar-icon' }), b.icon);
			if (!b.iconOnly) btn.createSpan({ text: b.label });
			btn.addEventListener('click', () => b.onClick());
			return btn;
		},
	};
}
