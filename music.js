// Background music. Off on every page load; nothing is downloaded until the visitor presses the button.
// The track is stored scrambled (see tools/scramble-audio.mjs) and played through Web Audio,
// so the page never exposes a plain audio file, as the OpenTracks license asks.
(() => {
  'use strict';
  const btn = document.querySelector('[data-music]');
  if (!btn) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !window.fetch) return;

  const label = btn.querySelector('[data-music-label]');
  const SEED = 0x2f6b9d1; // must match tools/scramble-audio.mjs
  const VOLUME = 0.55;
  let ctx = null, gain = null, buffer = null, loop = [0, 0], loading = null, on = false;

  function unscramble(bytes) {
    let s = SEED >>> 0;
    for (let i = 0; i < bytes.length; i++) {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      bytes[i] ^= s & 255;
    }
    return bytes;
  }

  async function load() {
    const r = await fetch(btn.dataset.src);
    if (!r.ok) throw new Error(r.status);
    const bytes = unscramble(new Uint8Array(await r.arrayBuffer()));
    buffer = await new Promise((res, rej) => ctx.decodeAudioData(bytes.buffer, res, rej));
    // MP3 decoding adds silent padding at both ends. The loop version starts on a note,
    // so the first audible sample is the loop start, and the loop is exactly data-loop seconds long.
    const a = buffer.getChannelData(0), b = buffer.getChannelData(buffer.numberOfChannels - 1);
    const quiet = (i, th) => Math.abs(a[i]) < th && Math.abs(b[i]) < th;
    let i0 = 0, i1 = a.length - 1;
    while (i0 < i1 && quiet(i0, 2e-3)) i0++;
    while (i1 > i0 && quiet(i1, 1e-5)) i1--;
    const start = i0 / buffer.sampleRate, len = parseFloat(btn.dataset.loop);
    loop = [start, len && start + len <= buffer.duration ? start + len : (i1 + 1) / buffer.sampleRate];
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true; src.loopStart = loop[0]; src.loopEnd = loop[1];
    src.connect(gain);
    src.start(0, loop[0]);
  }

  function show(text, playing) {
    label.textContent = text;
    btn.classList.toggle('is-on', playing);
  }

  btn.addEventListener('click', async () => {
    if (loading) return;
    if (!ctx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      ctx = new AC();
      gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(ctx.destination);
    }
    on = !on;
    const t = ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    if (on) {
      if (ctx.state === 'suspended') await ctx.resume();
      if (!buffer) {
        show('Loading music…', false);
        btn.setAttribute('aria-busy', 'true');
        try { loading = load(); await loading; }
        catch (e) { on = false; show('Music unavailable', false); btn.disabled = true; return; }
        finally { loading = null; btn.removeAttribute('aria-busy'); }
      }
      gain.gain.linearRampToValueAtTime(VOLUME, ctx.currentTime + 1.2);
      show('Mute music', true);
    } else {
      gain.gain.linearRampToValueAtTime(0, t + 0.4);
      show('Play music', false);
      setTimeout(() => { if (!on && ctx.state === 'running') ctx.suspend(); }, 450);
    }
  });

  btn.hidden = false;
})();
