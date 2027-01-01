# FlowDoc Core 0.6.4 template entrypoint

## Authority Boundary

Owner: flowdoc-core. This file locates this package's implemented contract and runnable examples. Project Control owns the complete cross-repository authoring documentation and release acceptance; this guide does not publish templates or certify visual output.

The root flags `supportsGroupSums` and `supportsRowGroupSummary` advertise grouped totals to importers.

Version 0.6.3 supports a closing Area after repeated table items, bounded
header and footer heights, and calculated package totals in the measured
forms path. When a requested item suffix cannot fit, pagination reduces
the suffix to fit. Check the final signature image and totals on the last
page after changing row counts. Update fields after editing quantities
in Microsoft Word. Native table support depends on the measured grid
and the verified quantity column. The package uses Node 24 and the
bundled Linux x64 shaping tools.

For an authored body, a `columns` block uses weighted columns with independent
`childIds` and an optional `props.gap`. A body table can set
`props.tableOffsetRatio` to position it in the remaining horizontal space.
A table can be a direct child of one body column. Fit the sum of its grid
widths within that column after subtracting gaps and distributing weights.
The offset uses only the space left inside that column. A long grid continues
on later pages independently of completed content in adjacent columns.
Native DOCX inserts an editable grid inside the column with a trailing paragraph.

This placement excludes row groups and `extendVerticalBordersToBodyEnd`.
It does not allow nested grids in cells or change header and footer rules.
See `tests/helpers/bodyColumns.ts`, `tests/layout/bodyColumns.test.ts`,
`tests/docx/bodyColumns.test.ts` and `tests/docx/tableOffset.test.ts`.
Use the normal template validator for supported content and dimensions.
The Rust table-state experiment adds no template fields or runtime dependency.

Package 0.6.3 includes optional
output base-name metadata, model20-only assembly, opt-in font-height
calculation, model20 Sections, group-label continuation and streamed task input/PDF.
Ordinary pt rendering is unchanged. See the root README for the exact native
helper/session contract and font-height API inputs/errors. Service owns task
storage, credentials, streaming delivery and process supervision.
Height adjustment does not keep text width, wrapping, or line clearance constant.
Release identity is established by the matching snapshot/tag after the release gates.

### Oracle Lab overlays

The active 0.5.5 archive was built from `0dd25d3`. The files in
`deploy/oracle-lab/background-runtime/` preserve the Lab overlays for that
archive. `sections.js` replaces `dist/docx/sections.js` in the installed copy.
The Eagletainer API also binds `createPdfEngine.js`, `writePdf.js`, and
`writePdfTo.js` over their `dist/pdf/` counterparts and `writer.js` over
`dist/docx/writer.js`. The background helper lives at
`/lab/background-runtime/section-background.mjs` in that container and reads
the corresponding Lab assets and publication bindings. The template-specific
pagination allowance and background files are Lab configuration.

### 0.5.5 merged group-label inset boundary

M1 maps eligible merged group-label source top padding to uniform peer-cell
padding plus a single first-label paragraph offset. For example, source24pt
with peer8pt becomes physical8pt plus paragraph-before16pt once; these values
are derived from input, not template IDs or constants. Mixed peers, unsupported
label flow/content, ending Areas and custom border geometry keep the original
path. Source documents and Menu textboxes are unchanged. Adaptation receipts
retain `wordVerified:false`; supplied Word fixtures do not certify all layouts.
Native DOCX merged labels still occur once, without repeated continuation text
on later pages. General source-only Word pagination remains experimental.

The native DOCX run-compaction change preserves authored span boundaries and
text order without increasing XML/drawing/archive limits. Package/text tests
do not establish native Word visual or pagination fidelity.

This candidate accepts nodeModelVersion20 only. Saved definitions use UUID id,
sectionKey and label/nameBase; requests supply ordered
sections:[{sectionKey,instanceKey,data,header?,footer?}]. Unused definitions are
omitted; repeated definitions require distinct instance keys. Internal IDs are
not caller lookup keys. Prepared schema3 and normalized task/2 pin20; old model
and snapshot contracts fail admission. Convert old templates offline with their
matching SDK before validating the result; there is no runtime conversion.

