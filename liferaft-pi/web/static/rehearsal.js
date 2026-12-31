'use strict';

(function () {
  const hour = 60 * 60 * 1000;

  function summarize(files, observations, now) {
    const states = observations.map(({ result, at }) => {
      if (result === 'none') return 'none';
      if (!Number.isSafeInteger(at) || !Number.isSafeInteger(now) ||
          at < 0 || now < at || now - at >= hour) return 'stale';
      return ['pass', 'fail'].includes(result) ? result : 'unknown';
    });
    const count = state => states.filter(s => s === state).length;
    const complete = states.length === 3 && count('pass') === 3;
    const fileMessage = files === 'warning' ? 'Review missing or damaged files above.'
      : files !== 'checked' ? 'A complete file check is still needed.'
      : 'The last file check reported no damage.';
    const summary = complete && files === 'checked'
      ? 'You confirmed all three steps for this device and guide.'
      : 'Rehearsal incomplete. ' + [
          ['pass', 'confirmed'], ['fail', 'failed'], ['unknown', 'uncertain'],
          ['none', 'not run'], ['stale', 'expired']
        ].filter(([s]) => count(s)).map(([s, text]) => count(s) + ' ' + text).join(', ') + '.';
    return { states, message: summary + ' ' + fileMessage };
  }

  function mount(root, clock = Date.now) {
    const inputs = Array.from(root.querySelectorAll('select'));
    const ages = root.querySelectorAll('[data-age]');
    const observations = inputs.map(() => ({ result: 'none' }));
    function render() {
      const report = summarize(root.dataset.files, observations, clock());
      report.states.forEach((state, i) => {
        // An expired observation cannot become current again after a clock change.
        if (state === 'stale') {
          observations[i] = { result: 'stale' };
          inputs[i].value = 'none';
        }
        ages[i].textContent = state === 'stale' ? 'Expired — check again'
          : state === 'none' ? '' : 'Recorded at ' + new Date(observations[i].at).toLocaleTimeString();
      });
      const status = root.querySelector('[role="status"]');
      if (status.textContent !== report.message) status.textContent = report.message;
    }
    function clear() {
      inputs.forEach((input, i) => {
        input.value = 'none';
        observations[i] = { result: 'none' };
      });
      render();
    }
    inputs.forEach((input, i) => input.addEventListener('change', () => {
      // Each later observation depends on all earlier checks.
      for (let j = i + 1; j < inputs.length; j++) {
        observations[j] = { result: 'none' };
        inputs[j].value = 'none';
      }
      observations[i] = { result: input.value, at: clock() };
      render();
    }));
    root.querySelector('button').addEventListener('click', clear);
    clear();
    root.hidden = false;
    return render;
  }

  if (typeof module !== 'undefined') module.exports = { summarize, mount };
  if (typeof document === 'undefined') return;
  const root = document.getElementById('rehearsal');
  if (!root) return;
  const render = mount(root);
  window.setInterval(render, 15000);
  window.addEventListener('pageshow', render);
  document.addEventListener('visibilitychange', render);
})();
