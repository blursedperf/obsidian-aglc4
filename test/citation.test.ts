import { describe, expect, it } from 'vitest';
import { analyseFootnote, suggestNext, nextRequired } from '../src/aglc/citation';

function kinds(text: string) {
	return analyseFootnote(text).segments.map((s) => s.kind);
}
function rules(text: string) {
	return analyseFootnote(text).issues.map((i) => i.rule);
}

describe('recognises correct AGLC4 citations without issues', () => {
	const good: [string, string][] = [
		['*Mabo v Queensland [No 2]* (1992) 175 CLR 1, 30 (Brennan J).', 'case-reported'],
		['*Donoghue v Stevenson* [1932] AC 562, 580.', 'case-reported'],
		['*Love v Commonwealth* [2020] HCA 3, [81].', 'case-mnc'],
		['*R v Smith* (Supreme Court of Victoria, Smith J, 12 March 1990).', 'case-unreported'],
		['*Native Title Act 1993* (Cth) s 223.', 'legislation'],
		['*Corporations Act 2001* (Cth) ss 180–4, sch 2.', 'legislation'],
		['Jane Smith, \'The Title of the Article\' (2004) 28(1) *Melbourne University Law Review* 1, 12.', 'journal'],
		['Jane Smith, \'Chapter Title\' in Ali Khan (ed), *Book Title* (Federation Press, 2nd ed, 2015) 10, 15.', 'chapter'],
		['Jane Smith, *Principles of Australian Law* (Federation Press, 3rd ed, 2018) 45.', 'book'],
		['Jane Smith, \'Headline of Article\', *The Age* (Melbourne, 5 May 2020) 3.', 'newspaper'],
		['Jane Smith, \'Title of Page\' (Web Page, 1 May 2020) <https://example.org/page>.', 'internet'],
		['*Convention on the Rights of the Child*, opened for signature 20 November 1989, 1577 UNTS 3 (entered into force 2 September 1990) art 3.', 'treaty'],
		['Commonwealth, *Parliamentary Debates*, House of Representatives, 4 June 2020, 4250 (Scott Morrison).', 'hansard'],
		['Ibid 45.', 'ibid'],
		['Ibid.', 'ibid'],
		['*Mabo* (n 3) 30.', 'subsequent'],
		['Smith (n 4) 23.', 'subsequent'],
	];
	for (const [text, kind] of good) {
		it(kind + ': ' + text.slice(0, 40), () => {
			const a = analyseFootnote(text);
			expect(a.segments[0]!.kind).toBe(kind);
			expect(a.issues).toEqual([]);
		});
	}

	it('allows a short title after a URL', () => {
		for (const t of [
			'Department of Health, *Review of the Act* (Issues Paper, 26 May 2026) <https://example.gov.au/review.pdf> (\u2018*Issues Paper*\u2019).',
			'Jane Smith, \'Title of Page\' (Web Page, 1 May 2020) <https://example.org/page> (\'*Title of Page*\').',
			'Jane Smith, \'Headline\', *The Age* (online, 5 May 2020) <https://theage.com.au/a> (\'*Headline*\').',
			'Law Council, *Annual Report* (Report, 2020) 12 <https://example.org/r.pdf>.',
		]) {
			expect([t, rules(t)]).toEqual([t, []]);
		}
		expect(rules('Department of Health, *Review of the Act* (Issues Paper, 26 May 2026) https://example.gov.au/review.pdf (\'*Issues Paper*\').')).toContain('url-brackets');
	});

	it('handles several sources with signals', () => {
		const t = 'See, eg, *Mabo v Queensland [No 2]* (1992) 175 CLR 1; *Native Title Act 1993* (Cth) s 223.';
		expect(kinds(t)).toEqual(['case-reported', 'legislation']);
		expect(rules(t)).toEqual([]);
	});

	it('leaves explanatory prose alone', () => {
		expect(rules('This point was not argued before the trial judge.')).toEqual([]);
		expect(kinds('This point was not argued before the trial judge.')).toEqual([null]);
	});
});

