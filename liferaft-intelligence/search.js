'use strict';
// Caller supplies only explicitly selected local documents after authenticating.
// No HTTP endpoints, network requests or model execution in this module.
function search(query,documents,{role='guest',limit=5}={}){
 if(!['guest','owner'].includes(role)||!Number.isInteger(limit)||limit<1||limit>10||typeof query!=='string'||query.length>256||!Array.isArray(documents)||documents.length>500)throw Error('request');
 const tokens=[...new Set(query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])].slice(0,24);
 if(!tokens.length)return [];
 return documents.filter(d=>d&&(d.visibility==='public'||(role==='owner'&&d.visibility==='private'))&&typeof d.id==='string'&&typeof d.title==='string'&&typeof d.text==='string'&&d.text.length<=50000)
 .map(d=>{const t=(d.title+' '+d.text).normalize('NFKC').toLowerCase(),score=tokens.filter(v=>t.includes(v)).length;return {id:d.id,title:d.title,snippet:d.text.slice(0,300),score}})
 .filter(d=>d.score>0).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,limit);
}
function status(settings,power){
 const active=settings?.enabled===true&&['ollama','llama-cpp','compatible'].includes(settings.provider)&&power==='normal';
 return {schema:'liferaft.platform-ai-status/1',provider:active?settings.provider:'none',available:false,enabled:active,scope:'none',power:['normal','conservation','emergency'].includes(power)?power:'unknown',reason:active?'unavailable':settings?.enabled===true?'power':'disabled'};
}
module.exports={search,status};
