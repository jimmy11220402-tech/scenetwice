(function () {
  "use strict";

  const { FPS, SAMPLE, fingerprint, findScenes, repeatedSeconds } = window.SceneTwice;
  const STRIP = 14; // pictures in the film strip
  const $ = (id) => document.getElementById(id);

  let newClip = null;
  let oldClips = [];
  let busy = false;

  // ---- Reading video files ----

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

  // Just after a video opens, "seeked" can arrive while the first frame is still
  // the one on show. For pictures, wait until the frame we asked for is there.
  async function jump(video, seconds) {
    let ready;
    const shown = new Promise((resolve) => { ready = resolve; });
    const timer = setTimeout(ready, 500); // a hidden tab shows no frames
    const look = (now, frame) => {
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

  async function readClip(clip, onProgress) {
    if (clip.prints) return;
    const video = await open(clip.file);
    try {
      clip.duration = video.duration;
      const count = Math.max(1, Math.floor(video.duration * FPS));
      const frames = [];
      const strip = [];
      for (let n = 0; n < count; n++) {
        await seek(video, Math.min(n / FPS + 0.01, video.duration));
        frames.push(greyFrame(video));
        if (n >= (strip.length * count) / STRIP) strip.push(snapshot(video, 160));
        onProgress((n + 1) / count);
      }
      clip.strip = strip;
      clip.prints = fingerprint(frames);
    } finally {
      close(video);
    }
  }

  async function picture(clip, seconds) {
    const video = await open(clip.file);
    try {
      await jump(video, Math.min(seconds, Math.max(0, clip.duration - 0.05)));
      return snapshot(video, 640);
    } finally {
      close(video);
    }
  }

  // ---- Choosing videos ----

  const looksLikeVideo = (file) =>
    file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(file.name);

  const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

  function addClip(file) {
    const clip = { file, name: file.name, problem: "", poster: null };
    open(file)
      .then(async (video) => {
        await jump(video, Math.min(0.5, video.duration / 2));
        clip.poster = snapshot(video, 320);
        close(video);
      })
      .catch((error) => { clip.problem = `Can't use this one: ${error.message}.`; })
      .finally(drawLists);
    return clip;
  }

  function setNew(files) {
    const file = [...files].find(looksLikeVideo);
    if (busy || !file) return;
    newClip = addClip(file);
    changed();
  }

  function addOld(files) {
    if (busy) return;
    for (const file of [...files].filter(looksLikeVideo)) {
      if (!oldClips.some((c) => sameFile(c.file, file))) oldClips.push(addClip(file));
    }
    changed();
  }

  function clipCard(clip, remove) {
    const card = document.createElement("figure");
    card.className = "clip";
    card.append(clip.poster || document.createElement("canvas"));
    const caption = document.createElement("figcaption");
    caption.textContent = clip.name;
    caption.title = clip.name;
    card.append(caption);
    if (clip.problem) {
      const problem = document.createElement("figcaption");
      problem.className = "bad";
      problem.textContent = clip.problem;
      card.append(problem);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Remove";
    button.setAttribute("aria-label", `Remove ${clip.name}`);
    button.disabled = busy;
    button.addEventListener("click", remove);
    card.append(button);
    return card;
  }

  function drawLists() {
    $("new-list").replaceChildren(...(newClip ? [clipCard(newClip, () => { newClip = null; changed(); })] : []));
    $("old-list").replaceChildren(
      ...oldClips.map((clip) => clipCard(clip, () => { oldClips = oldClips.filter((c) => c !== clip); changed(); }))
    );
    $("new-slot").querySelector("span").textContent = newClip ? "Choose a different one" : "Choose the new video";
    $("old-slot").querySelector("span").textContent = oldClips.length ? "Add more" : "Add older videos";
    $("check").disabled = busy || !newClip || !!newClip.problem || !oldClips.some((c) => !c.problem);
    for (const id of ["new-input", "old-input", "sensitivity", "shortest"]) $(id).disabled = busy;
  }

  function changed() {
    $("results").hidden = true;
    $("status").textContent =
      newClip && oldClips.length ? "Ready to check."
      : newClip ? "Now add at least one older video."
      : oldClips.length ? "Now choose the new video."
      : "Add a new video and at least one older video.";
    drawLists();
  }

  for (const [input, slot, take] of [["new-input", "new-slot", setNew], ["old-input", "old-slot", addOld]]) {
    $(input).addEventListener("change", (event) => {
      take(event.target.files);
      event.target.value = "";
    });
    const bin = $(slot).parentElement;
    bin.addEventListener("dragover", (event) => { event.preventDefault(); bin.classList.add("over"); });
    bin.addEventListener("dragleave", () => bin.classList.remove("over"));
    bin.addEventListener("drop", (event) => {
      event.preventDefault();
      bin.classList.remove("over");
      take(event.dataTransfer.files);
    });
  }
  // A video dropped beside the boxes must not replace the page
  for (const type of ["dragover", "drop"]) window.addEventListener(type, (event) => event.preventDefault());

  // ---- Checking ----

  const clock = (seconds) => {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  };
  const range = (from, to) => `${clock(from)} to ${clock(Math.max(to, from + 1))}`;
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

  async function check() {
    busy = true;
    $("results").hidden = true;
    $("progress").hidden = false;
    drawLists();
    const olds = oldClips.filter((c) => !c.problem && !sameFile(c.file, newClip.file));
    const all = [newClip, ...olds];
    let done = 0;
    try {
      if (!olds.length) throw new Error("the older video is the same file as the new one");
      for (const clip of all) {
        $("status").textContent = `Looking through ${clip.name} (${done + 1} of ${all.length})`;
        try {
          await readClip(clip, (part) => { $("progress").value = (done + part) / all.length; });
        } catch (error) {
          clip.problem = `Can't use this one: ${error.message}.`;
          if (clip === newClip) throw error;
        }
        done++;
      }
      $("status").textContent = "Comparing scenes";
      const found = [];
      const readable = olds.filter((c) => c.prints);
      if (!readable.length) throw new Error("none of the older videos could be read");
      for (const clip of readable) {
        for (const scene of await findScenes(newClip.prints, clip.prints, $("sensitivity").value, Number($("shortest").value))) found.push({ clip, ...scene });
      }
      found.sort((a, b) => a.newStart - b.newStart);
      await show(found, readable.length);
      const skipped = oldClips.length - readable.length;
      $("status").textContent = skipped ? `Done. ${plural(skipped, "older video")} couldn't be checked.` : "Done.";
    } catch (error) {
      $("status").textContent = `The check stopped: ${error.message}.`;
    } finally {
      busy = false;
      $("progress").hidden = true;
      $("progress").value = 0;
      drawLists();
    }
  }

  function sceneFigure(canvas, times, name) {
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    const strong = document.createElement("strong");
    strong.textContent = times;
    caption.append(strong, name);
    figure.append(canvas, caption);
    return figure;
  }

  async function show(found, checked) {
    const length = newClip.prints.count / FPS;
    const strip = $("strip");
    strip.replaceChildren(...newClip.strip);
    const items = [];
    for (const scene of found) {
      const mark = document.createElement("div");
      mark.className = "mark";
      mark.style.left = `${(scene.newStart / length) * 100}%`;
      mark.style.width = `${((scene.newEnd - scene.newStart) / length) * 100}%`;
      strip.append(mark);

      const item = document.createElement("li");
      item.append(
        sceneFigure(await picture(newClip, (scene.newStart + scene.newEnd) / 2), range(scene.newStart, scene.newEnd), "New video"),
        sceneFigure(await picture(scene.clip, (scene.oldStart + scene.oldEnd) / 2), range(scene.oldStart, scene.oldEnd), scene.clip.name)
      );
      items.push(item);
    }
    $("scenes").replaceChildren(...items);
    $("results").className = found.length ? "found" : "clear";
    $("summary").textContent = found.length ? `${plural(found.length, "repeated scene")} found` : "No repeated scenes found";
    $("detail").textContent = found.length
      ? `${Math.round(repeatedSeconds(found))} of ${plural(Math.round(length), "second")} already appear in your older videos.`
      : `Checked against ${plural(checked, "older video")}.`;
    $("results").hidden = false;
    $("summary").focus();
  }

  $("check").addEventListener("click", check);
  drawLists();
})();