Fixed-height text blocks may occur at Section flow roots and top-level Area
Formats. They fail on overflow without clipping/shrinking. TOCs
require scope `{kind:"section"}` or `{kind:"document"}`, one per expanded scope.
Local scope follows the occurrence, not definition ID. Empty scopes add no page;
an entirely empty body is refused. Number slots are filled from actual target
numbering in one layout pass. Service/plugin support requires separate acceptance;
this Core contract does not update installed consumers.

### Date fields

Declare a `date` field in `inputSchema` and bind it with `field-ref`. Submit a
Gregorian `YYYY-MM-DD` or an ISO timestamp with `Z` or an explicit offset.
Core stores the calendar day in the prepared snapshot. A timestamp uses the
field's `timeZone` (an IANA zone or `UTC`), with `Asia/Bangkok` as the default.
Omit a blank optional date to use the field default when one is defined.
Supply a value for each required date.

Set `dateDisplay` on the field reference to `iso` for `2026-12-02`, `dmy` for
`02/12/2026`, or `th-short` for `2 ธ.ค. 2569`. The display setting leaves the
stored calendar day in Gregorian form.

### Frames in page bands

A header or footer accepts a `frame` at the band root, within band `columns`,
or as the sole child of a band table cell. Empty frames use an explicit
`height`. Frames with one or more text blocks size to their content and accept
an optional `minHeight`. Optional `width` defaults to the available width from
the band, column or cell. The stroke and padding must leave positive space
for the contents. PDF and DOCX use these source dimensions within the enclosing
band and its layout constraints.

Core layout uses ICU break opportunities for Thai text. After a required split
inside a continuous Thai letter-and-mark sequence, it continues that sequence
by measured grapheme until a separator or the paragraph end. The rule applies
to Core Preview and PDF, including eligible text inside a band cell. Editable
Word paragraphs follow Word's native line wrapping.


Read [Developer Documentation](../../flowdoc-project-control/docs/developer/authoring/README.md) for definitions, node properties, defaults, binding scopes, tables, contents, page numbering, image sizing and review rules. The [authoring workflow](../../flowdoc-project-control/docs/domains/flowdoc-ai-template-authoring-guide.md) covers draft creation through a complete reviewed PDF. Publish requires explicit user confirmation.

Code contracts: [template types](../src/template/types.ts), [prepared data](../src/data/types.ts), [resolved document](../src/composition/resolvedDocument.ts), and [public exports](../src/index.ts).

## DOCX development output in 0.5.0

PDF and DOCX consume the same validated `ResolvedDocument` and prepared image
provider. DOCX does not import a PDF or its captured positions. Initialization
returns a `Result`; use its engine only after checking `ok`:

```ts
const initialized = await createDocxEngine(resources);
if (!initialized.ok) throw new Error(initialized.issues[0]?.code);
const result = await initialized.value.generateDocxTo(
  document, images, stagedOutput, {signal, maxBytes: 32 * 1024 * 1024},
);
```

Import `createDocxEngine` from `@flowdoc/core`. Here `document` is the shared
resolved document; `images` implements the verified `PreparedImageProvider`
stream contract, including the empty provider for documents without images.
`stagedOutput` implements awaited `write(Uint8Array)` and `abort(reasonCode)`;
publish/rename staged bytes only after `result.ok`. The package is buffered
before chunk delivery, not constant-memory streaming. Cooperative cancellation
does not replace a caller-owned process deadline for stalled native work.

### Explicit image omissions in this candidate

The default remains strict: each referenced image needs verified prepared bytes.
For an intentionally partial export, the caller may pass:

```ts
const result = await engine.generateDocxTo(document, images, stagedOutput, {
  imageOmissions: {
    contract: DOCX_IMAGE_OMISSIONS_CONTRACT, // exported as docx-image-omissions/1
    nodeIds: omittedBodyImageNodeIds,
  },
});
```

The selection is snapshotted before resource reads. It contains at most10000
unique existing body image node IDs, each at most2048 characters, at most8MiB
UTF-8 IDs in aggregate. Unknown/nonimage IDs, unsupported contract versions and
extra properties refuse. This selects placements, not resource IDs: a shared
resource remains mandatory if any unselected placement references it. Selecting
header/footer IDs is not supported by this opt-in contract. Existing geometry,
container, resource and output budgets still apply.

