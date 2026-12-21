import { describe, expect, it } from 'vitest';
import { assignmentTemplate, propertyLines, withAssignmentProperties } from '../src/template';
import { NOTE_PROPERTIES, ON_PROPERTY, noteSettings } from '../src/scope';
import { PROMPTS_PROPERTY } from '../src/prompts/engine';
import { DEFAULT_SETTINGS } from '../src/settings';

/**
 * Reads the template's flat properties (`key: value # comment`) as Obsidian's YAML reader does: true and false,
 * numbers, an empty value as null, anything else as text.
 */
function parseYaml(yaml: string): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const line of yaml.split('\n')) {
		const m = /^([^\s:#][^:]*):\s*(.*?)\s*(?:#.*)?$/.exec(line);
		if (!m) continue;
		const raw = m[2]!;
		out[m[1]!.trim()] = raw === '' ? null : raw === 'true' ? true : raw === 'false' ? false : /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw;
	}
	return out;
}

describe('AGLC4 assignment template', () => {
	const [, yaml, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(assignmentTemplate())!;
	const props = parseYaml(yaml!) as Record<string, unknown>;

	it('sets every property the plugin reads', () => {
		expect(Object.keys(props).sort()).toEqual([ON_PROPERTY, PROMPTS_PROPERTY, ...Object.keys(NOTE_PROPERTIES)].sort());
		expect(props[ON_PROPERTY]).toBe(true);
		expect(props[PROMPTS_PROPERTY]).toBeNull();
	});

	it('gives each a value the plugin accepts: the defaults, with AGLC4 headings', () => {
		for (const [prop, def] of Object.entries(NOTE_PROPERTIES)) expect([prop, def.parse(props[prop]) !== undefined]).toEqual([prop, true]);
		expect(noteSettings({ ...DEFAULT_SETTINGS, headingScheme: 'plain', font: 'Arial' }, props)).toEqual({ ...DEFAULT_SETTINGS, headingScheme: 'aglc' });
	});

	it('names the other values each property takes', () => {
		for (const [prop, def] of Object.entries(NOTE_PROPERTIES)) expect(assignmentTemplate()).toMatch(new RegExp(`^${prop}: .* # ${def.values}$`, 'm'));
		expect(assignmentTemplate()).toMatch(/aglc-prompts: # paragraph prompts: irac, ilac/);
	});

	it('starts with the title and a place for the cursor', () => {
		expect(body).toContain('# {{title}}');
		expect(body).toContain('{{cursor}}');
	});
});

describe('an imported assignment', () => {
	it('gets every AGLC4 property', () => {
		const md = withAssignmentProperties('# Essay\n\nText.[^1]\n\n[^1]: Note.\n');
		expect(md.startsWith(`---\n${propertyLines().join('\n')}\n---\n\n# Essay\n`)).toBe(true);
	});

	it('keeps properties the document already has, and their values', () => {
		const md = withAssignmentProperties('---\ntitle: Mine\naglc-font: Garamond\n---\n# Essay\n');
		const [, yaml] = /^---\n([\s\S]*?)\n---\n/.exec(md)!;
		const props = parseYaml(yaml!) as Record<string, unknown>;
		expect(props.title).toBe('Mine');
		expect(props['aglc-font']).toBe('Garamond');
		expect(props.aglc).toBe(true);
		expect(props['aglc-headings']).toBe('aglc');
		expect(md.match(/^aglc-font:/gm)).toHaveLength(1);
		expect(md.endsWith('---\n# Essay\n')).toBe(true);
	});
});
