const LOOKAHEAD = 0.1;
const INTERVAL = 25;
const START_TOLERANCE = 0.005;
const START_LEAD = 0.005;

const arrangements = {
  'tape-check': {
    root: 40,
    chords: [0, 5, 7, 5],
    kick: [0, 4, 8, 12],
    bass: [0, 3, 6, 8, 11, 14],
    lead: [0, null, 4, null, 7, null, 4, null, 2, null, 4, null, 7, null, 9, null],
    wave: 'triangle'
  },
  'side-out': {
    root: 43,
    chords: [0, 3, 5, 7],
    kick: [0, 3, 8, 11, 14],
    bass: [0, 2, 5, 8, 10, 13, 15],
    lead: [7, null, 5, 3, null, 5, null, 7, 10, null, 7, null, 5, 3, null, 2],
    wave: 'square'
  },
  'last-round': {
    root: 38,
    chords: [0, 8, 5, 7],
    kick: [0, 3, 6, 8, 10, 14],
    bass: [0, 2, 4, 7, 8, 10, 12, 15],
    lead: [0, 7, null, 10, 12, null, 10, 7, 5, null, 7, 10, null, 7, 5, 3],
    wave: 'sawtooth'
  }
};

function frequency(note) {
  return 440 * 2 ** ((note - 69) / 12);
}

export class Track {
  constructor(audioContext, routine) {
    if (!Number.isFinite(routine.bpm) || routine.bpm <= 0) {
      throw new RangeError('Routine BPM must be positive');
    }
    this.context = audioContext;
    this.routine = routine;
    this.secondsPerBeat = 60 / routine.bpm;
    this.arrangement = arrangements[routine.id] || arrangements['tape-check'];
    this.origin = null;
    this.session = null;
    this.noise = null;
  }

  start(when = this.context.currentTime, beats) {
    if (!Number.isFinite(when) || !Number.isFinite(beats) || beats < 0) {
      throw new RangeError('Start time and round length must be finite');
    }
    const onTime = when >= this.context.currentTime - START_TOLERANCE;
    this.stop();
    // `when` is the first count-in tick; beat zero follows eight beats later.
    this.origin = when + 8 * this.secondsPerBeat;
    const limiter = this.context.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(this.context.destination);
    const session = {
      limiter, beats, next: -16, voices: new Set(), timer: null, scheduled: false,
      start: onTime ? when : null
    };
    this.session = session;
    this.schedule(session);
    if (!session.scheduled) {
      session.timer = setInterval(() => this.schedule(session), INTERVAL);
    }
  }

  stop() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    if (session.timer !== null) clearInterval(session.timer);
    session.scheduled = true;
    for (const voice of session.voices) {
      voice.source.onended = null;
      try {
        voice.source.stop();
      } catch {
        // A source may already have ended while its event is pending.
      }
      this.disconnectVoice(session, voice);
    }
    session.limiter.disconnect();
  }

  beatAt(time) {
    return this.origin === null ? 0 : (time - this.origin) / this.secondsPerBeat;
  }

  schedule(session) {
    if (this.session !== session || session.scheduled) return;
    const now = this.context.currentTime;
    const halfBeat = this.secondsPerBeat / 2;
    if (session.start !== null) {
      // Give an immediate start time to reach Web Audio without losing its first tick.
      if (now - session.start <= LOOKAHEAD) {
        this.origin = Math.max(session.start, now + START_LEAD) + 8 * this.secondsPerBeat;
      }
      session.start = null;
    }
    // Skip missed notes instead of playing a burst after a suspended or busy tab.
    session.next = Math.max(session.next, Math.ceil((now - this.origin) / halfBeat - 1e-9));
    while (session.next / 2 < session.beats) {
      const time = this.origin + session.next * halfBeat;
      if (time > now + LOOKAHEAD) break;
      if (session.next < 0) {
        if (session.next % 2 === 0) this.tick(session, time, session.next % 8 === 0);
      } else {
        this.step(session, session.next, time);
      }
      session.next++;
    }
    if (session.next / 2 >= session.beats) {
      session.scheduled = true;
      if (session.timer !== null) clearInterval(session.timer);
      this.finish(session);
    }
  }

  finish(session) {
    if (session.scheduled && session.voices.size === 0) {
      session.limiter.disconnect();
      if (this.session === session) this.session = null;
    }
  }

  disconnectVoice(session, voice) {
    if (!session.voices.delete(voice)) return;
    for (const node of voice.nodes) node.disconnect();
    this.finish(session);
  }

  play(session, source, nodes, time, duration) {
    const voice = { source, nodes: [source, ...nodes] };
    session.voices.add(voice);
    source.onended = () => this.disconnectVoice(session, voice);
    source.start(time);
    source.stop(time + duration);
  }

  tone(session, time, duration, type, from, to, volume) {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    oscillator.connect(gain);
    gain.connect(session.limiter);
    this.play(session, oscillator, [gain], time, duration);
  }

  noiseBuffer() {
    if (this.noise) return this.noise;
    const buffer = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.25), this.context.sampleRate);
    const samples = buffer.getChannelData(0);
    let seed = 173;
    for (let i = 0; i < samples.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      samples[i] = seed / 2147483648 - 1;
    }
    this.noise = buffer;
    return buffer;
  }

  percussion(session, time, duration, cutoff, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.noiseBuffer();
    filter.type = 'highpass';
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(session.limiter);
    this.play(session, source, [filter, gain], time, duration);
  }

  tick(session, time, accent) {
    const pitch = accent ? 1320 : 880;
    this.tone(session, time, 0.06, 'sine', pitch, pitch, accent ? 0.16 : 0.1);
  }

  step(session, index, time) {
    const part = this.arrangement;
    const position = index % 16;
    const bar = Math.floor(index / 16);
    const root = part.root + part.chords[bar % part.chords.length];
    if (part.kick.includes(position)) {
      this.tone(session, time, 0.18, 'sine', 150, 45, 0.42);
    }
    if (position === 4 || position === 12) {
      this.percussion(session, time, 0.12, 1200, 0.18);
    }
    this.percussion(session, time, 0.035, 7000, position % 2 ? 0.055 : 0.075);
    if (part.bass.includes(position)) {
      const pitch = frequency(root + (position === 6 || position === 14 ? 7 : 0));
      this.tone(session, time, Math.min(0.18, this.secondsPerBeat * 0.4), 'triangle', pitch, pitch, 0.2);
    }
    if (position === 0 || position === 8) {
      for (const interval of [0, 3, 7]) {
        const pitch = frequency(root + 12 + interval);
        this.tone(session, time, 0.15, 'triangle', pitch, pitch, 0.045);
      }
    }
    const note = part.lead[position];
    if (note !== null) {
      const pitch = frequency(root + 24 + note);
      this.tone(session, time, Math.min(0.16, this.secondsPerBeat * 0.35), part.wave, pitch, pitch, 0.045);
    }
  }
}