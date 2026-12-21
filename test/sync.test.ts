import { describe, expect, it } from 'vitest';
import { noteSource, paragraphSource, plainWords, previewTarget } from '../src/layout/sync';

const NOTE = [
	'# Title',
	'',
	'The High Court rejected *terra nullius*.[^1] It was applied again.[^2]',
	'',
	'A second paragraph with no footnotes at all.',
	'',
	'A third, citing again.[^1]',
	'',
	'[^1]: *Mabo v Queensland [No 2]* (1992) 175 CLR 1.',
	'[^2]: Ibid 29.',
	'',
].join('\n');

describe('page preview and note in step', () => {
	it('reduces Markdown to the words the pages show', () => {
		expect(plainWords('The *High* Court[^1] held [[Mabo|this]].')).toBe('The High Court held this.');
		expect(plainWords('## A heading')).toBe('A heading');
		expect(plainWords('- [ ] A task')).toBe('A task');
		// The pages use typographic quotes and drop escapes: both sides read the same.
		expect(plainWords('"Native title" \\*is\\* it\'s')).toBe(plainWords('“Native title” *is* it’s'));
	});

	it('finds the footnote and paragraph for the cursor', () => {
		const inSecond = NOTE.indexOf('second paragraph');
		expect(previewTarget(NOTE, inSecond)).toEqual({ note: 1, inNote: false, words: 'A second paragraph with no footnotes at all.' });
		// Before any footnote reference.
		expect(previewTarget(NOTE, NOTE.indexOf('High')).note).toBeNull();
		// In a footnote's text: that footnote, by its first reference.
		expect(previewTarget(NOTE, NOTE.indexOf('Ibid 29'))).toEqual({ note: 1, inNote: true, words: null });
		expect(previewTarget(NOTE, NOTE.indexOf('*Mabo v'))).toEqual({ note: 0, inNote: true, words: null });
	});

	it('counts every reference as its own footnote, as the pages do', () => {
		// The third reference ([^1] again) is footnote 3 in the pages, and leads back to footnote 1's text.
		const third = noteSource(NOTE, 2)!;
		expect(NOTE.slice(third.ref - 4, third.ref)).toBe('[^1]');
		expect(NOTE.slice(third.content).startsWith('*Mabo')).toBe(true);
		expect(noteSource(NOTE, 3)).toBeNull();
	});

	it('finds a paragraph by its opening words, outside footnotes', () => {
		expect(paragraphSource(NOTE, 'A second paragraph with no footnotes')).toBe(NOTE.indexOf('A second'));
		expect(paragraphSource(NOTE, 'Title')).toBe(NOTE.indexOf('Title'));
		expect(paragraphSource(NOTE, 'Ibid 29.')).toBeNull();
		expect(paragraphSource(NOTE, 'Nowhere in the note')).toBeNull();
	});
});
