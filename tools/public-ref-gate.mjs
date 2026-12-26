// Read-only Git publication preflight. It deliberately never changes visibility.
// A successful result is necessary, not sufficient: content and host metadata
// still need their own privacy audit during the same freeze window.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const git=(dir,args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore'],env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'},maxBuffer:32*1024*1024,timeout:30000}).trim();
const oid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export function parseRefs(text){
 const map=new Map();for(const line of text.split(/\r?\n/).filter(Boolean)){const [id,ref,...rest]=line.split(/\s+/);if(rest.length||!oid.test(id)||!/^refs\/(heads|tags)\//.test(ref)||ref.endsWith('^{}')||map.has(ref))throw Error('Invalid ref inventory');map.set(ref,id)}
 if(!map.has('refs/heads/main'))throw Error('Missing main ref');return map;
}
export function equalRefs(a,b){return a.size===b.size&&[...a].every(([ref,id])=>b.get(ref)===id)}
export function audit({dir,identity,remote='origin',run=git}){
 if(typeof identity!=='string'||!/^.+ <[^<>\s]+>$/.test(identity))throw Error('Approved project identity is required');
 if(run(dir,['rev-parse','--is-shallow-repository'])!=='false')throw Error('Full history required');
 if(run(dir,['rev-parse','--is-bare-repository'])!=='true')throw Error('Use an isolated bare mirror');
 const refs=()=>parseRefs(run(dir,['ls-remote','--refs','--heads','--tags',remote]));
 const before=refs(),local=parseRefs(run(dir,['for-each-ref','--format=%(objectname) %(refname)','refs/heads','refs/tags']));
 if(!equalRefs(before,local))throw Error('Mirror differs from remote refs');
 const people=run(dir,['log','--all','--format=%an <%ae>%n%cn <%ce>']).split(/\r?\n/).filter(Boolean);
 const identities=new Set(people),unapproved=[...identities].filter(p=>p!==identity).length;
 // Annotated tags can themselves identify an author. A lightweight tag has no tagger.
 const taggers=run(dir,['for-each-ref','--format=%(taggername) %(taggeremail)','refs/tags']).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const unapprovedTaggers=new Set(taggers.filter(x=>x!==identity)).size;
 const after=refs();if(!equalRefs(before,after))throw Error('Remote changed during check');
 return {refs:before.size,identities:identities.size,unapproved,unapprovedTaggers,passed:unapproved===0&&unapprovedTaggers===0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const result=audit({dir:process.argv[2],identity:process.argv[3]});console.log(JSON.stringify(result));process.exitCode=result.passed?0:1}catch{console.error('Publication blocked: remote inventory or local mirror could not be verified. No changes made.');process.exitCode=2}
}
