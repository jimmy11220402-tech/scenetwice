"""Scene matching. core.js holds the same steps for the web page.

If you change a number or a rule here, change it there too. The tests run both
against tests/cases.json and tests/channel_cases.json.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

FPS = 4  # frames looked at per second
SAMPLE = 96  # frames are read as SAMPLE x SAMPLE grey pixels
SIZE = 32  # then black bars are cut off and the rest becomes SIZE x SIZE
TILES = 4  # split into TILES x TILES tiles
REACH = 2  # pixels a tile may move, so bars and slight zooms still match
DARK = 28  # an edge row or column that never gets brighter is a black bar
MIN_DETAIL = 2.5  # a tile whose pixels vary less than this is ignored
MIN_TILES = 5  # frames need at least this many matching tiles
SHORTEST = 1.5  # seconds a scene must last to be reported
MAX_PACE = 2  # the old scene may last at most this many times longer or shorter
MAX_GAP = 2  # samples that may fail to match inside one scene
MAX_DRIFT = 6  # samples the old video may run ahead or behind
SAME_VIDEO = 0.95  # two videos that share this much, both ways, count as one

# (how alike two tiles must be, share of tiles that must be alike)
SENSITIVITY = {
    "strict": (0.80, 0.60),
    "normal": (0.75, 0.50),
    "loose": (0.70, 0.50),
}


@dataclass(frozen=True)
class Scene:
    """One repeated scene. Times are in seconds."""

    new_start: float
    new_end: float
    old_start: float
    old_end: float


def cut_bars(frames: np.ndarray) -> np.ndarray:
    """Remove edges that stay black for the whole video."""
    brightest = frames.max(axis=0)
    rows = np.flatnonzero(brightest.max(axis=1) > DARK)
    cols = np.flatnonzero(brightest.max(axis=0) > DARK)
    if not len(rows):
        return frames
    return frames[:, rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]


def _shrink_weights(size: int) -> np.ndarray:
    """SIZE x size matrix that averages the pixels each output pixel covers."""
    step = size / SIZE
    start = np.arange(SIZE)[:, None] * step
    pixel = np.arange(size)[None, :]
    overlap = np.minimum(start + step, pixel + 1) - np.maximum(start, pixel)
    return (np.clip(overlap, 0, None) / step).astype(np.float32)


def fingerprint(frames: np.ndarray) -> np.ndarray:
    """Turn grey frames (count x height x width) into count x SIZE x SIZE."""
    if not len(frames):
        return np.zeros((0, SIZE, SIZE), np.float32)
    cut = cut_bars(np.asarray(frames)).astype(np.float32)
    return _shrink_weights(cut.shape[1]) @ cut @ _shrink_weights(cut.shape[2]).T


def _fade_basis() -> np.ndarray:
    """Patterns that hold no detail: even brightness and a straight fade."""
    side = SIZE // TILES
    y, x = np.mgrid[0:side, 0:side] - (side - 1) / 2
    basis = np.stack([np.ones(side * side), x.ravel(), y.ravel()], axis=1)
    return (basis / np.linalg.norm(basis, axis=0)).astype(np.float32)


_FADE = _fade_basis()


def _tiles(small: np.ndarray, down: int = 0, right: int = 0) -> tuple[np.ndarray, np.ndarray]:
    """Normalised tiles, read `down` and `right` pixels away from their place."""
    side = SIZE // TILES
    rows = np.clip(np.arange(SIZE) + down, 0, SIZE - 1)
    cols = np.clip(np.arange(SIZE) + right, 0, SIZE - 1)
    count = len(small)
    tiles = (
        small[:, rows][:, :, cols]
        .reshape(count, TILES, side, TILES, side)
        .transpose(0, 1, 3, 2, 4)
        .reshape(count, TILES * TILES, side * side)
    )
    # Without this, any two smooth skies look the same
    tiles = tiles - (tiles @ _FADE) @ _FADE.T
    length = np.sqrt((tiles**2).sum(axis=2))
    return tiles / np.maximum(length, 1e-6)[:, :, None], length / side >= MIN_DETAIL


def frame_scores(new: np.ndarray, old: np.ndarray, sensitivity: str = "normal") -> np.ndarray:
    """Share of tiles that match for every new/old frame pair, 0 if no match."""
    tile_limit, share_limit = SENSITIVITY[sensitivity]
    new_tiles, new_detailed = _tiles(new)
    _, old_detailed = _tiles(old)
    alike = np.zeros((TILES * TILES, len(new), len(old)), dtype=bool)
    for down in range(-REACH, REACH + 1):
        for right in range(-REACH, REACH + 1):
            old_tiles, detailed = _tiles(old, down, right)
            for t in range(TILES * TILES):
                hit = new_tiles[:, t] @ old_tiles[:, t].T >= tile_limit
                alike[t] |= hit & new_detailed[:, t, None] & detailed[None, :, t]
    votes = alike.sum(axis=0)
    counted = (new_detailed[:, None] | old_detailed[None]).sum(axis=2)
    share = votes / np.maximum(counted, 1)
    return np.where((votes >= MIN_TILES) & (share >= share_limit), share, 0.0)


def _best_start(scores: np.ndarray, i: int) -> int:
    """Old frame that new frame i most likely comes from.

    A still shot matches many old frames, so prefer the one whose following
    frames keep matching for longest.
    """
    best, best_key = -1, (0, 0.0)
    for j in np.flatnonzero(scores[i]):
        run = 0
        while (
            run < 12
            and i + run < scores.shape[0]
            and j + run < scores.shape[1]
            and scores[i + run, j + run] > 0
        ):
            run += 1
        key = (run, round(float(scores[i, j]), 4))
        if key > best_key:
            best, best_key = int(j), key
    return best


def find_scenes(
    new: np.ndarray, old: np.ndarray, sensitivity: str = "normal", shortest: float = SHORTEST
) -> list[Scene]:
    """Scenes of the new video that also appear in the old one."""
    return compare(new, old, sensitivity, shortest)[0]


def compare(
    a: np.ndarray, b: np.ndarray, sensitivity: str = "normal", shortest: float = SHORTEST
) -> tuple[list[Scene], list[Scene]]:
    """Scenes of a found in b, then scenes of b found in a."""
    if not len(a) or not len(b):
        return [], []
    scores = frame_scores(a, b, sensitivity)
    forward, back = _follow(scores, shortest), _follow(scores.T, shortest)
    return _both_sides(forward, back, shortest), _both_sides(back, forward, shortest)


def _both_sides(scenes: list[Scene], back: list[Scene], shortest: float) -> list[Scene]:
    """Add the scenes that were only found when looking from the other video."""
    out = list(scenes)
    for other in back:
        turned = Scene(other.old_start, other.old_end, other.new_start, other.new_end)
        length = turned.new_end - turned.new_start
        known = sum(max(0.0, min(s.new_end, turned.new_end) - max(s.new_start, turned.new_start)) for s in out)
        if length >= shortest and known < length / 2:
            out.append(turned)
    return sorted(out, key=lambda s: s.new_start)


def _follow(scores: np.ndarray, shortest: float) -> list[Scene]:
    """Join matching frames that follow each other in both videos into scenes."""
    scenes: list[Scene] = []
    run: list[int] | None = None  # new first, new last, old first, old last

    def close() -> None:
        if not run:
            return
        new_length = run[1] - run[0] + 1
        old_length = run[3] - run[2] + 1
        # A real repeat plays on in both videos. If one stands still while the
        # other plays, they only happened to look alike.
        in_step = new_length <= old_length * MAX_PACE and old_length <= new_length * MAX_PACE
        # A few chance matches can also line up, so a third of each side must match
        block = scores[run[0] : run[1] + 1, run[2] : run[3] + 1] > 0
        filled = min(block.any(axis=1).mean(), block.any(axis=0).mean()) * 3 >= 1
        if new_length / FPS >= shortest and in_step and filled:
            scenes.append(
                Scene(run[0] / FPS, (run[1] + 1) / FPS, run[2] / FPS, (run[3] + 1) / FPS)
            )

    for i in range(scores.shape[0]):
        hits = np.flatnonzero(scores[i])
        if run and i - run[1] > MAX_GAP + 1:
            close()
            run = None
        if not len(hits):
            continue
        if run:
            expected = run[3] + i - run[1]
            j = int(hits[np.argmin(np.abs(hits - expected))])
            if abs(j - expected) <= MAX_DRIFT:
                run[1] = i
                run[3] = max(run[3], j)
                continue
            close()
        j = _best_start(scores, i)
        run = [i, i, j, j]
    close()
    return scenes


def repeated_seconds(scenes: list[Scene]) -> float:
    """Seconds of the new video covered by any scene, counting overlaps once."""
    total, reached = 0.0, 0.0
    for scene in sorted(scenes, key=lambda s: s.new_start):
        total += max(0.0, scene.new_end - max(scene.new_start, reached))
        reached = max(reached, scene.new_end)
    return total


@dataclass(frozen=True)
class Use:
    """One place where a reused scene appears. Times are in seconds."""

    video: int
    time: float  # a moment that shows the scene
    start: float
    end: float


@dataclass(frozen=True)
class Channel:
    groups: list[list[int]]  # videos that are almost the same, first one stands for the rest
    reused: list[list[Use]]  # one list for each reused scene, most used first
    covered: list[float]  # seconds of each video that appear in others


def check_channel(
    prints: list[np.ndarray], sensitivity: str = "normal", shortest: float = SHORTEST
) -> Channel:
    """Compare every video with every other one."""
    count = len(prints)
    found = {
        (a, b): compare(prints[a], prints[b], sensitivity, shortest)
        for a in range(count)
        for b in range(a + 1, count)
    }
    return rank(prints, found, sensitivity, shortest)


def rank(
    prints: list[np.ndarray],
    found: dict[tuple[int, int], tuple[list[Scene], list[Scene]]],
    sensitivity: str = "normal",
    shortest: float = SHORTEST,
) -> Channel:
    """Sum up what compare() found for every pair (a, b) with a < b."""
    count = len(prints)
    links = {}  # links[i, j]: scenes of video i that are in video j, in samples
    shared = {}  # the same as one yes or no for each sample of i
    for (a, b), (forward, back) in found.items():
        there = [[round(t * FPS) for t in (s.new_start, s.new_end, s.old_start, s.old_end)] for s in forward]
        here = [[round(t * FPS) for t in (s.new_start, s.new_end, s.old_start, s.old_end)] for s in back]
        # A scene found from one side only is still in both videos
        for i, j, scenes, others in ((a, b, there, here), (b, a, here, there)):
            links[i, j] = scenes + [[start, end, first, last] for first, last, start, end in others]
            shared[i, j] = np.zeros(len(prints[i]), bool)
            for start, end, _, _ in links[i, j]:
                shared[i, j][start:end] = True

    head = list(range(count))
    for a in range(count):
        for b in range(a + 1, count):
            if head[a] == a and head[b] == b and len(prints[a]) and len(prints[b]):
                if min(shared[a, b].mean(), shared[b, a].mean()) >= SAME_VIDEO:
                    head[b] = a
    groups = [[i for i in range(count) if head[i] == a] for a in range(count) if head[a] == a]
    covered = []
    for i in range(count):
        seen = np.zeros(len(prints[i]), bool)
        for j in range(count):
            if head[j] != head[i]:
                seen |= shared[i, j]
        covered.append(int(seen.sum()) / FPS)

    keep = [i for i in range(count) if head[i] == i]
    need = max(1, int(np.ceil(shortest * FPS)))
    uses = {i: sum((shared[i, j].astype(int) for j in keep if j != i), np.zeros(len(prints[i]), int)) for i in keep}
    best = {i: _longest(uses[i], need) for i in keep}
    rows: list[list[Use]] = []
    while any(best.values()):
        # Most videos first, then the longest, then the first video
        i = max((i for i in keep if best[i]), key=lambda i: (best[i][0], best[i][2] - best[i][1], -i))
        _, start, end = best[i]
        middle = (start + end) // 2
        row = [Use(i, middle / FPS, start / FPS, end / FPS)]
        uses[i][start:end] = 0
        dirty = {i}
        for j in keep:
            use = _place(prints, links, i, j, start, end, middle, sensitivity) if j != i else None
            if use:
                row.append(use)
                uses[j][round(use.start * FPS) : round(use.end * FPS)] = 0
                dirty.add(j)
        for j in dirty:
            best[j] = _longest(uses[j], need)
        if len(row) > 1:
            rows.append(row)
    return Channel([g for g in groups if len(g) > 1], _join(prints, rows, sensitivity), covered)


def _longest(uses: np.ndarray, need: int) -> tuple[int, int, int] | None:
    """(videos, start, end) of the longest stretch that is in the most videos."""
    for level in range(int(uses.max(initial=0)), 0, -1):
        best = None
        start = None
        for n in range(len(uses) + 1):
            if n < len(uses) and uses[n] >= level:
                start = n if start is None else start
            elif start is not None:
                if n - start >= need and (not best or n - start > best[2] - best[1]):
                    best = (level, start, n)
                start = None
        if best:
            return best
    return None


def _place(prints, links, i, j, start, end, middle, sensitivity) -> Use | None:
    """The moment of video j that looks most like the picture at `middle` of video i."""
    picture = prints[i][middle : middle + 1]
    for a, b, c, d in links[i, j]:
        if not a <= middle < b:
            continue
        pace = (d - c) / (b - a)
        to_old = lambda n: c + (min(max(n, a), b) - a) * pace
        scores = frame_scores(picture, prints[j][c:d], sensitivity)[0]
        if not scores.any():
            continue
        distance = np.abs(c + np.arange(d - c) - to_old(middle))
        at = c + int(np.argmax(np.where(scores > 0, scores - 0.001 * distance, -np.inf)))
        # A half empty picture can match on a few corners, so leave it out
        busy = [int(_tiles(p)[1].sum()) for p in (picture, prints[j][at : at + 1])]
        if min(busy) * 2 <= max(busy):
            continue
        first = min(int(to_old(start) + 0.5), at)
        last = max(int(to_old(end) + 0.5), at + 1)
        return Use(j, at / FPS, first / FPS, last / FPS)
    return None


def _join(prints, rows: list[list[Use]], sensitivity: str) -> list[list[Use]]:
    """Rows that show the same shot become one, with each video in it once."""

    def core_of(use: Use) -> np.ndarray:
        # The edges of a scene can hold frames of its neighbour, so leave them out
        first, last = round(use.start * FPS), round(use.end * FPS)
        edge = (last - first) // 4
        return prints[use.video][first + edge : last - edge]

    kept: list[tuple[np.ndarray, list[Use]]] = []
    for row in rows:
        mine = [core_of(u) for u in row]
        for theirs, other in kept:
            alike = [(frame_scores(m, theirs, sensitivity) > 0).any(axis=1).mean() >= 0.5 for m in mine]
            if sum(alike) * 2 >= len(row):
                there = {u.video for u in other}
                other += [u for u, yes in zip(row, alike) if yes and u.video not in there]
                break
        else:
            kept.append((np.concatenate(mine), list(row)))
    return sorted((row for _, row in kept), key=len, reverse=True)
