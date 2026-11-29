import type {LineBlock} from '../composition/resolvedDocument.js';
import {toPt} from '../composition/resolvedDocument.js';
import {LayoutError} from './textFlow.js';
import {resolveLineStroke,strokeEnvelope,strokePaintProps} from '../composition/strokeStyle.js';
export function measureRule(n:LineBlock,available:number){
 const width=n.props.width?toPt(n.props.width):available,thickness=n.props.thickness?toPt(n.props.thickness):.5,before=n.props.spaceBefore?toPt(n.props.spaceBefore):0,after=n.props.spaceAfter?toPt(n.props.spaceAfter):0;
 if(![width,thickness,before,after].every(Number.isFinite)||width<=0||thickness<=0||before<0||after<0||width>available+1e-6)throw new LayoutError(n.id,'Invalid horizontal line geometry');
 const stroke=resolveLineStroke(n),envelope=strokeEnvelope(stroke);
 return {offset:n.props.align==='right'?available-width:n.props.align==='center'?(available-width)/2:0,width,thickness:envelope,before,height:before+envelope+after,color:stroke.color,stroke};
}

export function ruleBorder(nodeId:string,rule:ReturnType<typeof measureRule>,left:number,top:number){
 if(rule.stroke.style==='none')return;
 const inset=rule.stroke.style==='dotted'?rule.stroke.widthPt/2:0;
 if(inset&&rule.width<=2*inset)throw new LayoutError(nodeId,'Stroke exceeds line width');
 const y=top+rule.before+rule.thickness/2;
 return {nodeId,x1Pt:left+rule.offset+inset,x2Pt:left+rule.offset+rule.width-inset,y1Pt:y,y2Pt:y,...strokePaintProps(rule.stroke)};
}