describe('flags incorrect and incomplete citations', () => {
	it('unitalicised case name', () => {
		const a = analyseFootnote('Mabo v Queensland [No 2] (1992) 175 CLR 1.');
		expect(a.issues.map((i) => i.rule)).toContain('case-italics');
		expect(a.issues.find((i) => i.rule === 'case-italics')!.fix!.insert).toBe('*Mabo v Queensland [No 2]*');
	});
	it('wrong year brackets for the series', () => {
		expect(rules('*Mabo v Queensland [No 2]* [1992] 175 CLR 1.')).toContain('year-brackets');
		expect(rules('*Donoghue v Stevenson* (1932) AC 562.')).toContain('year-brackets');
	});
	it('NSWLR: square brackets until 1981, round from 1982, when its volumes began', () => {
		const wrong = analyseFootnote('*Beaton v McDivitt* [1987] 13 NSWLR 162.').issues.find((i) => i.rule === 'year-brackets');
		expect(wrong?.message).toContain('from 1982');
		expect(wrong?.fix?.insert).toBe('(1987)');
		expect(rules('*Beaton v McDivitt* (1987) 13 NSWLR 162.')).not.toContain('year-brackets');
		expect(rules('*Smith v Jones* [1976] 2 NSWLR 72.')).not.toContain('year-brackets');
		const early = analyseFootnote('*Smith v Jones* (1976) 2 NSWLR 72.').issues.find((i) => i.rule === 'year-brackets');
		expect(early?.fix?.insert).toBe('[1976]');
		expect(rules('*Smith v Jones* [1982] 1 NSWLR 1.')).toContain('year-brackets');
		expect(rules('*Smith v Jones* (1981) 2 NSWLR 1.')).toContain('year-brackets');
	});
	it('round brackets on a medium neutral citation', () => {
		expect(rules('*Love v Commonwealth* (2020) HCA 3.')).toContain('mnc-brackets');
	});
	it('missing starting page', () => {
		const a = analyseFootnote('*Mabo v Queensland [No 2]* (1992) 175 CLR.');
		expect(a.issues.map((i) => i.rule)).toContain('incomplete');
		expect(a.issues.find((i) => i.rule === 'incomplete')!.message).toMatch(/starting page/);
	});
	it('missing jurisdiction', () => {
		expect(rules('*Native Title Act 1993* s 223.')).not.toContain('incomplete');
	});
	it('jurisdiction spelled out', () => {
		const a = analyseFootnote('*Native Title Act 1993* (Commonwealth) s 223.');
		expect(a.issues.find((i) => i.rule === 'leg-jurisdiction')!.fix!.insert).toBe('Cth');
	});
	it('year outside italics', () => {
		expect(rules('*Native Title Act* 1993 (Cth).')).toContain('leg-year-italics');
	});
	it('journal name not italicised', () => {
		expect(rules('Jane Smith, \'Title\' (2004) 28(1) Melbourne University Law Review 1.')).toContain('journal-italics');
		expect(rules('Jane Smith, \'Title\' (2004) 28(1) *Melbourne University Law Review* 1.')).not.toContain('journal-italics');
	});
	it('missing closing full stop', () => {
		expect(rules('*Mabo v Queensland [No 2]* (1992) 175 CLR 1')).toContain('closing-stop');
	});
	it('comma between (n X) and pinpoint', () => {
		expect(rules('*Mabo* (n 3), 30.')).toContain('n-comma');
	});
	it('lower-case ibid at the start', () => {
		expect(rules('ibid 4.')).toContain('ibid-case');
	});
	it('bare URL', () => {
		expect(rules('Jane Smith, \'Title of Page\' (Web Page, 1 May 2020) https://example.org/page.')).toContain('url-brackets');
	});
	it('double-quoted article title', () => {
		expect(rules('Jane Smith, "The Title" (2004) 28 *Melbourne University Law Review* 1.')).toContain('title-quotes');
	});
});

