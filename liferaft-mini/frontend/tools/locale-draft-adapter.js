'use strict';
/* Local, caller-injected draft generation. No provider registration, I/O client,
   runtime installation or authority to send data anywhere. */
const { readCatalogs, makeDraft, validateDraft, parse, MAX_BYTES } = require('./locale-pack');

const MAX_RESPONSE_BYTES = 32768;
const REPORT_SCHEMA = 'liferaft.mini-ui-translation-draft-report/1';
const SURFACES = ['admin','common','guest','owner','setup'];
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const compare = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const jsonBytes = value => Buffer.from(JSON.stringify(value,null,2) + '\n','utf8');

function checkOne(entry, translation, locale) {
  // The original pack has already been checked against the actual five catalogs.
  // Reuse the exact same validator for this one response, not another token parser.
  const catalogs = Object.fromEntries(SURFACES.map(surface => [surface,{}]));
  const split = entry.id.indexOf(':');
  const surface = entry.id.slice(0,split), key = entry.id.slice(split+1);
  Object.defineProperty(catalogs[surface],key,{value:entry.source, enumerable:true});
  const one = makeDraft(catalogs,locale);
  one.entries[0].translation = translation;
  validateDraft(catalogs,one);
}

function decodeResponse(raw, request) {
  if (!Buffer.isBuffer(raw) || raw.length > MAX_RESPONSE_BYTES) throw Error('Invalid response');
  const value = parse(raw);
  const keys = value?.status === 'translated' ? ['id','targetLocale','status','translation'] : ['id','targetLocale','status'];
  if (!exact(value,keys) || value.id !== request.id || value.targetLocale !== request.targetLocale ||
      !['translated','missing','error'].includes(value.status) ||
      (value.status === 'translated' && typeof value.translation !== 'string')) throw Error('Invalid response');
  return value;
}

/* Abort lets the local caller stop awaiting a cooperative asynchronous provider.
   It cannot interrupt a synchronous function or sandbox code injected by a caller. */
async function call(provider, request, signal) {
  if (signal?.aborted) return {cancelled:true};
  let abort;
  const stopped = new Promise(resolve => { abort = () => resolve({cancelled:true}); });
  if (signal) signal.addEventListener('abort',abort,{once:true});
  try {
    const result = Promise.resolve().then(() => {
      if (signal?.aborted) return {cancelled:true};
      return Promise.resolve(provider(request,signal)).then(value => ({value}));
    }).catch(() => ({error:true}));
    const outcome = await (signal ? Promise.race([result,stopped]) : result);
    return signal?.aborted ? {cancelled:true} : outcome;
  } finally {
    if (signal) signal.removeEventListener('abort',abort);
  }
}

/* Read only fixed catalogs. Accept a bounded generated draft JSON, never a
   filename, arbitrary message or owner record. A provider gets one immutable
   static segment at a time; it is local caller code, not installed by this API. */
async function runDraftAdapter(draftBytes, provider, signal) {
  if (typeof provider !== 'function' || (signal !== undefined && !(signal instanceof AbortSignal))) throw Error('Invalid local adapter');
  const catalogs = readCatalogs();
  const draft = parse(draftBytes);
  validateDraft(catalogs,draft);
  draft.entries.sort(compare);
  let outputSize = jsonBytes(draft).length;
  if (outputSize > MAX_BYTES) throw Error('Draft output size limit exceeded');
  const outcomes = [];
  for (const entry of draft.entries) {
    const row = status => outcomes.push({id:entry.id,status});
    if (entry.translation !== null) { row('existing'); continue; }
    if (signal?.aborted) { row('cancelled'); continue; }
    const request = Object.freeze({id:entry.id,source:entry.source,sourceSha256:entry.sourceSha256,
      sourceLocale:'en',targetLocale:draft.targetLocale});
    const received = await call(provider,request,signal);
    if (received.cancelled) { row('cancelled'); continue; }
    if (received.error) { row('error'); continue; }
    try {
      const response = decodeResponse(received.value,request);
      if (response.status !== 'translated') { row(response.status); continue; }
      checkOne(entry,response.translation,draft.targetLocale);
      const delta = Buffer.byteLength(JSON.stringify(response.translation),'utf8') - 4; // replaces JSON null
      if (outputSize + delta > MAX_BYTES) { row('invalid'); continue; }
      entry.translation = response.translation;
      outputSize += delta;
      row('translated');
    } catch { row('invalid'); }
  }
  // Nothing returned by a provider bypasses the complete source/draft validator.
  validateDraft(catalogs,draft);
  const output = jsonBytes(draft);
  if (output.length !== outputSize || output.length > MAX_BYTES) throw Error('Draft output size limit exceeded');
  const counts = Object.fromEntries(['existing','translated','missing','error','invalid','cancelled'].map(status =>
    [status,outcomes.filter(item => item.status === status).length]));
  const report = {schema:REPORT_SCHEMA,status:'draft',targetLocale:draft.targetLocale,
    sourceSetSha256:draft.sourceSetSha256,total:draft.entries.length,counts,outcomes};
  if (jsonBytes(report).length > MAX_BYTES) throw Error('Draft report size limit exceeded');
  return {draftBytes:output,report};
}

/* Test fixture only: an obvious marker, not a linguistic translation. */
function fakeDraftProvider(request) {
  return Buffer.from(JSON.stringify({id:request.id,targetLocale:request.targetLocale,status:'translated',
    translation:'[FICTIONAL DRAFT ' + request.targetLocale + '] ' + request.source}),'utf8');
}

module.exports = {runDraftAdapter,fakeDraftProvider,MAX_RESPONSE_BYTES};