Selected images keep the same native paragraph/run settings, alignment and
at-least authored frame height, with no drawing or synthetic image bytes. The
caller still receives an IMAGE_UNAVAILABLE warning per omitted node and an
image-omission adaptation with node/frame and retain-authored-frame policy.
Native Word24/40pt copy checks support that representation for the tested cases;
artifact wordVerified remains false, and other geometry requires scoped review.
A Service caller should disclose partial completeness and avoid counting these
warnings again after its corresponding durable diagnostics are committed.
Empty selections retain strict behavior. Invalid resources that are not selected,
malformed source graphs, cancellation and sink failures are never suppressed.
No XML/drawing/resource/default-byte ceiling is increased by this option.

### Resource selection and Word editing

| Resources passed to `createDocxEngine` | Layout path |
| --- | --- |
| `{fonts}` only | Word lays out native paragraphs; font-metric/source guides are absent. |
| `fonts` plus `shaperPath` | Eligible font-metric baseline rules; Word still lays out native paragraphs. |
| `fonts`, `shaperPath`, `segmenterPath` | Also measures eligible source text into line paragraphs and editable VML word boxes. |

`loadBundledResources` returns both native paths, so passing that whole resource
object selects the third path automatically. Paths must be absolute; use the
verified packaged Linux/amd64 runtime. Protected/nonplain content can retain
native layout; inspect `source-word-layout` adaptations and their fallbacks.
Source-layout mode records `editBehavior:regenerate-after-edit` and, when applied,
`customXml/flowdoc-paragraphs.xml`. Text remains editable, but changing text or
fonts in Word may require regeneration to restore layout. Do not promise free
Word reflow or source-guided placement for every block.

`generateDocxTo(..., {textLayout:'native'})` explicitly retains ordinary native
paragraphs without VML word boxes. With both capabilities present, it still
measures required heading/row and band relationships. The default is unchanged;
explicit `textLayout:'source'` requires both native capabilities. Inspect the
`docx-text-layout` receipt. Native flow can wrap/page differently from source.

Ordinary body/cell paragraphs are eligible to flow between lines/pages. Row
splitting still follows the source row `allowBreak`; headers, grouped rows,
headings and protected content retain their own keep rules. There is no blanket
keep-whole-list promise. Table/cell insets and border quantization have explicit
adaptation receipts; a structurally valid package does not prove native fit.

Table `props.borderStyle` accepts `single`, `none`, `dashed`, `dotted`, `dashSmallGap`,
`double` and `thickThinWideGap` in model20. Omission retains single0.5pt black. `borderColor` sets
RGB without `#`; `borderWidth:Length` sets the nominal component-line weight.
Native visible table weights must be0.25..12pt in exact eighth-point steps,
with equivalent pt/mm input. B/none admit exact EMU weights in that range;
B uses the total-envelope interpretation described below. Double means two component strokes and an equal gap (3x envelope).
White remains painted white; none hides paint while retaining fills and insets.

`props.borders` optionally overrides `top`, `right`, `bottom`, `left`,
`insideHorizontal`, `insideVertical`, and `headerBottom`. Each takes
`{style?,width?:Length,color?}`. Each omitted member inherits the table-wide
property, then the old default. Omitted headerBottom follows insideHorizontal.
For example, keep the repeating label separator while hiding body row rules:

```json
{"borderStyle":"dotted","borderWidth":{"value":0.5,"unit":"pt"},
 "borders":{"insideHorizontal":{"style":"none"},
            "headerBottom":{"style":"single","width":{"value":0.5,"unit":"pt"}}}}
```

These are table-edge policies, not cell-level border overrides. Merged interior
edges stay hidden. PDF page fragments close with the configured outer strokes;
DOCX emits native table/cell border instructions. Word's border conflict rules,
dash spacing and page-fragment painting still need native Word review. Custom
profiles retain native cell geometry rather than borrowing the proven legacy
half-point-only accommodation/source-word anchors. Old omitted/single/none
profiles retain their existing path.

