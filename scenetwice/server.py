"""The MCP server: lets Claude, Codex and other tools run SceneTwice."""

from __future__ import annotations

import io
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

import anyio
import numpy as np
from mcp.server.mcpserver import Context, Image, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from PIL import Image as Picture
from pydantic import BaseModel, Field

from . import __version__, core
from .video import VideoError, check_path, list_videos, picture_at, read_frames

mcp = MCPServer(
    "scenetwice",
    title="SceneTwice",
    version=__version__,
    instructions=(
        "Finds scenes in a new video that already appear in older videos on this computer. "
        "Use find_repeated_scenes before a video is posted. Use show_repeated_scene to look at a "
        "result before you tell the person to change it. A match means the footage looks the "
        "same. It does not predict what YouTube or TikTok will decide."
    ),
)

READ_ONLY = ToolAnnotations(
    read_only_hint=True, destructive_hint=False, idempotent_hint=True, open_world_hint=False
)


class RepeatedScene(BaseModel):
    old_video: str
    new_start: float = Field(description="Seconds into the new video")
    new_end: float
    old_start: float = Field(description="Seconds into the old video")
    old_end: float


class Report(BaseModel):
    summary: str
    scenes: list[RepeatedScene]
    repeated_seconds: float
    new_video_seconds: float
    videos_checked: int
    problems: list[str] = Field(description="Videos that could not be checked, and why")


@lru_cache(maxsize=64)
def _prints(file: Path, modified: int, size: int) -> np.ndarray:
    return core.fingerprint(read_frames(file))


def prints(file: Path) -> np.ndarray:
    """Fingerprints of a file, remembered until the file changes."""
    info = file.stat()
    return _prints(file, info.st_mtime_ns, info.st_size)


@mcp.tool(title="Find repeated scenes", annotations=READ_ONLY)
async def find_repeated_scenes(
    new_video: Annotated[str, Field(description="Full path of the new video file")],
    old_videos: Annotated[
        list[str], Field(description="Full paths of older video files, or of folders that hold them", min_length=1)
    ],
    ctx: Context,
    sensitivity: Annotated[
        Literal["strict", "normal", "loose"],
        Field(description="loose finds more, but may flag scenes that only look alike"),
    ] = "normal",
    shortest: Annotated[
        float, Field(ge=0.5, le=60, description="Ignore repeats shorter than this many seconds")
    ] = core.SHORTEST,
) -> Report:
    """List the scenes of a new video that also appear in older videos, with times."""
    try:
        new_file = check_path(new_video)
        new = await anyio.to_thread.run_sync(prints, new_file)
    except (VideoError, OSError) as error:
        raise ToolError(str(error)) from error

    files, problems = list_videos(old_videos, skip=new_file)
    if not files:
        raise ToolError("No older videos to compare with. " + " ".join(problems))

    found: list[tuple[Path, core.Scene]] = []
    checked = 0
    for number, file in enumerate(files):
        await ctx.report_progress(number, len(files), f"Checking {file.name}")
        try:
            old = await anyio.to_thread.run_sync(prints, file)
        except (VideoError, OSError) as error:
            problems.append(str(error))
            continue
        scenes = await anyio.to_thread.run_sync(core.find_scenes, new, old, sensitivity, shortest)
        found += [(file, scene) for scene in scenes]
        checked += 1
    if not checked:
        raise ToolError("None of the older videos could be read. " + " ".join(problems))

    found.sort(key=lambda item: (item[1].new_start, item[0].name))
    seconds = core.repeated_seconds([scene for _, scene in found])
    length = len(new) / core.FPS
    if found:
        summary = f"{len(found)} repeated scene(s), covering {seconds:g} of {length:g} seconds."
    else:
        summary = f"No repeated scenes found in {checked} older video(s)."
    return Report(
        summary=summary,
        scenes=[
            RepeatedScene(
                old_video=str(file),
                new_start=s.new_start,
                new_end=s.new_end,
                old_start=s.old_start,
                old_end=s.old_end,
            )
            for file, s in found
        ],
        repeated_seconds=seconds,
        new_video_seconds=length,
        videos_checked=checked,
        problems=problems,
    )


@mcp.tool(title="Show a repeated scene", annotations=READ_ONLY)
def show_repeated_scene(
    new_video: Annotated[str, Field(description="Full path of the new video file")],
    new_time: Annotated[float, Field(ge=0, description="Seconds into the new video")],
    old_video: Annotated[str, Field(description="Full path of the older video file")],
    old_time: Annotated[float, Field(ge=0, description="Seconds into the older video")],
) -> Image:
    """Show both moments in one picture: the new video on the left, the old on the right."""
    try:
        left = picture_at(check_path(new_video), new_time)
        right = picture_at(check_path(old_video), old_time)
    except VideoError as error:
        raise ToolError(str(error)) from error
    both = Picture.new("RGB", (left.width + 16 + right.width, left.height), "white")
    both.paste(left, (0, 0))
    both.paste(right, (left.width + 16, 0))
    data = io.BytesIO()
    both.save(data, "JPEG", quality=85)
    return Image(data=data.getvalue(), format="jpeg")


def main() -> None:
    mcp.run()


if __name__ == "__main__":
    main()
