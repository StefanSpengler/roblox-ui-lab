# Roblox UI Lab

Design Roblox windows in your browser and see them at computer and phone size in seconds, without opening Studio.

![The editor with an example window open](docs/editor.png)

- **Click and move things.** Drag, resize, change text and colours, undo, save.
- **See every screen size.** Computer, full HD, phone and tablet.
- **Find mistakes.** It points out cut-off text, overlaps, faint text and buttons too small to tap.
- **Compare ideas.** Make variants of a window and look at them side by side.
- **Take it to Roblox.** It writes the Luau that builds the same window in Studio.

It draws with the fonts from your own Roblox install and follows Roblox's layout rules (scale and offset, lists, grids, padding, aspect ratios, automatic size).

## Start

You need Windows, [Python](https://www.python.org/downloads/) 3.10 or newer, Roblox Studio, and Chrome or Edge.

1. Press **Code**, then **Download ZIP**, and unzip it.
2. Double-click `start.bat`. The first time takes about a minute, because it installs two Python packages into this folder.
3. The editor opens in your browser. Close the black window to stop it.

## Your own pictures

Put them anywhere in the `art` folder and pick them in the editor. They don't have to be on Roblox yet.

Once they are, write their ids in `art/assets.json`, so the Luau uses them:

```json
{ "art/icons/star": 1234567890 }
```

A screenshot of your game saved as `art/backdrop.png` replaces the sky behind the window.

## Commands

Open a terminal in this folder.

| Command | What it does |
|---|---|
| `.\ui new Shop` | Makes a new window called Shop |
| `.\ui edit Shop` | Opens it in the editor |
| `.\ui shot Shop --size pc,phone` | Saves pictures of it |
| `.\ui check Shop` | Lists what is wrong with it. Try it on `Example`: its buttons are too small on a phone |
| `.\ui compare Shop Shop.B` | Puts two versions in one picture |
| `.\ui push Shop` | Writes the Luau |
| `.\ui kit` | Shows the ready-made pieces |

Pictures and Luau land in `output`.

**To put a window in your game:** run `.\ui push Shop`, open the file it names, and paste it into Studio's command bar. It adds a new, switched-off screen called `ShopLab` to StarterGui and changes nothing else.

## How it works

A window is a JSON file in `screens` with Roblox's own class and property names:

```json
{ "class": "TextLabel", "name": "Title", "props": { "Text": "Shop", "TextSize": 42, "Size": [1, 0, 0, 60] } }
```

`Size` is `[x scale, x offset, y scale, y offset]`. `{ "use": "Button", "text": "Buy", "color": "green" }` puts in a ready-made piece from `kit`. Change those files to make the pieces look like your game.

The editor runs on your own PC and only your PC can open it. `python test.py` checks the tool itself.

## What it can't do

- It can't copy a window out of a game you already have.
- 3D views (ViewportFrame) show a grey cube.
- A picture that is only a Roblox id shows as a pink cross until you add the file to `art` and its id to `assets.json`.
- It doesn't run scripts, so check how the window behaves in Studio.

## License

MIT
