/* Demonstration only: answers the page's requests inside the browser. */
(function () {
  'use strict';
  var data = LRDemoData;
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem('lrdemo_state')); } catch (e) { saved = null; }
  function save(state) { try { localStorage.setItem('lrdemo_state', JSON.stringify(state)); } catch (e) { return; } }
  function make(state) { return LRDemoBackend.create({ schemas: LRSchema.create(data.schemas), packages: data.packages, content: data.content, version: data.version, address: data.address, state: state, save: save }); }
  var backend = make(saved);
  if (!saved) {
    var first = backend.state();
    first.provisioned = true; first.passphrase = 'demonstration only'; first.recovery = 'DEM0-DEM0-DEM0-DEM0-DEM0-DEM0';
    first.region = { country: 'US', emergency_number: '911' }; first.notices = data.notices;
    first.board = { mode: 'on', approve: false, hours: 48, letters: 280 }; first.messages = data.messages; first.messageSeq = 4; first.home = data.home; first.approved[data.packages[0].manifest.id] = data.packages[0].sha256;
    save(first); backend = make(first);
  }
  var cookie = '';
  function ask(method, path, headers, body) {
    var all = { host: 'liferaft', cookie: cookie };
    Object.keys(headers || {}).forEach(function (name) { all[name.toLowerCase()] = headers[name]; });
    var answer = backend.handle({ network: document.body && document.body.getAttribute('data-demo') === 'guest' ? 'guest' : 'owner', method: method, path: path, headers: all, body: body || '' });
    if (answer.headers['set-cookie']) { cookie = answer.headers['set-cookie'].split(';')[0]; }
    setTimeout(function () { backend.settle(); }, 50);
    return answer;
  }
  window.fetch = function (path, options) {
    var settings = options || {};
    var language = /^guides-([a-z]{2})\./.exec(path);
    var answer = language ? { status: 200, headers: {}, body: JSON.stringify(data.guides[language[1]]) } : ask(settings.method || 'GET', path.charAt(0) === '/' ? path : '/' + path, settings.headers, settings.body);
    return new Promise(function (resolve) { setTimeout(function () { resolve(new Response(answer.body, { status: answer.status, headers: answer.headers })); }, 120); });
  };
  window.XMLHttpRequest = function () {
    var self = this;
    var headers = {};
    this.upload = {};
    this.open = function (method, path) { self.method = method; self.path = path; };
    this.setRequestHeader = function (name, value) { headers[name] = value; };
    this.abort = function () { self.stopped = true; if (self.onabort) { self.onabort(); } };
    this.send = function (file) {
      file.arrayBuffer().then(function (buffer) {
        if (self.stopped) { return; }
        var answer = ask(self.method, self.path, headers, new Uint8Array(buffer));
        self.upload.onprogress({ lengthComputable: true, loaded: buffer.byteLength, total: buffer.byteLength });
        self.status = answer.status; self.responseText = answer.body; self.onload();
      });
    };
  };
  document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('demo-reset').addEventListener('click', function (event) { event.preventDefault(); localStorage.removeItem('lrdemo_state'); localStorage.removeItem('lrm_catalog'); location.hash = ''; location.reload(); });
    if (document.body.getAttribute('data-demo') !== 'guest') { var note = document.querySelector('.demo-ribbon p'); note.appendChild(document.createTextNode(' Passphrase / Frase: "demonstration only".')); }
  });
})();
