import {instanceSectionId} from '../data/prepareAssembly.js';
import { ExpansionBudget } from '../binding/expansionBudget.js';
import { normalizeNumbering } from '../template/pageNumbering.js';
import { composePageBandSteps } from './composePageBand.js';
import type { TemplateDefinition } from '../template/types.js';
import type { PreparedInput } from '../data/types.js';
import type { ResolvedDocument } from './resolvedDocument.js';
import { buildAreaIndex } from '../template/areas.js';
import { expandRowsSteps,driveMemory,type BindingEffect } from '../binding/expansionSteps.js';
// Resolve after expansion so layout and Word see the same physical suffix.
// Count a group once regardless of its detail lines, empty row or subtotal.
function rowsForItems(d:ResolvedDocument,id:string|undefined,count:number){
    const table=id&&d.nodes[id];
    if(!table||table.type!=='table')return;
    const groups=table.rowGroups??[];
    const starts=new Set(groups.map(g=>g.rowIds[0]));
    const totals=new Set(groups.map(g=>g.summaryRowId));
    let first:number|undefined;
    for(let i=table.rowIds.length-1;i>=table.props.headerRowCount;i--){
        const row=table.rowIds[i]!,origin=d.sourceMap[row];
        if(!starts.has(row)&&(origin?.groupId!==undefined||origin?.itemIndex===undefined||totals.has(row)))continue;
        first=i;
        if(--count===0)break;
    }
    // In a plain table each body row represents one item.
    return first===undefined?Math.min(count,table.rowIds.length-table.props.headerRowCount):table.rowIds.length-first;
}
export function* composeSectionsSteps(t: TemplateDefinition, p: PreparedInput, d: ResolvedDocument,budget = new ExpansionBudget(),access?:import('../template/taskAccess.js').TemplateAccess): Generator<BindingEffect,void,any> {
    const areaIndex = access?.areaIndex ?? buildAreaIndex(t);
    d.sections = [];
    const formatInstances:import('./resolvedDocument.js').FormatInstance[]=[];
    const uses=p.sections.map(value=>({s:t.sections.find(s=>s.id===value.id)!,value}));
    for (const {s,value} of uses) {
        const data = value.data, scopes = { section: data };
        const use=value as import('../data/types.js').PreparedSection20;
        const sectionId = instanceSectionId(use.instanceKey), prefix = `section-${sectionId}~`, pageLayoutId = s.pageLayoutId ?? t.book.defaultPageLayoutId;
        const rootIds = s.source.kind === 'blank' ? [] : yield*expandRowsSteps({ ...s.source, inputSchema: { type: 'object', fields: {} } }, p.data, {}, undefined, undefined, d.nodes, d.sourceMap, { access, budget, areaIndex, scopes, prefix, rootOffset:0, formatInstances, origin: { origin: 'authored', sectionId } });
        d.sections.push({ ...({ numbering: normalizeNumbering(s as import("../template/types.js").SectionDefinition) }), ...({ headerMode: s.headerMode ?? 'all', footerMode: s.footerMode ?? 'all' }), ...({ role: s.role ?? 'body', sourceKind: s.source.kind }), ...(s.bodySideBorders?{bodySideBorders:true}:{}),definitionId:s.id,instanceKey:use.instanceKey,sectionKey:use.sectionKey,sectionId, pageLayoutId, page: structuredClone(t.pageLayouts[pageLayoutId]!.page), rootIds });
        const last=s.source.kind==='authored'?s.source.fragment.nodes[s.source.fragment.rootIds.at(-1)!]:undefined;
        if(last?.type==='area'&&(last.props.verticalAlign==='bottom'||last.props.minPreviousRows||last.props.minPreviousItems)){
            const ids=rootIds.filter(id=>d.sourceMap[id]?.areaId===last.props.areaId);
            const rootStartIndex=rootIds.length-ids.length;
            const minimum=last.props.minPreviousItems
                ?rowsForItems(d,rootIds[rootStartIndex-1],last.props.minPreviousItems):last.props.minPreviousRows;
            if(last.props.verticalAlign==='bottom'||minimum)
                d.sections.at(-1)!.endingArea={areaId:last.props.areaId,verticalAlign:last.props.verticalAlign??'top',
                    ...(minimum?{minPreviousRows:minimum}:{}),rootIds:ids,rootStartIndex};
        }
        {
            const def = s as import('../template/types.js').SectionDefinition;
            for (const k of ['header', 'footer'] as const)
                if (def[k])
                    d.sections[d.sections.length - 1]![k] = yield*composePageBandSteps(def[k]!, value![k]!, k, { global: p.data, section: data, [k]: value![k]! }, sectionId, budget,access);
        }
        {
         const nodes=[...Object.values(d.nodes).filter(n=>d.sourceMap[n.id]?.sectionId===sectionId),...Object.values(d.sections.at(-1)?.header?.nodes??{}),...Object.values(d.sections.at(-1)?.footer?.nodes??{})];
         const anchor=(owner:string,local:string)=>JSON.stringify([owner,local]);
         for(const n of nodes)if(n.type==='text-block'){
          if(n.props.anchorId!==undefined)n.props.anchorId=anchor(sectionId,n.props.anchorId);
          for(const c of n.children)if(c.type==='reference'){const ref=c as typeof c&{targetInstanceKey?:string};ref.target=anchor(ref.targetInstanceKey?instanceSectionId(ref.targetInstanceKey):sectionId,ref.target);delete ref.targetInstanceKey;}
         }
        }
        d.rootIds.push(...rootIds);
    }
    if(formatInstances.length)d.formatInstances=formatInstances;
}

export function composeSections(t:TemplateDefinition,p:PreparedInput,d:ResolvedDocument):void{driveMemory(composeSectionsSteps(t,p,d));}
