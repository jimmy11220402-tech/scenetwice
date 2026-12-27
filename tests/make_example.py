"""Cut the three example clips in example.js. Run: python tests/make_example.py FOLDER_OF_SHORTS"""

import base64
import io
import json
import sys
from fractions import Fraction
from pathlib import Path

import av

ROOT = Path(__file__).parents[1]
CLIPS = [  # file, first second, last second, name shown on the page
    ("what-if-ai-history.mp4", 0, 8, "example-1.mp4"),
    ("what-if-ai-truth.mp4", 0, 8, "example-2.mp4"),
    ("what-if-gemini-street.mp4", 3, 11, "example-3.mp4"),
]


def cut(path: Path, start: float, end: float) -> bytes:
    """A small silent copy of part of a video."""
    out = io.BytesIO()
    with av.open(str(path)) as source, av.open(out, "w", format="mp4") as copy:
        stream = copy.add_stream("libx264", rate=24)
        coder = stream.codec_context
        coder.width, coder.height, coder.pix_fmt = 270, 480, "yuv420p"
        coder.time_base = Fraction(1, 24)
        coder.options = {"crf": "27", "preset": "veryslow"}
        done = 0
        for frame in source.decode(video=0):
            if frame.time < start + done / 24:
                continue
            if frame.time >= end:
                break
            small = frame.reformat(270, 480, "yuv420p", interpolation="AREA")
            small.pts, small.time_base = done, Fraction(1, 24)
            copy.mux(stream.encode(small))
            done += 1
        copy.mux(stream.encode())
    return out.getvalue()


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    clips = [{"name": name, "data": base64.b64encode(cut(folder / file, a, b)).decode()} for file, a, b, name in CLIPS]
    text = "// Three short clips for the example button, made by tests/make_example.py\n"
    text += "window.SceneTwiceExample = " + json.dumps(clips, indent=1) + ";\n"
    (ROOT / "example.js").write_text(text, encoding="utf8", newline="\n")
    print(f"example.js is {len(text) / 1e6:.2f} MB")
