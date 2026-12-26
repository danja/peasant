// Translate an already validated Jiggy project. Keep archive I/O outside this module.
import { extname } from 'node:path';

const quote = s => '"' + String(s ?? '').replace(/[\x00-\x1f"]/g, ' ') + '"';
const ticks = b => Math.round(b * 960);
const hex = n => n.toString(16).padStart(2, '0');
function events(c, ch) {
  const ev = [];
  for (const n of c.notes) {
    if (n.chance !== undefined) throw Error('Commit probabilistic notes before export');
    const at = ticks(n.startBeat);
    ev.push([at, 144 + ch, n.pitch, n.velocity], [Math.max(at + 1, ticks(n.startBeat + n.lengthBeats)), 128 + ch, n.pitch, 0]);
  }
  for (const m of c.controllers ?? []) {
    const bend = m.value + 8192;
    ev.push(m.controller === 'pitchBend' ? [ticks(m.atBeat), 224 + ch, bend & 127, bend >> 7] : [ticks(m.atBeat), 176 + ch, m.controller, m.value]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  ev.push([Math.max(ticks(c.lengthBeats), ev.at(-1)?.[0] ?? 0), 176 + ch, 123, 0]);
  let last = 0;
  return ev.map(([t, ...bytes]) => {
    const delta = t - last;
    last = t;
    return 'E ' + delta + ' ' + bytes.map(hex).join(' ');
  });
}
function clock(p) {
  const t = p.transport;
  if (t.signaturePoints.length) throw Error('Meter changes require a dedicated tempo map');
  const env = p.envelopes.find(e => e.target.kind === 'tempo' && e.points.length);
  if (env?.points.slice(0, -1).some(pt => pt.curve !== 'step')) throw Error('Only stepped tempo automation is supported');
  const points = env ? env.points.map(pt => ({
    atBeat: pt.atBeat,
    bpm: pt.value
  })) : t.tempoPoints;
  if (points[0].atBeat !== 0) throw Error('Start the tempo map at beat zero');
  const sec = beat => points.reduce((s, pt, i) => s + Math.max(0, Math.min(beat, points[i + 1]?.atBeat ?? beat) - pt.atBeat) * 60 / pt.bpm, 0);
  const header = ['TEMPO ' + points[0].bpm + ' ' + t.beatsPerBar + ' ' + t.beatUnit];
  if (points.length > 1) header.push('<TEMPOENVEX', 'ACT 1 -1', ...points.map(pt => 'PT ' + sec(pt.atBeat) + ' ' + pt.bpm + ' 1'), '>');
  return {
    sec,
    header
  };
}
function masterBus(p, sec) {
  const {
    gain,
    pan,
    muted
  } = p.master;
  const lines = ['<TRACK', 'NAME "Jiggy master"', 'ISBUS 1 1', 'VOLPAN ' + gain + ' ' + pan + ' -1 -1 1', 'MUTESOLO ' + Number(muted) + ' 0 0'];
  for (const e of p.envelopes) {
    if (!e.points.length || e.target.kind === 'tempo') continue;
    const volume = e.target.kind === 'masterGain';
    if (!volume && e.target.kind !== 'masterPan') throw Error('Plugin automation requires rendering to audio');
    lines.push(volume ? '<VOLENV2' : '<PANENV2', 'ACT 1 -1', 'VIS 1 1 1', 'VOLTYPE 0');
    const pts = e.points[0].atBeat === 0 ? e.points : [{
      ...e.points[0],
      atBeat: 0
    }, ...e.points];
    for (const pt of pts) {
      if (pt.curve === 'smooth') throw Error('Convert smooth automation to linear segments first');
      lines.push('PT ' + sec(pt.atBeat) + ' ' + (volume ? pt.value : -pt.value) + ' ' + Number(pt.curve === 'step'));
    }
    lines.push('>');
  }
  lines.push('>');
  return lines;
}
export function translate({
  project: p,
  media,
  iri
}, channels = {}) {
  if (p.nodes.length || p.sends.length || p.tracks.some(t => t.output || t.routedAudioMuted || t.renderLatencySeconds)) throw Error('Bounce plugins, sends and buses to plain audio tracks first');
  if (p.launcherClips.length || p.clips.some(c => c.loopBeats)) throw Error('Place scenes and expand clip loops before export');
  const files = new Map(),
    assets = new Map();
  for (const [name, bytes] of media) assets.set(new URL(name, iri).href, bytes);
  const {
    sec,
    header
  } = clock(p);
  const out = ['<REAPER_PROJECT 0.1 "7.0/linux-x86_64" 0', ...header, 'SAMPLERATE 48000 1 0', 'PANLAW 1', 'ZOOM 6 0 0', 'RIPPLE 0 0'];
  const marks = [];
  p.markers.forEach((m, i) => marks.push([i + 1, sec(m.atBeat), m.label, 0]));
  p.regions.forEach((r, i) => {
    const id = i + 1 + p.markers.length;
    marks.push([id, sec(r.startBeat), r.label, 1], [id, sec(r.startBeat + r.lengthBeats), '', 1]);
  });
  for (const [id, s, name, flag] of marks.sort((a, b) => a[1] - b[1])) out.push('MARKER ' + id + ' ' + s + ' ' + quote(name) + ' ' + flag + ' 0 1 B');
  const bus = p.envelopes.some(e => e.target.kind !== 'tempo' && e.points.length);
  if (bus) out.push(...masterBus(p, sec));else out.push('MASTER_VOLUME ' + p.master.gain + ' ' + p.master.pan + ' -1 -1 1', 'MASTERMUTESOLO ' + Number(p.master.muted));
  const tracks = p.tracks;
  for (const [i, t] of tracks.entries()) {
    const ch = channels[t.id] ?? 0;
    if (!Number.isInteger(ch) || ch < 0 || ch > 15) throw Error('Invalid MIDI channel');
    const {
      gain,
      pan,
      muted,
      soloed
    } = t.channel;
    out.push('<TRACK', 'NAME ' + quote(t.label || t.id), 'VOLPAN ' + gain + ' ' + pan + ' -1 -1 1', 'MUTESOLO ' + Number(muted) + ' ' + Number(soloed) + ' 0');
    if (bus && i === tracks.length - 1) out.push('ISBUS 2 -1');
    for (const c of p.clips.filter(c => c.track === t.id)) {
      const a = c.startBeat,
        b = a + c.lengthBeats;
      out.push('<ITEM', 'POSITION ' + sec(a), 'LENGTH ' + (sec(b) - sec(a)), 'NAME ' + quote(c.label || t.label || c.id), 'MUTE ' + Number(c.muted) + ' 0', 'LOOP 0', 'FADEIN 0 ' + (sec(a + (c.fadeInBeats || 0)) - sec(a)) + ' 0 1 0 0 0', 'FADEOUT 0 ' + (sec(b) - sec(b - (c.fadeOutBeats || 0))) + ' 0 1 0 0 0');
      if (c.kind === 'audio') {
        if (!assets.has(c.source)) throw Error('Missing audio for ' + c.id + '. Save a ZIP including media.');
        const ext = extname(new URL(c.source).pathname).toLowerCase();
        if (!['.wav', '.wave'].includes(ext)) throw Error('Use WAV sources for ' + c.id);
        if (!files.has(c.source)) files.set(c.source, {
          name: 'Audio/source-' + (files.size + 1) + '.wav',
          bytes: assets.get(c.source)
        });
        out.push('SOFFS ' + (c.offsetSeconds || 0), '<SOURCE WAVE', 'FILE ' + quote(files.get(c.source).name));
      } else out.push('<SOURCE MIDI', 'HASDATA 1 960 QN', ...events(c, ch));
      out.push('>', '>');
    }
    out.push('>');
  }
  out.push('>');
  let depth = 0;
  const text = out.map(line => {
    if (line === '>') depth--;
    const s = '  '.repeat(depth) + line;
    if (line.startsWith('<')) depth++;
    return s;
  }).join('\n') + '\n';
  return {
    text,
    files
  };
}
