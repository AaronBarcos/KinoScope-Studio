import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  canEncodeAudio,
  canEncodeVideo,
  type InputAudioTrack,
} from 'mediabunny';
import { fadeAt, type RenderEvent, type RenderRequest, type Timeline } from './montage';

const rate = 48000;
const audioConfig = { sampleRate: rate, numberOfChannels: 2, bitrate: 160000 };
const send = (event: RenderEvent) => self.postMessage(event);
const openMedia = (blob: Blob) =>
  new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });

// Read one compressed track sequentially. Carry the last decoded packet across
// output blocks instead of allocating an AudioBuffer for an entire film.
function reader(
  track: InputAudioTrack,
  from: number,
  at: number,
  length: number,
  gain: number,
  overlay: boolean
) {
  const samples = new AudioSampleSink(track).samples(from, from + length);
  let sample: AudioSample | undefined;
  let done = false;
  const first = Math.round(at * rate);
  const last = Math.round((at + length) * rate);
  return {
    async mix(data: Float32Array, offset: number, timeline: Timeline) {
      const start = Math.max(first, offset);
      const stop = Math.min(last, offset + data.length / 2);
      if (stop <= start || done) return;
      while (!done) {
        if (!sample) {
          const next = await samples.next();
          if (next.done) {
            done = true;
            break;
          }
          sample = next.value;
        }
        const origin = (sample.timestamp - from + at) * rate;
        const end = Math.round(origin + sample.duration * rate);
        if (Math.round(origin) >= stop) break;
        const planes = [];
        for (let ch = 0; ch < Math.min(2, sample.numberOfChannels); ch++) {
          const pcm = new Float32Array(sample.numberOfFrames);
          sample.copyTo(pcm, { planeIndex: ch, format: 'f32-planar' });
          planes.push(pcm);
        }
        for (let i = Math.max(start, Math.round(origin)); i < Math.min(end, stop); i++) {
          const x = Math.max(0, ((i - origin) * sample.sampleRate) / rate);
          const j = Math.min(sample.numberOfFrames - 1, Math.floor(x));
          const k = Math.min(sample.numberOfFrames - 1, j + 1);
          const ramp = overlay
            ? Math.min(1, (i - first) / (rate * 0.025), (last - i) / (rate * 0.15))
            : fadeAt(timeline, i / rate);
          for (let ch = 0; ch < 2; ch++) {
            const plane = planes[ch] ?? planes[0];
            data[(i - offset) * 2 + ch] +=
              (plane[j] + (plane[k] - plane[j]) * (x - j)) * gain * ramp;
          }
        }
        if (end > stop) break;
        sample.close();
        sample = undefined;
      }
    },
    async close() {
      sample?.close();
      await samples.return();
    },
  };
}

