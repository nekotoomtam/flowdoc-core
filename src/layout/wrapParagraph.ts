const thaiRun=/^(?:(?=\p{Script_Extensions=Thai})[\p{Letter}\p{Mark}])+/u;

/** Walk the measured line endings without changing the source text. */
export async function wrapParagraph(
 paragraph:string,
 opportunities:readonly number[],
 fits:(start:number,end:number)=>boolean|Promise<boolean>,
 emit:(start:number,end:number)=>void|Promise<void>,
 allowThaiContinuation=true,
):Promise<boolean>{
 const breaks=[...new Set([...opportunities,paragraph.length])].sort((a,b)=>a-b);
 let graphemes:Intl.Segmenter|undefined;
 let start=0,firstBreak=0,continueUntil=0;
 async function fitGraphemes(limit:number){
  graphemes??=new Intl.Segmenter('th',{granularity:'grapheme'});
  let end=start;
  for(const part of graphemes.segment(paragraph.slice(start,limit))){
   const candidate=start+part.index+part.segment.length;
   if(!await fits(start,candidate))break;
   end=candidate;
  }
  return end;
 }
 while(start<paragraph.length){
  let end=start;
  while(breaks[firstBreak]!<=start)firstBreak++;
  let candidate=firstBreak;
  if(start<continueUntil){
   end=await fitGraphemes(continueUntil);
   if(end<continueUntil){
    if(end===start)return false;
    await emit(start,end);
    start=end;
    continue;
   }
   while(breaks[candidate]!<=end)candidate++;
  }
  for(;candidate<breaks.length;candidate++){
   const boundary=breaks[candidate]!;
   if(!await fits(start,boundary))break;
   end=boundary;
  }
  if(end===start){
   const limit=breaks[candidate]!;
   // Keep an emergency-split run flowing until it reaches a real separator.
   // Only activate for Thai letter sequences that already need a split.
   if(allowThaiContinuation){
    const run=thaiRun.exec(paragraph.slice(start));
    if(run&&start+run[0].length>=limit)continueUntil=start+run[0].length;
   }
   end=await fitGraphemes(Math.max(limit,continueUntil));
  }
  if(end===start)return false;
  await emit(start,end);
  start=end;
 }
 return true;
}
