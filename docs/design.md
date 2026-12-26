# SceneTwice: design

## What it is for

People who make Shorts, Reels and TikToks reuse clips without noticing, and
their videos start to look like one video. SceneTwice compares a new video with
older ones and lists the scenes that appear in both, with times and pictures.

## Goals

- A web page that works with no account, no upload, no AI and no API.
- An MCP server, so Claude, Codex and similar tools can run the same check.
- Results a person can verify by looking: both frames, side by side.

## Not goals

- Predicting what YouTube or TikTok will decide.
- Recognising the same *idea* in different footage.
- Finding clips that are flipped, heavily cropped or strongly zoomed.

## Approaches considered

1. One fingerprint per whole video (as videohash does). Fast, but it cannot say
   which scene repeats.
2. An AI model that describes each frame. It understands meaning, but needs a
   large download or a paid API.
3. **Chosen: compare small grey pictures of each moment, tile by tile.** Cheap,
   private and explainable.

## How matching works

1. Take 4 grey frames a second.
2. Cut off edges that stay black for the whole video, then shrink each frame to
   32 x 32 pixels.
3. Split each into 16 tiles. Plain brightness and
   straight fades are taken out first, so two smooth skies do not match. Tiles
   with almost no detail are ignored.
4. Two tiles match when their patterns correlate. Brightness and contrast
   changes do not matter, because each tile is normalised first. A tile may sit
   up to 2 pixels away, so black bars and slight zooms still match.
5. Two frames match when at least half of their detailed tiles match. Because it
   is a vote, a caption that covers a few tiles does not hide a repeat.
6. Matching frames that follow each other in both videos form a scene. Anything
   under 1.5 seconds is dropped. So is a match where one video plays on while
   the other stands still, because those only happen to look alike.

`core.js` and `scenetwice/core.py` implement the same steps. Both are tested
against `tests/cases.json`, so they cannot drift apart.

## Parts

| File | Job |
| --- | --- |
| `core.js` | Matching, for the page |
| `app.js`, `index.html`, `style.css` | The page |
| `scenetwice/core.py` | Matching, for MCP |
| `scenetwice/video.py` | Reads frames from video files |
| `scenetwice/server.py` | The MCP tools |

## Privacy

The page's content security policy blocks every network connection, so it
cannot send a video anywhere. The MCP server only reads local video files and
never writes or connects. Pictures it returns do go to the AI app that asked.
