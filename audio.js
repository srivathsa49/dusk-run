"use strict";

class DuskAudio {
  enabled = true;
  running = false;
  context = null;
  music = null;
  nextBeat = 0;
  beat = 0;
  soundtrack = "built-in";

  setSoundtrack(mode) {
    this.soundtrack = mode;
    if (this.music && mode === "built-in") this.nextBeat = this.context.currentTime + .08;
  }

  unlock() {
    if (!window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = .6;
      this.master.connect(this.context.destination);
      this.windBuffer = this.noiseBuffer(6, true);
      this.gravelBuffer = this.noiseBuffer(.24, false);
    }
    if (this.context.state === "suspended") this.context.resume().catch(() => {});
    if (this.running && !this.music) this.beginMusic();
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.windLevel && !enabled) {
      this.windLevel.gain.setTargetAtTime(0, this.context.currentTime, .035);
    }
  }

  setRunning(running) {
    this.running = running;
    if (!running) this.stopMusic();
    else if (this.context && !this.music) this.beginMusic();
  }

  beginMusic() {
    this.music = this.context.createGain();
    const now = this.context.currentTime;
    this.music.gain.setValueAtTime(0, now);
    this.music.gain.linearRampToValueAtTime(.76, now + .35);
    this.music.connect(this.master);
    this.nextBeat = now + .12;
    this.beat = 0;
    this.wind = this.context.createBufferSource();
    this.wind.buffer = this.windBuffer;
    this.wind.loop = true;
    this.windLevel = this.context.createGain();
    this.windLevel.gain.value = this.enabled ? .43 : 0;
    this.windPan = this.context.createStereoPanner();
    this.wind.connect(this.windPan).connect(this.windLevel).connect(this.music);
    this.nextGust = now;
    this.wind.start(now);
    this.tick();
  }

  stopMusic() {
    if (!this.music) return;
    const oldMusic = this.music;
    oldMusic.gain.cancelScheduledValues(this.context.currentTime);
    oldMusic.gain.setTargetAtTime(0, this.context.currentTime, .04);
    this.wind.stop(this.context.currentTime + .27);
    this.wind = null;
    setTimeout(() => oldMusic.disconnect(), 300);
    this.music = null;
  }

  noiseBuffer(seconds, wind) {
    const sampleRate = this.context.sampleRate;
    const length = Math.round(sampleRate * seconds);
    const buffer = this.context.createBuffer(1, length, sampleRate);
    const samples = buffer.getChannelData(0);
    let gust = 0;
    for (let index = 0; index < length; index += 1) {
      const white = Math.random() * 2 - 1;
      gust += (white - gust) * .017;
      const fraction = index / length;
      const envelope = wind ? (.42 + .34 * Math.sin(fraction * Math.PI * 2 - .5)) * 3.7
        : Math.min(1, fraction * 28) * (1 - fraction) ** 3;
      const seam = wind ? Math.min(1, fraction * 120, (1 - fraction) * 120) : 1;
      samples[index] = (wind ? gust : gust*.5 + white*.5) * envelope * seam;
    }
    return buffer;
  }

  gravel(sliding, when = this.context.currentTime, loudness = 1, cutoff = sliding ? 1240 : 790) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const level = this.context.createGain();
    source.buffer = this.gravelBuffer;
    source.playbackRate.value = (sliding ? .83 : 1.35) + Math.random() * .34;
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    level.gain.value = (sliding ? .21 : .155) * loudness;
    source.connect(filter).connect(level).connect(this.master);
    source.start(when);
  }

  voice(destination, start, from, to, duration, volume, waveform, attack = .025) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(from, start);
    if (from !== to) oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(envelope).connect(destination);
    oscillator.start(start);
    oscillator.stop(start + duration + .02);
  }

  tick(speed = 0, terrain = "wide") {
    if (!this.music) return;
    const now = this.context.currentTime;
    if (now >= this.nextGust) {
      const exposed = ["ledge", "climb", "slope"].includes(terrain) ? .23 : .08;
      const gust = .14 * (1 + Math.sin(now * 1.03) * Math.cos(now * .28));
      this.windLevel.gain.setTargetAtTime(this.enabled ? .36 + exposed + speed / 2600 + gust : 0, now, .25);
      this.windPan.pan.setTargetAtTime(Math.sin(now * .52) * .52, now, .4);
      this.nextGust = now + .15;
    }
    if (this.soundtrack !== "built-in") return;
    const phrase = [294, 0, 311, 349, 0, 220, 0, 0, 294, 0, 262, 220, 233, 0, 196, 0,
      294, 311, 0, 440, 349, 0, 311, 0, 277, 0, 233, 196, 0, 220, 0, 0];
    const chords = [[73.42, 110, 146.83], [77.78, 116.54, 155.56], [65.41, 98, 130.81], [69.30, 110, 138.59]];
    while (this.nextBeat < this.context.currentTime + .18) {
      const start = this.nextBeat;
      const note = phrase[this.beat % phrase.length];
      if (this.beat % 8 === 0) {
        const chord = chords[Math.floor(this.beat / 8) % chords.length];
        chord.forEach((frequency, index) => {
          this.voice(this.music, start, frequency, frequency, 5.6, index === 0 ? .14 : .042, index === 0 ? "sine" : "triangle", 1.12);
        });
      }
      if (this.beat % 4 === 0) this.voice(this.music, start, 62, 42, .7, .09, "sine");
      if (note) {
        this.voice(this.music, start, note, note, 1.45, .059, "sine", .045);
        this.voice(this.music, start + .22, note * 2, note * 2, 1.12, .017, "sine", .05);
        this.voice(this.music, start + .38, note, note, 1.65, .024, "sine", .03);
      }
      if (this.beat % 26 === 10) {
        this.voice(this.music, start, 510, 423, .39, .037, "sine", .08);
        this.voice(this.music, start + .52, 463, 376, .67, .045, "sine", .10);
        this.voice(this.music, start + .94, 460, 374, .66, .012, "sine", .14);
      }
      this.nextBeat += .55;
      this.beat += 1;
    }
  }

  effect(kind) {
    if (!this.context || !this.enabled) return;
    if (kind === "step" || kind === "grit") {
      this.gravel(kind === "grit");
      return;
    }
    if (kind === "rockfall") {
      const start = this.context.currentTime;
      this.voice(this.master, start, 94, 24, 1.25, .16, "triangle", .04);
      for (let index = 0; index < 9; index += 1) {
        this.gravel(true, start + index * .14 + Math.random() * .09, 1.45 - index * .09, 610 + Math.random() * 1450);
      }
      return;
    }
    if (kind === "goat") {
      const start = this.context.currentTime;
      this.voice(this.master, start, 390, 235, .69, .11, "triangle", .045);
      this.voice(this.master, start+.45, 448, 297, .54, .082, "sine", .09);
      return;
    }
    if (kind === "dawn") {
      const start = this.context.currentTime;
      for (const [index, note] of [1340, 1750, 1490, 1580].entries()) {
        this.voice(this.master, start + .6 + index * .26, note, note * .77, .20, .047, "sine", .028);
      }
      return;
    }
    const effects = {
      start: [240, 350, .22, .055, "sine"],
      jump: [155, 310, .14, .035, "sine"],
      slide: [158, 57, .22, .045, "triangle"],
      coin: [880, 1320, .25, .075, "sine"],
      turn: [392, 587, .17, .049, "sine"],
      crash: [105, 29, .37, .15, "triangle"]
    };
    this.voice(this.master, this.context.currentTime, ...effects[kind]);
  }
}

