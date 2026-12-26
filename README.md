# SceneTwice

Find scenes in a new video that you already used in an older one.

If you make Shorts, Reels or TikToks, it is easy to reuse the same clips until
every video looks alike. SceneTwice compares a new video with your older ones
and shows each repeated scene, with the times and both pictures side by side.

- Free and open source
- No account, no AI model and no API key
- Your videos stay on your computer

**[Open SceneTwice in your browser](https://jimmy11220402-tech.github.io/scenetwice/)**

There are two ways to use it.

## 1. The web page

Open the [web page](https://jimmy11220402-tech.github.io/scenetwice/), add your
new video and your older ones, then press **Find repeated scenes**. You can also
download this project and open `index.html`, which works without internet.

The page is blocked from making any network connection, so it cannot upload
your videos.

## 2. From Claude, Codex or another AI app (MCP)

This lets you ask things like "Does my new video reuse anything from my old
Shorts folder?"

You need [Python](https://www.python.org/downloads/) 3.11 or newer and
[Git](https://git-scm.com/downloads).

```
python -m pip install git+https://github.com/jimmy11220402-tech/scenetwice
```

Then connect it. For Claude Code:

```
claude mcp add --scope user scenetwice -- python -m scenetwice.server
```

For Codex:

```
codex mcp add scenetwice -- python -m scenetwice.server
```

For other apps that use an `mcpServers` settings file:

```json
{
  "mcpServers": {
    "scenetwice": { "command": "python", "args": ["-m", "scenetwice.server"] }
  }
}
```

| Tool | What it does |
| --- | --- |
| `find_repeated_scenes` | Lists repeated scenes. Takes one new video, and older videos or whole folders |
| `show_repeated_scene` | Returns both moments as one picture |

Both tools only read video files. The checking happens on your computer, but the
results, file names and any picture from `show_repeated_scene` go to the AI app
you are using.

## What it can and can't see

It can match a scene that has a new caption, black bars, a slight zoom,
different brightness or lower quality.

It can miss a scene that is flipped, turned sideways, cropped a lot, zoomed in a
lot, or shorter than 1.5 seconds. You can raise that limit to ignore quick repeats. It does not understand meaning, so two
different clips of the same subject are not a repeat.

A match does not tell you what YouTube or TikTok will decide.

It is made for short videos. Long ones work, but take more time.

## How it works

Four times a second it takes a small grey picture of the video, cuts off black
bars and splits the rest into 16 tiles. Two moments match when at least half of
their tiles look the same. Matching moments in a row become a scene. There is
more in [docs/design.md](docs/design.md).

## Working on it

```
python -m venv .venv
.venv/Scripts/python -m pip install -e . pytest
.venv/Scripts/python -m pytest
```

On Mac and Linux, use `.venv/bin/python`.

To test the page's code, run `python -m http.server` and open
<http://localhost:8000/tests/>.

The matching rules live in both `core.js` and `scenetwice/core.py`. If you
change one, change the other. Both are tested against `tests/cases.json`.

## Licence

[MIT](LICENSE)
