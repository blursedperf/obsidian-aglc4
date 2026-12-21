import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { fixChange, fixLabel } from '../src/editor/extension';

describe('Fix button', () => {
	it('applies its fix to the text it was shown for', () => {
		const fix = { from: 15, to: 19, insert: ', ' };
		const doc = EditorState.create({ doc: 'Cite: 175 CLR 1 at 45.' }).doc;
		expect(fixChange(doc, doc, fix)).toEqual(fix);
	});
	it('does nothing once the text has changed, so a second press cannot delete more', () => {
		let state = EditorState.create({ doc: 'Cite: 175 CLR 1 at 45.' });
		const shown = state.doc;
		const first = fixChange(state.doc, shown, { from: 15, to: 19, insert: ', ' })!;
		state = state.update({ changes: first }).state;
		expect(state.doc.toString()).toBe('Cite: 175 CLR 1, 45.');
		// Pressing again: the box still holds the old positions.
		expect(fixChange(state.doc, shown, { from: 15, to: 19, insert: ', ' })).toBeNull();
		expect(state.doc.toString()).toBe('Cite: 175 CLR 1, 45.');
	});
	it('says what it changes', () => {
		const doc = EditorState.create({ doc: '*Mabo*, (1992) 175 CLR 1.' }).doc;
		expect(fixLabel(doc, { from: 6, to: 7, insert: '' })).toBe('Remove “,”');
		expect(fixLabel(doc, { from: 6, to: 6, insert: ';' })).toBe('Add “;”');
		expect(fixLabel(doc, { from: 8, to: 14, insert: '[1992]' })).toBe('Fix: “[1992]”');
		expect(fixLabel(doc, { from: 8, to: 14, insert: '[1992]', label: 'Square brackets' })).toBe('Square brackets');
	});
});