class LocalSoundtrack {
  constructor(status) {
    this.player = new Audio();
    this.player.preload = "metadata";
    this.player.volume = .28;
    this.status = status;
    this.files = [];
    this.index = 0;
    this.running = false;
    this.source = null;
    this.player.addEventListener("ended", () => {
      this.index = (this.index + 1) % this.files.length;
      this.load();
      this.setRunning(this.running);
    });
    this.player.addEventListener("error", () => {
      if (this.source) this.status.textContent = "This track could not play. Try an MP3 or another audio file.";
    });
  }

  setFiles(files) {
    this.files = Array.from(files);
    this.index = 0;
    this.load();
  }

  load() {
    this.player.pause();
    if (this.source) URL.revokeObjectURL(this.source);
    const file = this.files[this.index];
    this.source = file ? URL.createObjectURL(file) : null;
    if (this.source) this.player.src = this.source;
    else this.player.removeAttribute("src");
    this.status.textContent = file ? `${this.index + 1} of ${this.files.length} · ${file.name}` : "";
  }

  setRunning(running) {
    this.running = running;
    if (!running || !this.source) {
      this.player.pause();
      return;
    }
    this.player.play().catch(error => {
      if (this.running && error.name !== "AbortError") {
        this.status.textContent = "This track could not play. Try an MP3 or another audio file.";
      }
    });
  }
}
