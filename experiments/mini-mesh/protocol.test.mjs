import assert from 'node:assert/strict'
import {session} from './site/flash/companion/protocol.js'
const trials=[
 ['meshtastic',[148,195,0,3,24,150,1],[148,195,0,5,8,1,56,150,1]],
 ['meshcore',[60,2,0,22,3],[62,8,0,13,3,0,0,0,0,0,0]],
 ['rnode',[192,8,115,192],[192,8,70,192]]
]
for(const [name,query,response] of trials){
 const init=()=>session(name,150)
 assert.deepEqual([...init().query],query)
 assert(!init().feed(query))
 for(const [other,,frame] of trials)if(name!==other)assert(!init().feed(frame))
 for(let i=1;i<response.length;i++){
   const request=init()
   assert(!request.feed(response.slice(0,i)))
   assert(request.feed(response.slice(i)))
 }
 assert(init().feed([0,4,12,9,...response]))
 console.log(name,'PASS fragmented replies, noise, echo and wrong modes')
}
assert(!session('meshtastic',151).feed(trials[0][2]))
assert(!session('meshcore').feed([62,2,0,13,3]))
assert(!session('rnode').feed([192,8,70,1,192]))
assert.throws(()=>session('auto'))
