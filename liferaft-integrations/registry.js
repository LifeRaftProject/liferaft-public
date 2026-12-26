'use strict';
// Proposed adapters. These are a planning registry: no software is installed,
// no service port is exposed, and budgets have not been benchmarked.
const names=['kiwix','kolibri','moodle','calibre-web','nextcloud','mediawiki','wordpress','sugarizer','cups','samba','jupyterhub','forgejo','node-red','mqtt','pdf-tools','data-tools','notes','local-comms','media-server'];
const registry=names.map(id=>({id,state:'planned',enabled:false,requirements:'unverified',access:'owner',data_access:'none'}));
function readiness(id,capability,descriptor){
 if(!registry.some(v=>v.id===id)||!descriptor||descriptor.id!==id)return 'unconfigured';
 if(capability.product==='mini'||!descriptor.architecture.includes(capability.architecture))return 'unsupported';
 if(capability.power!=='normal')return 'power';
 if(capability.ram_total===null||capability.storage_free===null)return 'unknown';
 if(capability.ram_total<descriptor.ram_bytes||capability.storage_free<descriptor.storage_bytes)return 'resources';
 return 'review-required'; // resource estimates do not authorize activation
}
module.exports={registry,readiness};
