import {toPt,type FrameBlock} from './resolvedDocument.js';

export function frameBox(frame:FrameBlock,availableWidth:number){
 const p=frame.props,width=p.width?toPt(p.width):availableWidth;
 const stroke={style:'single' as const,widthPt:p.border?.width?toPt(p.border.width):.5,color:p.border?.color?.toUpperCase()??'000000'};
 const inset=(side:'left'|'right'|'top'|'bottom')=>stroke.widthPt+(p.padding?.[side]?toPt(p.padding[side]):0);
 const left=inset('left'),right=inset('right'),top=inset('top'),bottom=inset('bottom');
 const innerWidth=width-left-right;
 const fixedHeight=p.height?toPt(p.height):undefined;
 const minHeight=Math.max(top+bottom,p.minHeight?toPt(p.minHeight):0);
 return {width,innerWidth,left,right,top,bottom,stroke,fixedHeight,minHeight,
  fits:width<=availableWidth+1e-6&&innerWidth>0&&(fixedHeight===undefined||fixedHeight>=minHeight)};
}
