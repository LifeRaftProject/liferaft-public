'use strict';
// Proposed adapters. These are a planning registry: no software is installed,
// no service port is exposed, and budgets have not been benchmarked.
const names=['kiwix','kolibri','moodle','calibre-web','nextcloud','mediawiki','wordpress','sugarizer','cups','samba','jupyterhub','forgejo','node-red','mqtt','pdf-tools','data-tools','notes','local-comms','media-server'];
const registry=names.map(id=>({id,state:'planned',enabled:false,requirements:'unverified',access:'owner',data_access:'none'}));
function readiness(id,capability,descriptor){
 if(!registry.some(v=>v.id===id)||!descriptor||descriptor.id!==id)return 'unconfigured';
 if(capability===null||typeof capability!=='object'||Array.isArray(capability))return 'unknown';
 if(capability.product==='mini')return 'unsupported';
 const {architecture}=descriptor;
 if(!Array.isArray(architecture)||!architecture.length)return 'unconfigured';
 for(const name of architecture)if(typeof name!=='string'||!name.trim())return 'unconfigured';
 if(!architecture.includes(capability.architecture))return 'unsupported';
 if(capability.power!=='normal')return 'power';
 const {ram_total,storage_free}=capability;
 if(!Number.isFinite(ram_total)||ram_total<0||!Number.isFinite(storage_free)||storage_free<0)return 'unknown';
 const {ram_bytes,storage_bytes}=descriptor;
 if(!Number.isFinite(ram_bytes)||ram_bytes<0||!Number.isFinite(storage_bytes)||storage_bytes<0)return 'unconfigured';
 if(ram_total<ram_bytes||storage_free<storage_bytes)return 'resources';
 return 'review-required'; // resource estimates do not authorize activation
}
module.exports={registry,readiness};
