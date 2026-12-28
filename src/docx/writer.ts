import {measuredForm,formSections} from './measured-forms.js';
import {sourceGraph} from './fields.js';
import { required } from './types.js';
import {readingMeasurementReceipt} from './reading-measurements.js';
import {toPoints} from './units.js';
import { Document, Packer, type IPropertiesOptions } from 'docx';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
const JSZip = createRequire(import.meta.url)('jszip');
import { defaultProfile, preflightDocx, deriveExportIntent, requireGenuineIntent, intentResourceBytes, requireIntentGlyphs } from './profile.js';
import { fail, MappingError, freeze, type ResolvedDocument, type ResourceSnapshot, type ExportIntent, type Result, type DocxProfile } from './types.js';
import { hash } from './resources.js';
import { buildSections } from './sections.js';
import { nativeRunStyle } from './text.js';
import { fieldDigitBudget } from './fields.js';
import {finishEndingAreas} from './ending-area.js';
import {correctFontSignatures} from './font-signature.js';
import {baselineReceipts} from './metric-baseline.js';
import {sourceLayoutReceipts,appliedSourceGuides} from './source-layout.js';
import {serializeSourceLayout,compactSourceWordContainers,compactSourceWordStyles} from './source-layout-xml.js';
export interface WriteOptions {
    profile?: DocxProfile;
    signal?: AbortSignal;
    maxOutputBytes?: number;
    maxPackageNodes?: number;
    maxXmlNodes?: number;
    maxImageReferences?: number;
}
/** write is private staging. commit publishes atomically and must honor signal; abort discards staged bytes. */
export interface DocxSink {
    write(bytes: Uint8Array): Promise<void>;
    commit(receipt: DocxReceipt, signal?: AbortSignal): Promise<void>;
    abort(reason: unknown): Promise<void>;
}
export interface DocxReceipt {
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    sha256: string;
    bytes: number;
    sourceDigest: string;
    profileId: string;
    fieldRefresh: 'required';
    wordVerified: false;
    resources: readonly unknown[];
    autoFormats: readonly unknown[];
    sections: any[];
    bookmarks: {
        source: string;
        name: string;
    }[];
    numbering: {
        leadingExcludedSections: number;
        fieldDigitEnvelope: number;
    };
    adaptations: unknown[];
    buffered: true;
}
const take = <T>(r: Result<T>): T => { if (!r.ok) {
    const e = required(r.issues[0], 'issues');
    fail(e.code, e.path ?? 'document', e.message);
} return r.value; };
function cancelled(options: WriteOptions) { if (options.signal?.aborted)
    fail('DOCX_CANCELLED', 'options.signal', 'Export cancelled before publication'); }