async function render(job: RenderRequest) {
  const input = openMedia(job.file);
  const inputs = [input];
  const readers: ReturnType<typeof reader>[] = [];
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video || !(await video.canDecode()) || (audio && !(await audio.canDecode()))) {
      throw new Error('No se puede leer el original. Prueba con un MP4 H.264 y audio AAC.');
    }
    const duration = await video.computeDuration();
    const width = Math.ceil((await video.getDisplayWidth()) / 2) * 2;
    const height = Math.ceil((await video.getDisplayHeight()) / 2) * 2;
    const measured = (await video.computePacketStats(120)).averagePacketRate;
    const fps = Number.isFinite(measured) && measured >= 1 ? Math.min(60, measured) : 30;
    const bitrate = Math.min(
      50000000,
      Math.max(1500000, Math.round(width * height * fps * 0.16))
    );
    if (
      !(await canEncodeVideo('avc', { width, height, bitrate, frameRate: fps })) ||
      !(await canEncodeAudio('aac', audioConfig)) ||
      !navigator.storage?.getDirectory
    ) {
      throw new Error(
        'Este equipo no admite esta salida MP4 (H.264 y AAC). Prueba Chrome o Edge actualizado en Mac o Windows.'
      );
    }
    const dir = await navigator.storage.getDirectory();
    const { timeline, tempName } = job;
    if (!timeline || !tempName) {
      send({ type: 'ready', info: { duration, width, height, fps } });
      return;
    }
    if (audio) {
      for (const part of timeline.segments) {
        readers.push(
          reader(audio, part.from, part.at, part.until - part.from, job.volume, false)
        );
      }
    }
    for (const cue of timeline.cues) {
      const extra = openMedia(cue.asset);
      inputs.push(extra);
      const track = await extra.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode()))
        throw new Error('Pista de audio incompatible. Prueba WAV o MP3.');
      const start = await track.getFirstTimestamp();
      const available = (await track.computeDuration()) - start;
      readers.push(
        reader(track, start, cue.at, Math.min(cue.length, available), cue.gain, true)
      );
    }
    const file = await dir.getFileHandle(tempName, { create: true });
    const stream = await file.createWritable();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target: new StreamTarget(stream, { chunked: true }),
    });
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No se pudo preparar el lienzo de vídeo.');
    const frames = new CanvasSource(canvas, { codec: 'avc', bitrate });
    output.addVideoTrack(frames, { frameRate: fps });
    const sound = readers.length
      ? new AudioSampleSource({ codec: 'aac', bitrate: audioConfig.bitrate })
      : null;
    if (sound) output.addAudioTrack(sound);
    await output.start();
    const sink = new CanvasSink(video, { width, height, fit: 'contain', poolSize: 3 });
    let audioCursor = 0;
    let progress = -1;
    const first = await video.getFirstTimestamp();
    for (const part of timeline.segments) {
      const startFrame = Math.ceil(part.at * fps - 1e-7);
      const endFrame = Math.ceil((part.at + (part.until - part.from)) * fps - 1e-7);
      function* timestamps() {
        for (let n = startFrame; n < endFrame; n++)
          yield Math.max(first, part.from + (n / fps - part.at));
      }
      let n = startFrame;
      for await (const frame of sink.canvasesAtTimestamps(timestamps())) {
        if (!frame) throw new Error('No se pudo leer un fotograma del original.');
        const time = n / fps;
        const until = Math.min((n + 1) / fps, timeline.duration);
        ctx.fillStyle = 'black';
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = fadeAt(timeline, time);
        ctx.drawImage(frame.canvas, 0, 0, width, height);
        ctx.globalAlpha = 1;
        await frames.add(time, until - time);
        const limit = Math.round(until * rate);
        if (sound && limit > audioCursor) {
          const data = new Float32Array((limit - audioCursor) * 2);
          for (const layer of readers) await layer.mix(data, audioCursor, timeline);
          for (let i = 0; i < data.length; i++) data[i] = Math.min(1, Math.max(-1, data[i]));
          const chunk = new AudioSample({
            data,
            format: 'f32',
            sampleRate: rate,
            numberOfChannels: 2,
            timestamp: audioCursor / rate,
          });
          try {
            await sound.add(chunk);
          } finally {
            chunk.close();
          }
          audioCursor = limit;
        }
        const pct = Math.floor((time * 100) / timeline.duration);
        if (pct !== progress) {
          progress = pct;
          send({ type: 'progress', fraction: pct / 100 });
        }
        n++;
      }
      if (n !== endFrame) throw new Error('No se pudo completar el fragmento.');
    }
    await output.finalize();
    send({ type: 'complete', file: await file.getFile() });
  } finally {
    for (const r of readers) await r.close();
    for (const i of inputs) i.dispose();
  }
}

self.onmessage = (e: MessageEvent<RenderRequest>) => {
  render(e.data).catch((err) =>
    send({
      type: 'error',
      message:
        err?.name === 'QuotaExceededError'
          ? 'No hay espacio local suficiente para crear el MP4.'
          : err instanceof Error
            ? err.message
            : 'Error al preparar el montaje.',
    })
  );
};
