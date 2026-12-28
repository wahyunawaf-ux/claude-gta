// Procedural WebAudio: synthesized engine (saw+sub through lowpass, RPM-driven),
// road/wind noise, and 3 original radio stations (step-sequenced synth patterns).
// Context is created ONLY after a user gesture (Play button); never starts in bench/headless.
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.station = 0; // 0 off, 1..3 stations
    this._seqTimer = null;
    this._step = 0;
  }
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.55;
    this.master.connect(ctx.destination);
    // engine chain
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter(); this.engineFilter.type = "lowpass"; this.engineFilter.frequency.value = 420; this.engineFilter.Q.value = 2.2;
    this.osc1 = ctx.createOscillator(); this.osc1.type = "sawtooth"; this.osc1.frequency.value = 55;
    this.osc2 = ctx.createOscillator(); this.osc2.type = "square"; this.osc2.frequency.value = 28;
    const g2 = ctx.createGain(); g2.gain.value = 0.6;
    this.osc1.connect(this.engineFilter); this.osc2.connect(g2); g2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.osc1.start(); this.osc2.start();
    // noise (road/wind/waves)
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource(); this.noise.buffer = buf; this.noise.loop = true;
    this.noiseFilter = ctx.createBiquadFilter(); this.noiseFilter.type = "bandpass"; this.noiseFilter.frequency.value = 700; this.noiseFilter.Q.value = 0.6;
    this.noiseGain = ctx.createGain(); this.noiseGain.gain.value = 0;
    this.noise.connect(this.noiseFilter); this.noiseFilter.connect(this.noiseGain); this.noiseGain.connect(this.master);
    this.noise.start();
    this.radioGain = ctx.createGain(); this.radioGain.gain.value = 0.5; this.radioGain.connect(this.master);
    this._startSequencer();
  }
  setMuted(m) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }
  cycleStation() {
    this.station = (this.station + 1) % 4;
    return this.station;
  }
  stationName() {
    return ["Radio off", "Radio Marea (synthwave)", "Radio Solar (latin groove)", "Radio Noche (jazz lounge)"][this.station];
  }
  setEngine(rpm01, throttle, speedKmh, driving) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = 700 + rpm01 * 5200;
    const f = rpm / 60 * (driving ? 1 : 0.8);
    this.osc1.frequency.setTargetAtTime(f * 2, t, 0.04);
    this.osc2.frequency.setTargetAtTime(f, t, 0.04);
    this.engineFilter.frequency.setTargetAtTime(320 + rpm01 * 1500 + Math.abs(throttle) * 500, t, 0.06);
    this.engineGain.gain.setTargetAtTime(driving ? 0.10 + Math.abs(throttle) * 0.16 : 0, t, 0.08);
    this.noiseGain.gain.setTargetAtTime(driving ? Math.min(0.14, speedKmh / 900) : 0, t, 0.2);
    this.noiseFilter.frequency.setTargetAtTime(400 + speedKmh * 9, t, 0.2);
  }
  _note(freq, t0, dur, type = "triangle", vol = 0.16, slideTo = null) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.radioGain);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  _kick(t0, vol = 0.5) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(150, t0); o.frequency.exponentialRampToValueAtTime(45, t0 + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
    o.connect(g); g.connect(this.radioGain); o.start(t0); o.stop(t0 + 0.2);
  }
  _hat(t0, vol = 0.12) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noise.buffer;
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 6000;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.05);
    src.connect(f); f.connect(g); g.connect(this.radioGain);
    src.start(t0, Math.random() * 1.5); src.stop(t0 + 0.07);
  }
  _startSequencer() {
    // original patterns (note numbers are MIDI). 16th-note steps at ~112bpm eighth feel.
    const stations = [
      null,
      { // synthwave arp in A minor
        bpm: 104, root: 45,
        bass: [0, -1, 0, -1, 0, -1, 0, -1, -4, -1, -4, -1, -2, -1, -2, -1],
        lead: [12, -1, 15, 19, -1, 15, 12, -1, 10, -1, 12, 15, -1, 14, 12, -1],
        type: "sawtooth", lvol: 0.07, bvol: 0.16,
      },
      { // latin groove in D dorian-ish
        bpm: 116, root: 50,
        bass: [0, -1, -1, 0, -1, 3, -1, 0, -1, -1, 0, -1, -2, 5, 3, -1],
        lead: [12, 15, -1, 12, -1, 17, 15, -1, 12, -1, 19, 17, 15, -1, 12, -1],
        type: "triangle", lvol: 0.15, bvol: 0.2, hats: true,
      },
      { // jazz lounge chords-ish melody
        bpm: 82, root: 53,
        bass: [0, -1, -1, -1, 5, -1, -1, -1, 3, -1, -1, -1, 10, -1, 7, -1],
        lead: [12, -1, 16, -1, 19, -1, 16, -1, 17, -1, 16, -1, 14, -1, 12, -1],
        type: "sine", lvol: 0.17, bvol: 0.15,
      },
    ];
    const tick = () => {
      if (!this.ctx || this.station === 0) { this._seqTimer = null; return; }
      const st = stations[this.station];
      const spb = 60 / st.bpm / 2; // eighth notes
      const t0 = this.ctx.currentTime + 0.06;
      const s = this._step % 16;
      const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
      if (s % 4 === 0) this._kick(t0, 0.42);
      if (st.hats && s % 2 === 0) this._hat(t0, s % 4 === 2 ? 0.16 : 0.08);
      const b = st.bass[s], l = st.lead[s];
      if (b >= 0) this._note(mtof(st.root + b), t0, spb * 1.7, "triangle", st.bvol * 0.5);
      if (l >= 0) this._note(mtof(st.root + l), t0, spb * 1.9, st.type, st.lvol);
      if (s === 15) this._step = 0; else this._step++;
      // schedule next eighth via lookahead-ish timeout (starts after this step's audio time)
      this._seqTimer = setTimeout(tick, spb * 1000 * 0.92);
    };
    this._seqTimer = setTimeout(tick, 120);
    this._tick = tick;
    this._stations = stations;
  }
  update() {
    // (station changes take effect on next scheduled step; restart tick if idle)
    if (this.ctx && this.station > 0 && !this._seqTimer) this._tick?.();
  }
  shoot() {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise.buffer;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.setValueAtTime(4000, t0); f.frequency.exponentialRampToValueAtTime(300, t0 + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0, Math.random()); src.stop(t0 + 0.2);
  }
  blip(kind = "ok") {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    if (kind === "ok") { this._note(880, t0, 0.12, "sine", 0.12); this._note(1320, t0 + 0.09, 0.16, "sine", 0.12); }
    else if (kind === "cash") { this._note(1175, t0, 0.1, "triangle", 0.16); this._note(1568, t0 + 0.08, 0.2, "triangle", 0.16); }
    else if (kind === "bad") { this._note(196, t0, 0.25, "sawtooth", 0.1, 130); }
  }
}