function embeddedFonts(intent: ExportIntent): NonNullable<IPropertiesOptions['fonts']> {
    const all = intent.resourceIdentities.filter((r: any) => r.family) as any[], families = new Map<string, Set<string | undefined>>();
    for (const [id, s] of Object.entries(intent.styles)) {
        if (![400, 700].includes(s.font.weight) && !s.font.nativeFamily)
            fail('DOCX_CAPABILITY_UNSUPPORTED', 'styles.' + id + '.font', 'Native embedding slots require verified regular/bold faces');
        const name = s.font.nativeFamily ?? s.font.family, releases = families.get(name) ?? new Set<string | undefined>();
        releases.add(s.font.releaseId);
        families.set(name, releases);
    }
    return [...families].map(([name, releases]) => { if (releases.size !== 1)
        fail('DOCX_CAPABILITY_UNSUPPORTED', 'resources.fonts', 'One family cannot select multiple releases in native face slots'); const release = [...releases][0], faces = all.filter(f => (f.nativeFamily ?? f.family) === name && f.releaseId === release), standalone = faces.filter(f => f.nativeFamily);
        const weights = new Set(standalone.map(f => f.weight));
        if (standalone.length && (weights.size !== 1 || standalone.length !== faces.length)) fail('DOCX_CAPABILITY_UNSUPPORTED','resources.fonts','Ambiguous separately named weight family');
        const regularWeight = standalone.length ? standalone[0].weight : 400;
        const get = (weight: number, style: string, required = false) => { const matches = faces.filter(f => f.weight === weight && f.style === style); if (matches.length > 1 || required && matches.length !== 1)
        fail('FONT_FACE_UNAVAILABLE', 'resources.fonts', 'Embedding needs one unambiguous concrete regular face'); return matches[0] ? Buffer.from(intentResourceBytes(intent, 'font', matches[0].id)) : undefined; }; const bold = standalone.length ? undefined : get(700, 'normal'), italic = get(regularWeight, 'italic'), boldItalic = standalone.length ? undefined : get(700, 'italic'); return { name, data: required(get(regularWeight, 'normal', true), 'fonts.regular'), ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(boldItalic ? { boldItalic } : {}) }; });
}
async function cleanup(sink: DocxSink, error: unknown): Promise<Result<DocxReceipt>> { const issue = error instanceof MappingError ? error.issue : { code: 'DOCX_SERIALIZATION_FAILED', path: 'writer', message: error instanceof Error ? error.message : 'Export failed' }; const issues = [issue]; try {
    await sink?.abort(error);
}
catch (e) {
    issues.push({ code: 'DOCX_CLEANUP_FAILED', path: 'sink.abort', message: e instanceof Error ? e.message : 'Cleanup failed' });
} return { ok: false, issues, warnings: [] }; }
type NativeReceiptFacts = Pick<ReturnType<typeof buildSections>, 'endingAreas'|'omittedSections'|'receipts'|'anchors'|'leadingExcluded'>;
interface NativePackagePreparation {zip:any;originalBytes:Buffer;fontSignatureChanged:boolean;receiptFacts:NativeReceiptFacts;nativeStyleXml:string;sectionProvenance:import('./compaction.js').GeneratedCompactionContext['sections']}
// Constructor graphs stop here; only ZIP bytes and plain receipt/ownership facts
// cross into XML planning. The caller never retains native sections/footnotes.
async function prepareNativePackage(intent:ExportIntent,options:WriteOptions):Promise<NativePackagePreparation>{
        const measured=measuredForm(intent),form=measured?formSections(intent,measured):undefined;
        const built=form?.built??buildSections(intent), images=(form?0:Object.values(intent.document.nodes).filter((n: any) => n.type === 'image').length)+built.imageReferences;
        if (images > (options.maxImageReferences ?? 10000))
            fail('DOCX_OUTPUT_BUDGET_EXCEEDED', 'resources.images', 'Package image reference budget exceeded');
        const fonts = embeddedFonts(intent), tocStyles = [...new Set((Object.values(intent.document.nodes) as any[]).filter(n => n.type === 'table-of-contents').map(n => n.props.textStyleId))];
        if (tocStyles.length > 1)
            fail('DOCX_CAPABILITY_UNSUPPORTED', 'styles', 'Multiple distinct TOC styles need a verified per-TOC style mapping');
        const styles = tocStyles.length ? { paragraphStyles: [1, 2, 3].map(level => ({ id: 'TOC' + level, name: 'TOC ' + level, run: nativeRunStyle(required(intent.styles[required(tocStyles[0], 'toc.style')], 'toc.style')), paragraph: { spacing: { before: 0, after: 0, line: required(intent.styles[required(tocStyles[0], 'toc.style')], 'toc.style').line.twips, lineRule: 'atLeast' as const } } })) } : undefined;
        cancelled(options);
        await Promise.resolve();
        cancelled(options);
        const bytes = await Packer.toBuffer(new Document({ sections: built.sections, fonts,...built.endingAreas.length?{footnotes:built.footnotes}:{}, features: { updateFields: true }, ...(styles ? { styles } : {}) }));
        cancelled(options);
        if (bytes.length > (options.maxOutputBytes ?? 32 * 1024 * 1024))
            fail('DOCX_OUTPUT_BUDGET_EXCEEDED', 'output', 'Buffered DOCX exceeds output byte budget');
        const zip = await JSZip.loadAsync(bytes);
        if(form)await form.apply(zip);
        if(built.endingAreas.length)await finishEndingAreas(zip,built.endingAreas);
        const fontTable=zip.file('word/fontTable.xml');
        if(!fontTable)fail('DOCX_SERIALIZATION_FAILED','word/fontTable.xml','Missing embedded font table');
        const originalFontTable=await fontTable.async('string'),correctedFontTable=correctFontSignatures(originalFontTable,fonts),fontSignatureChanged=correctedFontTable!==originalFontTable;
        if(fontSignatureChanged)zip.file('word/fontTable.xml',correctedFontTable);

 const nativeStyleXml=await zip.file('word/styles.xml').async('string');
 const sectionProvenance=built.receipts.map(r=>{const source=intent.document.sections!.find(s=>s.sectionId===r.sectionId);if(!source)fail('DOCX_SERIALIZATION_FAILED','sections','Missing emitted section ownership');const footer=source.footer;return {sectionId:r.sectionId,footerMode:footer?r.footer.mode:'none',footerOwned:!!footer};});
 return {zip,originalBytes:bytes,fontSignatureChanged,nativeStyleXml,sectionProvenance,receiptFacts:{endingAreas:built.endingAreas,omittedSections:built.omittedSections,receipts:built.receipts,anchors:built.anchors,leadingExcluded:built.leadingExcluded}};
}
export async function writeDocx(intent: ExportIntent, sink: DocxSink, options: WriteOptions = {}): Promise<Result<DocxReceipt>> {
    try {
        options = { ...options };
        cancelled(options);
        for (const key of Object.keys(options))
            if (!['profile', 'signal', 'maxOutputBytes', 'maxPackageNodes','maxXmlNodes', 'maxImageReferences'].includes(key))
                fail('DOCX_INPUT_INVALID', 'options.' + key, 'Unknown output option');
        requireGenuineIntent(intent);
        if (!sink || typeof sink.write !== 'function' || typeof sink.commit !== 'function' || typeof sink.abort !== 'function')
            fail('DOCX_INPUT_INVALID', 'sink', 'A staged write/atomic commit/abort sink is required');
        for (const [key, defaultValue] of Object.entries({ maxOutputBytes: 32 * 1024 * 1024, maxPackageNodes: 50000, maxImageReferences: 10000 })) {
            const value = (options as any)[key] ?? defaultValue;
            if (!Number.isSafeInteger(value) || value < 0 || value > defaultValue)
                fail('DOCX_INPUT_INVALID', 'options.' + key, 'Invalid or excessive output budget');
        }
        const allNodes = [...Object.values(intent.document.nodes), ...[...(intent.document.sections as any[]).flatMap(s => [s.header, s.footer])].filter(Boolean).flatMap(b => Object.values(b.nodes))] as any[];
        if(options.maxXmlNodes!==undefined&&(!Number.isSafeInteger(options.maxXmlNodes)||options.maxXmlNodes<0||options.maxXmlNodes>300000))fail('DOCX_INPUT_INVALID','options.maxXmlNodes','Invalid expanded XML budget');
        const xmlBudget=Math.min(options.maxXmlNodes??options.maxPackageNodes??50000,options.maxPackageNodes??300000);
        if (allNodes.length > (options.maxPackageNodes ?? 50000))
            fail('DOCX_OUTPUT_BUDGET_EXCEEDED', 'document.nodes', 'Package node budget exceeded');
        for (const block of intent.textBlocks)
            if (block.spans.some(s => s.type === 'system-page-field'))
                requireIntentGlyphs(intent, required(intent.styles[block.styleId], 'styles').font.id, '0123456789', block.path + '.generated-page-digits');
        for (const n of Object.values(intent.document.nodes) as any[])
            if (n.type === 'table-of-contents') {
                let text = '0123456789. ';
                for (const block of intent.textBlocks)
                    if (block.scope === 'nodes' && (intent.document.nodes[block.nodeId] as any).props?.toc && (n.props.scope?.kind !== 'section' || (intent.document.sourceMap as any)[n.id].sectionId === (intent.document.sourceMap as any)[block.nodeId].sectionId))
                        text += block.text;
                requireIntentGlyphs(intent, required(intent.styles[n.props.textStyleId], 'styles').font.id, text, 'nodes.' + n.id + '.generated-contents');
            }
        let {zip,originalBytes:bytes,fontSignatureChanged,receiptFacts,nativeStyleXml,sectionProvenance}=await prepareNativePackage(intent,options);
        const ownedStyleIds=new Set<string>();
        const sourceSerialized=await serializeSourceLayout(intent,zip,options.signal,ownedStyleIds);
        // Keep normal packages byte-for-byte on their native-tested path. Only
        // over-budget generated word layouts attempt lossless container sharing;
        // the unchanged final guard still checks every expanded package part.
        if(sourceSerialized){
            let expanded=0;
            for(const name of Object.keys(zip.files)){
                if(!/\.(xml|rels)$/.test(name))continue;
                cancelled(options);
                const xml=await zip.file(name).async('string');
                expanded+=(xml.match(/<(?![!?/])[A-Za-z_][\w:.-]*(?=[\s/>])/g)||[]).length;
            }
            if(expanded>xmlBudget){
                const part=zip.file('word/document.xml');
                const original=await part.async('string');
                const compact=compactSourceWordContainers(original,new Set(appliedSourceGuides(intent).map(g=>g.tag)));
                if(compact!==original)zip.file('word/document.xml',compact);
                const count=(value:string)=>(value.match(/<(?![!?/])[A-Za-z_][\w:.-]*(?=[\s/>])/g)||[]).length;
                if(expanded-count(original)+count(compact)>xmlBudget){
                    const styles=await zip.file('word/styles.xml').async('string');
                    const shared=compactSourceWordStyles(compact,styles,new Set(appliedSourceGuides(intent).map(g=>g.tag)),ownedStyleIds);
                    if(shared.compactedRuns){zip.file('word/document.xml',shared.xml);zip.file('word/styles.xml',shared.styles);}
                }
                const {compactGeneratedPackage}=await import('./compaction.js');
                await compactGeneratedPackage(zip,{sourceSerialized:true,ownedStyleIds,nativeStyleXml,sections:sectionProvenance},{xmlBudget,...(options.signal?{signal:options.signal}:{})});
            }
        }
        let xmlNodes = 0, drawings = 0;
        for (const name of Object.keys(zip.files)) {
            if (!/\.(xml|rels)$/.test(name))
                continue;
            cancelled(options);
            const xml = await zip.file(name).async('string');
            xmlNodes += (xml.match(/<(?![!?/])[A-Za-z_][\w:.-]*(?=[\s/>])/g) || []).length;
            drawings += (xml.match(/<wp:docPr\b/g) || []).length;
            if (xmlNodes > xmlBudget || drawings > (options.maxImageReferences ?? 10000))
                fail('DOCX_OUTPUT_BUDGET_EXCEEDED', name, 'Expanded XML node/drawing budget exceeded');
            if (name.endsWith('.rels')) {
                const prefix = name === '_rels/.rels' ? '' : posix.dirname(posix.dirname(name));
                for (const rel of xml.match(/<Relationship\b[^>]*>/g) || []) {
                    if (/TargetMode="External"/.test(rel))
                        continue;
                    const target = /Target="([^"]+)"/.exec(rel)?.[1];
                    if (!target || !zip.file(posix.normalize(posix.join(prefix, target))))
                        fail('DOCX_SERIALIZATION_FAILED', name, 'Unresolved package relationship');
                }
            }
        }
        if(measuredForm(intent)||sourceSerialized||fontSignatureChanged||receiptFacts.endingAreas.length){
            bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
            cancelled(options);
            if(bytes.length>(options.maxOutputBytes??32*1024*1024))fail('DOCX_OUTPUT_BUDGET_EXCEEDED','output','Final DOCX exceeds output byte budget');
        }
        const adaptations: any[] = [...receiptFacts.endingAreas,...baselineReceipts(intent),...sourceLayoutReceipts(intent), ...receiptFacts.omittedSections.map(s => ({kind: 'empty-section-omission', ...s})), ...receiptFacts.receipts.flatMap(s => s.tableSpaces.map((t: any) => ({ kind: 'table-space-policy', ...t })))], columnPaths = new Set<string | undefined>();
        for (const table of intent.tables) {
            const source=sourceGraph(intent,table.scope)[table.nodeId];
            for (const group of source.rowGroups ?? []) if (group.groupLabel) {
                // Native vertical merges keep one logical label, even if Word
                // paginates its rows. No invented continuation text or keep-all.
                adaptations.push({ kind: 'group-label-native-merge', nodeId: table.nodeId, groupId: group.groupId, groupIndex: group.groupIndex, cellId: group.groupLabel.cellId, memberCount: group.groupLabel.memberCount, policy: 'native-rowspan', continuationLabel: 'not-repeated', wordVerified: false });
            }
            table.columnTwips.forEach((twips, i) => { const path = 'document.'+table.scope+'.' + table.nodeId + '.columns.' + i + '.width', length = source.columns[i].width, pt = length.unit === 'pt' ? length.value : length.value * 72 / 25.4; columnPaths.add(path); if (twips / 20 !== pt)
                adaptations.push({ kind: 'column-grid-quantization', path, source: length, twips, errorPt: twips / 20 - pt }); });
        }
        for (const [id, style] of Object.entries(intent.styles)) {
            if (style.font.nativeFamily) adaptations.push({kind:'native-weight-family',styleId:id,sourceFamily:style.font.family,nativeFamily:style.font.nativeFamily,weight:style.font.weight,fontSha256:style.font.sha256,bytesChanged:false,wordVerified:false});
            const source = intent.document.styles[id];
            if (!source) continue; // Inline styles do not define paragraph spacing.
            const sourcePt = source.lineHeightPt;
            if (style.line.twips / 20 !== sourcePt)
                adaptations.push({ kind: 'minimum-line-quantization', path: 'document.styles.' + id + '.lineHeightPt', sourcePt, twips: style.line.twips, errorPt: style.line.twips / 20 - sourcePt });
        }
        function lengths(v: any, path: string) { if (columnPaths.has(path))
            return; if (!v || typeof v !== 'object')
            return; if (['pt', 'mm'].includes(v.unit) && typeof v.value === 'number') {
            const pt = v.unit === 'pt' ? v.value : v.value * 72 / 25.4, twips = Math.round(pt * 20);
            if (twips / 20 !== pt)
                adaptations.push({ kind: 'scalar-quantization', path, source: v, twips, errorPt: twips / 20 - pt });
        }
        else
            for (const [key, x] of Object.entries(v))
                lengths(x, path + '.' + key); }
        lengths(intent.document, 'document');
        for (const section of receiptFacts.receipts)
            for (const kind of ['header', 'footer'])
                adaptations.push(...section[kind].quantization);
        for (const s of receiptFacts.receipts)
            if (JSON.stringify(s.sourceMarginTwips) !== JSON.stringify({ top: s.reservedMarginTwips.top, right: s.reservedMarginTwips.right, bottom: s.reservedMarginTwips.bottom, left: s.reservedMarginTwips.left }))
                adaptations.push({ kind: 'maximum-band-reservation', sectionId: s.sectionId, source: s.sourceMarginTwips, reserved: s.reservedMarginTwips });
        adaptations.push(...readingMeasurementReceipt(intent));
        if(options.maxXmlNodes!==undefined)adaptations.push({kind:'expanded-xml-budget',limit:xmlBudget,actualNodes:xmlNodes,sourceNodeLimit:options.maxPackageNodes??50000,defaultLimit:50000});
        for(const n of Object.values(intent.document.nodes)as any[])if(n.type==='line'){
            const sourceThicknessPt=n.props.thickness?toPoints(n.props.thickness):.5,nativeThicknessPt=Math.round(sourceThicknessPt*8)/8;
            adaptations.push({kind:'rule-thickness-quantization',scope:'nodes',nodeId:n.id,sourceThicknessPt,nativeThicknessPt,deltaPt:nativeThicknessPt-sourceThicknessPt});
        }
        for (const s of receiptFacts.receipts) {
            adaptations.push({ kind: 'empty-footer-space-policy', sectionId: s.sectionId, ...s.footer.emptySpace, sourceOffsetTwips: s.footer.offsetTwips, wordVerified: false });
            adaptations.push({ kind: 'empty-header-space-policy', sectionId: s.sectionId, ...s.header.emptySpace, sourceOffsetTwips: s.header.offsetTwips, wordVerified: false });
            if (s.header.spacePolicy === 'native-visible-header')
                adaptations.push({ kind: 'native-visible-header-space', sectionId: s.sectionId, shape: s.header.shape, nativeTopTwips: s.nativeMarginTwips.top, gapTwips: s.header.gapTwips, capacityByPageType: s.capacityByPageType, estimated: true, wordVerified: false });
            else if (s.header.fallbackReason)
                adaptations.push({ kind: 'maximum-header-space-fallback', sectionId: s.sectionId, reason: s.header.fallbackReason, nativeTopTwips: s.nativeMarginTwips.top });
            if (s.footer.spacePolicy === 'native-visible-footer')
                adaptations.push({ kind: 'native-visible-footer-space', sectionId: s.sectionId, nativeBottomTwips: s.nativeMarginTwips.bottom, capacityByPageType: s.capacityByPageType, estimated: true, wordVerified: false });
        }
        const receipt: DocxReceipt = freeze({ mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sha256: hash(bytes), bytes: bytes.length, sourceDigest: intent.sourceDigest, profileId: intent.profileId, fieldRefresh: 'required', wordVerified: false, resources: intent.resourceIdentities, autoFormats: intent.document.formatInstances ?? [], sections: receiptFacts.receipts, bookmarks: receiptFacts.anchors, numbering: { leadingExcludedSections: receiptFacts.leadingExcluded, fieldDigitEnvelope: fieldDigitBudget(intent) }, adaptations, buffered: true });
        cancelled(options);
        await sink.write(Uint8Array.from(bytes));
        cancelled(options);
        await sink.commit(receipt, options.signal);
        return { ok: true, value: receipt, warnings: [] };
    }
    catch (e) {
        return cleanup(sink, e);
    }
}
export async function generateDocxTo(document: Readonly<ResolvedDocument>, resources: ResourceSnapshot, sink: DocxSink, options: WriteOptions = {}): Promise<Result<DocxReceipt>> { try {
    cancelled(options);
    const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
    if (major !== 24 || minor < 15)
        fail('DOCX_CAPABILITY_UNSUPPORTED', 'runtime.node', 'Pinned writer requires Node >=24.15.0 <25');
    const p = take(preflightDocx(document, resources, options.profile ?? defaultProfile)), i = take(deriveExportIntent(p));
    return writeDocx(i, sink, options);
}
catch (e) {
    return cleanup(sink, e);
} }
