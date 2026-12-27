(function () {
  "use strict";

  const { FPS, rank, repeatedSeconds } = window.SceneTwice;
  const { readClip, pictures, poster } = window.SceneTwiceReader;
  const { compareAll } = window.SceneTwicePool;
  const card = window.SceneTwiceCard;
  const MOST = 30; // videos in one channel check
  const ROWS = 5; // reused scenes shown before "Show more"
  const ACROSS = 8; // pictures shown for each reused scene
  const $ = (id) => document.getElementById(id);

  let mode = "new";
  let newClip = null;
  let oldClips = [];
  let busy = false;
  let stopping = false;
  let note = ""; // something to tell the person about the videos they added
  let nextId = 1;
  const compared = new Map(); // answers for pairs already compared

  const everyClip = () => (newClip ? [newClip, ...oldClips] : oldClips);

  // ---- Choosing videos ----

  const looksLikeVideo = (file) =>
    file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(file.name);

  const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

  // Opening 30 videos at once is too much for a phone, so posters take turns
  let queue = Promise.resolve();

  function addClip(file, example = false) {
    const clip = { id: nextId++, file, name: file.name, example, problem: "", poster: null };
    queue = queue.then(async () => {
      if (!everyClip().includes(clip)) return;
      try {
        clip.poster = await poster(file);
      } catch (error) {
        clip.problem = `Can't use this one: ${error.message}.`;
      }
      drawLists();
    });
    return clip;
  }

  function dropExample() {
    if (newClip?.example) newClip = null;
    oldClips = oldClips.filter((clip) => !clip.example);
  }

  function setNew(files) {
    const file = [...files].find(looksLikeVideo);
    if (busy || !file) return;
    dropExample();
    note = "";
    newClip = addClip(file);
    changed();
  }

  const leftOut = (extra) => `A channel check takes ${MOST} videos, so ${plural(extra, "video")} ${extra === 1 ? "was" : "were"} left out. `;

  function addOld(files) {
    const videos = [...files].filter(looksLikeVideo);
    if (busy) return;
    note = files.length && !videos.length ? "There are no videos in there. " : "";
    if (videos.length) dropExample();
    let extra = 0;
    for (const file of videos) {
      if (everyClip().some((c) => sameFile(c.file, file))) continue;
      if (mode === "channel" && everyClip().length >= MOST) extra++;
      else oldClips.push(addClip(file));
    }
    if (extra) note = leftOut(extra);
    changed();
  }

  // Everything in what was dropped, looking inside folders too
  async function dropped(transfer) {
    const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.some((entry) => entry.isDirectory)) return transfer.files;
    const files = [];
    async function walk(entry) {
      if (entry.isFile) return files.push(await new Promise((ok, no) => entry.file(ok, no)));
      const reader = entry.createReader();
      for (;;) {
        const some = await new Promise((ok, no) => reader.readEntries(ok, no)); // up to 100 at a time
        if (!some.length) return;
        for (const inside of some) await walk(inside);
      }
    }
    for (const entry of entries) await walk(entry);
    return files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  function clipCard(clip, remove) {
    const figure = document.createElement("figure");
    figure.className = "clip";
    figure.append(clip.poster || document.createElement("canvas"));
    const caption = document.createElement("figcaption");
    caption.textContent = clip.name;
    caption.title = clip.name;
    figure.append(caption);
    if (clip.problem) {
      const problem = document.createElement("figcaption");
      problem.className = "bad";
      problem.textContent = clip.problem;
      figure.append(problem);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Remove";
    button.setAttribute("aria-label", `Remove ${clip.name}`);
    button.disabled = busy;
    button.addEventListener("click", remove);
    figure.append(button);
    return figure;
  }

  function remove(clip) {
    if (clip === newClip) newClip = null;
    else oldClips = oldClips.filter((c) => c !== clip);
    note = "";
    changed();
  }

  function drawLists() {
    const channel = mode === "channel";
    const cards = (clips) => clips.map((clip) => clipCard(clip, () => remove(clip)));
    $("new-bin").hidden = channel;
    $("old-title").textContent = channel ? "Your videos" : "Older videos";
    $("new-list").replaceChildren(...(newClip && !channel ? cards([newClip]) : []));
    const list = channel ? everyClip().slice(0, MOST) : oldClips;
    $("old-list").replaceChildren(...cards(list));
    $("new-slot").querySelector("span").textContent = newClip ? "Choose a different one" : "Choose the new video";
    $("old-slot").querySelector("span").textContent = list.length ? "Add more" : channel ? `Add up to ${MOST} videos` : "Add older videos";
    $("check").textContent = channel ? "Check my channel" : "Find repeated scenes";
    const good = list.filter((c) => !c.problem).length;
    $("check").disabled = busy || (channel ? good < 2 : !newClip || !!newClip.problem || !good);
    $("stop").hidden = !busy;
    for (const id of ["new-input", "old-input", "folder-input", "sensitivity", "shortest", "choice", "example"]) $(id).disabled = busy;
  }

  function changed() {
    $("results").hidden = true;
    const count = mode === "channel" ? Math.min(MOST, everyClip().length) : 0;
    $("status").textContent = note + (
      everyClip().some((c) => c.example) ? "These are example videos. Add your own to replace them."
      : mode === "channel" ? (count > 1 ? `${plural(count, "video")} ready to check.` : count ? "Add at least one more video." : "Add at least two videos.")
      : newClip && oldClips.length ? "Ready to check."
      : newClip ? "Now add at least one older video."
      : oldClips.length ? "Now choose the new video."
      : "Add a new video and at least one older video.");
    drawLists();
  }

  for (const [input, take] of [["new-input", setNew], ["old-input", addOld], ["folder-input", addOld]]) {
    $(input).addEventListener("change", (event) => {
      take(event.target.files);
      event.target.value = "";
    });
  }
  for (const [slot, take] of [["new-slot", setNew], ["old-slot", addOld]]) {
    const bin = $(slot).parentElement;
    bin.addEventListener("dragover", (event) => { event.preventDefault(); bin.classList.add("over"); });
    bin.addEventListener("dragleave", () => bin.classList.remove("over"));
    bin.addEventListener("drop", async (event) => {
      event.preventDefault();
      bin.classList.remove("over");
      try {
        take(await dropped(event.dataTransfer));
      } catch {
        $("status").textContent = "That folder couldn't be opened. Try adding the videos themselves.";
      }
    });
  }
  // A video dropped beside the boxes must not replace the page
  for (const type of ["dragover", "drop"]) window.addEventListener(type, (event) => event.preventDefault());
  // Phones can't choose a folder
  $("folder").hidden = !("webkitdirectory" in HTMLInputElement.prototype) || matchMedia("(pointer: coarse)").matches;

  // You can add more than 30 older videos and then switch to the channel check
  const tooMany = () => (mode === "channel" && everyClip().length > MOST ? leftOut(everyClip().length - MOST) : "");

  for (const radio of document.getElementsByName("mode")) {
    radio.addEventListener("change", () => { mode = radio.value; note = tooMany(); changed(); });
  }

  function setMode(value) {
    mode = value;
    for (const radio of document.getElementsByName("mode")) radio.checked = radio.value === value;
  }

  // ---- The example ----

  $("example").addEventListener("click", async () => {
    $("example").disabled = true;
    try {
      if (!window.SceneTwiceExample) {
        $("status").textContent = "Getting the example";
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "example.js";
          script.onload = resolve;
          script.onerror = () => { script.remove(); reject(new Error("no example")); };
          document.body.append(script);
        });
      }
      setMode("channel");
      newClip = null;
      oldClips = window.SceneTwiceExample.map(({ name, data }) => {
        const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
        return addClip(new File([bytes], name, { type: "video/mp4", lastModified: 0 }), true);
      });
      note = "";
      changed();
      await check();
    } catch {
      $("status").textContent = "The example didn't load. Check your connection and try again.";
      drawLists();
    }
  });

  // ---- Checking ----

  const clock = (seconds) => {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  };
  const range = (from, to) => `${clock(from)} to ${clock(Math.max(to, from + 1))}`;
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const lengthOf = (clip) => clip.prints.count / FPS;
  const step = (part) => {
    if (stopping) throw new Error("stopped");
    $("progress").value = part;
  };

  // Reads every clip. A video that can't be read gets a problem and is left out.
  async function readAll(clips) {
    for (const [n, clip] of clips.entries()) {
      $("status").textContent = `Looking through ${clip.name} (${n + 1} of ${clips.length})`;
      try {
        await readClip(clip, (part) => step((0.8 * (n + part)) / clips.length));
      } catch (error) {
        if (stopping) throw error;
        clip.problem = `Can't use this one: ${error.message}.`;
      }
    }
    return clips.filter((clip) => clip.prints);
  }

  // pairs: [[clip, clip], ...]. Gives back compare()'s answer for each.
  async function comparePairs(pairs, sensitivity, shortest) {
    const key = ([a, b]) => [a.id, b.id, sensitivity, shortest].join();
    const left = pairs.filter((pair) => !compared.has(key(pair)));
    let done = 0;
    $("status").textContent = "Comparing scenes";
    await compareAll(left.map(([a, b]) => ({ a: a.prints, b: b.prints })), sensitivity, shortest, (n, result) => {
      compared.set(key(left[n]), result);
      done++;
      step(0.8 + (0.2 * done) / left.length);
      if (left.length > 20) $("status").textContent = `Comparing scenes (${done} of ${left.length})`;
    });
    return pairs.map((pair) => compared.get(key(pair)));
  }

  async function check() {
    busy = true;
    stopping = false;
    $("results").hidden = true;
    $("progress").hidden = false;
    drawLists();
    const settings = [$("sensitivity").value, Number($("shortest").value)];
    try {
      await queue;
      const skipped = await (mode === "channel" ? checkChannel(settings) : checkNew(settings));
      $("status").textContent = skipped ? `Done. ${plural(skipped, "video")} couldn't be checked.` : "Done.";
    } catch (error) {
      $("status").textContent = stopping ? "Stopped. Videos already looked through are remembered while this page is open." : `The check stopped: ${error.message}.`;
    } finally {
      busy = false;
      $("progress").hidden = true;
      $("progress").value = 0;
      drawLists();
    }
    if (!$("results").hidden) $("summary").focus();
  }

  async function checkNew(settings) {
    const olds = oldClips.filter((c) => !c.problem && !sameFile(c.file, newClip.file));
    if (!olds.length) throw new Error("the older video is the same file as the new one");
    const read = await readAll([newClip, ...olds]);
    if (!newClip.prints) throw new Error("the new video couldn't be read");
    const readable = read.filter((c) => c !== newClip);
    if (!readable.length) throw new Error("none of the older videos could be read");
    const answers = await comparePairs(readable.map((clip) => [newClip, clip]), ...settings);
    const found = answers.flatMap(([scenes], n) => scenes.map((scene) => ({ clip: readable[n], ...scene })));
    found.sort((a, b) => a.newStart - b.newStart);
    await showNew(found, readable.length);
    return oldClips.length - readable.length;
  }

  async function checkChannel(settings) {
    const all = everyClip().slice(0, MOST);
    const clips = await readAll(all.filter((c) => !c.problem));
    if (clips.length < 2) throw new Error("it needs at least two videos it can read");
    const pairs = [];
    for (let a = 0; a < clips.length; a++) for (let b = a + 1; b < clips.length; b++) pairs.push([a, b]);
    const answers = await comparePairs(pairs.map(([a, b]) => [clips[a], clips[b]]), ...settings);
    const found = new Map(pairs.map((pair, n) => [pair.join(), answers[n]]));
    const result = await rank(clips.map((c) => c.prints), found, ...settings);
    step(1);
    $("status").textContent = "Getting the pictures";
    await showChannel(clips, found, result);
    return all.length - clips.length;
  }

  $("check").addEventListener("click", check);
  $("stop").addEventListener("click", () => {
    stopping = true;
    $("status").textContent = "Stopping";
  });

  // ---- Results ----

  function show(kind, some, summary, detail) {
    $("results").className = `${some ? "found" : "clear"} ${kind}`;
    $("summary").textContent = summary;
    $("detail").textContent = detail;
    $("results").hidden = false;
  }

  function sceneFigure(canvas, times, name) {
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    const strong = document.createElement("strong");
    strong.textContent = times;
    caption.append(strong, name);
    caption.title = name;
    figure.append(canvas, caption);
    return figure;
  }

  // Side by side pictures. scenes: [{ clip, newStart, newEnd, oldStart, oldEnd }]
  async function sidesOf(clip, scenes, name) {
    const shots = await pictures(
      scenes.flatMap((s) => [
        { clip, time: (s.newStart + s.newEnd) / 2 },
        { clip: s.clip, time: (s.oldStart + s.oldEnd) / 2 },
      ]),
      640
    );
    return scenes.map((s, n) => {
      const item = document.createElement("li");
      item.append(
        sceneFigure(shots[2 * n], range(s.newStart, s.newEnd), name),
        sceneFigure(shots[2 * n + 1], range(s.oldStart, s.oldEnd), s.clip.name)
      );
      return item;
    });
  }

  function fillStrip(strip, clip, scenes) {
    const length = lengthOf(clip);
    strip.replaceChildren(...clip.strip);
    for (const scene of scenes) {
      const mark = document.createElement("div");
      mark.className = "mark";
      mark.style.left = `${(scene.newStart / length) * 100}%`;
      mark.style.width = `${((scene.newEnd - scene.newStart) / length) * 100}%`;
      strip.append(mark);
    }
  }

  async function showNew(found, checked) {
    const length = Math.round(lengthOf(newClip));
    const seconds = Math.round(repeatedSeconds(found));
    const items = await sidesOf(newClip, found, "New video");
    fillStrip($("strip"), newClip, found);
    $("scenes").replaceChildren(...items);
    const longest = [...found.keys()].sort((a, b) => found[b].newEnd - found[b].newStart - found[a].newEnd + found[a].newStart);
    const pair = (n) => (n === undefined ? [] : [...items[n].querySelectorAll("canvas")]);
    makeCard(
      found.length
        ? { found: true, big: `${seconds} of ${length}`, line: "seconds were in my older videos", rows: [{ label: "New video, then the older one", pictures: [...pair(longest[0]), ...pair(longest[1])] }] }
        : { found: false, big: "0 repeats", line: `against ${plural(checked, "older video")}`, rows: [{ label: "My new video", pictures: spread(newClip.strip) }] }
    );
    show("one", found.length > 0,
      found.length ? `${plural(found.length, "repeated scene")} found` : "No repeated scenes found",
      found.length ? `${seconds} of ${plural(length, "second")} already appear in your older videos.` : `Checked against ${plural(checked, "older video")}.`);
  }

  const spread = (list) => [0, 1, 2, 3].map((k) => list[Math.floor((k * list.length) / 4)]).filter((x, n, all) => x && all.indexOf(x) === n);

  async function showChannel(clips, found, { groups, reused, covered }) {
    const repeating = covered.filter((seconds) => seconds > 0).length;
    const rows = reused.map((uses) => ({ uses }));
    await fillRows(clips, rows.slice(0, ROWS));

    $("reused").replaceChildren(...rows.slice(0, ROWS).map((row) => row.item));
    $("reused-part").hidden = !rows.length;
    $("more").hidden = rows.length <= ROWS;
    $("more").onclick = async () => {
      $("more").disabled = true;
      const rest = rows.slice(ROWS);
      await fillRows(clips, rest);
      $("reused").append(...rest.map((row) => row.item));
      $("more").hidden = true;
      $("more").disabled = false;
    };

    const order = [...clips.keys()].filter((i) => covered[i] > 0);
    const part = (i) => covered[i] / lengthOf(clips[i]);
    order.sort((a, b) => part(b) - part(a));
    $("ranking").replaceChildren(...order.map((i) => rankingItem(clips, found, groups, covered, i)));
    $("ranking-part").hidden = !order.length;

    $("copies").replaceChildren(...groups.map((group) => {
      const item = document.createElement("li");
      item.textContent = group.map((i) => clips[i].name).join(", ");
      return item;
    }));
    $("copies-part").hidden = !groups.length;

    const alike = groups.flat();
    if (!repeating && alike.length) {
      makeCard({ found: true, big: `${alike.length} of ${clips.length}`, line: "of my videos are almost the same", rows: [{ label: "Almost the same video", pictures: groups[0].map((i) => clips[i].poster) }] });
      return show("many", true, `${alike.length} of your ${clips.length} videos are almost the same`, "No other scenes are shared between them.");
    }
    makeCard(
      repeating
        ? { found: true, big: `${repeating} of ${clips.length}`, line: "of my videos share scenes", rows: rows.slice(0, 2).map((row) => ({ label: `The same scene in ${plural(row.uses.length, "video")}`, pictures: row.shots })) }
        : { found: false, big: "0 repeats", line: `in ${plural(clips.length, "video")}`, rows: [{ label: "Some of my videos", pictures: spread(clips.map((c) => c.poster)) }] }
    );
    show("many", repeating > 0,
      repeating ? `${repeating} of your ${clips.length} videos share scenes` : "No scenes shared between your videos",
      repeating ? `${plural(rows.length, "scene")} ${rows.length === 1 ? "appears" : "appear"} in more than one video.` : `Checked ${plural(clips.length, "video")}.`);
  }

  async function fillRows(clips, rows) {
    const wanted = rows.flatMap(({ uses }) => uses.slice(0, ACROSS).map((use) => ({ clip: clips[use.video], time: use.time })));
    const shots = await pictures(wanted, 400);
    for (const row of rows) {
      row.shots = shots.splice(0, Math.min(ACROSS, row.uses.length));
      const item = document.createElement("li");
      const title = document.createElement("h4");
      title.textContent = `Used in ${plural(row.uses.length, "video")}`;
      const line = document.createElement("div");
      line.className = "uses";
      line.tabIndex = 0;
      line.setAttribute("role", "group");
      line.setAttribute("aria-label", title.textContent);
      line.append(...row.shots.map((shot, n) => sceneFigure(shot, clock(row.uses[n].time), clips[row.uses[n].video].name)));
      item.append(title, line);
      if (row.uses.length > ACROSS) {
        const others = document.createElement("p");
        others.textContent = `Also in ${row.uses.slice(ACROSS).map((use) => `${clips[use.video].name} at ${clock(use.time)}`).join(", ")}.`;
        item.append(others);
      }
      row.item = item;
    }
  }

  // The longest scenes that together cover what video i repeats, without showing a moment twice
  function mainScenes(clips, found, groups, i) {
    const mine = groups.find((group) => group.includes(i)) || [i];
    const scenes = [];
    for (let j = 0; j < clips.length; j++) {
      if (mine.includes(j)) continue;
      const both = found.get(i < j ? `${i},${j}` : `${j},${i}`);
      const [direct, reverse] = i < j ? both : [both[1], both[0]];
      scenes.push(...direct.map((s) => ({ clip: clips[j], ...s })));
      scenes.push(...reverse.map((s) => ({ clip: clips[j], newStart: s.oldStart, newEnd: s.oldEnd, oldStart: s.newStart, oldEnd: s.newEnd })));
    }
    scenes.sort((a, b) => b.newEnd - b.newStart - a.newEnd + a.newStart);
    const seen = new Uint8Array(clips[i].prints.count);
    const chosen = scenes.filter(({ newStart, newEnd }) => {
      const span = seen.subarray(newStart * FPS, newEnd * FPS);
      const fresh = span.filter((x) => !x).length;
      if (fresh * 2 < span.length) return false;
      span.fill(1);
      return true;
    });
    return chosen.sort((a, b) => a.newStart - b.newStart);
  }

  function rankingItem(clips, found, groups, covered, i) {
    const clip = clips[i];
    const item = document.createElement("li");
    const more = document.createElement("details");
    const head = document.createElement("summary");
    const name = document.createElement("strong");
    name.textContent = clip.name;
    const text = document.createElement("span");
    text.textContent = `${Math.round(covered[i])} of ${plural(Math.round(lengthOf(clip)), "second")} are in your other videos`;
    head.append(name, text);
    more.append(head);
    more.addEventListener("toggle", async () => {
      if (!more.open || more.dataset.filled) return;
      more.dataset.filled = "yes";
      const list = document.createElement("ol");
      list.className = "scenes";
      const wait = document.createElement("p");
      wait.textContent = "Getting the pictures";
      more.append(wait);
      try {
        list.append(...(await sidesOf(clip, mainScenes(clips, found, groups, i), clip.name)));
        wait.replaceWith(list);
      } catch {
        wait.textContent = "The pictures couldn't be opened. Close this and open it again.";
        delete more.dataset.filled;
      }
    });
    item.append(more);
    return item;
  }

  // ---- The picture to share ----

  let result = null; // the canvas

  function makeCard(content) {
    result = card.draw(content);
    result.setAttribute("role", "img");
    result.setAttribute("aria-label", `${content.big} ${content.line}`);
    $("card").replaceChildren(result);
  }

  $("save").addEventListener("click", async () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await card.toFile(result));
    link.download = "scenetwice-result.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });

  const canShare = navigator.canShare?.({ files: [new File(["x"], "x.png", { type: "image/png" })] });
  $("share").hidden = !canShare;
  $("share").addEventListener("click", async () => {
    try {
      await navigator.share({ files: [await card.toFile(result)] });
    } catch { /* closed without sharing */ }
  });

  setMode(document.querySelector("[name=mode]:checked").value); // the browser may remember it
  changed();
})();
