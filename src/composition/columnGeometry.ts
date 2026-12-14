import {toPt,type ColumnsBlock} from './resolvedDocument.js';

export function columnGeometry(block:ColumnsBlock,available:number) {
 const gap=block.props.gap?toPt(block.props.gap):0;
 const usable=available-gap*(block.columns.length-1);
 const total=block.columns.reduce((sum,column)=>sum+column.weight,0);
 if(!Number.isFinite(usable)||usable<=0||gap<0||!Number.isFinite(total)||total<=0)return;
 const widths=block.columns.map(c=>usable*(c.weight/total));
 if(widths.some(w=>!Number.isFinite(w)||w<=0))return;
 return {gap,widths};
}
