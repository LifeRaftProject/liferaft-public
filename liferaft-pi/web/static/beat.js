// A beat for chest compressions. The phone repeats the sound by itself, so it
// goes on when the screen goes dark. The flash is for phones set to silent.
const EVERY = 60 / 110;

// One beat: a short tone, then silence. Without sound the clock still runs.
function sound() {
  try {
    // Otherwise an iPhone is silent when its ringer is off.
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    const audio = new (window.AudioContext || window.webkitAudioContext)();
    const rate = audio.sampleRate, tone = 0.09 * rate;
    const beat = audio.createBuffer(1, Math.round(rate * EVERY), rate), wave = beat.getChannelData(0);
    for (let i = 0; i < tone; i++) wave[i] = Math.sin((2 * Math.PI * 880 * i) / rate) * Math.min(1, i / 60) * (1 - i / tone);
    const source = audio.createBufferSource();
    Object.assign(source, { buffer: beat, loop: true }).connect(audio.destination);
    source.start();
    audio.resume();
    return audio;
  } catch {
    return null;
  }
}

let stop = null;
for (const box of document.querySelectorAll("[data-beat]")) {
  const button = box.querySelector("button"), count = box.querySelector("b"), start = button.textContent;
  box.hidden = false;
  button.addEventListener("click", () => {
    const mine = stop?.box === box;
    stop?.();
    if (mine) return;
    const audio = sound(), began = performance.now();
    // Some phones keep the sound waiting. Then the flash goes ahead alone.
    const passed = () => (audio?.currentTime > 0 ? audio.currentTime : (performance.now() - began) / 1000) / EVERY;
    let frame;
    const show = () => {
      const beat = Math.floor(passed());
      count.textContent = (beat % 30) + 1;
      box.classList.toggle("now", passed() - beat < 0.35);
      frame = requestAnimationFrame(show);
    };
    button.textContent = button.dataset.stop;
    stop = () => {
      cancelAnimationFrame(frame);
      audio?.close();
      box.classList.remove("now");
      button.textContent = start;
      count.textContent = 1;
      stop = null;
    };
    stop.box = box;
    show();
  });
}