`dashSmallGap` is shared by table borders and `line.props.lineStyle`. DOCX
uses Word's native `dashSmallGap` with the authored nominal width. PDF uses a
scalable vector profile of measured Word sample E: at nominal0.25pt its paint
width is0.24pt, dash0.8pt, gap0.4pt, butt caps and phase0. All three lengths scale
linearly with the authored width; layout continues to reserve the nominal
stroke envelope. This approximates Word's raster border tiles. Other weights,
tile seams and intersection phase are not guaranteed to match Word; the measured
0.5pt native sample has a different dash/gap ratio. Existing style patterns and
default widths are unchanged. For the E profile while retaining a0.5pt header
separator, use `borderStyle:"dashSmallGap"`, `borderWidth:{value:0.25,unit:"pt"}`
and `borders.headerBottom:{style:"single",width:{value:0.5,unit:"pt"}}`.

`thickThinWideGap` is the opt-in B table profile. Unlike native table borders,
its width is the total envelope: thick component0.6w, thin0.2w, gap0.2w;
dash4w/gap12w with flat caps. Widths0.25..12pt must be exact EMU values rather
than eighth-points. At0.35pt this is0.21/0.07pt components,0.07pt gap and
1.4pt dashes separated by4.2pt. Set `borderStyle:"thickThinWideGap"`,
`borderWidth:{value:0.35,unit:"pt"}`, and `borders.headerBottom` to the same
style; none overrides can hide outer/interior edges. Other visible DOCX edges
must also use B. Non-B native edges still require exact eighth-point widths.

PDF paints B directly, including page-fragment closures. DOCX emits row-bound
DrawingML paths over editable native table text. It supports unmerged, unshaded
cells with one literal ASCII text block each; body text must fit one authored
line, while headers allow up to8 authored lines. Conservative font bounds or
native source measurements must prove no automatic wrap. A required native
measurement needs both bundled shaper/segmenter resources. Unsupported cells,
wrapping, merges, images and generated spans fail DOCX_CAPABILITY_UNSUPPORTED
before staged output commit. Row extents use owned font line metrics and native
insets; no row heights or page cuts are forced. Regenerate after Word edits or
font changes. Vertical dash phase restarts per row; Word continuation-page
closing rules are not promised. Native Word geometry for arbitrary fonts is
not certified by the profile. B is table-only and is rejected for line nodes.

Line nodes add `props.lineStyle` with the native kinds above (excluding B); thickness/color and
spaceBefore/spaceAfter remain. Non-single styles require a portable component
weight; omitted/single retains the original line contract. A none line keeps
its reserved spacing. PDF and DOCX use the same named kinds/colors/weights;
pixel-identical dash phase or native Word pagination is not implied.

The DOCX cell-margin adapter maps unequal vertical margins in an eligible text row
to shared row-minimum margins plus first/last paragraph before/after offsets.
Each cell's total inset is preserved in native twips; line heights/rules, fonts,
horizontal padding, borders and row controls stay unchanged. Uniform rows,
source-guided/fixed/image/empty cells, complex merges and final Area tables keep
the existing path. `table-space-policy.verticalOffsetPolicy` and each cell's
`paragraphBeforeTwips`/`paragraphAfterTwips` disclose the mapping. PDF and the
semantic source are unchanged. The owner accepted the SB1 short/30-row usability trial. This is bounded
evidence, separate from the known final-Area table-note preview limitation.

Static TrueType font bytes and licenses are verified and embedded. Family
signatures come from the actual regular face OS/2 table, including Thai coverage;
no fixed Latin signature is reused for every font. Missing coverage/unsupported
relations fail explicitly; generated metadata is not an arbitrary-font guarantee.

The UAT development candidate maps group-label cells to native vertical merges.
Each logical label occurs once; member rows retain `allowBreak` and are not kept
as a whole group. Word determines page continuation; this DOCX path does not
repeat the group name or append a continuation suffix. PDF group-label fragment
behavior below is unchanged. Inspect `group-label-native-merge` adaptations.

The public DOCX engine rounds fractional point sizes to the nearest half-point
in its private document snapshot, with ties upward. Source sizes outside0.5–819pt
fail. `font-size-quantization` records each source/native size and signed error;
measurement uses the emitted size. Source input and PDF are unchanged. This is
a font-size bound of0.25pt, not a position or pagination error guarantee. The
low-level `preflightDocx` / writer still require native-representable sizes.

Separately named static weights such as Sarabun Light use their verified legacy
font-family name from the actual font, preserving the selected bytes and weight;
`native-weight-family` records that mapping. Ambiguous names, missing regular
slot faces and weights without a separate style-linked family still fail.

