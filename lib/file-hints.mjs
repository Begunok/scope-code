const separators=/[\s<>()\[\]{}\x60"]/u;
const leadBoundary=char=>!char||!/[\p{L}\p{M}\p{N}_@\x60]/u.test(char);
const suffixAt=value=>value.match(/^#L\d{0,7}(?:-L?\d{0,7})?(?=$|[\s<>()\[\]{}\x60.,;])/i)?.[0]??'';
const splitSuffix=value=>value.match(/^(.*?)((?:#L\d{0,7}(?:-L?\d{0,7})?)?)$/i)?.slice(1)??[value,''];
const terminalPunctuation=/[.,;]+$/u;

// Identify only the mention that crosses the cursor, never another @ reference on the same line.
export function activeFileMention(text,cursor){
 if(typeof text!=='string'||!Number.isInteger(cursor)||cursor<1||cursor>text.length||text.trimStart().startsWith('/'))return null;
 const begin=Math.max(text.lastIndexOf('\n',cursor-1)+1,cursor-640);
 const lineBreak=text.indexOf('\n',cursor);
 const lineEnd=Math.min(lineBreak<0?text.length:lineBreak,cursor+640);
 for(let start=text.lastIndexOf('@',cursor-1);start>=begin;start=text.lastIndexOf('@',start-1)){
  if(!leadBoundary(start?text[start-1]:'')){if(!start)break;continue;}
  const quoted=text[start+1]==='"',pathStart=start+1+Number(quoted);
  let pathEnd=pathStart,end=pathStart,suffix='',query;
  if(quoted){
   const close=text.indexOf('"',pathStart);
   const closing=close>=0&&close<lineEnd;
   if(pathStart>cursor)return {start,end:pathStart,query:'',suffix:''};
   pathEnd=closing?close:cursor;
   suffix=closing?suffixAt(text.slice(close+1,lineEnd)):'';
   end=closing?close+1+suffix.length:pathEnd;
   if(cursor<=end)query=text.slice(pathStart,Math.min(cursor,pathEnd));
  }else{
   while(pathEnd<lineEnd&&!separators.test(text[pathEnd]))pathEnd++;
   const actual=text.slice(pathStart,pathEnd).replace(terminalPunctuation,'');
   const [file,range]=splitSuffix(actual);
   end=pathStart+actual.length;suffix=range;
   if(cursor<=end)query=text.slice(pathStart,Math.min(cursor,pathStart+file.length));
  }
  if(query!==undefined){
   if(query.length>160||/[\p{C}]/u.test(query))return null;
   // A nested @ inside a quoted filename belongs to the quoted token, not another mention.
   const before=text.slice(begin,start);
   if(/(?<![\p{L}\p{M}\p{N}_@\x60])@"[^"]*$/u.test(before)){if(!start)break;continue;}
   query=query.replace(/^\.\//,'').replaceAll('\\','/');
   return {start,end,query,suffix};
  }
  if(!start)break;
 }
 return null;
}

export function insertFileAnchor(text,target,anchor){
 const {start,end,suffix=''}=target;
 const actual=anchor+suffix;
 const left=text.slice(0,start),right=text.slice(end);
 // Only add separators that are required for an unambiguous in-prompt reference.
 const before=left&&!leadBoundary(left.at(-1))?' ':'';
 const after=right?(separators.test(right[0])||terminalPunctuation.test(right[0])?'':' '):' ';
 const addon=before+actual+after;
 return {text:left+addon+right,cursor:left.length+addon.length};
}
