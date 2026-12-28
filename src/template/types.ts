import type {BoundLink} from '../composition/linkContract.js';
import type {ResolvedDocument,TextBlock,TextInline,InlineStyleOverride,Table,TableRow,TableCell,PageBreak,ImageBlock,ContentsBlock,LineBlock,FrameBlock,ColumnsBlock} from '../composition/resolvedDocument.js';
export type ComputedText = {inputs:{quantity:string;unit:string}} & (
 {calculation:'packageQuantityInWords'} | {calculation:'packageTotalInWords';arrayField:string;format?:'rectangularTank'|'cylindricalTank'}
);
export interface NumberFormula {operation:'sum';source:({areaId:string;formatKey:string}|{groupField:string})&{arrayField:string;valueField:string};lookup?:{arrayField:string;keyField:string;valueField:string}}
export interface NumberField {type:'number';required?:boolean;default?:number;formula?:NumberFormula;label?:string;description?:string}
export type NumberDisplay='digits'|'words-th'|'words-en';
export interface StringField {type:'string';required?:boolean;default?:string;allowEmpty?:boolean;computed?:ComputedText;label?:string;description?:string}
export interface DateField {type:'date';required?:boolean;default?:string;timeZone?:string;label?:string;description?:string}
export type DateDisplay='iso'|'dmy'|'th-short';
export interface ImageField {type:'image';required?:boolean;default?:string;label?:string;description?:string}
export interface LinkField {type:'link';required?:boolean;default?:BoundLink;label?:string;description?:string}
export type BindingScope='global'|'section'|'header'|'footer'|'local'|'group'|'item';
export type ScalarBinding=string|{scope:BindingScope;key:string};
export type TemplateLink={id:string}&({type:'url';value:ScalarBinding}|{type:'link';text:ScalarBinding;url:ScalarBinding}|{type:'reference';text:ScalarBinding;target:ScalarBinding;targetInstanceKey?:string});
export type TemplateInline=Exclude<TextInline,{type:'url'|'link'|'reference'}>|FieldRef|TemplateLink;
export interface ArrayField {type:'array';required?:boolean;default?:import('../data/types.js').PreparedItem[];items:ObjectSchema<StringField|NumberField|DateField|LinkField|ImageField|ArrayField>;label?:string;description?:string}
export interface ObjectSchema<F=StringField|NumberField|DateField|ArrayField|ImageField|LinkField|AreaField> {type:'object';fields:Record<string,F>}
export interface FieldRef {id:string;type:'field-ref';textStyleId?:string;styleOverride?:InlineStyleOverride;scope:BindingScope;key:string;numberDisplay?:NumberDisplay;dateDisplay?:DateDisplay}
export type TemplateTextBlock=Omit<TextBlock,'children'|'props'>&{props:Omit<TextBlock['props'],'anchorId'>&{anchorId?:ScalarBinding};children:TemplateInline[]};
export type TemplateImageBlock=Omit<ImageBlock,'props'>&{props:{width:ImageBlock['props']['width'];height:ImageBlock['props']['height'];align?:ImageBlock['props']['align'];source:{scope:BindingScope;key:string}}};
export interface AreaEntry {format:string;data:Record<string,unknown>}
export interface AreaField {type:'area';areaId:string;required?:boolean;default?:AreaEntry[];label?:string;description?:string}
export interface TemplateArea {id:string;type:'area';props:{areaId:string;minPreviousRows?:number;minPreviousItems?:number;verticalAlign?:'top'|'bottom'}}
export type TemplateNode=ColumnsBlock|PageBreak|LineBlock|TemplateArea|TemplateTextBlock|Table|TableRow|TableCell|TemplateImageBlock|ContentsBlock|FrameBlock;
export interface Fragment {rootIds:string[];nodes:Record<string,TemplateNode>}
export interface Repeat {tableId:string;rowTemplateId:string;source:{scope:'global'|'section'|'local';key:string}}
export interface CellRepeat {id:string;cellId:string;childTemplateIds:string[];source:{scope:'global'|'section'|'local';key:string}}
export interface GroupLabel {cellTemplateId:string;emptyCellTemplateId:string}
export interface RowGroup {id:string;tableId:string;rowTemplateIds:string[];source:Repeat['source'];memberRepeat:{rowTemplateId:string;source:{scope:'group';key:string};emptyRowTemplateId:string};summary?:{rowTemplateId:string;sumFields:string[]};pagination?:{keepStart:boolean};groupLabel?:GroupLabel}
export interface Format {rowGroups?:RowGroup[];label?:string;description?:string;inputSchema:ObjectSchema;fragment:Fragment;repeats:Repeat[];cellRepeats?:CellRepeat[]}
export interface AreaFormat extends Format {key:string;ownerAreaId:string;sizing?:import('./formatSizing.js').FormatSizing}
interface TemplateBase {
 areaFormats?:Record<string,AreaFormat>;
 schemaVersion:1|2;templateId:string;docKey:string;version:number;name:string;defaultFileName?:string;
 styles:ResolvedDocument['styles'];globalSchema:ObjectSchema;
 examples:{name:string;request:unknown}[];
}
export interface PageLayout {label?:string;page:ResolvedDocument['book']['page']}
export interface TemplateSection {bodySideBorders?:boolean;headerMode?:BandMode;footerMode?:BandMode;role?:'body'|'cover';id:string;label?:string;pageLayoutId?:string;source:{kind:'blank'}|({kind:'authored'}&Pick<Format,'fragment'|'repeats'|'cellRepeats'|'rowGroups'>)}
export interface ValidatedTemplate {readonly definition:TemplateDefinition;readonly fingerprint:string}

export type BandMode='all'|'first'|'continuation'|'none';
export type BandSizing={mode:'content';minHeight?:import('../composition/resolvedDocument.js').Length;maxHeight?:import('../composition/resolvedDocument.js').Length}|{mode:'fixed';height:import('../composition/resolvedDocument.js').Length};
export type BandColumns=ColumnsBlock;
export interface BandPlacement {mode:"page";left:import("../composition/resolvedDocument.js").Length;right:import("../composition/resolvedDocument.js").Length;offset:import("../composition/resolvedDocument.js").Length}
export interface PageBandDefinition {firstPageOnly?:string[];finalImageIds?:string[];firstNodeIds?:string[];lastNodeIds?:string[];placement?:BandPlacement;inputSchema:ObjectSchema<StringField|NumberField|DateField|ImageField|LinkField>;fragment:{rootIds:string[];nodes:Record<string,LineBlock|TemplateTextBlock|TemplateImageBlock|BandColumns|Table|TableRow|TableCell|FrameBlock>};baseTextStyleId:string;sizing?:BandSizing;gap?:import('../composition/resolvedDocument.js').Length}

export interface SectionDefinition extends TemplateSection {sectionKey:string;label:string;nameBase:string;origin?:{templateId:string;revision:number;sectionId:string};inputSchema:ObjectSchema;header?:PageBandDefinition;footer?:PageBandDefinition;numbering?:PageNumbering}
export type Template20=TemplateBase&{nodeModelVersion:20;book:{contentSlot:'body';defaultPageLayoutId:string};pageLayouts:Record<string,PageLayout>;sections:SectionDefinition[]};
export type TemplateDefinition=Template20;
export type PageNumbering={mode:"continue";visibility?:"show"|"hide"}|{mode:"restart";startAt?:number;visibility?:"show"|"hide"}|{mode:"exclude";visibility?:"show"|"hide"};