Fixed page bands now admit content that fits their bounded source height.
They reserve source height plus required native structural paragraphs, recorded
in `fixed-band-native-reservation`; they do not clip an overflowing band to fit.
Content min/max band sizing remains unsupported. Word fit still needs review.

### Limits, receipts and comparison

The optional `maxBytes` can lower the32MiB output cap. `maxXmlNodes` selects the
expanded XML-element budget: default50000, maximum300000. Raising it does not
raise the source-node50000, image-reference10000 or combined resource16MiB
limits. An explicit selection returns `expanded-xml-budget` with limit/count.
Whole-SRS experiments using300000 are not passes of the default profile or
whole-job RAM guarantees. Rule thickness rounds to the nearest eighth-point
within0.25–12pt, with an explicit source/native difference receipt.

Success includes MIME type, byte length, SHA256, `pageCount:null`,
`fieldRefresh:'required'`, `wordVerified:false`, `buffered:true` and adaptations.
Word must refresh fields/contents; the receipt cannot establish final page count
or fidelity. To compare, preserve source/font hashes and original PDFs, convert
the exact DOCX through native Word, and inspect page/line breaks, table
continuations, text positions, Thai marks, fields and contents across the scope.
Record Word version/export options or their unknowns. LibreOffice QA is separate.

Sarabun/Bai Jamjuree trials and a Prompt signature control are bounded evidence,
not a percentage guarantee. The Prompt control no longer contains Angsana New,
but native Word102 versus FlowDoc101 pages remains open. The private SRS PDF
spacing/calibration probes remain opt-in experiments; ordinary PDF defaults are
not calibrated automatically. Existing PDF baselines stay immutable.

## Font styles and resources in 0.4.0

`schemaVersion` is independent of `nodeModelVersion:20` and the template's own
`version`. Schema 1 keeps the existing Sarabun style contract and fingerprint;
keep confirmed legacy documents in that schema rather than changing a number
to make them library-font documents. Schema 2 uses a style such as:

```json
{
  "font": {
    "kind": "library",
    "releaseId": "10000000-0000-4000-8000-000000000001",
    "weight": 400,
    "style": "normal"
  },
  "fontSize": {"value": 12, "unit": "pt"},
  "lineHeightPt": 20
}
```

The example release ID is illustrative; use an actual eligible Service catalog
release. A style may instead use `font:{kind:'unselected'}` while drafting, but
it cannot produce a PDF. Weight is an integer 1–1000 and style is normal/italic.
Select an exact available face: no nearest-weight selection, synthetic bold or
italic, automatic font substitution, or network font download. A catalog default
does not change an existing document. Missing glyphs also block PDF generation.

Before creating the engine, call root export `loadLibraryFonts(bundledResources,
faces)` and handle its Result. Pass the returned resources to `createPdfEngine`.
Each `LibraryFontInput` supplies releaseId, faceId, assetId, approved weight/style,
absolute static-TTF path, SHA-256, and licenses with id/path/SHA-256. See the
[exported font types](../src/fonts/types.ts) and
[resource loader](../src/fonts/resources.ts); these paths are caller inputs, not
values to put in a template or authoring request. Variable fonts/OTF are unsupported.

Core checks font/license bytes and uses a private immutable generation snapshot
for shaping/subsetting/embedding. Preserve returned `fontUsage` identities and
hashes with the result. Service owns import, six lifecycle states, permissions,
draft readiness and retired-release inheritance; Core does not grant those rights.
See [Service operations](../../flowdoc-service/docs/usage.md) for that workflow.
Schema 2 validation alone does not establish readiness for the actual input.

## Runnable examples

- `fixtures/area-document/`: explicit Section Area, owned format, nested business arrays and row groups.
- `fixtures/srs-basic/`: global variables and ordered Area text/table entries.
- `fixtures/areas/`: an authored table with Area content inside its cells.
- `fixtures/page-numbering/`: Section paper/bands, authored covers, excluded/hidden/restarted page numbering.
- `fixtures/table/`: short, empty and long tables with continuation.
- `fixtures/row-groups/`: repeated logical table groups.

