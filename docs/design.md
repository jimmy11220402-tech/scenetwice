# SceneTwice: design

## What it is for

People who make Shorts, Reels and TikToks reuse clips without noticing, and
their videos start to look like one video. SceneTwice compares a new video with
older ones and lists the scenes that appear in both, with times and pictures.
It can also check a whole channel and show which scenes it reuses most.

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
   the other stands still, or where fewer than a third of the frames on either
   side match, because those only happen to look alike.
7. This is done from both videos. A scene that only shows up from one side is
   still in both, so it is added to the other.

## How a channel is ranked

1. Compare every pair of videos.
2. Two videos that share at least 95% both ways are almost the same. They count
   as one, so a second upload does not fill the list.
3. Find the moment shared by the most videos and look for the frame that matches
   it best in each of them. A half empty frame can match on a few corners, so
   those are left out. Then do the same with what is left.
4. Rows join when at least half of their scenes match, because one shot can be
   used in several colours.

The page reads a video by playing it at 8 times the speed and jumping back for
any frame it missed. It compares up to four pairs at once in workers, and on the
page itself where workers are not allowed.

`core.js` and `scenetwice/core.py` implement the same steps. Both are tested
against `tests/cases.json` and `tests/channel_cases.json`, so they cannot drift
apart.

## Parts

| File | Job |
| --- | --- |
| `core.js` | Matching, for the page |
| `reader.js` | Reads frames from videos in the browser |
| `pool.js`, `worker.js` | Compare several pairs at once |
| `card.js` | Draws the result picture |
| `example.js` | Three short clips for the example, made by `tests/make_example.py` |
| `app.js`, `index.html`, `style.css` | The page |
| `scenetwice/core.py` | Matching, for MCP |
| `scenetwice/video.py` | Reads frames from video files |
| `scenetwice/server.py` | The MCP tools |

## Privacy

The page's content security policy blocks every network connection, so it
cannot send a video anywhere. The MCP server only reads local video files and
never writes or connects. Pictures it returns do go to the AI app that asked.