describe('suggests the next element', () => {
	const next = (t: string) => nextRequired(t)?.label;
	it('puts the kind of source the text fits furthest first', () => {
		// An author and an article title: the article's year, not a cross-reference to an earlier footnote.
		const first = suggestNext("Jane Smith, 'The Title' ").find((s) => s.replaceLength === 0)!;
		expect([first.label, first.source]).toEqual(['Year', 'Journal article']);
		expect(nextRequired('Jane Smith, *Principles* ')?.label).toBe('Publication details');
	});
	it('case', () => {
		expect(next('*Mabo v Queensland [No 2]*')).toBe('Year');
		expect(next('*Mabo v Queensland [No 2]* (1992)')).toBe('Law report series');
		expect(next('*Mabo v Queensland [No 2]* (1992) 175')).toBe('Law report series');
		expect(next('*Mabo v Queensland [No 2]* (1992) 175 CLR')).toBe('Starting page');
		expect(next('*Love v Commonwealth* [2020] HCA')).toBe('Judgment number');
	});
	it('legislation', () => {
		expect(next('*Native Title Act 1993*')).toBe('Jurisdiction');
	});
	it('journal', () => {
		expect(next('Jane Smith')).toBe('Article title');
		expect(next('Jane Smith, \'The Title\'')).toBe('Year');
		expect(next('Jane Smith, \'The Title\' (2004) 28(1)')).toBe('Journal');
		expect(next('Jane Smith, \'The Title\' (2004) 28(1) *Melbourne University Law Review*')).toBe('Starting page');
	});
	it('book', () => {
		expect(next('Jane Smith, *Principles*')).toBe('Publication details');
	});
	it('offers optional elements and finishing once complete', () => {
		const labels = suggestNext('*Mabo v Queensland [No 2]* (1992) 175 CLR 1').map((s) => s.label);
		expect(labels).toContain('Pinpoint');
		expect(labels).toContain('End footnote');
	});
	it('ibid: no required element, only its optional pinpoint and judge, and never an article title', () => {
		const labels = (t: string) => suggestNext(t).map((s) => s.label);
		for (const t of ['Ibid', 'Ibid ', 'See ibid']) {
			expect([t, next(t)]).toEqual([t, undefined]);
			expect(labels(t)).not.toContain('Article title');
			expect(labels(t)[0]).toBe('Pinpoint');
		}
		expect(labels('Ibid')).toEqual(['Pinpoint', 'Judicial officer', 'End footnote', 'Another source']);
		expect(labels('Ibid 45')).toEqual(['Judicial officer', 'End footnote', 'Another source']);
	});
	it('nothing once a footnote is finished with its full stop', () => {
		for (const t of ['Ibid.', 'ibid.', 'Ibid. ', 'Ibid 45.', 'Ibid [12].', '*Mabo* (n 1) 42.', '*Mabo v Queensland [No 2]* (1992) 175 CLR 1. ']) {
			expect([t, suggestNext(t)]).toEqual([t, []]);
		}
	});
	it('still reads a name as an author when nothing identifies another kind of source', () => {
		expect(next('Ibidem Smith')).toBe('Article title');
	});
	it('offers source types at the start', () => {
		expect(suggestNext('').length).toBeGreaterThan(5);
		expect(suggestNext('See ').map((s) => s.insert)).toContain('ibid');
	});
});

describe('does not hint inside ordinary prose', () => {
	it('no next element for explanatory sentences', () => {
		expect(nextRequired('This point was not argued')).toBeNull();
		expect(nextRequired('The court declined to consider it, ')).toBeNull();
	});
});

describe('the next element, after a space or not', () => {
	const labels = (before: string) => suggestNext(before).filter((s) => s.replaceLength === 0).map((s) => s.label);

	it('offers the same elements with or without the space after the last one', () => {
		for (const at of ['*Donoghue v Stevenson*', '*Donoghue v Stevenson* [1932]', '*Mabo v Queensland [No 2]* (1992)', '*Love v Commonwealth* [2020]']) {
			expect(labels(`${at} `)).toEqual(labels(at).filter((l) => l !== 'Treaty series' && l !== 'Opened for signature'));
		}
	});

	it('drops the typed space from what it inserts', () => {
		const after = suggestNext('*Donoghue v Stevenson* [1932] ').find((s) => s.label === 'Law report series' && s.replaceLength === 0);
		expect(after?.replaceLength).toBe(0);
		expect(after?.insert.startsWith(' ')).toBe(false);
		const pin = suggestNext('*Mabo v Queensland [No 2]* (1992) 175 CLR 1, ').find((s) => s.label === 'Pinpoint' && s.replaceLength === 0);
		expect(pin?.insert.startsWith(',')).toBe(false);
	});

	it('after a year in square brackets: a court (medium neutral citation), a report series or a volume', () => {
		expect(labels('*Love v Commonwealth* [2020] ')).toEqual(expect.arrayContaining(['Court identifier', 'Law report series', 'Volume']));
	});

	it('after a year in round brackets: a volume and a report series, not a court', () => {
		const l = labels('*Mabo v Queensland [No 2]* (1992) ');
		expect(l).toEqual(expect.arrayContaining(['Volume', 'Law report series']));
		expect(l).not.toContain('Court identifier');
	});

	it('after a report series or a court: the next number', () => {
		expect(labels('*Donoghue v Stevenson* [1932] AC ')).toEqual(['Starting page']);
		expect(labels('*Love v Commonwealth* [2020] HCA ')).toEqual(['Judgment number']);
		expect(suggestNext('*Donoghue v Stevenson* [1932] AC ').find((s) => s.replaceLength === 0)?.after).toBe('series');
	});
});
