// Scene matching for the page. scenetwice/core.py holds the same steps.
// If you change a number or a rule here, change it there too.
// The tests run both against tests/cases.json.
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
    if (!a.count || !b.count) return [];
    const scores = await frameScores(a, b, sensitivity);
    const scenes = [];
    let run = null;

    const close = () => {
      if (!run) return;
      const newLength = run.newLast - run.newFirst + 1;
      const oldLength = run.oldLast - run.oldFirst + 1;
      // A real repeat plays on in both videos. If one stands still while the
      // other plays, they only happened to look alike.
      const inStep = newLength <= oldLength * MAX_PACE && oldLength <= newLength * MAX_PACE;
      if (newLength / FPS >= shortest && inStep) {
        scenes.push({
          newStart: run.newFirst / FPS,
          newEnd: (run.newLast + 1) / FPS,
          oldStart: run.oldFirst / FPS,
          oldEnd: (run.oldLast + 1) / FPS,
        });
      }
    };

    for (let i = 0; i < a.count; i++) {
      if (run && i - run.newLast > MAX_GAP + 1) {
        close();
        run = null;
      }
      const expected = run ? run.oldLast + i - run.newLast : 0;
      let nearest = -1;
      for (let j = 0; j < b.count; j++) {
        if (!scores[i * b.count + j]) continue;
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
      const j = bestStart(scores, a.count, b.count, i);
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

  root.SceneTwice = { FPS, SAMPLE, fingerprint, findScenes, repeatedSeconds };
})(globalThis);
