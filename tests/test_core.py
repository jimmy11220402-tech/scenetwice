import base64
import json
from pathlib import Path

import numpy as np
import pytest

from scenetwice import core

CASES = json.loads(Path(__file__).with_name("cases.json").read_text(encoding="utf-8"))

CHANNELS = json.loads(Path(__file__).with_name("channel_cases.json").read_text(encoding="utf-8"))


def frames(packed):
    if not packed:
        return np.zeros((0, core.SIZE, core.SIZE), np.uint8)
    raw = [np.frombuffer(base64.b64decode(p), np.uint8) for p in packed]
    side = round(len(raw[0]) ** 0.5)
    return np.stack(raw).reshape(-1, side, side)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_shared_cases(case):
    found = core.find_scenes(
        core.fingerprint(frames(case["new"])), core.fingerprint(frames(case["old"]))
    )
    got = [[s.new_start, s.new_end, s.old_start, s.old_end] for s in found]
    assert np.shape(got) == np.shape(case["expected"]), got
    assert np.allclose(got, case["expected"], atol=0.5), got


def test_repeated_seconds_counts_overlap_once():
    scenes = [core.Scene(0, 3, 0, 3), core.Scene(2, 5, 9, 12), core.Scene(8, 9, 0, 1)]
    assert core.repeated_seconds(scenes) == 6


@pytest.mark.parametrize("case", CHANNELS["cases"], ids=lambda c: c["name"])
def test_channel_cases(case):
    videos = [sum((CHANNELS["shots"][shot] for shot in video), []) for video in case["videos"]]
    got = core.check_channel([core.fingerprint(frames(v)) for v in videos])
    assert got.groups == case["groups"]
    assert np.allclose(got.covered, case["covered"], atol=0.5), got.covered
    assert [sorted(u.video for u in row) for row in got.reused] == [[v for v, _ in row] for row in case["reused"]]
    for row, expected in zip(got.reused, case["reused"]):
        times = [u.time for u in sorted(row, key=lambda u: u.video)]
        assert np.allclose(times, [t for _, t in expected], atol=0.75), row
        assert all(u.start <= u.time < u.end for u in row)


def test_scene_found_from_the_other_video_only():
    first, second = core.Scene(5, 8, 6, 9), core.Scene(0, 2.5, 1, 3)
    # `second` was found from the old video, so its times are the other way round
    turned = core.Scene(1, 3, 0, 2.5)
    assert core._both_sides([first], [turned], 1.5) == [second, first]
    assert core._both_sides([first], [core.Scene(6, 9, 5, 8)], 1.5) == [first]  # already known
    assert core._both_sides([first], [core.Scene(1, 3, 0, 1)], 1.5) == [first]  # too short here
