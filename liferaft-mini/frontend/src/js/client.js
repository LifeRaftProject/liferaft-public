/* Talks to the Mini that served this page, and to nothing else.
   An answer counts only if it fits its schema. There is no substitute data:
   if the Mini doesn't answer, the caller gets a problem to show. */

var checker = LRSchema.create(SCHEMAS);

/* kind: offline, timeout, invalid, refused, stopped */
function Problem(kind, status, body) {
  this.kind = kind;
  this.status = status || 0;
  this.code = body && body.error ? body.error : null;
  this.field = body && body.field ? body.field : null;
  this.retryAfter = body && typeof body.retry_after === 'number' ? body.retry_after : null;
}

/* options: answer (schema file), body, headers, timeout, signal, cache */
function call(method, path, options) {
  var settings = options || {};
  var controller = window.AbortController ? new AbortController() : null;
  var signal = settings.signal;
  var headers = { Accept: 'application/json' };
  if (method !== 'GET') { headers['X-Life-Raft'] = '1'; }
  if (settings.body !== undefined) { headers['Content-Type'] = 'application/json'; }
  Object.keys(settings.headers || {}).forEach(function (name) { headers[name] = settings.headers[name]; });
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = null;
    function finish(problem, data) {
      if (settled) { return; }
      settled = true;
      clearTimeout(timer);
      if (signal) { signal.removeEventListener('abort', stopped); }
      if (problem) { reject(problem); } else { resolve(data); }
    }
    function stop(kind) {
      if (settled) { return; }
      finish(new Problem(kind));
      if (controller) { controller.abort(); }
    }
    function stopped() { stop('stopped'); }
    // Some older browsers can fetch but cannot abort. Settle the public call
    // regardless so recovery can proceed; ignore the late underlying result.
    if (signal && signal.aborted) { stopped(); return; }
    if (signal) { signal.addEventListener('abort', stopped); }
    timer = setTimeout(function () { stop('timeout'); }, settings.timeout || 10000);
    Promise.resolve().then(function () {
      if (settled) { return null; }
      return fetch(path, {
        method: method, headers: headers, cache: settings.cache || 'no-store', credentials: 'same-origin', redirect: 'error',
        body: settings.body === undefined ? undefined : JSON.stringify(settings.body), signal: controller ? controller.signal : undefined
      });
    }).then(function (response) {
      if (settled) { return; }
      return response.text().then(function (text) {
        if (!settled) { finish(null, readAnswer(response.status, text, settings.answer)); }
      });
    }).then(null, function (error) {
      finish(error instanceof Problem ? error : new Problem('offline'));
    });
  });
}

function readAnswer(status, text, schema) {
  var data;
  try { data = JSON.parse(text); } catch (e) { throw new Problem('invalid', status); }
  if (status < 200 || status > 299) {
    if (checker.isValid('error.json', data)) { throw new Problem('refused', status, data); }
    throw new Problem('invalid', status);
  }
  if (!checker.isValid(schema, data)) { throw new Problem('invalid', status); }
  return data;
}

/* What to tell a person about a problem. */
function explain(problem) {
  if (!(problem instanceof Problem)) { return t('problem.internal'); }
  if (problem.kind !== 'refused') { return t('problem.' + (problem.kind === 'stopped' ? 'offline' : problem.kind)); }
  var known = TEXT.en['error.' + problem.code] !== undefined;
  var text = known ? t('error.' + problem.code) : t('problem.internal');
  if (problem.retryAfter) { text += ' ' + t('problem.wait', { time: problem.retryAfter < 60 ? t2('seconds', problem.retryAfter) : t2('minutes', Math.ceil(problem.retryAfter / 60)) }); }
  return text;
}
