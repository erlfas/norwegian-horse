import { STATIC_AUDIO_MANIFEST } from '../config.js';
import { clamp, lerp } from '../math/terrain.js';

export class NordicAudioEngine {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange || (() => {});
    this.ctx = null;
    this.unlocked = false;
    this.muted = false;

    this.rawPreloaded = new Map(); // id -> ArrayBuffer (prefetched before click!)
    this.buffers = new Map();      // id -> { buffer: AudioBuffer, onset: number }
    this.activeLoops = new Map();  // id -> { src, gain }
    this.decodingStarted = false;

    this.snortCooldown = 4.0;
    this.synthDrumTimer = 0;

    // Begin prefetching static MP3 files immediately so audio plays with zero delay on first click
    this._prefetchPromise = this._prefetchStaticFiles();

    // Pause audio cleanly when mobile browser / tab is backgrounded
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        } else if (!document.hidden && this.unlocked && !this.muted && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      });
    }
  }

  _resolveAssetUrl(relUrl) {
    const base = (import.meta.env && import.meta.env.BASE_URL) || '/';
    const cleanBase = base.endsWith('/') ? base.slice(0, -1) : base;
    const cleanRel = relUrl.startsWith('/') ? relUrl : `/${relUrl}`;
    return `${cleanBase}${cleanRel}`;
  }

  async _prefetchStaticFiles() {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
    await Promise.all(
      STATIC_AUDIO_MANIFEST.map(async (item) => {
        try {
          const res = await fetch(this._resolveAssetUrl(item.url));
          if (res.ok) {
            const buf = await res.arrayBuffer();
            if (buf && buf.byteLength > 256) {
              this.rawPreloaded.set(item.id, buf);
            }
          }
        } catch (err) {
          console.warn(`[Audio] Static prefetch skipped for ${item.id}:`, err?.message || err);
        }
      })
    );
  }

  async unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.88;
      this.masterGain.connect(this.ctx.destination);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.95;
      this.sfxBus.connect(this.masterGain);

      this.ambBus = this.ctx.createGain();
      this.ambBus.gain.value = 0.55;
      this.ambBus.connect(this.masterGain);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.48;

      this.musicFilter = this.ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 1800;
      this.musicFilter.Q.value = 0.7;

      this.musicBassBoost = this.ctx.createBiquadFilter();
      this.musicBassBoost.type = 'peaking';
      this.musicBassBoost.frequency.value = 92;
      this.musicBassBoost.Q.value = 0.9;
      this.musicBassBoost.gain.value = 1.0;

      this.musicGain.connect(this.musicFilter);
      this.musicFilter.connect(this.musicBassBoost);
      this.musicBassBoost.connect(this.masterGain);

      this._createNoiseBuffer();
      this._startProceduralAmbienceAndMusicFallback();
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore until next user gesture
      }
    }

    // Play a 1-sample silent buffer to reliably wake iOS Safari hardware audio session
    if (!this._iosPrimed && this.ctx) {
      try {
        const silent = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
        this._iosPrimed = true;
      } catch {
        // Non-fatal
      }
    }
    this.unlocked = true;

    if (!this.decodingStarted) {
      this.decodingStarted = true;
      this._decodeStaticAssets();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.88, this.ctx.currentTime, 0.06);
    }
    this._emitStatus(this.lastState || 'ready');
    return this.muted;
  }

  _emitStatus(state = 'ready') {
    this.lastState = state;
    this.onStatusChange({ muted: this.muted, state });
  }

  _createNoiseBuffer() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.18;
    }
    this.pinkNoiseBuffer = buf;
  }

  _startProceduralAmbienceAndMusicFallback() {
    const now = this.ctx.currentTime;

    const makeWindLayer = (freq, q, initGain) => {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      src.loop = true;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = freq;
      flt.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.value = initGain;
      src.connect(flt);
      flt.connect(g);
      g.connect(this.ambBus);
      src.start(now);
      return { src, flt, gain: g };
    };

    this.procSpruceWind = makeWindLayer(520, 0.9, 0.18);
    this.procHighlandWind = makeWindLayer(310, 1.8, 0.04);

    // Stereo-panned directional Blizzard Crosswind Howl bus
    {
      const bSrc = this.ctx.createBufferSource();
      bSrc.buffer = this.pinkNoiseBuffer;
      bSrc.loop = true;
      const bFlt = this.ctx.createBiquadFilter();
      bFlt.type = 'bandpass';
      bFlt.frequency.value = 540;
      bFlt.Q.value = 2.8;
      const bGain = this.ctx.createGain();
      bGain.gain.value = 0.0;
      const bPan = typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
      bSrc.connect(bFlt);
      bFlt.connect(bGain);
      if (bPan) {
        bGain.connect(bPan);
        bPan.connect(this.ambBus);
      } else {
        bGain.connect(this.ambBus);
      }
      bSrc.start(now);
      this.procBlizzardWind = { src: bSrc, flt: bFlt, gain: bGain, pan: bPan };
    }

    this.procMusicBus = this.ctx.createGain();
    this.procMusicBus.gain.value = 0.30;
    this.procMusicBus.connect(this.musicGain);

    const droneFreqs = [73.42, 110.0, 146.83, 220.0];
    this.procDroneOscs = droneFreqs.map((f, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = idx < 2 ? 'sawtooth' : 'triangle';
      osc.frequency.value = f;
      osc.detune.value = idx % 2 === 0 ? -4 : 4;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = idx < 2 ? 320 : 680;

      const g = this.ctx.createGain();
      g.gain.value = idx < 2 ? 0.15 : 0.065;

      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.09 + idx * 0.035;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = g.gain.value * 0.35;
      lfo.connect(lfoGain);
      lfoGain.connect(g.gain);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.procMusicBus);
      osc.start(now);
      lfo.start(now);
      return osc;
    });
  }

  _detectTransientOnset(audioBuffer) {
    const ch = audioBuffer.getChannelData(0);
    let peak = 0;
    const scanLen = Math.min(ch.length, Math.floor(audioBuffer.sampleRate * 0.4));
    for (let i = 0; i < scanLen; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
    if (peak < 0.001) return 0;
    const thresh = peak * 0.10;
    for (let i = 0; i < scanLen; i++) {
      if (Math.abs(ch[i]) >= thresh) {
        return Math.max(0, i / audioBuffer.sampleRate - 0.004);
      }
    }
    return 0;
  }

  _activateLoopingBuffer(id, audioBuffer) {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.0001;

    if (id === 'music_nordic') {
      src.connect(g);
      g.connect(this.musicGain);
      src.start();
      const now = this.ctx.currentTime;
      g.gain.setTargetAtTime(0.95, now, 0.5);
      if (this.procMusicBus) {
        this.procMusicBus.gain.setTargetAtTime(0.0, now, 0.5);
      }
    } else {
      src.connect(g);
      g.connect(this.ambBus);
      src.start();
    }
    this.activeLoops.set(id, { src, gain: g });
  }

  async _decodeStaticAssets() {
    this._emitStatus('loading');
    await this._prefetchPromise;

    let loadedCount = 0;
    for (const item of STATIC_AUDIO_MANIFEST) {
      try {
        let rawBuf = this.rawPreloaded.get(item.id);
        if (!rawBuf) {
          const res = await fetch(this._resolveAssetUrl(item.url));
          if (res.ok) rawBuf = await res.arrayBuffer();
        }
        if (rawBuf && rawBuf.byteLength > 256 && this.ctx) {
          const decoded = await this.ctx.decodeAudioData(rawBuf.slice(0));
          const onset = item.kind === 'sfx' && !item.loop ? this._detectTransientOnset(decoded) : 0;
          this.buffers.set(item.id, { buffer: decoded, onset });
          loadedCount++;

          if (item.loop) {
            this._activateLoopingBuffer(item.id, decoded);
          }
        }
      } catch (err) {
        console.warn(`[Audio] Fallback active for ${item.id}:`, err?.message || err);
      }
    }

    this._emitStatus(loadedCount > 0 ? 'ready' : 'synth');
  }

  playHoofbeat(surfaceType, speedNorm, isLead) {
    if (!this.unlocked || !this.ctx || this.muted) return;

    const id =
      surfaceType === 'water' ? 'hoof_water' :
      surfaceType === 'snow' ? 'hoof_snow' :
      surfaceType === 'mud' ? 'hoof_mud' : 'hoof_gravel';

    const vol = clamp(0.24 + speedNorm * 0.48 + (isLead ? 0.08 : 0), 0.15, 0.88);
    const pitch = (isLead ? 1.03 : 0.96) + (Math.random() - 0.5) * 0.11;

    // Layer crisp crystalline ice-clink transient when galloping across Frozen Alpine Black Ice!
    if (surfaceType === 'ice') {
      const now = this.ctx.currentTime;
      const iceOsc = this.ctx.createOscillator();
      const iceG = this.ctx.createGain();
      iceOsc.type = 'triangle';
      iceOsc.frequency.setValueAtTime(2480 * pitch, now);
      iceOsc.frequency.exponentialRampToValueAtTime(1420 * pitch, now + 0.055);
      iceG.gain.setValueAtTime(vol * 0.24, now);
      iceG.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      iceOsc.connect(iceG);
      iceG.connect(this.sfxBus);
      iceOsc.start(now);
      iceOsc.stop(now + 0.07);
    }

    const entry = this.buffers.get(id);
    if (entry) {
      const src = this.ctx.createBufferSource();
      src.buffer = entry.buffer;
      src.playbackRate.value = pitch;
      const g = this.ctx.createGain();
      g.gain.value = vol;
      src.connect(g);
      g.connect(this.sfxBus);
      src.start(this.ctx.currentTime, entry.onset);
      return;
    }

    this._synthHoof(surfaceType, vol, pitch);
  }

  _synthHoof(surfaceType, vol, pitch) {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    const baseF = (surfaceType === 'mud' ? 95 : surfaceType === 'snow' ? 115 : 142) * pitch;
    osc.frequency.setValueAtTime(baseF, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.075);
    og.gain.setValueAtTime(vol * 0.65, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.09);

    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.pinkNoiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    const ng = this.ctx.createGain();

    if (surfaceType === 'water') {
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(1650 * pitch, now);
      flt.Q.value = 1.4;
      ng.gain.setValueAtTime(vol * 0.85, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    } else if (surfaceType === 'snow') {
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(2400 * pitch, now);
      flt.Q.value = 0.9;
      ng.gain.setValueAtTime(vol * 0.55, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else if (surfaceType === 'mud') {
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(680 * pitch, now);
      flt.Q.value = 2.6;
      ng.gain.setValueAtTime(vol * 0.6, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else {
      flt.type = 'highpass';
      flt.frequency.setValueAtTime(1150 * pitch, now);
      ng.gain.setValueAtTime(vol * 0.52, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    }

    nSrc.connect(flt);
    flt.connect(ng);
    ng.connect(this.sfxBus);
    nSrc.start(now, Math.random() * 0.8);
    nSrc.stop(now + 0.22);
  }

  playOneShot(id, volume = 0.75, rate = 1.0) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const entry = this.buffers.get(id);
    if (entry) {
      const src = this.ctx.createBufferSource();
      src.buffer = entry.buffer;
      src.playbackRate.value = rate;
      const g = this.ctx.createGain();
      g.gain.value = volume;
      src.connect(g);
      g.connect(this.sfxBus);
      src.start(this.ctx.currentTime, entry.onset);
      return;
    }

    const now = this.ctx.currentTime;
    if (id === 'land_thud' || id === 'stumble_impact') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(id === 'stumble_impact' ? 110 : 78, now);
      osc.frequency.exponentialRampToValueAtTime(24, now + 0.26);
      g.gain.setValueAtTime(volume * 0.95, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.3);
    } else if (id === 'jump_exertion' || id === 'horse_snort') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(id === 'horse_snort' ? 520 : 380, now);
      flt.frequency.exponentialRampToValueAtTime(220, now + 0.32);
      flt.Q.value = 2.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(volume * 0.55, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      src.connect(flt);
      flt.connect(g);
      g.connect(this.sfxBus);
      src.start(now, Math.random() * 0.5);
      src.stop(now + 0.38);
    } else if (id === 'wolf_howl') {
      // Haunting procedural resonant wolf howl glide fallback
      const osc = this.ctx.createOscillator();
      const flt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(270 * rate, now);
      osc.frequency.exponentialRampToValueAtTime(430 * rate, now + 0.65);
      osc.frequency.setValueAtTime(420 * rate, now + 1.35);
      osc.frequency.exponentialRampToValueAtTime(235 * rate, now + 2.4);
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(620, now);
      flt.Q.value = 3.2;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(volume * 0.45, now + 0.45);
      g.gain.exponentialRampToValueAtTime(0.001, now + 2.5);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 2.55);
    } else if (id === 'wolf_snarl') {
      // Guttural procedural wolf growl fallback
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(98 * rate, now);
      osc.frequency.linearRampToValueAtTime(72 * rate, now + 0.45);
      g.gain.setValueAtTime(volume * 0.38, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.52);
    }
  }

  // Stereo-panned Doppler wind-whoosh + rising pentatonic harmonic tick on high-speed near-misses
  playNearMissWhoosh(closeness = 0.5, multiplier = 2, side = 0) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;

    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    const peakFreq = 1150 + closeness * 650;
    flt.frequency.setValueAtTime(310, now);
    flt.frequency.exponentialRampToValueAtTime(peakFreq, now + 0.085);
    flt.frequency.exponentialRampToValueAtTime(220, now + 0.25);
    flt.Q.value = 1.8;

    const g = this.ctx.createGain();
    const vol = clamp(0.26 + closeness * 0.24, 0.2, 0.55);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.075);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    src.connect(flt);
    flt.connect(g);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(side * 0.6, -0.75, 0.75), now);
      g.connect(panner);
      panner.connect(this.sfxBus);
    } else {
      g.connect(this.sfxBus);
    }

    src.start(now, Math.random() * 0.6);
    src.stop(now + 0.28);

    // Subtle rising Nordic harmonic pluck scaled by Flow Multiplier (x2..x5)
    const ladder = [1.0, 1.125, 1.25, 1.5, 1.667];
    const ratio = ladder[clamp(multiplier - 1, 0, ladder.length - 1)];
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(587.33 * ratio, now + 0.03);
    og.gain.setValueAtTime(0.001, now + 0.03);
    og.gain.linearRampToValueAtTime(0.11, now + 0.05);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now + 0.03);
    osc.stop(now + 0.26);
  }

  // Resonant D-Dorian harmonic swell for Perfect/Clean Leap landings or muted drop on Flow Break
  playSkillChime(kind = 'perfect', multiplier = 2) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    if (kind === 'broken') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(175, now);
      osc.frequency.exponentialRampToValueAtTime(88, now + 0.28);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.32);
      return;
    }

    const pitchLift = 1.0 + clamp(multiplier - 2, 0, 3) * 0.06;
    const notes =
      kind === 'perfect'
        ? [587.33 * pitchLift, 880.0 * pitchLift, 1318.51 * pitchLift] // D5 + A5 + E6 fifth/ninth shimmer
        : [587.33 * pitchLift, 880.0 * pitchLift];                     // D5 + A5 clean fifth

    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = idx === 2 ? 'sine' : 'triangle';
      const t0 = now + idx * 0.028;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(idx === 2 ? 0.09 : 0.13, t0 + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + (kind === 'perfect' ? 0.46 : 0.32));
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + 0.5);
    });
  }

  // Majestic Nordic Bronze/Birch Lur Horn Call on passing a Fjellstue Mountain Lodge Gate
  playFjellstueHorn(tier = 1) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const lift = 1.0 + Math.min(tier - 2, 4) * 0.025;
    // Heroic Nordic D-fifth-octave Lur motif: D3 -> A3 -> D4
    const call = [
      { f: 146.83 * lift, t: 0.0, d: 0.34, v: 0.18 },
      { f: 220.00 * lift, t: 0.16, d: 0.42, v: 0.21 },
      { f: 293.66 * lift, t: 0.34, d: 0.85, v: 0.24 }
    ];

    for (const note of call) {
      const osc = this.ctx.createOscillator();
      const sub = this.ctx.createOscillator();
      const flt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'sawtooth';
      sub.type = 'triangle';
      const t0 = now + note.t;
      osc.frequency.setValueAtTime(note.f * 0.985, t0);
      osc.frequency.exponentialRampToValueAtTime(note.f, t0 + 0.06);
      sub.frequency.setValueAtTime(note.f, t0);

      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(420, t0);
      flt.frequency.exponentialRampToValueAtTime(1280, t0 + note.d * 0.45);
      flt.frequency.exponentialRampToValueAtTime(520, t0 + note.d);
      flt.Q.value = 2.4;

      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(note.v, t0 + 0.065);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + note.d);

      osc.connect(flt);
      sub.connect(flt);
      flt.connect(g);
      g.connect(this.sfxBus);

      osc.start(t0);
      sub.start(t0);
      osc.stop(t0 + note.d + 0.04);
      sub.stop(t0 + note.d + 0.04);
    }
  }

  // Subtle muffled Nordic frame-drum heartbeat pulse when Courier Clock <= 10s
  playUrgentPulse(critical = false) {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(critical ? 104 : 86, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    g.gain.setValueAtTime(critical ? 0.24 : 0.15, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  // Visceral granite boulder collision crunch + distressed horse snort + vocal formant rider shout!
  playRockCrashAndShout() {
    if (!this.unlocked || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Massive low-end granite impact thud & bone-crunching rock shatter
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(142, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.42);
    subG.gain.setValueAtTime(0.88, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    sub.connect(subG);
    subG.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.48);

    if (this.pinkNoiseBuffer) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.pinkNoiseBuffer;
      const nFlt = this.ctx.createBiquadFilter();
      nFlt.type = 'bandpass';
      nFlt.frequency.setValueAtTime(920, now);
      nFlt.frequency.exponentialRampToValueAtTime(240, now + 0.35);
      nFlt.Q.value = 1.1;
      const nG = this.ctx.createGain();
      nG.gain.setValueAtTime(0.75, now);
      nG.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      nSrc.connect(nFlt);
      nFlt.connect(nG);
      nG.connect(this.sfxBus);
      nSrc.start(now, Math.random() * 0.4);
      nSrc.stop(now + 0.4);
    }

    // 2. Procedural dual-formant vocal Rider Shout ("AAAH-UGH!") as rider is thrown from saddle
    const voice = this.ctx.createOscillator();
    const vibrato = this.ctx.createOscillator();
    const vibG = this.ctx.createGain();
    const f1 = this.ctx.createBiquadFilter();
    const f2 = this.ctx.createBiquadFilter();
    const vG = this.ctx.createGain();

    const tShout = now + 0.04;
    voice.type = 'sawtooth';
    voice.frequency.setValueAtTime(245, tShout);
    voice.frequency.linearRampToValueAtTime(272, tShout + 0.07);
    voice.frequency.exponentialRampToValueAtTime(148, tShout + 0.44);

    vibrato.frequency.value = 18.0;
    vibG.gain.value = 7.5;
    vibrato.connect(vibG);
    vibG.connect(voice.frequency);

    // Open-vowel "AAH" vocal tract formants (F1 ~ 760 Hz, F2 ~ 1280 Hz)
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(780, tShout);
    f1.frequency.exponentialRampToValueAtTime(540, tShout + 0.44);
    f1.Q.value = 4.8;

    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(1320, tShout);
    f2.frequency.exponentialRampToValueAtTime(980, tShout + 0.44);
    f2.Q.value = 5.5;

    vG.gain.setValueAtTime(0.001, tShout);
    vG.gain.linearRampToValueAtTime(0.38, tShout + 0.045);
    vG.gain.exponentialRampToValueAtTime(0.001, tShout + 0.46);

    voice.connect(f1);
    voice.connect(f2);
    f1.connect(vG);
    f2.connect(vG);
    vG.connect(this.sfxBus);

    voice.start(tShout);
    vibrato.start(tShout);
    voice.stop(tShout + 0.48);
    vibrato.stop(tShout + 0.48);

    this.playOneShot('stumble_impact', 0.95, 0.86);
    this.playOneShot('horse_snort', 0.92, 1.24);
  }

  update(
    dt,
    speed,
    maxSprintSpeed,
    isSprinting,
    biomeWeights,
    nightFactor,
    chaseIntensity = 0,
    blizzardGust = 0,
    windSign = 1
  ) {
    if (!this.unlocked || !this.ctx) return;
    const now = this.ctx.currentTime;
    const speedRatio = clamp(speed / maxSprintSpeed, 0, 1);

    const forestWt = clamp((biomeWeights.w0 + biomeWeights.w1 * 0.65) * (1.0 - nightFactor * 0.55), 0, 1);
    const highlandWt = clamp(biomeWeights.w1 * 0.35 + biomeWeights.w2 + biomeWeights.w3, 0, 1);
    const nightWt = clamp(nightFactor * (1.0 - biomeWeights.w3 * 0.4), 0, 1);

    const setLoopGain = (id, target) => {
      const l = this.activeLoops.get(id);
      if (l) l.gain.gain.setTargetAtTime(target, now, 0.35);
      return Boolean(l);
    };

    const hasSpruce = setLoopGain('amb_spruce', forestWt * 0.65);
    const hasHighland = setLoopGain('amb_highland', highlandWt * 0.72 + speedRatio * 0.25);
    setLoopGain('amb_night', nightWt * 0.68);

    if (this.procSpruceWind) {
      const pForest = hasSpruce ? speedRatio * 0.08 : forestWt * 0.22 + speedRatio * 0.08;
      this.procSpruceWind.gain.gain.setTargetAtTime(pForest, now, 0.2);
      this.procSpruceWind.flt.frequency.setTargetAtTime(450 + speed * 22, now, 0.2);
    }
    if (this.procHighlandWind) {
      const pHigh = hasHighland ? speedRatio * 0.14 : highlandWt * 0.26 + speedRatio * 0.16;
      this.procHighlandWind.gain.gain.setTargetAtTime(pHigh, now, 0.2);
      this.procHighlandWind.flt.frequency.setTargetAtTime(260 + speed * 16, now, 0.2);
    }
    if (this.procBlizzardWind) {
      const stormGain = clamp(blizzardGust * 0.44, 0, 0.48);
      this.procBlizzardWind.gain.gain.setTargetAtTime(stormGain, now, 0.18);
      this.procBlizzardWind.flt.frequency.setTargetAtTime(420 + blizzardGust * 480 + speed * 10, now, 0.18);
      if (this.procBlizzardWind.pan) {
        this.procBlizzardWind.pan.pan.setTargetAtTime(clamp(windSign * 0.55, -0.8, 0.8), now, 0.25);
      }
    }

    const nightMellow = lerp(1.0, 0.68, nightFactor * (1.0 - chaseIntensity * 0.75));
    const targetCutoff =
      (750 + Math.pow(speedRatio, 1.25) * 6800 + (isSprinting ? 5500 : 0) + chaseIntensity * 4200) *
      nightMellow;
    const targetMusicVol = lerp(0.32, 0.64, speedRatio) + (isSprinting ? 0.12 : 0) + chaseIntensity * 0.14;
    const targetBassGain = (isSprinting ? 5.5 : speedRatio * 2.5) + chaseIntensity * 3.5;

    this.musicFilter.frequency.setTargetAtTime(clamp(targetCutoff, 520, 16000), now, 0.25);
    this.musicGain.gain.setTargetAtTime(targetMusicVol, now, 0.35);
    this.musicBassBoost.gain.setTargetAtTime(targetBassGain, now, 0.2);

    if (!this.activeLoops.has('music_nordic') && speed > 4.0 && !this.muted) {
      this.synthDrumTimer -= dt * (0.9 + speedRatio * 1.6);
      if (this.synthDrumTimer <= 0) {
        this.synthDrumTimer = 0.5;
        const dOsc = this.ctx.createOscillator();
        const dg = this.ctx.createGain();
        dOsc.type = 'sine';
        dOsc.frequency.setValueAtTime(84, now);
        dOsc.frequency.exponentialRampToValueAtTime(41, now + 0.16);
        dg.gain.setValueAtTime(0.08 + speedRatio * 0.12, now);
        dg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        dOsc.connect(dg);
        dg.connect(this.procMusicBus);
        dOsc.start(now);
        dOsc.stop(now + 0.21);
      }
    }

    if (speed > 11.0) {
      this.snortCooldown -= dt;
      if (this.snortCooldown <= 0) {
        this.snortCooldown = 7.5 + Math.random() * 8.5;
        this.playOneShot('horse_snort', 0.42 + speedRatio * 0.2, 0.94 + Math.random() * 0.12);
      }
    }
  }
}
