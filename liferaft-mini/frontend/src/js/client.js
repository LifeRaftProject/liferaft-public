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
  var timedOut = false;
  var timer = setTimeout(function () { timedOut = true; if (controller) { controller.abort(); } }, settings.timeout || 10000);
  if (settings.signal && controller) { settings.signal.addEventListener('abort', function () { controller.abort(); }); }
  var headers = { Accept: 'application/json' };
  if (method !== 'GET') { headers['X-Life-Raft'] = '1'; }
  if (settings.body !== undefined) { headers['Content-Type'] = 'application/json'; }
  Object.keys(settings.headers || {}).forEach(function (name) { headers[name] = settings.headers[name]; });
  return fetch(path, {
    method: method, headers: headers, cache: settings.cache || 'no-store', credentials: 'same-origin', redirect: 'error',
    body: settings.body === undefined ? undefined : JSON.stringify(settings.body), signal: controller ? controller.signal : undefined
  }).then(function (response) {
    return response.text().then(function (text) { clearTimeout(timer); return readAnswer(response.status, text, settings.answer); });
  }, function () {
    clearTimeout(timer);
    throw new Problem(timedOut ? 'timeout' : settings.signal && settings.signal.aborted ? 'stopped' : 'offline');
  }).then(null, function (error) {
    clearTimeout(timer);
    throw error instanceof Problem ? error : new Problem(timedOut ? 'timeout' : settings.signal && settings.signal.aborted ? 'stopped' : 'offline');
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
