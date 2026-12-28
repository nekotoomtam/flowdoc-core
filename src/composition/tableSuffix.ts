import type {ResolvedDocument} from './resolvedDocument.js';

// Resolve after expansion so layout and Word see the same physical suffix.
// Count a group once regardless of its detail lines, empty row or subtotal.
export function rowsForItems(d:ResolvedDocument,id:string|undefined,count:number){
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
