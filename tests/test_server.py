import asyncio
import sys

import av
import numpy as np
import pytest
from mcp import Client, StdioServerParameters
from PIL import Image

from scenetwice import video
from scenetwice.server import mcp


def shot(seed, seconds=3, fps=12, width=180, height=320):
    """Frames of a made-up moving shot."""
    rng = np.random.default_rng(seed)
    small = rng.integers(0, 255, size=(12, 12, 3), dtype=np.uint8)
    big = np.asarray(Image.fromarray(small).resize((width + 60, height + 60), Image.BICUBIC))
    return [big[n // 2 : n // 2 + height, n // 2 : n // 2 + width] for n in range(seconds * fps)]


def write(path, frames, fps=12):
    with av.open(str(path), "w") as out:
        stream = out.add_stream("libx264", rate=fps)
        codec = stream.codec_context
        codec.height, codec.width = frames[0].shape[:2]
        codec.pix_fmt = "yuv420p"
        for frame in frames:
            out.mux(stream.encode(av.VideoFrame.from_ndarray(np.ascontiguousarray(frame), format="rgb24")))
        out.mux(stream.encode())
    return path


@pytest.fixture(scope="module")
def folder(tmp_path_factory):
    place = tmp_path_factory.mktemp("my videos")
    write(place / "new one.mp4", shot(1) + shot(2))
    write(place / "old é.mp4", shot(3) + shot(4) + shot(2))
    write(place / "other.mp4", shot(5) + shot(6))
    (place / "broken.mp4").write_bytes(b"not a video")
    (place / "notes.txt").write_text("hello")
    return place


def call(tool, **arguments):
    async def go():
        async with Client(mcp) as client:
            return await client.call_tool(tool, arguments)

    return asyncio.run(go())


def test_finds_the_scene_in_a_folder(folder):
    result = call("find_repeated_scenes", new_video=str(folder / "new one.mp4"), old_videos=[str(folder)])
    assert not result.is_error, result.content
    report = result.structured_content
    assert report["videos_checked"] == 2  # not itself, not the broken one
    [scene] = report["scenes"]
    assert scene["old_video"].endswith("old é.mp4")
    times = [scene[k] for k in ("new_start", "new_end", "old_start", "old_end")]
    assert np.allclose(times, [3, 6, 6, 9], atol=0.5), times
    assert len(report["problems"]) == 1 and "broken.mp4" in report["problems"][0]


def test_nothing_repeated(folder):
    report = call(
        "find_repeated_scenes", new_video=str(folder / "new one.mp4"), old_videos=[str(folder / "other.mp4")]
    ).structured_content
    assert report["scenes"] == [] and report["summary"].startswith("No repeated scenes")


@pytest.mark.parametrize("bad", ["missing.mp4", "notes.txt", "broken.mp4"])
def test_bad_new_video_is_explained(folder, bad):
    result = call("find_repeated_scenes", new_video=str(folder / bad), old_videos=[str(folder / "other.mp4")])
    assert result.is_error and bad in result.content[0].text


def test_no_old_videos(folder, tmp_path):
    result = call("find_repeated_scenes", new_video=str(folder / "new one.mp4"), old_videos=[str(tmp_path)])
    assert result.is_error and "No older videos" in result.content[0].text


def test_whole_channel(folder):
    result = call("check_channel", videos=[str(folder)])
    assert not result.is_error, result.content
    report = result.structured_content
    assert report["videos_checked"] == 3 and report["almost_the_same"] == []
    [scene] = report["reused_scenes"]
    moments = {use["video"][-9:]: use["time"] for use in scene["uses"]}
    assert scene["videos"] == 2 and 3 <= moments["w one.mp4"] <= 6 and 6 <= moments["old é.mp4"] <= 9
    seconds = [v["repeated_seconds"] for v in report["videos"]]
    assert np.allclose(seconds, [3, 3, 0], atol=0.5) and report["videos"][2]["video"].endswith("other.mp4")
    assert len(report["problems"]) == 1 and "broken.mp4" in report["problems"][0]


def test_channel_with_one_readable_video(folder):
    result = call("check_channel", videos=[str(folder / "other.mp4"), str(folder / "broken.mp4")])
    assert result.is_error and "at least two videos" in result.content[0].text and "broken.mp4" in result.content[0].text


def test_picture_of_both(folder):
    result = call(
        "show_repeated_scene",
        new_video=str(folder / "new one.mp4"),
        new_time=4,
        old_video=str(folder / "old é.mp4"),
        old_time=7,
    )
    assert not result.is_error and result.content[0].type == "image"


def test_picture_is_the_right_moment(folder):
    seen = np.asarray(video.picture_at(folder / "old é.mp4", 7.0, 320), dtype=float)
    assert np.abs(seen - shot(2)[12]).mean() < 12  # one second into the third shot


def test_starts_as_a_real_program(folder):
    async def go():
        server = StdioServerParameters(command=sys.executable, args=["-m", "scenetwice.server"])
        async with Client(server) as client:
            return {tool.name for tool in (await client.list_tools()).tools}

    assert asyncio.run(go()) == {"find_repeated_scenes", "check_channel", "show_repeated_scene"}
