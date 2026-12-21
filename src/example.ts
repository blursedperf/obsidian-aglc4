/**
 * The example essay created by "Create AGLC4 example essay": a correctly cited critical essay of several
 * pages that shows the plugin's features (four heading levels; cases, legislation, the Constitution,
 * debates, treaties, UN resolutions, books, chapters, articles and reports; signals, short titles, Ibid
 * and (n X); long quotations; paragraph guides; a bibliography), with a tour in a comment (visible while
 * editing, never exported) and a final part of citations with mistakes to fix. Its sources are real; the tests check that the essay raises no
 * problems except the mistakes it is meant to show.
 */

export const EXAMPLE_NAME = 'AGLC4 example essay';

export const EXAMPLE_ESSAY = `---
aglc: true
aglc-headings: aglc
aglc-bibliography: true
aglc-prompts: critical
---
# Native Title after *Mabo*: Recognition, Extinguishment and the Limits of the Common Law

%%
TRY THE PLUGIN ON THIS ESSAY. (This box is a comment: you see it while editing, but it is hidden in Reading view and never exported.)

1. Underlines. Part VI has citations with mistakes. Hover a red or orange underline to see the AGLC4 rule and a Fix button, or run "Fix all fixable AGLC4 problems" from the command palette.
2. Next element. Put the cursor after "remains open." at the end of Part V and run "Insert footnote". Start typing a citation, eg *Mabo v Queensland [No 2]* and a space: the plugin suggests the year, the report series and so on. Press Enter after the closing full stop to go back to the text.
3. Ibid and (n X). Footnote 9 is "Ibid" with a new pinpoint, and later footnotes refer back with short titles and "(n X)", such as "*Mabo* (n 8) 60". Move or delete a footnote and every "(n X)" stays pointing at the right one.
4. Headings. The headings are plain Markdown, numbered I, A, 1 … in the AGLC4 style because this note's property "aglc-headings" is set to aglc.
5. Paragraph guides. Click into any paragraph: a guide above it shows what that paragraph of a critical essay does, sentence by sentence, because the property "aglc-prompts" is set to critical. Click a sentence, ⟳ or ‹ › to change it. Run "New essay or problem answer" to start your own.
6. Page preview. Run "Show or hide AGLC4 page preview" (or click Preview in the status bar) to see the pages as Word will print them, with the footnotes at the bottom of each page. Click a paragraph or footnote on a page to go to it.
7. Export. Right-click the note and choose "Export to Word with AGLC4 footnotes". A bibliography of the sources cited is added on a new page, because the property "aglc-bibliography" is ticked. Or run "Insert bibliography" to put it in the note, where you can edit it.
8. Version history. Change anything, then run "Show version history" (or click the clock icon) to see what changed and restore an earlier version.
9. This note only. The property "aglc" turns the plugin on for this note. In settings, "Use AGLC4 in" can limit the plugin to notes like this one.

Delete this note whenever you like: "Create AGLC4 example essay" makes a new one. The full user guide is at github.com/blursedperf/obsidian-aglc4/tree/main/docs
%%

## Introduction

For more than a century, Australian law treated the continent as if no one had owned it before the British Crown. In 1992, *Mabo v Queensland [No 2]* rejected that premise and held that the common law recognises the rights of Aboriginal and Torres Strait Islander peoples to their traditional lands.[^1] The decision is rightly regarded as a turning point. But the same judgments that recognised native title also made it vulnerable, by holding that it may be extinguished by any valid exercise of sovereign power inconsistent with its continued enjoyment.

This essay argues that the law since *Mabo* has given native title a secure place in Australian law only on terms that leave it fragile: recognition depends on proof of continuity that dispossession itself makes hard to establish, and extinguishment turns on the rights others were granted rather than on the rights of the traditional owners. Part II traces how native title came to be recognised, first by the common law and then by statute. Part III examines extinguishment and the compensation now payable for it. Part IV considers the strongest objection to this argument: that the scheme buys certainty for all landholders at a price the law has since tempered. Part V concludes.

## Recognition

### From Terra Nullius to *Mabo*

The starting point was a characterisation of the colony rather than a finding of fact. In *Cooper v Stuart*, the Privy Council described New South Wales as 'a tract of territory practically unoccupied, without settled inhabitants or settled law'.[^2] On that view, English law arrived with the settlers, and there was no prior system of land law for it to recognise. The first attempt to establish native title in an Australian court, *Milirrpum v Nabalco Pty Ltd*, failed for that reason, even though Blackburn J accepted that the Yolngu plaintiffs had 'a subtle and elaborate system' of law.[^3] A later claim that Aboriginal people retained a form of sovereignty was also rejected.[^4]

Two developments prepared the ground for change. The first was legislation. When Queensland attempted to extinguish any traditional rights in the Murray Islands without compensation, the High Court held the attempt inoperative because it denied the Meriam people the equality before the law guaranteed by s 10 of the *Racial Discrimination Act 1975* (Cth).[^5] The second was international. Australia's accession to the First Optional Protocol to the *International Covenant on Civil and Political Rights* exposed the common law to international standards of non-discrimination, including the rights of minorities to enjoy their own culture.[^6]

Against that background, the majority in *Mabo* rejected the extended notion of terra nullius. Brennan J, with whom Mason CJ and McHugh J agreed, explained why the common law could no longer rest on it:

> Whatever the justification advanced in earlier days for refusing to recognize the rights and interests in land of the indigenous inhabitants of settled colonies, an unjust and discriminatory doctrine of that kind can no longer be accepted. The expectations of the international community accord in this respect with the contemporary values of the Australian people.[^7]

The common law, Brennan J said, should not be 'frozen in an age of racial discrimination'.[^8]

### The Statutory Definition

Parliament responded with the *Native Title Act 1993* (Cth),[^9] which the Prime Minister described in his second reading speech as a response to the High Court's decision.[^10] The Act now defines native title. Section 223(1) requires rights and interests possessed under the traditional laws acknowledged and customs observed by the people concerned, by which they have a connection with the land or waters, and which are recognised by the common law.[^11] The definition draws directly on Brennan J's account of native title as having its origin in, and being given its content by, traditional laws and customs.[^12]

The requirement of continuity has proved the hardest to meet. In *Members of the Yorta Yorta Aboriginal Community v Victoria*, the High Court held that the laws and customs must be those of a society that has continued to acknowledge and observe them, substantially uninterrupted, since the Crown acquired sovereignty.[^13] The claim failed. That result gives effect to Brennan J's warning that when 'the tide of history' has washed away any real acknowledgment of traditional law, 'the foundation of native title has disappeared'.[^14] The difficulty is that the tide was not neutral: the people least able to prove continuity are often those most thoroughly dispossessed. The Australian Law Reform Commission has recommended amending s 223 to make clear, among other things, that traditional laws and customs may adapt and evolve.[^15]

## Extinguishment

### Inconsistency of Rights

#### Pastoral Leases

Extinguishment turns on inconsistency between native title and the rights granted to others. In *Wik Peoples v Queensland*, a majority of the High Court held that the pastoral leases in question did not confer a right of exclusive possession, and so did not necessarily extinguish native title.[^16] The two could coexist; where they conflicted, the rights of the pastoralist would prevail.[^17] The decision was welcomed by Indigenous parties and resisted by pastoral and mining interests, and Parliament responded with the *Native Title Amendment Act 1998* (Cth), which confirmed the extinguishing effect of many past grants.[^18]

#### Freehold and Partial Extinguishment

A grant of freehold, by contrast, extinguishes native title completely, and it does not revive if the land later returns to the Crown.[^19] In *Western Australia v Ward*, the High Court described native title as a bundle of rights and interests, any of which may be extinguished separately by an inconsistent grant.[^20] The test asks what rights the grant conferred, not how the land was in fact used.[^21] The result is a law of 'partial extinguishment' in which the rights of the traditional owners are measured, piece by piece, against the rights of others. Much of the commentary since *Mabo* has criticised this approach as compromising the recognition the decision promised.[^22]

### Compensation

Where native title is extinguished or impaired, the *Native Title Act* entitles the native title holders to compensation on just terms.[^23] The High Court first assessed that compensation in *Northern Territory v Griffiths*, which concerned the town of Timber Creek.[^24] The Court valued the economic loss by reference to the freehold value of the land, reduced to reflect the nature of the rights lost, and awarded $1.3 million for the cultural and spiritual loss suffered by the Ngaliwurru and Nungali peoples.[^25] *Griffiths* does not restore extinguished rights, but it gives the law of extinguishment a price, and in doing so recognises the loss as a loss of property and of connection.[^26]

## Counter-arguments: Certainty and Survival

It may be argued that the fragility of native title is the price of certainty. A doctrine that allowed native title to defeat existing grants would have unsettled the titles of farmers, miners and homeowners across the continent, and the *Native Title Act* was designed to validate past grants and give future dealings a clear procedure.[^27] On this view, the law did what it could: it recognised native title where it survived, and provided compensation where it did not.

That argument has force, and the law has moved some way towards it. In *Akiba v Commonwealth*, the High Court held that legislation regulating commercial fishing did not extinguish the Torres Strait Islanders' native title right to take resources for commercial purposes, because regulating a right is not inconsistent with its existence.[^28] *Griffiths* has made extinguishment costly. And the High Court has since recognised the distinctive connection of Aboriginal Australians with the land in holding that they are not 'aliens' within the meaning of the *Constitution*.[^29] But certainty was bought at the expense of one group of landholders only. The Commonwealth's power to make laws with respect to the people of any race was used, in the Hindmarsh Island bridge litigation, to enact a law that operated to the detriment of the traditional owners concerned.[^30] Certainty for some, in short, has meant precariousness for others.

## Conclusion

*Mabo* changed the foundations of Australian land law, and it did so by correcting a doctrine its own judgments described as unjust and discriminatory.[^31] Yet the law that has grown from it makes recognition depend on continuity that dispossession disrupted, and measures what survives against the rights granted to others. Compensation and the narrowing of extinguishment have softened that result without changing it. Whether the reasoning in *Love v Commonwealth* will lead the law to see the connection of Aboriginal and Torres Strait Islander peoples to their country in a different way remains open.

## Practice: Citations to Fix

Each footnote in this part has a mistake for you to find and fix: hover the underline, or run "Fix all fixable AGLC4 problems".

The stolen generations litigation failed at trial.[^32] The *Racial Discrimination Act 1975* (Cth) has been central to native title.[^33] Native title can exist in the sea.[^34] A leading text covers the field.[^35] It discusses extinguishment at length.[^36] Wartime military orders did not extinguish native title.[^37]

[^1]: *Mabo v Queensland [No 2]* (1992) 175 CLR 1 ('*Mabo*').
[^2]: *Cooper v Stuart* (1889) 14 App Cas 286, 291 (Lord Watson).
[^3]: *Milirrpum v Nabalco Pty Ltd* (1971) 17 FLR 141, 267 (Blackburn J) ('*Milirrpum*').
[^4]: See *Coe v Commonwealth* (1979) 24 ALR 118.
[^5]: *Mabo v Queensland [No 1]* (1988) 166 CLR 186. See *Queensland Coast Islands Declaratory Act 1985* (Qld).
[^6]: *International Covenant on Civil and Political Rights*, opened for signature 16 December 1966, 999 UNTS 171 (entered into force 23 March 1976) art 27. See *Mabo* (n 1) 42 (Brennan J).
[^7]: *Mabo* (n 1) 42 (Brennan J).
[^8]: Ibid.
[^9]: *Native Title Act 1993* (Cth) ('*Native Title Act*').
[^10]: Commonwealth, *Parliamentary Debates*, House of Representatives, 16 November 1993, 2877 (Paul Keating, Prime Minister).
[^11]: *Native Title Act* (n 9) s 223(1).
[^12]: *Mabo* (n 1) 58 (Brennan J).
[^13]: *Members of the Yorta Yorta Aboriginal Community v Victoria* (2002) 214 CLR 422 ('*Yorta Yorta*').
[^14]: *Mabo* (n 1) 60 (Brennan J).
[^15]: Australian Law Reform Commission, *Connection to Country: Review of the Native Title Act 1993 (Cth)* (Report No 126, April 2015) ('*Connection to Country*').
[^16]: *Wik Peoples v Queensland* (1996) 187 CLR 1 ('*Wik*').
[^17]: Ibid.
[^18]: *Native Title Amendment Act 1998* (Cth).
[^19]: *Fejo v Northern Territory* (1998) 195 CLR 96.
[^20]: *Western Australia v Ward* (2002) 213 CLR 1 ('*Ward*').
[^21]: Ibid. Cf *Wik* (n 16).
[^22]: See generally Lisa Strelein, *Compromised Jurisprudence: Native Title Cases since Mabo* (Aboriginal Studies Press, 2nd ed, 2009); Richard Bartlett, 'The Proprietary Nature of Native Title' (1998) 6(2) *Australian Property Law Journal* 77.
[^23]: *Native Title Act* (n 9) s 51(1). See also *Australian Constitution* s 51(xxxi).
[^24]: *Northern Territory v Griffiths* (2019) 269 CLR 1 ('*Griffiths*').
[^25]: Ibid.
[^26]: See Noel Pearson, 'The Concept of Native Title at Common Law' in Galarrwuy Yunupingu (ed), *Our Land Is Our Life: Land Rights: Past, Present and Future* (University of Queensland Press, 1997) 150.
[^27]: See *Native Title Act* (n 9) s 11(1).
[^28]: *Akiba v Commonwealth* (2013) 250 CLR 209.
[^29]: *Love v Commonwealth* (2020) 270 CLR 152; *Australian Constitution* s 51(xix).
[^30]: *Kartinyeri v Commonwealth* (1998) 195 CLR 337; *Australian Constitution* s 51(xxvi).
[^31]: *Mabo* (n 1) 42 (Brennan J). See also Henry Reynolds, *The Law of the Land* (Penguin Books, 1987).
[^32]: *Cubillo v Commonwealth [No 2]* (2000) 103 FCR 1 at 45.
[^33]: *Racial Discrimination Act 1975* (Cth) section 10.
[^34]: *Commonwealth v Yarmirr* [2001] 208 CLR 1.
[^35]: Richard H Bartlett, *Native Title in Australia* (LexisNexis Butterworths, 3rd edition, 2015).
[^36]: Ibid., 30.
[^37]: *Queensland v Congoo* (2015) HCA 17.
`;

/** The mistake each practice footnote shows, by footnote label (for the tests). */
export const EXAMPLE_MISTAKES: Record<string, string> = {
	'32': 'at-pinpoint',
	'33': 'section-word',
	'34': 'year-brackets',
	'35': 'edition',
	'36': 'ibid-stop',
	'37': 'mnc-brackets',
};

/** The first footnote of the practice part (for the tests). */
export const EXAMPLE_PRACTICE_FROM = 32;
