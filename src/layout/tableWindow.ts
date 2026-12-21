import type {ResolvedDocument} from '../composition/resolvedDocument.js';

// Only tables with independent text rows can close a prefix before EOF.
export function windowEligible(d:ResolvedDocument,partial:boolean){
 const section=d.sections?.[0];
 if(d.sections?.length!==1||!section||section.header||section.footer||section.endingArea||
    d.formatInstances?.length||section.role==='cover')return false;
 const table=d.nodes[section.rootIds[0]??''];
 if(table?.type!=='table'||table.props.headerRowCount||table.props.repeatHeaderRows||
    table.rowGroups?.length||table.rowIds.length<(partial?1:100))return false;
 for(const id in d.nodes){
  const n=d.nodes[id]!;
  if(n.type==='text-block'){
   if(n.props.anchorId||n.props.toc||n.props.keepTogether||n.props.pageFieldLayout||
      n.children.some(i=>i.type!=='text'&&i.type!=='line-break'))return false;
  }else if(n.type==='table-cell'){
   if(n.childIds.length!==1||(n.props.rowSpan??1)!==1||(n.props.colSpan??1)!==1||
      d.nodes[n.childIds[0]!]?.type!=='text-block')return false;
  }else if(n!==table&&n.type!=='table-row')return false;
 }
 return true;
}
