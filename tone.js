(function(root){
 const MODES=[
  {id:'clean',n:'Clean',d:'Removes ums and repeats, fixes punctuation. Keeps your words.',p:'Clean up this dictated text. Remove filler words and repetitions, fix punctuation and obvious mis-hearings, and preserve the speaker tone and meaning.'},
  {id:'email',n:'Email',d:'Polished, friendly and professional, with paragraphs.',p:'Rewrite this dictated text as a polished, professional email. Use clear short paragraphs and a friendly tone. Preserve every fact and request. Do not add a subject, greeting, name, or signature unless the speaker provided one.'},
  {id:'chat',n:'Chat',d:'Short and casual for Slack, Discord or texts.',p:'Rewrite this dictated text as a short, casual chat message. Use natural lowercase when appropriate, no greeting or sign-off, and keep it concise.'},
  {id:'prompt',n:'AI prompt',d:'Clear, structured instructions for AI tools.',p:'Rewrite this dictated text as a clear, structured AI prompt. Preserve every requirement, file name, code term, and technical detail. Use numbered steps or short sections only where it improves clarity.'},
  {id:'custom',n:'Custom',d:'Your own instructions, below.',p:''},
  {id:'raw',n:'Raw',d:'Exactly what the engine heard. No AI.',p:''}
 ];

 function normalizeMode(mode){
  return MODES.some(m=>m.id===mode)?mode:'clean';
 }

 function basicFormat(s){
  s=String(s||'').replace(/\b(um+|uh+|erm|uhm|you know|i mean|sort of|kind of)\b[,.]?\s*/gi,'')
   .replace(/\s+([,.!?])/g,'$1').replace(/\s{2,}/g,' ').trim();
  if(!s)return s;
  s=s[0].toUpperCase()+s.slice(1);
  return /[.!?]$/.test(s)?s:s+'.';
 }

 function fallbackFormat(s,mode,custom){
  const normalized=normalizeMode(mode);
  if(normalized==='raw')return String(s||'');
  if(normalized==='clean')return basicFormat(s);
  if(normalized==='email'){
   const text=basicFormat(s);
   const paragraphs=text.replace(/([.!?])\s+/g,'$1\n').split('\n').map(p=>p.trim()).filter(Boolean);
    return `Hi,\n\n${paragraphs.join('\n\n')}`;
  }
  if(normalized==='chat'){
    return basicFormat(s).replace(/[.!]$/,'').replace(/^./,c=>c.toLowerCase());
  }
  if(normalized==='prompt'){
   const text=basicFormat(s);
   const sentences=text.replace(/([.!?])\s+/g,'$1\n').split('\n').map(p=>p.trim()).filter(Boolean);
   return sentences.map((sentence,i)=>`${i+1}. ${sentence}`).join('\n');
  }
  if(normalized==='custom')return basicFormat(s);
  return basicFormat(s);
 }

 function buildCleanupPrompt(s,mode,custom,terms,rules){
  const normalized=normalizeMode(mode);
  const selected=MODES.find(m=>m.id===normalized)||MODES[0];
  const instruction=normalized==='custom'?String(custom||'').trim():selected.p;
  const extra=normalized==='custom'&&!instruction?'Keep the dictated text clear and natural.':instruction;
  return `Tone mode: ${selected.n}\nWriting instruction: ${extra}\nSpell these terms exactly: ${terms||'(none)' }.\nKeep any URLs or snippet text exactly as written.${rules?' '+rules:''}\nReturn ONLY the final text for the selected tone. Do not mention the tone or add labels.\nDictated text:\n"""${s}"""`;
 }

 const api={MODES,normalizeMode,basicFormat,fallbackFormat,buildCleanupPrompt};
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.VozTone=api;
})(typeof window!=='undefined'?window:null);
