"""Reads frames from local video files. Nothing here writes or connects."""

from __future__ import annotations

from pathlib import Path

import av
import numpy as np
from PIL import Image

from .core import FPS, SAMPLE

EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"}


class VideoError(Exception):
    """A video could not be used. The message is safe to show to a person."""


def check_path(path: str) -> Path:
    file = Path(path).expanduser()
    if not file.is_file():
        raise VideoError(f"No file at {path}")
    if file.suffix.lower() not in EXTENSIONS:
        raise VideoError(f"{file.name} is not a supported video. Use {', '.join(sorted(EXTENSIONS))}")
    return file.resolve()


def _open(file: Path):
    # "file" only: a crafted video must not be able to make us open a web address
    return av.open(str(file), options={"protocol_whitelist": "file"})


def _frames(container):
    """Yield (seconds from the start, frame)."""
    if not container.streams.video:
        raise VideoError("it has no picture")
    stream = container.streams.video[0]
    stream.codec_context.thread_type = "AUTO"
    first = None
    for frame in container.decode(stream):
        if frame.time is None:
            continue
        if first is None:
            first = frame.time
        yield frame.time - first, frame


def _turn(pixels: np.ndarray, frame) -> np.ndarray:
    """Apply the rotation that phones store beside the picture."""
    return np.rot90(pixels, round((getattr(frame, "rotation", 0) or 0) / 90) % 4)


def read_frames(file: Path) -> np.ndarray:
    """Small grey frames, FPS per second, as count x SAMPLE x SAMPLE."""
    out: list[np.ndarray] = []
    try:
        with _open(file) as container:
            for seconds, frame in _frames(container):
                if seconds + 1e-6 < len(out) / FPS:
                    continue
                grey = frame.reformat(SAMPLE, SAMPLE, "gray", interpolation="AREA").to_ndarray()
                small = _turn(grey, frame)
                while len(out) / FPS <= seconds + 1e-6:
                    out.append(small)
    except (av.FFmpegError, OSError, ValueError, VideoError) as error:
        raise VideoError(f"Could not read {file.name}: {getattr(error, 'strerror', None) or error}") from error
    if not out:
        raise VideoError(f"Could not read {file.name}: no frames found")
    return np.stack(out)


def picture_at(file: Path, seconds: float, height: int = 640) -> Image.Image:
    """The picture shown at a time. Past the end gives the last picture."""
    last = None
    try:
        with _open(file) as container:
            stream = container.streams.video[0] if container.streams.video else None
            if stream is not None and seconds > 1:
                start = stream.start_time or 0
                container.seek(int(start + (seconds - 1) / stream.time_base), stream=stream)
                offset = float(start * stream.time_base)
            else:
                offset = None
            if stream is None:
                raise VideoError("it has no picture")
            for frame in container.decode(stream):
                if frame.time is None:
                    continue
                if offset is None:
                    offset = frame.time
                last = frame
                if frame.time - offset + 1e-6 >= seconds:
                    break
    except (av.FFmpegError, OSError, ValueError, VideoError) as error:
        raise VideoError(f"Could not read {file.name}: {getattr(error, 'strerror', None) or error}") from error
    if last is None:
        raise VideoError(f"Could not read {file.name}: no frames found")
    image = Image.fromarray(_turn(last.to_ndarray(format="rgb24"), last))
    return image.resize((max(1, round(image.width * height / image.height)), height))


def list_videos(paths: list[str], skip: Path | None = None) -> tuple[list[Path], list[str]]:
    """Expand files and folders. Returns the videos and the paths not found."""
    found: dict[Path, None] = {}
    missing: list[str] = []
    for path in paths:
        place = Path(path).expanduser()
        if place.is_dir():
            for file in sorted(place.iterdir()):
                if file.is_file() and file.suffix.lower() in EXTENSIONS:
                    found[file.resolve()] = None
        else:
            try:
                found[check_path(path)] = None
            except VideoError as error:
                missing.append(str(error))
    found.pop(skip, None)
    return list(found), missing
