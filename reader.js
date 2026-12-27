// Reads video files in the browser: grey frames for matching, and pictures to look at.
(function (root) {
  "use strict";

  const { FPS, SAMPLE, fingerprint } = root.SceneTwice;
  const STRIP = 14; // pictures in the film strip
  const SPEED = 8; // how fast a video is played while reading it
  const CLOSE = 0.07; // seconds a frame may be away from the moment we want
  const STALL = 3000; // ms without a new frame before we stop playing and jump instead

  function once(video, event, action) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => done(reject, new Error("it took too long to open")), 20000);
      const good = () => done(resolve);
      const bad = () => done(reject, new Error("this browser can't play it"));
      function done(settle, value) {
        clearTimeout(timer);
        video.removeEventListener(event, good);
        video.removeEventListener("error", bad);
        settle(value);
      }
      video.addEventListener(event, good);
      video.addEventListener("error", bad);
      action();
    });
  }

  const seek = (video, seconds) =>
    once(video, "seeked", () => { video.currentTime = seconds; });

  // "seeked" can arrive while the frame before the jump is still the one on show.
  // Wait until the frame we asked for is there. A covered window shows no frames,
  // so after one wait for nothing the next ones are short.
  let patience = 500;

  async function jump(video, seconds) {
    let ready;
    const shown = new Promise((resolve) => { ready = resolve; });
    const timer = setTimeout(() => { patience = 30; ready(); }, patience);
    const look = (now, frame) => {
      patience = 500;
      if (Math.abs(frame.mediaTime - seconds) < 0.3) ready();
      else video.requestVideoFrameCallback(look);
    };
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(look);
    await seek(video, seconds);
    await shown;
    clearTimeout(timer);
  }

  async function open(file) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    await once(video, "loadeddata", () => { video.src = URL.createObjectURL(file); });
    if (!video.videoWidth) throw new Error("it has no picture");
    // Some recordings only learn their length once you jump to the end
    if (!Number.isFinite(video.duration)) await seek(video, 1e7);
    return video;
  }

  function close(video) {
    URL.revokeObjectURL(video.src);
    video.removeAttribute("src");
    video.load();
  }

  function snapshot(video, height) {
    const canvas = document.createElement("canvas");
    canvas.height = Math.min(height, video.videoHeight);
    canvas.width = Math.max(1, Math.round((canvas.height * video.videoWidth) / video.videoHeight));
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  // Draw at 3x the size and average, which gives steadier results than one big shrink
  const BIG = SAMPLE * 3;
  const scratch = document.createElement("canvas");
  scratch.width = scratch.height = BIG;
  const pen = scratch.getContext("2d", { willReadFrequently: true });

  function greyFrame(video) {
    pen.drawImage(video, 0, 0, BIG, BIG);
    const { data } = pen.getImageData(0, 0, BIG, BIG);
    const grey = new Float32Array(SAMPLE * SAMPLE);
    for (let y = 0; y < BIG; y++) {
      const row = Math.floor(y / 3) * SAMPLE;
      for (let x = 0; x < BIG; x++) {
        const at = (y * BIG + x) * 4;
        const light = 0.299 * data[at] + 0.587 * data[at + 1] + 0.114 * data[at + 2];
        grey[row + Math.floor(x / 3)] += light / 9;
      }
    }
    return grey;
  }

  const momentOf = (n) => n / FPS + 0.01;

  // Play the video fast and keep the frame nearest each moment we want. Much
  // quicker than jumping, but it can miss some, and it needs a visible tab.
  function skim(video, count, keep) {
    return new Promise((resolve, reject) => {
      const nearest = [];
      let timer;
      const stop = (settle, value) => {
        clearTimeout(timer);
        video.removeEventListener("ended", end);
        video.pause();
        settle(value);
      };
      const end = () => stop(resolve);
      const wait = () => { clearTimeout(timer); timer = setTimeout(end, STALL); };
      const look = (now, frame) => {
        try {
          const n = Math.round((frame.mediaTime - 0.01) * FPS);
          const away = Math.abs(frame.mediaTime - momentOf(n));
          if (n < count && away <= CLOSE && !(nearest[n] <= away)) {
            nearest[n] = away;
            keep(n);
          }
        } catch (error) {
          return stop(reject, error);
        }
        wait();
        if (!video.ended && !video.paused) video.requestVideoFrameCallback(look);
      };
      video.addEventListener("ended", end);
      video.requestVideoFrameCallback(look);
      wait();
      try {
        video.playbackRate = SPEED;
        video.play().catch(end);
      } catch {
        end(); // this browser won't play at that speed
      }
    });
  }

  // Fills in clip.prints, clip.strip and clip.duration. onProgress may throw to stop.
  async function readClip(clip, onProgress, { fast = true } = {}) {
    if (clip.prints) return;
    const video = await open(clip.file);
    try {
      const duration = video.duration;
      const count = Math.max(1, Math.floor(duration * FPS));
      const inStrip = new Set(Array.from({ length: STRIP }, (_, k) => Math.floor((k * count) / STRIP)));
      const frames = new Array(count);
      const strip = new Map();
      let done = 0;
      const keep = (n) => {
        if (!frames[n]) done++;
        frames[n] = greyFrame(video);
        if (inStrip.has(n)) strip.set(n, snapshot(video, 160));
        onProgress(done / count);
      };
      if (fast && video.requestVideoFrameCallback && !document.hidden) await skim(video, count, keep);
      const move = done ? jump : seek;
      for (let n = 0; n < count; n++) {
        if (frames[n]) continue;
        await move(video, Math.min(momentOf(n), duration));
        keep(n);
      }
      clip.duration = duration;
      clip.strip = [...strip.keys()].sort((a, b) => a - b).map((n) => strip.get(n));
      clip.prints = fingerprint(frames);
    } finally {
      close(video);
    }
  }

  // wanted: [{ clip, time }]. Gives back one canvas for each, in the same order.
  async function pictures(wanted, height) {
    const out = new Array(wanted.length);
    for (const clip of new Set(wanted.map((w) => w.clip))) {
      const video = await open(clip.file);
      try {
        for (const [n, w] of wanted.entries()) {
          if (w.clip !== clip) continue;
          await jump(video, Math.min(w.time, Math.max(0, clip.duration - 0.05)));
          out[n] = snapshot(video, height);
        }
      } finally {
        close(video);
      }
    }
    return out;
  }

  async function poster(file) {
    const video = await open(file);
    try {
      await jump(video, Math.min(0.5, video.duration / 2));
      return snapshot(video, 320);
    } finally {
      close(video);
    }
  }

  root.SceneTwiceReader = { readClip, pictures, poster };
})(globalThis);
