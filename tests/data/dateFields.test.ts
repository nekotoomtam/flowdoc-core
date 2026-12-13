import { expect, it } from 'vitest';
import { composeDocument, composeTaskDocument, normalizeTaskInput, prepareGeneration, validateTemplate } from '../../src/index.js';
import type { TaskValue } from '../../src/index.js';
import { assemblyRequest, assemblyTemplate } from '../helpers/assembly.js';

function fixture(field: Record<string, unknown> = {}, dateDisplay = 'dmy') {
    const template = assemblyTemplate();
    const section = template.sections[0];
    section.inputSchema.fields.name = { type: 'date', required: true, ...field };
    section.source.fragment.nodes.text.children[0].dateDisplay = dateDisplay;
    const request = assemblyRequest(template);
    request.sections.length = 1;
    return { template, request };
}

function valueOf<T>(result: { ok: true; value: T } | { ok: false }): T {
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) throw Error('Expected a valid result');
    return result.value;
}

function taskValue(value: unknown): TaskValue {
    return {
        async kind() { return Array.isArray(value) ? 'array' : value && typeof value === 'object' ? 'object' : 'scalar'; },
        async scalar() { return value; },
        async byteLength() { return Buffer.byteLength(JSON.stringify(value)); },
        async *properties() {
            for (const [key, child] of Object.entries(value as Record<string, unknown>)) yield [key, taskValue(child)];
        },
        async *elements() {
            for (const child of value as unknown[]) yield taskValue(child);
        },
    };
}

it.each(['2026-12-02', '2026-12-01T18:30:00Z', '2026-12-02T01:30:00+07:00'])(
    'prepares %s as the same Bangkok calendar day and composes it as report text',
    input => {
        const { template, request } = fixture();
        request.sections[0]!.data.name = input;
        const validated = valueOf(validateTemplate(template));
        const prepared = valueOf(prepareGeneration(validated, request));
        expect(prepared.sections[0]!.data.name).toBe('2026-12-02');
        const document = valueOf(composeDocument(validated, JSON.parse(JSON.stringify(prepared))));
        const block = document.nodes[document.rootIds[0]!]!;
        expect(block.type === 'text-block' && block.children[0]).toMatchObject({ text: '02/12/2026' });
    },
);

it.each(['2026-02-30', '2026-02-29T01:00:00+07:00', '2026-04-31', '2026-12-01T18:30:00', '2026-12-01T24:00:00Z', '2026-2-3', '02/12/2026', ''])(
    'rejects invalid or ambiguous date %j at the actual field path',
    input => {
        const { template, request } = fixture();
        request.sections[0]!.data.name = input;
        const result = prepareGeneration(valueOf(validateTemplate(template)), request);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues).toContainEqual(expect.objectContaining({ code: 'INVALID_DATA', path: 'sections[0].data.name' }));
    },
);

it('uses a pinned timezone and supports Thai Buddhist short display', () => {
    const { template, request } = fixture({ timeZone: 'UTC' }, 'th-short');
    request.sections[0]!.data.name = '2026-12-01T18:30:00Z';
    const validated = valueOf(validateTemplate(template));
    const prepared = valueOf(prepareGeneration(validated, request));
    expect(prepared.sections[0]!.data.name).toBe('2026-12-01');
    const document = valueOf(composeDocument(validated, prepared));
    const block = document.nodes[document.rootIds[0]!]!;
    expect(block.type === 'text-block' && block.children[0]).toMatchObject({ text: '1 ธ.ค. 2569' });
});

it('preserves omission and defaults while requiring a canonical day in prepared snapshots', () => {
    const defaulted = fixture({ required: false, default: '2028-02-29' });
    defaulted.request.sections[0]!.data = {};
    const validated = valueOf(validateTemplate(defaulted.template));
    const prepared = valueOf(prepareGeneration(validated, defaulted.request));
    expect(prepared.sections[0]!.data.name).toBe('2028-02-29');
    prepared.sections[0]!.data.name = '2028-02-29T00:00:00Z';
    expect(composeDocument(validated, prepared).ok).toBe(false);
    const optional = fixture({ required: false });
    optional.request.sections[0]!.data = {};
    const optionalTemplate = valueOf(validateTemplate(optional.template));
    const empty = valueOf(prepareGeneration(optionalTemplate, optional.request));
    expect(empty.sections[0]!.data.name).toBe('');
    expect(composeDocument(optionalTemplate, empty).ok).toBe(true);
});

it('validates date schema options and restricts date formatting to date fields', () => {
    for (const invalid of [
        fixture({ timeZone: 'Wrong/Zone' }),
        fixture({ default: '2026-02-30' }),
        fixture({ type: 'string' }),
        fixture({}, 'free-form-pattern'),
    ]) expect(validateTemplate(invalid.template).ok).toBe(false);
});

it('uses the same date normalization in page bands and array items', () => {
    const { template, request } = fixture();
    const date = { type: 'date', required: true };
    template.globalSchema.fields.dates = { type: 'array', items: { type: 'object', fields: { day: date } } };
    template.sections[0].header = {
        baseTextStyleId: 'body',
        inputSchema: { type: 'object', fields: { day: date } },
        fragment: {
            rootIds: ['header'],
            nodes: {
                header: { id: 'header', type: 'text-block', role: { role: 'paragraph' }, props: { textStyleId: 'body' },
                    children: [{ id: 'day', type: 'field-ref', scope: 'header', key: 'day', dateDisplay: 'th-short' }] },
            },
        },
    };
    const timestamp = '2026-12-01T18:30:00Z';
    request.sections[0]!.data.name = timestamp;
    const input = { ...request, data: { dates: [{ day: timestamp }] }, sections: [{ ...request.sections[0], header: { day: timestamp } }] };
    const validated = valueOf(validateTemplate(template));
    const prepared = valueOf(prepareGeneration(validated, input));
    expect(prepared.data.dates).toEqual([{ day: '2026-12-02' }]);
    expect(prepared.sections[0]?.header?.day).toBe('2026-12-02');
    const document = valueOf(composeDocument(validated, prepared));
    const header = document.sections?.[0]?.header;
    const block = header?.nodes[header.rootIds[0]!];
    expect(block?.type === 'text-block' && block.children[0]).toMatchObject({ text: '2 ธ.ค. 2569' });
});

it('normalizes bounded task input and composes the same date as ordinary requests', async () => {
    const { template, request } = fixture();
    request.sections[0]!.data.name = '2026-12-01T18:30:00Z';
    const validated = valueOf(validateTemplate(template));
    const { docKey, version, ...raw } = request;
    let text = '';
    valueOf(await normalizeTaskInput(validated, taskValue(raw), {
        write: async chunk => { text += chunk; },
        images: { collect: async () => {}, seal: async () => {}, resolve: async () => { throw Error('No image expected'); } },
    }));
    expect(await composeTaskDocument(validated, taskValue(JSON.parse(text))))
        .toEqual(composeDocument(validated, valueOf(prepareGeneration(validated, request))));
});
