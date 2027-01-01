// One audio element for the whole visit. Moving the controls must never restart the song.
export function installBgm() {
  const ctl = document.getElementById('bgmCtl');
  const btn = document.getElementById('bgmBtn');
  const vol = document.getElementById('bgmVol');
  const readout = document.getElementById('bgmLevel');
  const picker = document.getElementById('worldPicker');
  const home = document.createComment('BGM');
  ctl.before(home);
  const audio = new Audio();
  audio.loop = true;
  audio.preload = 'auto';
  audio.src = './src/assets/bgm.mp3';
  let wanted = true, gain, context, retry = true;
  const key = 'alley-bgm-vol';
  try {
    const stored = localStorage.getItem(key);
    if (stored !== null && Number.isFinite(+stored) && +stored >= 0 && +stored <= 100) vol.value = stored;
  } catch {}
  function volume() {
    const level = Number(vol.value) / 100;
    if (gain) gain.gain.setTargetAtTime(level, context.currentTime, .015);
    else {
      try { audio.volume = level; } catch {}
      // Some mobile browsers only expose a read-only volume. Route this element alone through a gain node.
      if (Math.abs(audio.volume - level) > .001 && !context) {
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          context = new Ctx();
          gain = context.createGain();
          gain.gain.value = level;
          context.createMediaElementSource(audio).connect(gain).connect(context.destination);
        } catch { gain = null; context = null; }
      }
    }
    audio.muted = level === 0;
    readout.textContent = vol.value + '%';
    vol.setAttribute('aria-valuetext', readout.textContent);
    btn.dataset.vol = vol.value;
  }
  function sync() {
    const active = !audio.paused && !audio.error && (!context || context.state === 'running');
    const action = active ? '暂停' : '播放';
    btn.textContent = (active ? '❚❚ ' : '▶ ') + '背景音乐';
    btn.setAttribute('aria-pressed', String(active));
    btn.title = action + '背景音乐';
    btn.setAttribute('aria-label', btn.title);
    btn.dataset.state = audio.error ? 'error' : active ? 'playing' : 'paused';
  }
  async function start() {
    if (!wanted) return;
    // Both calls must start synchronously inside the activating gesture on WebKit.
    const resume = context && context.state !== 'running' ? context.resume() : undefined;
    try {
      await Promise.all([resume, audio.paused ? audio.play() : undefined]);
      retry = false;
    } catch { retry = true; }
    if (!wanted) audio.pause();
    sync();
  }
  function unlock(event) {
    // Exclude the toggle. Otherwise pointerdown starts music and its click immediately pauses it.
    if (event.target.closest?.('#bgmBtn') || !wanted) return;
    if (retry || (context && context.state !== 'running')) start();
  }
  btn.addEventListener('click', () => {
    wanted = btn.dataset.state !== 'playing';
    if (wanted) start();
    else { retry = false; audio.pause(); sync(); }
  });
  vol.addEventListener('input', () => {
    volume();
    if (wanted && context?.state === 'suspended') start();
    try { localStorage.setItem(key, vol.value); } catch {}
  });
  for (const event of ['play', 'playing', 'pause', 'error']) audio.addEventListener(event, sync);
  audio.addEventListener('error', () => {
    if (audio.src.endsWith('.mp3')) {
      audio.src = './src/assets/bgm.webm';
      if (wanted) start();
    } else { btn.textContent = '音乐不可用'; btn.title = '请检查音频文件'; }
  });
  for (const event of ['pointerdown','touchend','keydown','click']) {
    document.addEventListener(event, unlock, {passive:true, capture:true});
  }
  function place() {
    const target = !picker.hidden ? picker.querySelector('.picker-card')
      : document.body.classList.contains('scene-peek') ? document.body : home.parentElement;
    if (target === ctl.parentElement) return;
    if (target === home.parentElement) home.after(ctl);
    else target.append(ctl);
  }
  const observer = new MutationObserver(place);
  observer.observe(picker,{attributes:true,attributeFilter:['hidden']});
  observer.observe(document.body,{attributes:true,attributeFilter:['class']});
  place();
  volume();
  sync();
  start();
}
