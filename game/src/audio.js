// audio.js — every sound is synthesised live with WebAudio: no audio
// files, nothing to download. An engine hum that follows speed, a
// filtered-noise skid, countdown beeps and a little finish fanfare.

export function makeAudio() {
  const state = { ctx: null, muted: false, engine: null, engineGain: null, skid: null, skidGain: null };

  function ensure() {
    if (state.ctx) return state.ctx;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      state.ctx = new Ctx();
      // Engine: two detuned saws through a low-pass, gain follows speed.
      state.engineGain = state.ctx.createGain();
      state.engineGain.gain.value = 0;
      const filter = state.ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 900;
      const o1 = state.ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 70;
      const o2 = state.ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 105;
      o1.connect(filter); o2.connect(filter);
      filter.connect(state.engineGain); state.engineGain.connect(state.ctx.destination);
      o1.start(); o2.start();
      state.engine = [o1, o2];
      // Skid: looped white noise through a band-pass.
      const len = state.ctx.sampleRate;
      const buf = state.ctx.createBuffer(1, len, state.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = state.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const bp = state.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.8;
      state.skidGain = state.ctx.createGain(); state.skidGain.gain.value = 0;
      src.connect(bp); bp.connect(state.skidGain); state.skidGain.connect(state.ctx.destination);
      src.start();
      state.skid = src;
    } catch { state.ctx = null; }
    return state.ctx;
  }

  function blip(freq, dur, type = 'sine', vol = 0.2, when = 0) {
    const ctx = ensure(); if (!ctx) return;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(ctx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }

  return {
    unlock() { const ctx = ensure(); if (ctx && ctx.state === 'suspended') ctx.resume(); },
    toggleMute() { state.muted = !state.muted; return state.muted; },
    get muted() { return state.muted; },
    /** Call every frame: speed in px/s, 0..1 skid, racing or not. */
    update(speed, skid, racing) {
      const ctx = state.ctx; if (!ctx) return;
      const on = racing && !state.muted;
      const f = 55 + Math.abs(speed) * 0.22;
      if (state.engine) { state.engine[0].frequency.value = f; state.engine[1].frequency.value = f * 1.5; }
      if (state.engineGain) state.engineGain.gain.setTargetAtTime(on ? 0.05 + Math.abs(speed) / 7000 : 0, ctx.currentTime, 0.08);
      if (state.skidGain) state.skidGain.gain.setTargetAtTime(on ? Math.min(0.16, skid * 0.2) : 0, ctx.currentTime, 0.05);
    },
    beep(final) { blip(final ? 880 : 440, final ? 0.5 : 0.18, 'square', 0.12); },
    fanfare() { [523, 659, 784, 1047].forEach((f, i) => blip(f, 0.35, 'triangle', 0.18, i * 0.13)); },
    scrape() { blip(180, 0.08, 'sawtooth', 0.06); },
  };
}
