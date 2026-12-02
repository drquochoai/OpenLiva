// AudioWorklet: trộn mono, hạ tần số về 16 kHz (lọc trung bình theo cửa sổ), đóng gói PCM16LE
// thành khung 40 ms và tính RMS/clipping cho VU meter. Không gom audio theo khoảng lặng.
// 40 ms (trước 100 ms): mẫu đầu khung chờ trung bình 20 ms thay vì 50 ms trước khi được gửi → giọng dịch sớm hơn ~30 ms.

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.frameSamples = 640; // 40 ms @ 16 kHz
    this.out = new Int16Array(this.frameSamples);
    this.outPos = 0;
    this.acc = 0;
    this.accCount = 0;
    this.phase = 0;
    this.sumSq = 0;
    this.peak = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channels = input.length;
    const len = input[0].length;
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < channels; c++) s += input[c][i];
      s /= channels;
      this.acc += s;
      this.accCount++;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.accCount));
        this.acc = 0;
        this.accCount = 0;
        this.out[this.outPos++] = v < 0 ? v * 32768 : v * 32767;
        this.sumSq += v * v;
        const a = Math.abs(v);
        if (a > this.peak) this.peak = a;
        if (this.outPos === this.frameSamples) this.flush();
      }
    }
    return true;
  }

  flush() {
    const buf = this.out.slice(0, this.outPos).buffer;
    const rms = Math.sqrt(this.sumSq / Math.max(1, this.outPos));
    this.port.postMessage({ pcm: buf, rms, clipping: this.peak >= 0.99 }, [buf]);
    this.outPos = 0;
    this.sumSq = 0;
    this.peak = 0;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