Always validate a template and prepare its matching request before composition. Model20 uses the ordered definition-key/instance-key array described above. The prepared snapshot retains definition IDs and occurrence keys. Area formats use explicit ownerAreaId and key. They cannot declare another Area in their input schema. A reusable format with business arrays is distinct from an Area placement.

Run the Core build/tests and packed Linux consumer described in [README](../README.md).
For a font-aware consumer, exercise every selected face and required character set,
verify embedded font identities against the supplied bytes, and compare legacy
Sarabun output with its confirmed baseline. A successful validator or preview job
ID alone does not prove the final PDF is complete: inspect its content, pagination,
links and every rendered page.

## Final Area bottom alignment experimental candidate

An authored Area placement can set `props.verticalAlign: "bottom"` (or `"top"`
for default flow). Bottom is allowed only for the final top-level root Area of a
body Section, in model20. It is not available in cells or cover Sections;
fixed Format budgets, page breaks and TOCs inside that Area are rejected. Data
still supplies ordinary Area Format entries, not positions or fit hints. Multiple
entries form one ending Area; no entries add no visible block or page.

Composition retains `sections[].endingArea` with its Area ID, complete root suffix
and start index. Both renderer admission paths validate ownership and the suffix.
PDF measures through shared flow: one-page content stays together in the current
remainder or on the next page using actual band capacity, then aligns to the
body bottom. Oversized Areas retain normal flow and their last-page fragment
aligns down; order, fills, borders, images and link geometry are preserved.

DOCX uses one native page-bottom footnote per nonempty ending Area, referenced
after body content by an invisible custom mark. Reference numbers and separator
lines are suppressed. There is no repeated footer, floating box or extra Section.
Ending content remains native editable paragraphs/tables/images/links, outside
source-word boxes; editing takes place in Word's note area. A bounded source
envelope keeps short groups together; unbounded/oversized groups use native note
overflow. The `ending-area` adaptation records storage, envelope, keepTogether
and `wordVerified:false`; this is not a PDF-position import or a Word fit proof.

The SB1 short/30-row PDF trial has one final-page signing block. In the retained
LibreOffice preview, the native note reference is invisible but most table-note
content is not displayed. A normal numbered-note control has the same loss,
whereas a paragraph-only control displays every label. The DOCX XML retains all
cells/text; this observation does not establish native Word correctness. Word
conversion and visual acceptance remain pending. Do not claim arbitrary Area
content parity or release readiness from this experiment.

## Packaged Format sizing v2 development candidate

Model20 Area Format definitions optionally declare `sizing: {mode: "auto"}` or
`{mode: "fixed", height: {value: 300, unit: "pt"}}` (pt/mm). Omitted sizing retains
legacy auto. Fixed requires a Section flow-root Area and cannot contain a TOC.
Each call reserves min(declared maximum, current body remainder), even when
content is short or empty. A positive remainder renders every fitting whole
line/image/protected table unit, closes table fragments and stops this instance;
it never moves or retries the remainder. Only zero remaining space omits the
whole frame. Later calls run independently. No clipping or automatic shrink.

Input stays complete. FORMAT_CONTENT_OMITTED, FORMAT_FRAME_NOT_SHOWN and
FORMAT_IMAGE_NOT_SHOWN retain diagnostic version1 and identify partial rendering.
Visible references/TOC to omitted content fail LAYOUT_FAILED with reason
omitted-destination and collected warnings. No Area sizing or request override.
Matched consumers require formatSizing.version2, diagnosticsVersion1 and the
exact new artifact checksum. Version1 archives describe the earlier whole-frame
fit gate and remain immutable. Package 0.4.4 is untagged, not installed;
Project Control owns cross-repository verification and release acceptance.


## Group-label spans development candidate

Model20 (font schema1 or2) rowGroups optionally declares
`groupLabel:{cellTemplateId:"member-label",emptyCellTemplateId:"empty-label"}`.
The member and empty label cells bind the same group field, occupy the same grid column/colSpan, have no
authored rowSpan, and each contains one text-block with a required nonempty
string field-ref in group scope. Labels cannot contain links, anchors, images
or TOCs. The group needs member/empty row templates; a prefix is optional here.
Normal rowGroups without groupLabel retain their existing contract. Legacy node
models are rejected at admission.

