// Scene matching for the page. scenetwice/core.py holds the same steps.
// If you change a number or a rule here, change it there too.
// The tests run both against tests/cases.json and tests/channel_cases.json.
(function (root) {
  "use strict";

  const FPS = 4; // frames looked at per second
  const SAMPLE = 96; // frames are read as SAMPLE x SAMPLE grey pixels
  const SIZE = 32; // then black bars are cut off and the rest becomes SIZE x SIZE
  const TILES = 4; // split into TILES x TILES tiles
  const REACH = 2; // pixels a tile may move, so bars and slight zooms still match
  const DARK = 28; // an edge row or column that never gets brighter is a black bar
  const MIN_DETAIL = 2.5; // a tile whose pixels vary less than this is ignored
  const MIN_TILES = 5; // frames need at least this many matching tiles
  const SHORTEST = 1.5; // seconds a scene must last to be reported
  const MAX_PACE = 2; // the old scene may last at most this many times longer or shorter
  const MAX_GAP = 2; // samples that may fail to match inside one scene
  const MAX_DRIFT = 6; // samples the old video may run ahead or behind
  const SAME_VIDEO = 0.95; // two videos that share this much, both ways, count as one

  // tile: how alike two tiles must be. share: how many tiles must be alike.
  const SENSITIVITY = {
    strict: { tile: 0.8, share: 0.6 },
    normal: { tile: 0.75, share: 0.5 },
    loose: { tile: 0.7, share: 0.5 },
  };

  const SIDE = SIZE / TILES;
  const TILE_COUNT = TILES * TILES;
  const PIXELS = SIDE * SIDE;
  const MIDDLE = (SIDE - 1) / 2;
  let SPREAD = 0;
  for (let p = 0; p < PIXELS; p++) SPREAD += ((p % SIDE) - MIDDLE) ** 2;

  // Edges that stay black for the whole video. frames: size x size, row by row
  function findBars(frames, size) {
    const box = { top: size, bottom: -1, left: size, right: -1 };
    for (const frame of frames) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (frame[y * size + x] <= DARK) continue;
          if (y < box.top) box.top = y;
          if (y > box.bottom) box.bottom = y;
          if (x < box.left) box.left = x;
          if (x > box.right) box.right = x;
        }
      }
    }
    return box.bottom < 0 ? { top: 0, bottom: size - 1, left: 0, right: size - 1 } : box;
  }

  // For each output pixel, the input pixels it covers and how much of each
  function shrinkWeights(from, to) {
    const step = (to - from + 1) / SIZE;
    return Array.from({ length: SIZE }, (_, i) => {
      const parts = [];
      for (let p = 0; p <= to - from; p++) {
        const overlap = Math.min((i + 1) * step, p + 1) - Math.max(i * step, p);
        if (overlap > 0) parts.push([from + p, overlap / step]);
      }
      return parts;
    });
  }

  // frames: list of square grey frames of one video, row by row
  function fingerprint(frames) {
    const count = frames.length;
    const small = new Float32Array(count * SIZE * SIZE);
    if (count) {
      const size = Math.sqrt(frames[0].length);
      const box = findBars(frames, size);
      const rows = shrinkWeights(box.top, box.bottom);
      const cols = shrinkWeights(box.left, box.right);
      frames.forEach((frame, f) => {
        for (let y = 0; y < SIZE; y++) {
          for (let x = 0; x < SIZE; x++) {
            let sum = 0;
            for (const [r, high] of rows[y]) for (const [c, wide] of cols[x]) sum += frame[r * size + c] * high * wide;
            small[(f * SIZE + y) * SIZE + x] = sum;
          }
        }
      });
    }
    return { count, small };
  }

  // Normalised tiles, read `down` and `right` pixels away from their place
  function tilesOf({ count, small }, down, right) {
    const inside = (v) => Math.min(SIZE - 1, Math.max(0, v));
    const tiles = new Float32Array(count * TILE_COUNT * PIXELS);
    const detailed = new Uint8Array(count * TILE_COUNT);
    for (let f = 0; f < count; f++) {
      for (let t = 0; t < TILE_COUNT; t++) {
        const top = Math.floor(t / TILES) * SIDE + down;
        const left = (t % TILES) * SIDE + right;
        const at = (f * TILE_COUNT + t) * PIXELS;
        let sum = 0;
        let across = 0;
        let downward = 0;
        for (let p = 0; p < PIXELS; p++) {
          const value = small[(f * SIZE + inside(top + Math.floor(p / SIDE))) * SIZE + inside(left + (p % SIDE))];
          tiles[at + p] = value;
          sum += value;
          across += value * ((p % SIDE) - MIDDLE);
          downward += value * (Math.floor(p / SIDE) - MIDDLE);
        }
        across /= SPREAD;
        downward /= SPREAD;
        const mean = sum / PIXELS;
        let squares = 0;
        for (let p = 0; p < PIXELS; p++) {
          // Take out even brightness and straight fades. Otherwise any two smooth skies look the same.
          tiles[at + p] -= mean + across * ((p % SIDE) - MIDDLE) + downward * (Math.floor(p / SIDE) - MIDDLE);
          squares += tiles[at + p] * tiles[at + p];
        }
        const length = Math.sqrt(squares);
        detailed[f * TILE_COUNT + t] = length / SIDE >= MIN_DETAIL ? 1 : 0;
        for (let p = 0; p < PIXELS; p++) tiles[at + p] /= Math.max(length, 1e-6);
      }
    }
    return { tiles, detailed };
  }

  // Share of tiles that match for every new/old frame pair, 0 if no match
  async function frameScores(a, b, sensitivity) {
    const limit = SENSITIVITY[sensitivity];
    const fixed = tilesOf(a, 0, 0);
    const votes = new Uint16Array(a.count * b.count); // one bit for each tile
    let rested = performance.now();
    for (let down = -REACH; down <= REACH; down++) {
      for (let right = -REACH; right <= REACH; right++) {
        const moved = tilesOf(b, down, right);
        for (let i = 0; i < a.count; i++) {
          if (performance.now() - rested > 50) {
            await new Promise((resolve) => setTimeout(resolve)); // keep the page responsive
            rested = performance.now();
          }
          for (let t = 0; t < TILE_COUNT; t++) {
            if (!fixed.detailed[i * TILE_COUNT + t]) continue;
            const atA = (i * TILE_COUNT + t) * PIXELS;
            for (let j = 0; j < b.count; j++) {
              const pair = i * b.count + j;
              if (votes[pair] & (1 << t) || !moved.detailed[j * TILE_COUNT + t]) continue;
              const atB = (j * TILE_COUNT + t) * PIXELS;
              let dot = 0;
              for (let p = 0; p < PIXELS; p++) dot += fixed.tiles[atA + p] * moved.tiles[atB + p];
              if (dot >= limit.tile) votes[pair] |= 1 << t;
            }
          }
        }
      }
    }
    const still = tilesOf(b, 0, 0);
    const scores = new Float32Array(a.count * b.count);
    for (let i = 0; i < a.count; i++) {
      for (let j = 0; j < b.count; j++) {
        let alike = 0;
        let counted = 0;
        for (let t = 0; t < TILE_COUNT; t++) {
          if (votes[i * b.count + j] & (1 << t)) alike++;
          if (fixed.detailed[i * TILE_COUNT + t] || still.detailed[j * TILE_COUNT + t]) counted++;
        }
        const share = alike / Math.max(counted, 1);
        if (alike >= MIN_TILES && share >= limit.share) scores[i * b.count + j] = share;
      }
    }
    return scores;
  }

  // A still shot matches many old frames, so prefer the one whose following
  // frames keep matching for longest.
  function bestStart(scores, rows, cols, i) {
    let best = -1;
    let bestRun = 0;
    let bestScore = 0;
    for (let j = 0; j < cols; j++) {
      if (!scores[i * cols + j]) continue;
      let run = 0;
      while (run < 12 && i + run < rows && j + run < cols && scores[(i + run) * cols + j + run]) run++;
      const score = Math.round(scores[i * cols + j] * 1e4);
      if (run > bestRun || (run === bestRun && score > bestScore)) {
        best = j;
        bestRun = run;
        bestScore = score;
      }
    }
    return best;
  }

  // Scenes of the new video that also appear in the old one. Times in seconds.
  async function findScenes(a, b, sensitivity = "normal", shortest = SHORTEST) {
    return (await compare(a, b, sensitivity, shortest))[0];
  }

  // Scenes of a found in b, then scenes of b found in a
  async function compare(a, b, sensitivity = "normal", shortest = SHORTEST) {
    if (!a.count || !b.count) return [[], []];
    const scores = await frameScores(a, b, sensitivity);
    const turned = new Float32Array(scores.length);
    for (let i = 0; i < a.count; i++) for (let j = 0; j < b.count; j++) turned[j * a.count + i] = scores[i * b.count + j];
    const forward = follow(scores, a.count, b.count, shortest);
    const back = follow(turned, b.count, a.count, shortest);
    return [bothSides(forward, back, shortest), bothSides(back, forward, shortest)];
  }

  // Add the scenes that were only found when looking from the other video
  function bothSides(scenes, back, shortest) {
    const out = [...scenes];
    for (const other of back) {
      const turned = { newStart: other.oldStart, newEnd: other.oldEnd, oldStart: other.newStart, oldEnd: other.newEnd };
      const length = turned.newEnd - turned.newStart;
      const known = out.reduce((sum, s) => sum + Math.max(0, Math.min(s.newEnd, turned.newEnd) - Math.max(s.newStart, turned.newStart)), 0);
      if (length >= shortest && known < length / 2) out.push(turned);
    }
    return out.sort((x, y) => x.newStart - y.newStart);
  }

  // Join matching frames that follow each other in both videos into scenes
  function follow(scores, rows, cols, shortest) {
    const scenes = [];
    let run = null;

    // A few chance matches can also line up, so a third of each side must match
    const filled = ({ newFirst, newLast, oldFirst, oldLast }) => {
      const news = new Set();
      const olds = new Set();
      for (let i = newFirst; i <= newLast; i++) {
        for (let j = oldFirst; j <= oldLast; j++) if (scores[i * cols + j] > 0) { news.add(i); olds.add(j); }
      }
      return news.size * 3 >= newLast - newFirst + 1 && olds.size * 3 >= oldLast - oldFirst + 1;
    };

    const close = () => {
      if (!run) return;
      const newLength = run.newLast - run.newFirst + 1;
      const oldLength = run.oldLast - run.oldFirst + 1;
      // A real repeat plays on in both videos. If one stands still while the
      // other plays, they only happened to look alike.
      const inStep = newLength <= oldLength * MAX_PACE && oldLength <= newLength * MAX_PACE;
      if (newLength / FPS >= shortest && inStep && filled(run)) {
        scenes.push({
          newStart: run.newFirst / FPS,
          newEnd: (run.newLast + 1) / FPS,
          oldStart: run.oldFirst / FPS,
          oldEnd: (run.oldLast + 1) / FPS,
        });
      }
    };

    for (let i = 0; i < rows; i++) {
      if (run && i - run.newLast > MAX_GAP + 1) {
        close();
        run = null;
      }
      const expected = run ? run.oldLast + i - run.newLast : 0;
      let nearest = -1;
      for (let j = 0; j < cols; j++) {
        if (!scores[i * cols + j]) continue;
        if (nearest < 0 || Math.abs(j - expected) < Math.abs(nearest - expected)) nearest = j;
      }
      if (nearest < 0) continue;
      if (run) {
        if (Math.abs(nearest - expected) <= MAX_DRIFT) {
          run.newLast = i;
          run.oldLast = Math.max(run.oldLast, nearest);
          continue;
        }
        close();
      }
      const j = bestStart(scores, rows, cols, i);
      run = { newFirst: i, newLast: i, oldFirst: j, oldLast: j };
    }
    close();
    return scenes;
  }

  // Seconds of the new video covered by any scene, counting overlaps once
  function repeatedSeconds(scenes) {
    let total = 0;
    let reached = 0;
    for (const s of [...scenes].sort((x, y) => x.newStart - y.newStart)) {
      total += Math.max(0, s.newEnd - Math.max(s.newStart, reached));
      reached = Math.max(reached, s.newEnd);
    }
    return total;
  }

  // ---- A whole channel ----

  // found: Map from "a,b" (a < b) to what compare() gave for those two videos.
  // groups: videos that are almost the same, the first stands for the rest.
  // reused: one list of uses for each reused scene, most used first. Times in seconds.
  // covered: seconds of each video that appear in others.
  async function rank(prints, found, sensitivity = "normal", shortest = SHORTEST) {
    const count = prints.length;
    const all = prints.map((_, i) => i);
    const links = all.map(() => []); // links[i][j]: scenes of video i that are in video j, in samples
    const shared = all.map(() => []); // the same as one yes or no for each sample of i
    for (const [key, both] of found) {
      const [a, b] = key.split(",").map(Number);
      const [there, here] = both.map((scenes) =>
        scenes.map((s) => [s.newStart, s.newEnd, s.oldStart, s.oldEnd].map((t) => Math.round(t * FPS)))
      );
      // A scene found from one side only is still in both videos
      for (const [i, j, scenes, others] of [[a, b, there, here], [b, a, here, there]]) {
        links[i][j] = [...scenes, ...others.map(([first, last, start, end]) => [start, end, first, last])];
        shared[i][j] = new Uint8Array(prints[i].count);
        for (const [start, end] of links[i][j]) shared[i][j].fill(1, start, end);
      }
    }
    const sum = (list) => list.reduce((x, y) => x + y, 0);
    const part = (i, j) => sum(shared[i][j]) / prints[i].count;

    const head = [...all];
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) {
        if (head[a] !== a || head[b] !== b || !prints[a].count || !prints[b].count) continue;
        if (Math.min(part(a, b), part(b, a)) >= SAME_VIDEO) head[b] = a;
      }
    }
    const keep = all.filter((i) => head[i] === i);
    const groups = keep.map((a) => all.filter((i) => head[i] === a)).filter((group) => group.length > 1);
    const covered = all.map((i) => {
      const seen = new Uint8Array(prints[i].count);
      for (const j of all) if (head[j] !== head[i]) shared[i][j].forEach((yes, n) => { if (yes) seen[n] = 1; });
      return sum(seen) / FPS;
    });

    const need = Math.max(1, Math.ceil(shortest * FPS));
    const uses = [];
    const best = [];
    for (const i of keep) {
      uses[i] = new Uint16Array(prints[i].count);
      for (const j of keep) if (j !== i) shared[i][j].forEach((yes, n) => { uses[i][n] += yes; });
      best[i] = longest(uses[i], need);
    }
    const rows = [];
    for (;;) {
      // Most videos first, then the longest, then the first video
      let i = -1;
      for (const k of keep) {
        if (!best[k]) continue;
        const ahead = i < 0 || best[k].level > best[i].level
          || (best[k].level === best[i].level && best[k].end - best[k].start > best[i].end - best[i].start);
        if (ahead) i = k;
      }
      if (i < 0) break;
      const { start, end } = best[i];
      const middle = Math.floor((start + end) / 2);
      const row = [{ video: i, time: middle / FPS, start: start / FPS, end: end / FPS }];
      uses[i].fill(0, start, end);
      for (const j of keep) {
        const use = j !== i && await place(prints, links, i, j, start, end, middle, sensitivity);
        if (!use) continue;
        row.push(use);
        uses[j].fill(0, use.start * FPS, use.end * FPS);
      }
      for (const use of row) best[use.video] = longest(uses[use.video], need);
      if (row.length > 1) rows.push(row);
    }
    return { groups, reused: await join(prints, rows, sensitivity), covered };
  }

  // The longest stretch that is in the most videos
  function longest(uses, need) {
    for (let level = uses.reduce((x, y) => Math.max(x, y), 0); level > 0; level--) {
      let best = null;
      let start = -1;
      for (let n = 0; n <= uses.length; n++) {
        if (n < uses.length && uses[n] >= level) {
          if (start < 0) start = n;
        } else if (start >= 0) {
          if (n - start >= need && (!best || n - start > best.end - best.start)) best = { level, start, end: n };
          start = -1;
        }
      }
      if (best) return best;
    }
    return null;
  }

  // Some samples of one video, as prints of their own
  const cut = (print, from, to) => ({ count: to - from, small: print.small.subarray(from * SIZE * SIZE, to * SIZE * SIZE) });

  // How many tiles of a single frame have detail
  const busy = (print) => tilesOf(print, 0, 0).detailed.reduce((x, y) => x + y, 0);

  // The moment of video j that looks most like the picture at `middle` of video i
  async function place(prints, links, i, j, start, end, middle, sensitivity) {
    const picture = cut(prints[i], middle, middle + 1);
    for (const [a, b, c, d] of links[i][j]) {
      if (middle < a || middle >= b) continue;
      const toOld = (n) => c + (Math.min(Math.max(n, a), b) - a) * ((d - c) / (b - a));
      let at = -1;
      let best = -Infinity;
      (await frameScores(picture, cut(prints[j], c, d), sensitivity)).forEach((score, n) => {
        if (!score) return;
        const value = score - 0.001 * Math.abs(c + n - toOld(middle));
        if (value > best) { best = value; at = c + n; }
      });
      if (at < 0) continue;
      // A half empty picture can match on a few corners, so leave it out
      const [mine, theirs] = [busy(picture), busy(cut(prints[j], at, at + 1))];
      if (Math.min(mine, theirs) * 2 <= Math.max(mine, theirs)) continue;
      const first = Math.min(Math.floor(toOld(start) + 0.5), at);
      const last = Math.max(Math.floor(toOld(end) + 0.5), at + 1);
      return { video: j, time: at / FPS, start: first / FPS, end: last / FPS };
    }
    return null;
  }

  // Rows that show the same shot become one, with each video in it once
  async function join(prints, rows, sensitivity) {
    // The edges of a scene can hold frames of its neighbour, so leave them out
    const coreOf = (use) => {
      const [first, last] = [Math.round(use.start * FPS), Math.round(use.end * FPS)];
      const edge = Math.floor((last - first) / 4);
      return cut(prints[use.video], first + edge, last - edge);
    };
    const kept = [];
    for (const row of rows) {
      const parts = row.map(coreOf);
      let home = null;
      let alike;
      for (const other of kept) {
        alike = [];
        for (const part of parts) {
          const scores = await frameScores(part, other.frames, sensitivity);
          let hits = 0;
          for (let f = 0; f < part.count; f++) if (scores.subarray(f * other.frames.count, (f + 1) * other.frames.count).some((s) => s > 0)) hits++;
          alike.push(hits / part.count >= 0.5);
        }
        if (alike.filter(Boolean).length * 2 >= row.length) { home = other; break; }
      }
      if (home) {
        const there = new Set(home.row.map((use) => use.video));
        home.row.push(...row.filter((use, n) => alike[n] && !there.has(use.video)));
        continue;
      }
      const frames = { count: parts.reduce((n, p) => n + p.count, 0), small: new Float32Array(parts.reduce((n, p) => n + p.small.length, 0)) };
      let filled = 0;
      for (const part of parts) { frames.small.set(part.small, filled); filled += part.small.length; }
      kept.push({ frames, row: [...row] });
    }
    return kept.map((k) => k.row).sort((x, y) => y.length - x.length);
  }

  root.SceneTwice = { FPS, SAMPLE, fingerprint, findScenes, compare, rank, repeatedSeconds };
})(globalThis);
