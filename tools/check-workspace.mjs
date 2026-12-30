import {execFileSync} from 'node:child_process'
import {mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const cwd=fileURLToPath(new URL('../',import.meta.url))
const temp=mkdtempSync(join(tmpdir(),'life-raft-check-'))
const run=(...args)=>execFileSync(process.execPath,args,{cwd,stdio:'inherit'})
try {
  for(const name of ['schemas','setup-config','lrpack','selection']) run('liferaft-shared/tests/test-'+name+'.js')
  run('--test','liferaft-depot/catalog.test.js','liferaft-depot/transfer.test.js','liferaft-depot/subscription-plan.test.js','liferaft-depot/subscription-stream.test.js','liferaft-depot/subscription-identity.test.js','liferaft-depot/preview-books.test.js','liferaft-installer/remote-release.test.js','liferaft-intelligence/search.test.js','liferaft-integrations/registry.test.js')
  run('liferaft-mini/frontend/tests/test-client-recovery.js')
  run('--test','--test-reporter=tap','liferaft-mini/frontend/tests/locale-pack.test.js')
  run('--test','--test-reporter=tap','liferaft-mini/frontend/tests/locale-draft-adapter.test.js')
  // Discover the portable Admin regression suites on both local and hosted checks.
  const adminDir='liferaft-mini/frontend/tests'
  const adminTests=readdirSync(join(cwd,adminDir),{withFileTypes:true}).filter(entry=>/^admin-.*\.test\.js$/.test(entry.name)).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  if(!adminTests.some(entry=>entry.name==='admin-board.test.js')) throw new Error('Required Admin board regression suite is missing')
  for(const entry of adminTests) {
    if(!entry.isFile()) throw new Error('Admin regression suite is not a regular file: '+entry.name)
    run('--test','--test-reporter=tap','--test-concurrency=1',join(adminDir,entry.name))
  }
  const out=join(temp,'web')
  run('liferaft-mini/frontend/tools/build.js','--out',out)
  for(const name of ['test-texts','verify-build','test-contract']) run('liferaft-mini/frontend/tests/'+name+'.js',...(name==='test-texts'?[]:[out]))
} finally { rmSync(temp,{recursive:true,force:true}) }
