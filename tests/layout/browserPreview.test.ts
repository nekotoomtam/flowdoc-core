import {expect,it} from 'vitest';
import {layoutBrowserPreview} from '../../src/browser/preview.js';
import {document,fakeRuntime} from '../helpers/document.js';
import {documentFlow} from '../../src/layout/documentFlow.js';
import {fillPageFields} from '../../src/layout/fillPageFields.js';
import {fillContentsNumbers} from '../../src/layout/fillContentsNumbers.js';
import {indexDestinations,resolveLinkGeometry} from '../../src/layout/linkGeometry.js';

it('reports completed bodies in order and returns the same final pages as the export layout',async()=>{
  const doc=document(Array.from({length:130},(_,i)=>'บรรทัด '+i).join('\n'));
  const sealed:string[][]=[];
  const actual=await layoutBrowserPreview(doc,fakeRuntime,partial=>{
    expect(partial.pages.length).toBe(sealed.length+1);
    sealed.push(partial.pages.at(-1)!.commands.map(run=>run.text));
  });
  const expected=await documentFlow(doc,fakeRuntime);
  const anchors=indexDestinations(doc,expected);
  await fillContentsNumbers(expected,anchors,fakeRuntime,true);
  await fillPageFields(expected,fakeRuntime);
  resolveLinkGeometry(doc,expected,anchors);
  expect(actual).toEqual(expected);
  expect(sealed.length).toBeGreaterThan(1);
  expect(sealed).toEqual(expected.pages.slice(0,-1).map(page=>page.commands.map(run=>run.text)));
});
it('stops layout when its owning editor cancels the pass',async()=>{
  const controller=new AbortController();
  const doc=document(Array.from({length:130},(_,i)=>String(i)).join('\n'));
  await expect(layoutBrowserPreview(doc,fakeRuntime,()=>controller.abort(),controller.signal)).rejects.toThrow();
});
