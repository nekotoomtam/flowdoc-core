import {expect, it} from 'vitest';
import {document, fakeRuntime} from '../helpers/document.js';
import {mergedDoc, mergedTemplate} from '../helpers/merged.js';
import {documentFlow} from '../../src/layout/documentFlow.js';
import {validateTemplate} from '../../src/template/validateTemplate.js';

function atPageEdge(keepTogether?: boolean) {
  const d = mergedDoc(2);
  const nodes = d.nodes;
  nodes.r1.props.allowBreak = nodes.r2.props.allowBreak = false;
  nodes.at.children = [
    {id:'label',type:'text',text:'Signature'},
    {id:'br',type:'line-break'},
    {id:'name',type:'text',text:'A. Example'},
  ];
  if (keepTogether !== undefined) nodes.at.props.keepTogether = keepTogether;
  nodes.pre = {...document('Before table').nodes.t, id:'pre', props:{textStyleId:'pre'}};
  d.styles.pre = {...d.styles.body,lineHeightPt:674};
  d.rootIds.unshift('pre');
  return d;
}

it.each([
  [undefined, [['Signature'], ['A. Example']]],
  [false, [['Signature'], ['A. Example']]],
  [true, [[], ['Signature','A. Example']]],
] as const)('places each line once with paragraph keepTogether=%s', async (option, expected) => {
  const result = await documentFlow(atPageEdge(option),fakeRuntime);
  expect(result.pages.map(page => page.commands.filter(c => c.nodeId==='at').map(c => c.text))).toEqual(expected);
});

it('accepts a boolean option on a cell paragraph', () => {
  const t = mergedTemplate();
  const paragraph = t.areaFormats.merged.fragment.nodes.at;
  paragraph.props.keepTogether = true;
  expect(validateTemplate(t).ok).toBe(true);
  paragraph.props.keepTogether = 'yes';
  expect(validateTemplate(t).ok).toBe(false);
});

it('leaves the pair in place when both lines fit', async () => {
  const d = atPageEdge(true);
  d.styles.pre.lineHeightPt = 625;
  const result = await documentFlow(d,fakeRuntime);
  expect(result.pages).toHaveLength(1);
  expect(result.pages[0]!.commands.filter(c => c.nodeId==='at').map(c => c.text)).toEqual(['Signature','A. Example']);
});

it('continues an oversized paragraph without losing or repeating lines when its rows can split', async () => {
  const d = mergedDoc(120);
  d.nodes.at.props.keepTogether = true;
  const result = await documentFlow(d,fakeRuntime);
  const lines = result.pages.flatMap(page => page.commands.filter(c => c.nodeId==='at').map(c => c.text));
  expect(result.pages.length).toBeGreaterThan(1);
  expect(lines).toEqual(Array.from({length:120}, (_,i) => 'A'+i));
});
