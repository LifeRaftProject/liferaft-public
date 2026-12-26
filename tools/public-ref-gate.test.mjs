import {test} from 'node:test';
import assert from 'node:assert/strict';
import {audit,parseRefs,equalRefs} from './public-ref-gate.mjs';
const id='Life Raft Project <project@example.invalid>',other='Synthetic Other <other@example.invalid>',a='a'.repeat(40),b='b'.repeat(40),main=`${a}\trefs/heads/main`,tag=`${b}\trefs/tags/v1`;
function fixture({remote=[main,main],local=main,people=id,taggers='',shallow='false',bare='true'}={}){let n=0;return (_,args)=>{switch(args[0]){case 'rev-parse':return args[1].includes('shallow')?shallow:bare;case 'ls-remote':return remote[n++];case 'log':return people;case 'for-each-ref':return args[1].includes('tagger')?taggers:local;default:throw Error('Unexpected command')}}}
const check=opts=>audit({dir:'.',identity:id,run:fixture(opts)});
test('valid frozen full mirror passes identity-only preflight',()=>assert.deepEqual(check(),{refs:1,identities:1,unapproved:0,unapprovedTaggers:0,passed:true}));
test('private identity, annotated tag author and mixed branches block',()=>{assert.equal(check({people:id+'\n'+other}).passed,false);assert.equal(check({remote:[main+'\n'+tag,main+'\n'+tag],local:main+'\n'+tag,taggers:other}).unapprovedTaggers,1)});
test('missing remote branch, stale mirror, concurrent push and shallow clone block',()=>{assert.throws(()=>check({remote:[main+'\n'+tag,main]}));assert.throws(()=>check({remote:[main,`${b} refs/heads/main`]}));assert.throws(()=>check({shallow:'true'}));assert.throws(()=>check({bare:'false'}));assert.throws(()=>parseRefs(''));assert.throws(()=>parseRefs(main+'\n'+main));assert.equal(equalRefs(parseRefs(main),parseRefs(main+'\n'+tag)),false)});
