import {rowsForItems} from '../composition/tableSuffix.js';
import {ruleBorder} from './line.js';
import {paperSizePt} from '../composition/paperSize.js';
import {columnRuleTable} from '../composition/columnRules.js';
import type { Issue } from '../result.js';
import {FormatStop,formatCursor,formatWarning,instanceForNode} from './formatLayout.js';
import type {FormatInstance} from '../composition/resolvedDocument.js';
import {hasBandTables} from '../template/pageBands.js';
import { measureRule } from './line.js';
import type { PageFieldSlot } from '../pdf/drawContract.js';
import { assignSystemPageNumbers } from './systemPageCounting.js';
import { bandVisibility, continuationBand } from '../template/pageBands.js';
import { measurePageBand, selectPageBands, type MeasuredBand } from './pageBands.js';
import type { BandMode } from '../template/types.js';
import { measureFixedTextBlock } from './fixedTextBlock.js';
import {flowBodyColumns} from './bodyColumns.js';
import type {MeasuredCellItem} from './measureCellContent.js';
import { cellTableFlow, type CellTablePageSink } from './cellTableFlow.js';
import {legacyTableStrokeGeometry,resolveTableStroke,tableStrokeEnvelope,strokePaintProps} from '../composition/strokeStyle.js';
import {tableStartHeight}from'./tableStart.js';
import { collectContents } from '../composition/contents.js';
import { measureContents } from './measureContents.js';
import { toPt } from '../composition/resolvedDocument.js';
import type { ResolvedDocument, ResolvedBand, Table } from '../composition/resolvedDocument.js';
import type { DrawDocument, DrawPage, DrawImage } from '../pdf/drawContract.js';
import { LayoutError } from './textFlow.js';
import type { TextRuntime } from './textFlow.js';
import { measureStyledCell } from './measureStyledCell.js';
import { measureText } from './measureText.js';
import type { MeasuredLine } from './measureText.js';
import type { PdfImageMetadata } from '../pdf/streamResources.js';
const epsilon = 1e-6;
export type TableProgress={closedPages:number;tableId:string;measuredRows:number;retainedRows:number};
export async function documentFlow(d: ResolvedDocument, runtime: TextRuntime, images: PdfImageMetadata = {},bounds?:{rows?:{start?:import('./slicedPreview.js').PageCursor;hasMore:boolean;save:(point:import('./slicedPreview.js').PageCursor)=>void;exhausted:()=>never};pauseTable?:(progress:TableProgress)=>Promise<void>;tablePass?:import('./cellTableFlow.js').TablePass;maxPages:number;maxImagePlacements?:number;signal?:AbortSignal|undefined;onPageClosed?:(partial:DrawDocument)=>void;onSectionEnd?:(extent:{y:number;top:number;bottom:number})=>void}): Promise<DrawDocument> {
    const warnings: Issue[] = [];
    const omittedNodeIds=new Set<string>();
    let fixed:{instance:FormatInstance;start:number;end:number}|undefined;
    const pending=(id:string,kind:'text'|'image'|'node',extra:Partial<import('./formatLayout.js').FormatCursor>={})=>formatCursor(d,id,kind,extra);
    try {
    let widthPt = 0, heightPt = 0, left = 0, top = 0, bottom = 0, available = 0, innerTop = 0, innerBottom = 0;
    const limit=()=>fixed?.end??bottom;
    let modes: {
        headerMode?: BandMode;
        footerMode?: BandMode;
    } = {}, bands: Partial<Record<'header' | 'footer', MeasuredBand>> = {};
    let continuationBands: typeof bands = {};
    let bodySideBorders=false;
    let columnRules:{table:Table;xs:number[]}|undefined;
    let activeBands: Partial<Record<'header' | 'footer', ResolvedBand>> = {};
    const bandCache = new Map<string, MeasuredBand>();
    const setPage = (page: ResolvedDocument['book']['page']) => {
        [widthPt,heightPt]=paperSizePt(page);
        left = toPt(page.margin.left);
        top = toPt(page.margin.top);
        bottom = heightPt - toPt(page.margin.bottom);
        available = widthPt - left - toPt(page.margin.right);
    };
    setPage(d.book.page);
    innerTop = top;
    innerBottom = bottom;
    let sectionId: string | undefined, sectionPageIndex = 0, cover = false, activeNode = '';
    let pageRole: 'body' | 'cover' | 'blank' = 'body';
    const contentsSlots: NonNullable<DrawDocument['contentsSlots']> = [];
    const contentsById = new Map<string, ReturnType<typeof collectContents>>();
    const contentsByScope = new Map<string, ReturnType<typeof collectContents>>();
    for(const id of d.rootIds){const node=d.nodes[id];if(node?.type!=='table-of-contents')continue;
        const owner=node.props.scope?.kind==='section'?d.sourceMap[id]!.sectionId:undefined;
        const key=owner===undefined?'document':'section:'+owner;
        if(!contentsByScope.has(key))contentsByScope.set(key,collectContents(d,owner));
        contentsById.set(id,contentsByScope.get(key)!);
    }
    const pageTexts: NonNullable<DrawDocument['pageTexts']> = [];
    const pageFieldSlots: PageFieldSlot[] = [];
    let hideNumbers = false;
    const pages: DrawPage[] = [];
    let current!: DrawPage, y = top, serial = bounds?.rows?.start?.serial??0;
    let imagePlacements=0;
    const addImage=(image:DrawImage)=>{
        bounds?.signal?.throwIfAborted();
        if(bounds&&imagePlacements>=(bounds.maxImagePlacements??10000))throw new LayoutError(image.nodeId,'Image placement limit exceeded',sectionId);
        imagePlacements++;current.images??=[];current.images.push(image);
    };
    const bandRegion = (kind: 'header' | 'footer') => { const p = activeBands[kind]?.placement; return p ? { left: toPt(p.left), width: widthPt - toPt(p.left) - toPt(p.right), edge: kind === 'header' ? toPt(p.offset) : heightPt - toPt(p.offset) } : { left, width: available, edge: kind === 'header' ? innerTop : innerBottom }; };
    const geometry = (index: number) => {
        const shown = selectPageBands(modes, pageRole, index);
        const h = shown.header ? (index === 0 ? bands.header : continuationBands.header) : undefined;
        const f = shown.footer ? (index === 0 ? bands.footer : continuationBands.footer) : undefined;
        const hy = bandRegion('header').edge, fy = bandRegion('footer').edge - (f?.heightPt ?? 0);
        for (const [kind, m, at] of [['header', h, hy], ['footer', f, fy]] as const)
            if (m && (at < 0 || at + m.heightPt > heightPt + epsilon))
                throw new LayoutError(activeBands[kind]?.rootIds[0] ?? activeNode, 'Page band exceeds physical page', sectionId, kind + '.placement');
        const hg = activeBands.header?.gap ? toPt(activeBands.header.gap) : 0, fg = activeBands.footer?.gap ? toPt(activeBands.footer.gap) : 0;
        const probeTop=runtime.spacingProbe?.bodyTopPt?.(sectionId);
        if(probeTop!==undefined&&(!Number.isFinite(probeTop)||probeTop<0||probeTop>=heightPt))throw new LayoutError(activeNode,'Invalid spacing probe body top');
        const nt = Math.max(h ? Math.max(innerTop, hy + h.heightPt + hg) : innerTop,probeTop??0);
        const probeBottom=runtime.spacingProbe?.bodyBottomPt?.(sectionId);
        if(probeBottom!==undefined&&(!Number.isFinite(probeBottom)||probeBottom<=nt||probeBottom>heightPt))throw new LayoutError(activeNode,'Invalid spacing probe body bottom');
        const nb = Math.min(f ? Math.min(innerBottom, fy - fg) : innerBottom,probeBottom??heightPt);
        const withTables=!!(h&&hasBandTables(activeBands.header)||f&&hasBandTables(activeBands.footer));
        if(nb<=nt+epsilon)throw new LayoutError(activeNode,'Page bands leave no body space',sectionId);
        if (!withTables&&Math.max((h ? h.heightPt + hg : 0) + (f ? f.heightPt + fg : 0), nt - innerTop + innerBottom - nb) > (innerBottom - innerTop) * .4 + epsilon)
            throw new LayoutError((h ? activeBands.header : activeBands.footer)?.rootIds[0] ?? activeNode, 'Page bands exceed 40 percent of inner page height', sectionId, (h ? 'header' : 'footer') + '.sizing');
        return { top: nt, bottom: nb, h, f, hy, fy };
    };
    // Reserve the same footer geometry throughout. Paint deferred images only
    // once the last page in this section is known, including streamed layout.
    let visibility={header:bandVisibility(),footer:bandVisibility()};
    const finalPaint:(()=>void)[]=[];
    const nextPage = () => {
        finalPaint.length=0;
        bounds?.signal?.throwIfAborted();
        if(bounds&&pages.length>=bounds.maxPages)throw new LayoutError(activeNode,'Page limit exceeded',sectionId);
        if(fixed)throw new FormatStop('height-limit',[pending(activeNode,'node',{nodeType:d.nodes[activeNode]?.type??'table'})]);
        if (cover && sectionPageIndex > 0)
            throw new LayoutError(activeNode, 'Cover exceeds one page');
        if(current)bounds?.onPageClosed?.({pages,pageTexts,pageFieldSlots,contentsSlots});
        const g = geometry(sectionPageIndex);
        top = g.top;
        bottom = g.bottom;
        current = { ...({ pageRole }), widthPt, heightPt, backgroundColor: 'FFFFFF', commands: [], ...(sectionId === undefined ? {} : { sectionId, sectionPageIndex: sectionPageIndex++ }) };
        pages.push(current);
        y = top;
        if(bodySideBorders&&sectionId){
            const y1Pt=g.h?g.hy+g.h.heightPt:g.top;
            const y2Pt=g.f?g.fy:g.bottom;
            if(y2Pt>y1Pt)current.borders=[left,left+available].map(x=>({
                nodeId:sectionId!,x1Pt:x,x2Pt:x,y1Pt,y2Pt,widthPt:.5,color:'000000',
            }));
        }
        if(columnRules){
            const {table,xs}=columnRules,stroke=resolveTableStroke(table,'insideVertical');
            current.borders??=[];
            for(const x of xs)current.borders.push({
                nodeId:table.id,x1Pt:x,x2Pt:x,y1Pt:g.top,y2Pt:g.bottom,...strokePaintProps(stroke),
            });
        }
        for (const [kind, m, at] of [['header', g.h, g.hy], ['footer', g.f, g.fy]] as const) {
            if (!m)
                continue;
            const rule=visibility[kind];
            const paint=(id:string,emit:()=>void)=>{
                if(rule.first.has(id)&&current.sectionPageIndex!==0)return;
                if(rule.last.has(id)||kind==='footer'&&activeBands.footer?.finalImageIds?.includes(id))finalPaint.push(emit);
                else emit();
            };
            if(m.fills.length){
                current.fills??=[];
                for(const f of m.fills)paint(f.nodeId,()=>current.fills!.push({...f,xPt:bandRegion(kind).left+f.xPt,yPt:at+f.yPt}));
            }
            if (m.borders.length) {
                current.borders ??= [];
                for (const b of m.borders)
                    paint(b.nodeId,()=>current.borders!.push({ ...b, x1Pt: bandRegion(kind).left + b.x1Pt, x2Pt: bandRegion(kind).left + b.x2Pt, y1Pt: at + b.y1Pt, y2Pt: at + b.y2Pt }));
            }
            for (const run of m.commands)
                if (!hideNumbers || !m.numberBlocks.has(run.nodeId))
                    paint(run.nodeId,()=>current.commands.push({ ...run, id: `${kind}-${pages.length}-${run.id}`, bounds: { ...run.bounds, xPt: bandRegion(kind).left + run.bounds.xPt, yPt: at + run.bounds.yPt } }));
            if (!hideNumbers)
                for (const slot of m.pageFields)
                    paint(slot.nodeId,()=>pageFieldSlots.push({ ...slot, pageIndex: pages.length - 1, sectionId: sectionId!, xPt: bandRegion(kind).left + slot.xPt, yPt: at + slot.yPt }));
            if (!hideNumbers)
                for (const t of m.pageTexts)
                    paint(t.node.id,()=>pageTexts.push({ ...t, pageIndex: pages.length - 1, sectionId: sectionId!, xPt: bandRegion(kind).left + t.xPt, yPt: at + t.yPt }));
            if (m.images.length) {
                for (const image of m.images) {
                    const placed={ ...image, xPt: bandRegion(kind).left + image.xPt, yPt: at + image.yPt };
                    paint(image.nodeId,()=>addImage(placed));
                }
            }
        }
    };
    const ensureHeight = (height: number, id: string, cursor= pending(id,'node',{nodeType:d.nodes[id]?.type??'text-block'})) => { if(fixed&&y+height>limit()+epsilon)throw new FormatStop(cursor.kind==='image'?'image-does-not-fit':'height-limit',[cursor]); if (y + height > bottom + epsilon)
        nextPage(); if (height > bottom - top + epsilon)
        throw new LayoutError(id, 'Item exceeds page content height'); };
    const emitLine = (line: MeasuredLine, x: number, at: number) => { for(const run of line.runs??(line.run?[line.run]:[]))
        current.commands.push({ ...run, id: `run-${serial++}`, bounds: { ...run.bounds, xPt: x + run.bounds.xPt, yPt: at } }); };
    const measureBlock = async (id: string, width: number) => { const n = d.nodes[id]; if (n?.type !== 'text-block')
        throw new LayoutError(id, 'Expected a TextBlock'); return n.children.some(child => child.type === 'text' && (child.textStyleId || child.styleOverride))
            ? measureStyledCell(n, d.styles, width, runtime)
            : measureText(n, d.styles[n.props.textStyleId]!, width, runtime); };
    const emitItem = (item:MeasuredCellItem, x:number, at:number, width:number) => {
        if (item.kind === 'text-line') {
            emitLine(item.line, x, at);
            return;
        }
        if(item.kind==='rule'){
            const border=ruleBorder(item.nodeId,item.rule,x,at);
            if(border)(current.borders??=[]).push(border);
            return;
        }
        if(item.kind==='frame')throw new LayoutError(item.nodeId,'Frame requires a page band cell');
        const image = Object.hasOwn(images, item.resourceId) ? images[item.resourceId] : undefined;
        if (!image)
            return;
        const fw = item.frameWidth, fh = item.heightPt, scale = Math.min(fw / image.width, fh / image.height), iw = image.width * scale, ih = image.height * scale;
        const frameLeft = x + (item.align === 'right' ? width - fw : item.align === 'center' ? (width - fw) / 2 : 0);
        addImage({ nodeId: item.nodeId, resourceId: item.resourceId, xPt: frameLeft + (fw - iw) / 2, yPt: at + (fh - ih) / 2, widthPt: iw, heightPt: ih });
    };
    const tablePaint=(t:Table,bounded:boolean):Pick<CellTablePageSink,'fill'|'emitItem'|'border'>=>({
        fill(xPt, yPt, widthPt, heightPt, color, nodeId) { current.fills ??= []; current.fills.push({ xPt, yPt, widthPt, heightPt, color, nodeId }); },
        emitItem, border(x1Pt, y1Pt, x2Pt, y2Pt, nodeId, stroke=resolveTableStroke(t,'insideHorizontal')) {
            if(!legacyTableStrokeGeometry(t)){
                const half=tableStrokeEnvelope(t)/2,minX=bounded?left:0,maxX=bounded?left+available:current.widthPt,minY=bounded?fixed!.start:0,maxY=bounded?limit():current.heightPt;
                if(maxX-minX<half*2||maxY-minY<half*2)throw new LayoutError(nodeId,'Stroke exceeds available frame');
                x1Pt=Math.max(minX+half,Math.min(maxX-half,x1Pt));x2Pt=Math.max(minX+half,Math.min(maxX-half,x2Pt));y1Pt=Math.max(minY+half,Math.min(maxY-half,y1Pt));y2Pt=Math.max(minY+half,Math.min(maxY-half,y2Pt));
                if(Math.hypot(x2Pt-x1Pt,y2Pt-y1Pt)<=epsilon)throw new LayoutError(nodeId,'Styled stroke does not fit available frame');
            }else if(bounded){x1Pt=Math.max(left+.25,Math.min(left+available-.25,x1Pt));x2Pt=Math.max(left+.25,Math.min(left+available-.25,x2Pt));}
            current.borders ??= []; current.borders.push({ x1Pt, y1Pt, x2Pt, y2Pt, nodeId, ...strokePaintProps(stroke) }); }
    });
    // Grow only internal divider segments that actually reach the final row.
    // This leaves merged cells, blank pages, outer frames and content geometry intact.
    const extendDividers=(t:Table,target:number)=>{
        if(!t.props.extendVerticalBordersToEnding||!current.borders?.length||target<=y+epsilon)return;
        const width=t.columns.reduce((sum,c)=>sum+toPt(c.width),0);
        const x=left+Math.max(0,available-width)*(t.props.tableOffsetRatio??0);
        for(const edge of current.borders){
            if(edge.nodeId!==t.id||edge.x1Pt!==edge.x2Pt||edge.x1Pt<=x+epsilon||edge.x1Pt>=x+width-epsilon||
               Math.abs(edge.y2Pt-y)>epsilon)continue;
            edge.y2Pt=Math.max(edge.y2Pt,Math.min(target,current.heightPt-edge.widthPt/2));
        }
    };
    const table = async (t: Table, endingHeight?:()=>Promise<number>, minPreviousRows?:number) => {
        const bounded=!!fixed; if(bounded)y+=.25;
        {
            // Shift the entire grid, including repeated headings, fills and borders.
            // The page clip and the available width remain in section coordinates.
            const offset=t.props.tableOffsetRatio===undefined?0:
                Math.max(0,available-t.columns.reduce((sum,column)=>sum+toPt(column.width),0))*t.props.tableOffsetRatio;
            await cellTableFlow(d, t, runtime, {bounded,...(minPreviousRows?{minPreviousRows}:{}),...(endingHeight?{endingHeight}:{}),
                ...(bounds?.rows?{source:{...bounds.rows,save:point=>bounds.rows!.save({...point,serial,page:pages.length})}}:{}),
                ...(bounds?.pauseTable?{pauseAfterPage:async(measuredRows:number,retainedRows:number)=>{
                    bounds.signal?.throwIfAborted();
                    await bounds.pauseTable!({closedPages:pages.length-1,tableId:t.id,measuredRows,retainedRows});
                    bounds.signal?.throwIfAborted();
                }}:{}),
                ...(bounds?.tablePass?.table===t?{pass:bounds.tablePass}:{}),
                reusePage(index,tail){
                    const pass=bounds?.tablePass,prior=pass?.previous?.draw.pages;
                    if(!pass||!prior||index!==pages.length-1||current.commands.length||
                        prior[index]?.commands[0]?.id!=='run-'+serial)return false;
                    // Page numbering is assigned after layout. Never assign it
                    // into a page shell held by an earlier revision.
                    const limit=tail?prior.length:index+1;
                    pages.pop();
                    for(let i=index;i<limit;i++){
                        current={...prior[i]!};
                        serial+=current.commands.length;
                        pages.push(current);
                        pass.reused++;
                    }
                    return true;
                },
                omitImage(nodeId){const f=instanceForNode(d,nodeId);if(fixed||f?.sizing.mode!=='auto')return false;warnings.push(formatWarning(f,'FORMAT_IMAGE_NOT_SHOWN',{reason:'image-exceeds-page',pending:[pending(nodeId,'image')]}));omittedNodeIds.add(nodeId);return true;}, warn(issue) { warnings.push(issue); }, get top() { return bounded?fixed!.start+.25:top; }, get bottom() { return bounded?limit()-.25:limit(); }, get nextCapacity() { if(fixed)return 0; const g = geometry(sectionPageIndex); return g.bottom - g.top; }, left:left+offset, availableWidth: available, get y() { return y; }, set y(v) { y = v; },
                nextPage(){if(endingHeight)extendDividers(t,bottom);nextPage();},
                ...tablePaint(t,bounded),
            });
            if(bounded)y+=.25;
            return;
        }
    };
    const sections = d.sections!;
    for (const section of sections) {
        if (!section.rootIds.some(id => d.nodes[id]?.type !== 'page-break' && (d.nodes[id]?.type!=='table-of-contents'||contentsById.get(id)!.length>0)) && !d.formatInstances?.some(f=>f.sectionId===section.sectionId&&f.sizing.mode==='fixed') && !((section.role === 'cover' || section.sourceKind === 'blank')))
            continue;
        hideNumbers = "numbering" in section && section.numbering?.visibility === 'hide';
        sectionId = section.sectionId;
        sectionPageIndex = bounds?.rows?.start?.page??0;
        cover = section.role === 'cover';
        pageRole = cover ? 'cover' : section.sourceKind === 'blank' ? 'blank' : 'body';
        setPage(section.page);
        innerTop = top;
        innerBottom = bottom;
        modes = section as typeof modes;
        bands = {};
        continuationBands = {};
        activeBands = section;
        visibility={header:bandVisibility(section.header),footer:bandVisibility(section.footer)};
        bodySideBorders=section.bodySideBorders===true;
        const ruleTable=columnRuleTable(section,d);
        columnRules=undefined;
        if(ruleTable){
            let x=left;
            columnRules={table:ruleTable,xs:ruleTable.columns.slice(0,-1).map(({width})=>(x+=toPt(width)))};
        }
        if (pageRole === 'body')
            for (const k of ['header', 'footer'] as const) {
                const b = activeBands[k];
                if (!b || modes[k === 'header' ? 'headerMode' : 'footerMode'] === 'none')
                    continue;
                const region = bandRegion(k);
                if (region.width <= 0)
                    throw new LayoutError(b.rootIds[0] ?? 'page-band', 'Page band has no available width', sectionId, k + '.placement');
                const measure = async (band: ResolvedBand, variant: string) => {
                    const key = `${sectionId}:${k}:${region.width}:${variant}`;
                    const cached = bandCache.get(key);
                    if (cached) return cached;
                    let m: MeasuredBand;
                    try {
                        m = await measurePageBand(band, d.styles, region.width, runtime, images, heightPt);
                    }
                    catch (e) {
                        if (e instanceof LayoutError)
                            throw new LayoutError(e.nodeId, e.message, sectionId, k + '.nodes.' + e.nodeId + (e.path ? '.' + e.path : ''));
                        throw e;
                    }
                    bandCache.set(key, m);
                    return m;
                };
                const continuation = continuationBand(b);
                if (modes[`${k}Mode`] !== 'continuation') bands[k] = await measure(b, 'first');
                if (modes[`${k}Mode`] !== 'first') continuationBands[k] = continuation === b && bands[k] ? bands[k] : await measure(continuation, 'continuation');
            }
        // Preserve absolute indexes for bindings and the page limit. These
        // shells contain no drawing data and never become current.
        if(bounds?.rows?.start)while(pages.length<sectionPageIndex)
            pages.push({widthPt,heightPt,backgroundColor:'FFFFFF',sectionId,commands:[]});
        nextPage();
        let pendingBreak = false;
        let previousRoot:string|undefined;
        const renderRoot=async(id:string)=> {
            const previous=previousRoot;previousRoot=id;
            activeNode = id;
            const n = d.nodes[id];
            if (n?.type === 'page-break') {
                if(fixed)throw new FormatStop('explicit-page-break',[pending(id,'node',{nodeType:'page-break'})]);
                pendingBreak = true;
                return;
            }
            if (n?.type === 'table' && !n.rowIds.length)
                return;
            const contents = n?.type === 'table-of-contents' ? await measureContents(n, contentsById.get(id)!, d.styles[n.props.textStyleId]!, available, runtime) : undefined;
            if (contents && !contents.length)
                return;
            if (pendingBreak) {
                if (y > top + epsilon)
                    nextPage();
                pendingBreak = false;
            }
            if(!fixed&&n?.type==='text-block'&&n.props.toc&&runtime.spacingProbe?.keepTableStart?.(id)){
                const index=section.rootIds.indexOf(id),next=section.rootIds.slice(index+1,index+3),prefix=[id];
                let t=d.nodes[next[0]!];
                if(t?.type==='text-block'&&!t.props.toc&&d.nodes[next[1]!]?.type==='table'){
                    prefix.push(t.id);t=d.nodes[next[1]!];
                }
                if(t?.type==='table'&&t.rowIds.length){
                    let required=await tableStartHeight(d,t,runtime);
                    for(const p of prefix)required+=(await measureBlock(p,available)).reduce((sum,line)=>sum+line.heightPt,0);
                    const full=geometry(sectionPageIndex).bottom-geometry(sectionPageIndex).top;
                    if(required>full+epsilon)throw new LayoutError(id,'Table-start group exceeds page content height');
                    if(y+required>bottom+epsilon&&y>top+epsilon)nextPage();
                }
            }
            if (n?.type === 'columns') {
                await flowBodyColumns(d,n,runtime,{
                    left,width:available,signal:bounds?.signal,nextPage,emit:emitItem,
                    get top(){return top;},tablePaint:t=>tablePaint(t,false),
                    get y(){return y;},set y(value){y=value;},
                    get bottom(){return bottom;},
                    get nextCapacity(){const g=geometry(sectionPageIndex);return g.bottom-g.top;},
                });
            }
            else if (n?.type === 'table') {
                if(previous&&d.nodes[previous]?.type==='table'){
                    const gap=runtime.spacingProbe?.tableBoundaryPt?.(previous,id)??0;
                    if(!Number.isFinite(gap)||gap<0||gap>100)throw new LayoutError(id,'Invalid spacing probe table boundary');
                    // The separator belongs to the ending page. Table flow resets
                    // y if it must continue on a fresh page, so no leading gap leaks.
                    if(y>top+epsilon)y+=gap;
                }
                // Reserve only for the table immediately before the final Area.
                const follows=ending?.rootIds.length&&section.rootIds[ending.rootStartIndex-1]===id;
                // Signed forms can have their closing rows inside the grid.
                // Keep those static rows with the last repeated item.
                const inline=!ending&&section.footer?.finalImageIds?.length&&section.rootIds.at(-1)===id&&
                    n.props.repeatHeaderRows&&n.rowIds.length&&d.sourceMap[n.rowIds.at(-1)!]?.itemIndex===undefined&&
                    n.rowIds.some(row=>d.sourceMap[row]?.itemIndex!==undefined);
                await table(n,follows?async()=>{
                    const size=await measure(geometry(sectionPageIndex));
                    return size.pages===1?size.height:Infinity;
                }:undefined,follows?ending?.minPreviousRows:inline?rowsForItems(d,id,1):undefined);
            }
            else if (n?.type === 'text-block') {
                if (n.props.heightMode === 'fixed') {
                    const measured = await measureFixedTextBlock(n, d.styles[n.props.textStyleId]!, available, runtime);
                    if(fixed&&y+measured.heightPt>limit()+epsilon)throw new FormatStop('unbreakable-item-does-not-fit',[pending(id,'node',{nodeType:'text-block'})]);
                    if (y + measured.heightPt > bottom + epsilon)
                        throw new LayoutError(id, 'Reserved frame exceeds cover content area');
                    let at = y + measured.offsetPt;
                    for (const line of measured.lines) {
                        emitLine(line, left, at);
                        at += line.heightPt;
                    }
                    y += measured.heightPt;
                    return;
                }
                let lineIndex=0;
                for (const line of await measureBlock(id, available)) {
                    ensureHeight(line.heightPt, id,pending(id,'text',{lineIndex, ...(line.run?.sourceStart===undefined?{}:{sourceOffset:line.run.sourceStart})}));
                    const remaining = available - (line.occupiedWidthPt ?? 0);
                    const offset = n.props.textAlign === 'center' ? remaining / 2 : n.props.textAlign === 'right' ? remaining : 0;
                    emitLine(line, left + offset, y);
                    y += line.heightPt;
                    lineIndex++;
                }
            }
            else if (n?.type === 'table-of-contents') {
                for (const measured of contents!) {
                    const { line, xOffsetPt, numberSlot } = measured;
                    ensureHeight(line.heightPt, n.id);
                    emitLine(line, left + xOffsetPt, y);
                    if (numberSlot)
                        contentsSlots.push({ nodeId: n.id, ...numberSlot, pageIndex: pages.length - 1, xPt: left + available - numberSlot.widthPt, yPt: y });
                    y += line.heightPt;
                }
            }
            else if (n?.type === 'line') {
                const m = measureRule(n, available);
                ensureHeight(m.height, id);
                current.borders ??= [];
                if(m.stroke.style!=='none'){
                    const half=m.thickness/2,inset=m.stroke.style==='dotted'?m.stroke.widthPt/2:0,x1=left+m.offset,x2=x1+m.width;
                    if(inset&&m.width<=2*inset)throw new LayoutError(id,'Stroke exceeds available line width');
                    current.borders.push({ nodeId: id, x1Pt: x1+inset, x2Pt: x2-inset, y1Pt: y + m.before + half, y2Pt: y + m.before + half, ...strokePaintProps(m.stroke) });
                }
                y += m.height;
            }
            else if (n?.type === 'image') {
                const fw = toPt(n.props.width), fh = toPt(n.props.height);
                if (fw > available + epsilon)
                    throw new LayoutError(id, 'Image frame exceeds printable page');
                const instance=instanceForNode(d,id);
                if(!fixed&&instance?.sizing.mode==='auto'&&fh>Math.max(bottom-top,geometry(sectionPageIndex).bottom-geometry(sectionPageIndex).top)+epsilon){
                    warnings.push(formatWarning(instance,'FORMAT_IMAGE_NOT_SHOWN',{reason:'image-exceeds-page',pending:[pending(id,'image')]}));omittedNodeIds.add(id);return;
                }
                ensureHeight(fh, id,pending(id,'image'));
                const image = Object.hasOwn(images, n.props.resourceId) ? images[n.props.resourceId] : undefined;
                const frameLeft = left + (n.props.align === 'right' ? available - fw : n.props.align === 'center' ? (available - fw) / 2 : 0);
                if (image) {
                    const scale = Math.min(fw / image.width, fh / image.height), iw = image.width * scale, ih = image.height * scale;
                    addImage({ nodeId: id, resourceId: n.props.resourceId, xPt: frameLeft + (fw - iw) / 2, yPt: y + (fh - ih) / 2, widthPt: iw, heightPt: ih });
                }
                y += fh;
            }
            else
                throw new LayoutError(id, 'Unsupported root');
        };
        const instances=(d.formatInstances??[]).filter(f=>f.sectionId===section.sectionId&&f.rootStartIndex!==undefined).sort((a,b)=>a.rootStartIndex!-b.rootStartIndex!);
        const ending=section.endingArea;
        // Measure only this Area with the same shared flow, never caller fit
        // hints. It has no endingArea, so this bounded probe cannot recurse.
        const measured=new Map<string,{pages:number;height:number}>();
        const measure=async(g:{top:number;bottom:number})=>{
            if(!ending)throw new Error('Missing ending area');
            const key=g.top+':'+g.bottom;
            const prior=measured.get(key);
            if(prior)return prior;
            const {endingArea:_,header:__,footer:___,...source}=section;
            let extent=0;
            const probe:ResolvedDocument={...d,rootIds:ending.rootIds,sections:[{...source,rootIds:ending.rootIds,headerMode:'none',footerMode:'none',page:{...section.page,margin:{...section.page.margin,top:{unit:'pt',value:g.top},bottom:{unit:'pt',value:heightPt-g.bottom}}}}],
                formatInstances:(d.formatInstances??[]).filter(f=>f.sectionId===section.sectionId&&f.areaId===ending.areaId).map(f=>({...f,...f.rootStartIndex===undefined?{}:{rootStartIndex:f.rootStartIndex-ending.rootStartIndex}}))};
            const draw=await documentFlow(probe,runtime,images,{maxPages:bounds?.maxPages??10000,...bounds?.signal?{signal:bounds.signal}:{},maxImagePlacements:bounds?.maxImagePlacements??10000,onSectionEnd:e=>{extent=e.y-e.top;}});
            const result={pages:draw.pages.length,height:extent};
            measured.set(key,result);
            return result;
        };
        const renderEnding=async()=>{
            if(!ending?.rootIds.length)return;
            if(pendingBreak){if(y>top+epsilon)nextPage();pendingBreak=false;}
            let size=await measure({top,bottom});
            const preceding=previousRoot?d.nodes[previousRoot]:undefined;
            const adjacent=previousRoot&&d.nodes[previousRoot]?.type==='table'&&d.nodes[ending.rootIds[0]!]?.type==='table';
            const gap=adjacent?(runtime.spacingProbe?.tableBoundaryPt?.(previousRoot!,ending.rootIds[0]!)??0):0;
            if(!Number.isFinite(gap)||gap<0||gap>100)throw new LayoutError(ending.rootIds[0]!,'Invalid spacing probe table boundary');
            if(size.pages===1&&y+gap+size.height<=bottom+epsilon){
                if(preceding?.type==='table')extendDividers(preceding,bottom-size.height);
                y=bottom-size.height;previousRoot=undefined;
            }
            else{
                const next=geometry(sectionPageIndex),nextSize=await measure(next);
                if(nextSize.pages===1&&nextSize.height<=next.bottom-next.top+epsilon){
                    if(preceding?.type==='table')extendDividers(preceding,bottom);
                    nextPage();size=nextSize;y=bottom-size.height;previousRoot=undefined;
                }
            }
            // Oversized Areas keep ordinary flow. Only their last-page fragment
            // moves down, and all geometries/field slots move together.
            const firstPage=pages.length-1;
            for(const id of ending.rootIds)await renderRoot(id);
            const delta=Math.max(0,bottom-y),lastPage=pages.length-1;
            const owns=(id:string)=>d.sourceMap[id]?.sectionId===section.sectionId&&d.sourceMap[id]?.areaId===ending.areaId;
            if(delta>epsilon){
                for(const c of current.commands)if(owns(c.nodeId))c.bounds={...c.bounds,yPt:c.bounds.yPt+delta};
                for(const b of current.borders??[])if(owns(b.nodeId)){b.y1Pt+=delta;b.y2Pt+=delta;}
                for(const f of current.fills??[])if(owns(f.nodeId))f.yPt+=delta;
                for(const i of current.images??[])if(owns(i.nodeId))i.yPt+=delta;
                for(const slot of [...pageTexts,...pageFieldSlots,...contentsSlots])if(slot.pageIndex===lastPage&&owns('nodeId' in slot?slot.nodeId:slot.node.id))slot.yPt+=delta;
            }
            if(lastPage>=firstPage)y=bottom;
        };
        let position=0,fi=0;
        while(position<section.rootIds.length||fi<instances.length){
            if(ending?.verticalAlign==='bottom'&&ending.rootIds.length&&position===ending.rootStartIndex){await renderEnding();position=section.rootIds.length;fi=instances.length;continue;}
            const f=instances[fi];
            if(!f||f.rootStartIndex!==position){
                await renderRoot(section.rootIds[position++]!);
                if(bounds?.tablePass?.done)break;
                continue;
            }
            fi++;
            if(f.sizing.mode==='auto'){for(const id of f.rootIds)await renderRoot(id);position+=f.rootIds.length;continue;}
            if(pendingBreak){if(y>top+epsilon)nextPage();pendingBreak=false;}
            const height=toPt(f.sizing.height),availableHeight=Math.max(0,bottom-y),completed=new Set<string>();
            const markOmitted=(processed:string[]=[])=>{const shown=new Set(processed),remaining=f.rootIds.filter(id=>!completed.has(id)),todo=[...remaining];while(todo.length){const id=todo.pop()!;if(shown.has(id))continue;omittedNodeIds.add(id);const n=d.nodes[id];if(!n)continue;for(const key of ['rowIds','cellIds','childIds'] as const)if(key in n)todo.push(...(n as unknown as Record<string,string[]>)[key]!);}};
            if(availableHeight===0){warnings.push(formatWarning(f,'FORMAT_FRAME_NOT_SHOWN',{reason:'insufficient-page-space',sectionPageIndex:sectionPageIndex-1,requiredHeightPt:height,availableHeightPt:availableHeight}));markOmitted();}
            else {
                // A declared fixed height is a maximum within this page's remainder.
                fixed={instance:f,start:y,end:Math.min(y+height,bottom)};
                try{for(const id of f.rootIds){await renderRoot(id);completed.add(id);}}
                catch(error){if(!(error instanceof FormatStop))throw error;warnings.push(formatWarning(f,'FORMAT_CONTENT_OMITTED',{reason:error.reason,pending:error.pending}));markOmitted(error.completedNodeIds);}
                finally{y=fixed.end;fixed=undefined;}
            }
            position+=f.rootIds.length;
        }
        for(const emit of finalPaint)emit();
        bounds?.onSectionEnd?.({y,top,bottom});
    }
    if(!pages.length)throw new LayoutError(d.rootIds[0]??'document','No layout content in document');
    assignSystemPageNumbers(d, { pages });
    return { pages, ...(omittedNodeIds.size?{omittedNodeIds:[...omittedNodeIds]}:{}), ...(warnings.length ? { warnings } : {}), ...(pageTexts.length ? { pageTexts } : {}), ...(pageFieldSlots.length ? { pageFieldSlots } : {}), ...(contentsSlots.length ? { contentsSlots } : {}) };
    }catch(error){if(error instanceof LayoutError)error.warnings=warnings;throw error;}
}
