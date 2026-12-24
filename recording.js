(function(root) {
  class RecordingProblem extends Error {
    constructor(message) { super(message); this.name = 'RecordingProblem'; }
  }
  function analyzeWav(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const text = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
    if (bytes.length < 12 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new RecordingProblem('The microphone produced an invalid recording.');
    let rate, channels, pcm;
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const size = view.getUint32(offset + 4, true), start = offset + 8;
      if (start + size > bytes.length) throw new RecordingProblem('The microphone recording is incomplete.');
      if (text(offset, 4) === 'fmt ') {
        if (size < 16 || view.getUint16(start, true) !== 1 || view.getUint16(start + 14, true) !== 16) throw new RecordingProblem('The microphone recording must be 16-bit PCM.');
        channels = view.getUint16(start + 2, true); rate = view.getUint32(start + 4, true);
      } else if (text(offset, 4) === 'data') pcm = [start, size];
      offset = start + size + (size % 2);
    }
    if (!rate || !channels || !pcm || pcm[1] % (2 * channels)) throw new RecordingProblem('The microphone recording has invalid audio data.');
    let peak = 0, sum = 0;
    const count = pcm[1] / 2;
    for (let i = 0; i < count; i++) {
      const value = view.getInt16(pcm[0] + i * 2, true) / 32768;
      peak = Math.max(peak, Math.abs(value)); sum += value * value;
    }
    return { secs: count / channels / rate, peak, rms: count ? Math.sqrt(sum / count) : 0 };
  }
  function checkSignal(signal) {
    if (signal.peak < 0.0003 && signal.rms < 0.0001) throw new RecordingProblem('No usable audio was recorded. The selected microphone may have lost its connection; this does not necessarily mean it is muted.');
  }
  function checkTranscript(result) {
    if (!result || typeof result.text !== 'string') throw new RecordingProblem('The transcription service returned an invalid response.');
    const segments = Array.isArray(result.segments) ? result.segments : [];
    const unreliable = segments.length > 0 && segments.every(s =>
      (typeof s.no_speech_prob === 'number' && s.no_speech_prob > 0.8) ||
      (typeof s.avg_logprob === 'number' && s.avg_logprob < -1));
    const text = result.text.trim();
    if (!text || unreliable) throw new RecordingProblem('The transcription looks unreliable. Nothing was pasted. Reconnect the microphone and try again.');
    return text;
  }
  const api = { RecordingProblem, analyzeWav, checkSignal, checkTranscript };
  if (typeof module !== 'undefined') module.exports = api;
  else root.VozRecording = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