The empty template row must set allowBreak:false. Core derives span from member count (empty uses one fallback row). An empty
group collection emits no group; equal names remain distinct instances.
keepStart is always true for groupLabel and cannot be set false. In PDF auto flow,
each actual continuation fragment repeats the complete name plus ` (ต่อ)`;
members keep their logical identity and flow once. A complete label that cannot
fit fails LAYOUT_FAILED with reason group-label-does-not-fit and group context.

Format sizing.fixed still reserves the lesser of maximum height and current
page remainder. It closes the visible table and stops this Format; remaining
members never continue onto another page. FORMAT_CONTENT_OMITTED retains
formatOmission.version1; pending groupId/groupIndex/itemIndex identify where
content stopped (no itemIndex for group labels/empty rows). Input stays complete;
a successful partial PDF must be reported as incomplete. Totals remain authored
ordinary rows, not a new aggregation or group-footer hook.

Consumers must preserve the declaration and inspect groupLabelSpans.version1
on a matched Service/FlowDocMake contract, with model20/font schema1,2, diagnostics1
and formatSizing.version2. The suffix uses the selected label font; missing
glyphs block generation without fallback. This unpromoted candidate also retains
the decimal PDF image-coordinate serialization fix; do not overwrite an older
archive using the new bytes. Project Control owns cross-repository acceptance.


## Model20 Section definitions and uses

Authority Boundary: Core owns this candidate assembly contract. Project Control
governs cross-repository acceptance in the model20-only transition plan dated2026-11-03.
This does not certify installed Service/plugin or universal Word fidelity.

Model20 uses authored Section/Area content and a unique sectionKey
per saved Section definition. id remains UUID; label/nameBase remain authoring
metadata. Legacy key/formats are not permitted. Optional role is body or cover;
a cover must have an authored source, occur first in the actual call and occur
only once. Definition order does not decide cover position. Prepared and
streamed task validation enforce the same rule before composition. Calls are
ordered sections arrays of {sectionKey,instanceKey,data,header?,footer?}; internal
id is not a caller lookup. instanceKey is unique per request and stable under
caller reorder. Data and bands validate against the selected definition. No
geometry override is accepted. Definitions omitted from the call do not render.
An empty assembly, unknown key, repeated instance or undeclared data is an error.

Each use starts a new native Section/page and retains the definition's band and
numbering rules. Local bookmarks and Section TOCs belong to that use. Static
cross-use links require targetInstanceKey;19 targetSectionId is not accepted as
an ambiguous target for20. Document-scoped TOC may occur only once in the expanded
document. Repeating a definition containing that TOC is therefore rejected.

Area sizing and ending-Area behavior remain per use, with their existing
constraints. Bounds apply to the total expansion, not separately reset per use.
The example77-row B-stroke pilot exceeded the unchanged default DOCX XML cap;
its structural proof used the already-supported explicit100000-node option.
This does not raise the product default or promise arbitrary-size exports.

## Optional output base name (model20)

Optional `defaultFileName` is document-level metadata beside `docKey`, shared by
all selected Sections. It is a base name, without `.pdf`/`.docx`. Blank removes
the default. Validation trims/NFC normalizes names, limits them to200 code points
and240 UTF-8 bytes, and rejects controls/format characters, path/Windows forbidden
characters, device names, trailing dots and PDF/DOCX suffixes. Missing metadata
retains the unnamed-template fingerprint. Core composition ignores the metadata; the matching
Service resolves an optional request `fileName`, then the configured default,
then `document`, and appends the selected format. See the Project Control output
file names plan for the candidate's cross-repository acceptance boundary.


## Before a0.5.2 release package is frozen

- Validate template, request and output format against the actual selected
  package. Optional naming does not change model20 occurrence semantics;
  Service admission is separately verified.
- Retain layout/Word evidence only for its measured fonts, geometry, page/row
  rules and supported DOCX profile. A filename or style name is not visual proof.
- Freeze documented source before packing; record package version, source commit,
  archive hash and runtime/resources, then check the packed consumer. A later
  README change requires new archive identity before release, not an overwritten
  historical package or a manually invented checksum.
- Follow Project Control release rules for the separate Service/plugin gates,
  snapshot/tag/push and installation authorization. These notes do not run them.

## Word page fields in 0.6.4

Current page and total page fields can share one measured Header or Footer line. Word retains editable fields. Verify the layout with the intended fonts after changing a band.
