import type {BoundLink} from './linkContract.js';
export interface Length {value:number;unit:'mm'|'pt'}
export interface LegacyTextStyle {
  fontFamilyKey:'sarabun';fontWeight:'normal'|'bold';fontStyle?:'normal'|'italic';
  fontSize:{value:number;unit:'pt'};lineHeightPt:number;
}
export type TextStyle=(LegacyTextStyle|import('../fonts/types.js').LibraryTextStyle)&{color?:string;underline?:boolean};
export interface SystemPageField {id:string;type:"system-page-field";field:"current"|"total"|"sectionTotal";width:Length}
export interface InlineStyleOverride {familyStyleId?:string;bold?:boolean;italic?:boolean;color?:string;underline?:boolean;fontSizePt?:number}
export type TextInline=SystemPageField|{id:string;type:'text';text:string;textStyleId?:string;styleOverride?:InlineStyleOverride}|{id:string;type:'line-break'}|({id:string}&BoundLink);
export interface TextBlock {
  id:string;type:'text-block';role:{role:'paragraph'};
  props:{textStyleId:string;keepTogether?:boolean;outline?:boolean;textAlign?:'left'|'center'|'right';pageFieldLayout?:'compact';heightMode?:'content'|'fixed';height?:Length;verticalAlign?:'top'|'center'|'bottom';sizing?:{mode:'content'};anchorId?:string;toc?:{level:number}};children:TextInline[];
}
export type SourceOrigin={origin?:never;sectionId?:never;contentIndex:number;format:string}|{origin:'content';sectionId:string;contentIndex:number;format:string}|{origin:'authored';sectionId:string;contentIndex?:never;format?:never};
export type SourceEntry=SourceOrigin&{sourceId:string;groupId?:string;groupIndex?:number;itemIndex?:number;repeatId?:string;areaId?:string;areaEntryIndex?:number;areaFormatId?:string}
export interface PageBreak {id:string;type:'page-break'}
export interface LineBlock {id:string;type:'line';props:{lineStyle?:import('./strokeStyle.js').StrokeKind;align?:'left'|'center'|'right';width?:Length;thickness?:Length;color?:string;spaceBefore?:Length;spaceAfter?:Length}}
export interface ResolvedGroupLabel {cellId:string;sourceCellId:string;memberCount:number}
export interface ResolvedRowGroup {groupId:string;groupIndex:number;rowIds:string[];prefixRowIds:string[];firstMemberRowId:string;empty:boolean;keepStart:boolean;summaryRowId?:string;groupLabel?:ResolvedGroupLabel}
/** Horizontal position within the unused body width. Zero is the legacy left edge. */
export function validTableOffset(value:unknown):value is number {
  return typeof value==='number' && Number.isFinite(value) && value>=0 && value<=1;
}
export interface Table {rowGroups?:ResolvedRowGroup[];id:string;type:'table';props:{tableOffsetRatio?:number;headerRowCount:number;repeatHeaderRows:boolean;extendVerticalBordersToBodyEnd?:boolean;extendVerticalBordersToEnding?:boolean;headerFillColor?:string;borderColor?:string;borderStyle?:import('./strokeStyle.js').StrokeKind;borderWidth?:Length;borders?:Partial<Record<import('./strokeStyle.js').TableBorderSide,import('./strokeStyle.js').BorderStroke>>};columns:{width:Length}[];rowIds:string[]}
export interface TableRow {id:string;type:'table-row';props:{allowBreak:boolean};cellIds:string[]}
export type CellPadding=Partial<Record<'top'|'right'|'bottom'|'left',Length>>;
export interface TableCell {id:string;type:'table-cell';props:{fillColor?:string;columnIndex?:number;rowSpan?:number;colSpan?:number;padding?:CellPadding};childIds:string[]}
export interface FrameBlock {
  id:string;type:'frame';childIds:string[];
  props:{width?:Length;height?:Length;minHeight?:Length;padding?:CellPadding;border?:{width?:Length;color?:string}};
}
export interface ImageBlock {id:string;type:'image';props:{width:Length;height:Length;align?:'left'|'center'|'right';resourceId:string}}
export type ContentsScope={kind:'section'}|{kind:'document'};
export interface ContentsBlock {id:string;type:'table-of-contents';props:{textStyleId:string;scope?:ContentsScope}}
export interface ColumnsBlock {
  id:string;type:'columns';props:{gap?:Length};
  columns:{weight:number;childIds:string[]}[];
}
export type DocumentNode=ColumnsBlock|PageBreak|LineBlock|TextBlock|Table|TableRow|TableCell|ImageBlock|ContentsBlock|FrameBlock;
export interface FormatInstance {sectionId:string;areaId:string;areaEntryIndex:number;areaFormatId:string;format:string;sizing:import('../template/formatSizing.js').FormatSizing;rootIds:string[];rootStartIndex?:number}
export interface EndingArea {areaId:string;minPreviousRows?:number;verticalAlign:'top'|'bottom';rootStartIndex:number;rootIds:string[]}
export interface ResolvedDocument {
  formatInstances?:FormatInstance[];
  schemaVersion:1|2;nodeModelVersion:20;template:{templateId:string;docKey:string;version:number};
  book:{contentSlot:'body';page:{size:'A4'|'Letter';orientation:'portrait'|'landscape';margin:{top:Length;right:Length;bottom:Length;left:Length}}};
  sections?:{definitionId:string;instanceKey:string;sectionKey:string;bodySideBorders?:boolean;endingArea?:EndingArea;numbering?:import("../template/types.js").PageNumbering;header?:ResolvedBand;footer?:ResolvedBand;headerMode?:import('../template/types.js').BandMode;footerMode?:import('../template/types.js').BandMode;role?:'body'|'cover';sourceKind?:'authored'|'blank';sectionId:string;pageLayoutId:string;page:ResolvedDocument['book']['page'];rootIds:string[]}[];
  styles:Record<string,TextStyle>;rootIds:string[];nodes:Record<string,DocumentNode>;sourceMap:Record<string,SourceEntry>;
}
export function toPt(length:Length):number {return length.unit==='mm'?length.value*72/25.4:length.value;}

export interface ResolvedBand {firstPageOnly?:string[];finalImageIds?:string[];firstNodeIds?:string[];lastNodeIds?:string[];placement?:import("../template/types.js").BandPlacement;rootIds:string[];nodes:Record<string,LineBlock|TextBlock|ImageBlock|Table|TableRow|TableCell|FrameBlock|import('../template/types.js').BandColumns>;sourceMap:Record<string,SourceEntry>;baseTextStyleId:string;sizing?:import('../template/types.js').BandSizing;gap?:Length}
