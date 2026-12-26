import base64
import json
from pathlib import Path

import numpy as np
import pytest

from scenetwice import core

CASES = json.loads(Path(__file__).with_name("cases.json").read_text(encoding="utf-8"))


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
