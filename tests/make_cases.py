"""Writes cases.json and channel_cases.json: made-up frames plus the scenes a person would expect.

The expected times are written by hand below, not taken from the code.
Run: python tests/make_cases.py
"""

import base64
import json
from pathlib import Path

import numpy as np

SIZE = 32


def scene(seed, seconds):
    """A made-up moving shot: a detailed texture that slowly slides."""
    rng = np.random.default_rng(seed)
    big = rng.normal(size=(20, 20))
    big = np.kron(big, np.ones((4, 4)))
    for axis in (0, 1):
        big = sum(np.roll(big, s, axis) for s in (-2, -1, 0, 1, 2)) / 5
    big = 128 + 70 * big / np.abs(big).max()
    return [big[8 : 8 + SIZE, 4 + n // 2 : 4 + n // 2 + SIZE] for n in range(seconds * 4)]


def caption(frames, seed):
    rng = np.random.default_rng(seed)
    out = [f.copy() for f in frames]
    for f in out:
        f[18:22, 4:28] = rng.choice([0, 255], size=(4, 24))
    return out


def noisy(frames, seed):
    rng = np.random.default_rng(seed)
    return [f * 0.8 + 20 + rng.normal(scale=3, size=f.shape) for f in frames]


def flat(level, seconds):
    return [np.full((SIZE, SIZE), level, float)] * (seconds * 4)


def bars(frames):
    """Double size, with black bars over the top and bottom."""
    out = [np.kron(f, np.ones((2, 2))) for f in frames]
    for f in out:
        f[:5] = f[-5:] = 16
    return out


def sky(seed, seconds):
    """A smooth fade from light to dark with a little grain, like an empty sky."""
    rng = np.random.default_rng(seed)
    fade = np.linspace(200, 90, SIZE)[:, None] * np.ones(SIZE)
    return [fade + rng.normal(scale=1.5, size=(SIZE, SIZE)) for _ in range(seconds * 4)]


def pack(frames):
    return [
        base64.b64encode(np.clip(np.rint(f), 0, 255).astype(np.uint8).tobytes()).decode()
        for f in frames
    ]


A, B, C, D = (scene(s, 3) for s in (1, 2, 3, 4))
still = [scene(5, 1)[0]] * 16

one, two, *other = (scene(s, 1)[0] for s in range(50, 64))
by_chance = [one, *other[:2], two, *other[2:4], two], [one, *other[4:12], two]

# name, new, old, expected [new start, new end, old start, old end]
CASES = [
    ("same scene at a different time", A + B, C + D + B, [[3, 6, 6, 9]]),
    ("nothing shared", A + B, C + D, []),
    ("new caption, darker and noisier", caption(noisy(B, 8), 9) + A, C + caption(B, 7), [[0, 3, 3, 6]]),
    ("two repeats in swapped order", A + B, B + A, [[0, 3, 3, 6], [3, 6, 0, 3]]),
    ("black screens are not a repeat", flat(0, 3) + A, flat(0, 3) + B, []),
    ("half a second is too short", A + B[:2] + C, D + B[:2] + D, []),
    ("still picture shown in both", still + A, B + still, [[0, 4, 3, 7]]),
    ("black bars added", bars(A + B), C + B, [[3, 6, 3, 6]]),
    ("two empty skies are not a repeat", sky(11, 3) + A, sky(12, 3) + B, []),
    ("video plays on while the old one stays put", still + A, B + still[:4] + C, []),
    ("empty old video", A, [], []),
    ("a few pictures match by chance", A + by_chance[0] + B, C + by_chance[1] + D, []),
]

data = [{"name": n, "new": pack(a), "old": pack(b), "expected": e} for n, a, b, e in CASES]
Path(__file__).with_name("cases.json").write_text(json.dumps(data), encoding="utf-8")
print(len(data), "cases written")

# Whole channels. Shots are named, so each is stored once.
SHOTS = {name: scene(20 + n, 3) for n, name in enumerate("ABCDEFGH")}
SHOTS["a"] = noisy(SHOTS["A"], 30)  # the same shots, in worse quality
SHOTS["b"] = noisy(SHOTS["B"], 31)
SHOTS["-"] = SHOTS["A"][:4]  # one second of A

# name, videos, groups, reused [[video, a moment in it], ...], covered seconds
CHANNELS = [
    ("one shot in three of four videos", ["AB", "CA", "DaE", "F"], [], [[[0, 1.5], [1, 4.5], [2, 4.5]]], [3, 3, 3, 0]),
    ("a saved copy counts once", ["AB", "ab", "CA"], [[0, 1]], [[[0, 1.5], [2, 4.5]]], [3, 3, 3]),
    ("only copies of one video", ["AB", "ab"], [[0, 1]], [], [0, 0]),
    ("one shot twice in the same video", ["ACA", "DA", "EA"], [], [[[0, 1.5], [1, 4.5], [2, 4.5]]], [6, 3, 3]),
    ("two shots, most used first", ["BA", "CA", "AD", "EB"], [], [[[0, 4.5], [1, 4.5], [2, 1.5]], [[0, 1.5], [3, 4.5]]], [6, 3, 3, 3]),
    ("nothing repeated", ["AB", "CD", "EF"], [], [], [0, 0, 0]),
    ("one second is too short", ["B-C", "D-E"], [], [], [0, 0]),
    ("one video", ["AB"], [], [], [0]),
]
channels = {
    "shots": {name: pack(frames) for name, frames in SHOTS.items()},
    "cases": [{"name": n, "videos": v, "groups": g, "reused": r, "covered": c} for n, v, g, r, c in CHANNELS],
}
Path(__file__).with_name("channel_cases.json").write_text(json.dumps(channels), encoding="utf-8")
print(len(CHANNELS), "channel cases written")
