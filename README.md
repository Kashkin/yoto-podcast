<img src="yoto-podcasts.png" alt="Yoto Podcast icon" width="96" height="96" />

# yoto-podcast

The home for Nick's [Yoto](https://yotoplay.com) work. Built for a single-user, single-Mac setup.

- **Albums:** turn audio from any source (CD rips, downloads) into a finished album in the Box Yoto library: named files, ID3 tags, cover, track guide. See [Albums](#albums).
- **Cards:** create and edit Make Your Own cards from the command line, including icons from Yoto, [Tinker](https://tinker.audio), yotoicons.com and Nick's own uploads. See [Make Your Own cards](#make-your-own-cards).
- **Podcasts:** watch RSS feeds, download new episodes, and push them to cards as new chapters, daily under launchd.

<a href="https://tinker.audio/?from=api&app=906462c4-6130-4378-9f24-ad9ca7ac4c88" target="_blank" rel="noopener" aria-label="Icons powered by Tinker" data-tinker-app="906462c4-6130-4378-9f24-ad9ca7ac4c88">
  <img src="https://cdn.tinker.audio/powered-by-tinker.svg" alt="Icons powered by Tinker" width="198" height="40" />
</a>

## Podcasts: what it does

- Polls each configured RSS feed for new episodes.
- Downloads new episodes to a local directory as `NN - Title.mp3` (zero-padded number, newest = highest).
- Uploads each new file to Yoto, transcodes via the Yoto API, and prepends a chapter to the configured card so the newest episode is at the top.
- Sends a macOS notification per new episode (via a small bundled `.app` so the notification gets a custom icon).
- The filesystem is the source of truth — there is no database or state file. New episodes are detected by comparing the latest local filename against the feed, and episodes to push by comparing local files against the highest-numbered chapter on the card.

## Requirements

- macOS (notifications and launchd are macOS-specific).
- Node.js ≥ 24 (the project uses native `fetch`, `Readable.fromWeb`, and ES modules).
- A Yoto account with at least one card you control.

## Install

```bash
git clone <this repo> ~/Code/yoto-podcast
cd ~/Code/yoto-podcast
npm install
```

To run it as `yoto <command>` from anywhere, put a wrapper on your PATH (it runs on whatever `node` is on PATH; Node 26 needs the warning flag for tsx's ESM loader):

```bash
printf '#!/bin/sh\nNODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--disable-warning=DEP0205" exec %s/node_modules/.bin/tsx %s/src/cli.ts "$@"\n' "$PWD" "$PWD" \
  > ~/.local/bin/yoto && chmod +x ~/.local/bin/yoto
```

`yoto card show <id>` is then the same as `npx tsx src/cli.ts card show <id>` in this folder.

## Configure

Albums and card labels need to know where your Yoto library lives. Copy `.env.example` to `.env` and set `YOTO_LIBRARY` (a leading `~/` is expanded):

```bash
cp .env.example .env
```

To search Tinker Icons, also set `TINKER_API_KEY` to your app's key from [Tinker for developers](https://developers.tinker.audio), or to a 1Password reference such as `op://Private/Tinker API/key`, which is read with `op read` each time a search runs. If you're signed in to more than one 1Password account, set `OP_ACCOUNT` in `.env` to the one holding the key.

For podcasts, create `~/.config/yoto-podcast/config.json`:

```json
{
  "yoto": {
    "clientId": "<your Yoto OAuth client ID>"
  },
  "podcasts": [
    {
      "name": "Dino Dome",
      "feedUrl": "https://example.com/dino-dome.rss",
      "directory": "/Users/you/Podcasts/Dino Dome",
      "cardId": "eS2sa",
      "skipPatterns": ["(Replay)"]
    }
  ]
}
```

Fields:

- `name` — display name, used in logs and notifications.
- `feedUrl` — RSS feed URL.
- `directory` — where MP3s are saved. Created on first download.
- `cardId` — the short Yoto card ID (visible in the My-O web UI URL).
- `skipPatterns` — optional, case-insensitive substring matches. Episodes with a matching title are not downloaded.

## Authenticate

You need a public client in Yoto's [developer dashboard](https://dashboard.yoto.dev/) with every public scope ticked (the list is `SCOPE` in `src/commands/auth.ts`), and `http://127.0.0.1:8787/callback` as an allowed callback URL. Put its client ID in `yoto.clientId` in the config. Then run once:

```bash
npx tsx src/cli.ts auth
```

It opens Yoto's sign-in page in your browser (or prints the URL) and waits on port 8787 for Yoto to send you back. Tokens are saved to `~/.config/yoto-podcast/tokens.json`. The access token is refreshed automatically on each `check` run.

## Commands

```bash
# Check all feeds, download new episodes, upload to Yoto
npx tsx src/cli.ts check

# Download a podcast's full back-catalogue and (optionally) populate a card
npx tsx src/cli.ts backfill \
  --feed https://example.com/feed.rss \
  --dir "/Users/you/Podcasts/Show Name" \
  --name "Show Name" \
  --card abc12
```

`check` is idempotent — running it twice in a row will report "Up to date" the second time. If a download fails, the run stops there for that podcast and the next run retries it. An episode that downloaded but didn't reach the card (Yoto was down, or the token had expired) is pushed on the next run: `check` pushes every local episode numbered above the highest-numbered chapter on the card. It exits non-zero when any podcast had a feed, download or push error, or when there was no valid Yoto token, so `launchctl list` shows a run that needs attention.

`backfill` downloads missing files only (files already there are matched by title, so re-runs are safe), then if `--card` is given, replaces the card's chapter list with the full catalogue (newest first) and resets the chapter icons. `--limit <n>` takes only the newest n episodes, for a catalogue too big for one card. `--skip <patterns...>` leaves out episodes the way `skipPatterns` does for `check`. Use it for first-time setup, and pass `--dry-run` first to see what it would download and put on the card.

### Adding a podcast

Dry-run each step that takes `--dry-run` first.

1. Download the episodes: `backfill --feed <url> --dir "<library>/Podcasts/<Name>" --name "<Name>"`. Add `--limit 100` when the feed has more than 100 episodes, and `--skip` for trailers and cross-promotions.
2. Make the card from a scratch folder holding a copy of one episode: `card create "<scratch>/<Name>" --title "<Name>" --cover cover.jpg`. It prints the card ID.
3. Put every episode on it, newest first: the same `backfill` command with `--card <cardId>`.
4. Add the podcast to `podcasts` in `~/.config/yoto-podcast/config.json` with that `cardId` and the same skip patterns.
5. Run `check`; the new podcast should report "Up to date".

## Make Your Own cards

Commands for any MYO card, not just podcasts. They use the same tokens as `check`. Chapters count from 1, as on the player.

```bash
# Read
npx tsx src/cli.ts card list [--json]
npx tsx src/cli.ts card show <cardId> [--json]   # --json prints the card as Yoto stores it
npx tsx src/cli.ts icons search moon
npx tsx src/cli.ts icons tinker "grey wolf" --sheet wolves.png   # Tinker Icons, plus a picture of the results
npx tsx src/cli.ts icons mine [--sheet mine.png]   # your own uploaded icons, as an HTML contact sheet

# Create: one chapter per "NN - Title.mp3", ordered by NN.
# Title defaults to the folder name; ID3 title is used if a file name has no title.
npx tsx src/cli.ts card create "/path/to/Album" --cover cover.jpg [--title "..."] [--icon <icon>]

# Card edits
npx tsx src/cli.ts card rename <cardId> "New title"
npx tsx src/cli.ts card cover <cardId> new-cover.jpg

# Chapter edits
npx tsx src/cli.ts chapter rename <cardId> 3 "Blast off"
npx tsx src/cli.ts chapter icon <cardId> 3 "Crescent moon"   # or a media ID, a 16x16 PNG, or yoto:#id
npx tsx src/cli.ts chapter icon <cardId> 3 https://yotoicons.com/static/uploads/1701.png   # or yotoicons:1701
npx tsx src/cli.ts chapter icon <cardId> 3 tinker:<id>   # or its cdn.tinker.audio URL
npx tsx src/cli.ts chapter audio <cardId> 3 "03 - Part 2.mp3"
npx tsx src/cli.ts chapter add <cardId> "16 - Bonus.mp3" [--at 2] [--title "..."] [--icon <icon>]
npx tsx src/cli.ts chapter remove <cardId> 16
npx tsx src/cli.ts chapter move <cardId> 16 1
```

Every edit fetches the card, changes only what was asked, prints the change, then saves. Add `--dry-run` to any create or edit to see the change without uploading or saving.

- `card create` refuses if a card with the same title exists (`--allow-duplicate` to override), and uploads every file before creating the card, so a failed upload leaves no half-made card. Uploads run three at a time and retry with back-off when Yoto refuses (429) or errors (5xx); any track that still fails is named, and a re-run only re-uploads what's missing.
- An icon name that matches several public icons lists them with their media IDs; pass the ID instead.
- yotoicons.com icons are paste-in only: find one on the site, then pass its image URL or `yotoicons:<id>`. The CLI downloads that PNG, bumps the site's download count for the artist, and uploads it as a custom icon. There's no yotoicons search, because their API needs a key.
- Tinker Icons can be searched by name, misspelling or meaning ("something for bedtime"). `icons tinker` lists `tinker:<id>` refs numbered in the same order as `--sheet`'s picture (left to right, ten to a row). Pass a ref anywhere an icon goes; the CLI downloads the PNG from Tinker's CDN and uploads it as a custom icon.
- Tinker gives each app 30 searches a minute, 150 an hour, 500 a day and 5,000 results a day, over rolling windows. Every search counts its `--limit` (default 12) against the results, so the default allows about 400 searches a day and `--limit 100` only 50. `icons tinker` keeps its own count in `~/Library/Caches/yoto-podcast/tinker-usage.json` and stops before a limit, saying when there's room again, rather than letting Tinker refuse.
- Chapter numbers on the player are renumbered after add/remove/move, unless the card uses custom labels.
- Uploading a PNG, yotoicons or Tinker icon first checks your icon library pixel by pixel and reuses a match instead of uploading a duplicate.
- `icons mine` writes a contact sheet of your uploaded icons (newest first, click to copy `yoto:#<id>`) and flags any picture uploaded twice. `--sheet mine.png` also writes them as pictures, 100 to a page and ten to a row (`mine-1.png`, `mine-2.png`, ...), with `mine.txt` listing the page, row, column and `yoto:#<id>` of each.
- When the album folder has an `album.json` (see [Albums](#albums)), `card create` takes chapter titles and `yotoIcon`s from it, skips `leaveOff` tracks, and uses the cover from `Cover images/`.
- After creating a card, link it to a physical MYO card in the Yoto app.

## Icon sets

For a podcast whose episodes are match-ups ("03 - Rex vs Raptor", "12 - Team Big v Team Small"), these commands give each episode an animated 16×16 icon. It flicks between the left competitor, a yellow VS, and the right competitor turned to face left. Everything lives in an `Icons/` folder inside the podcast's folder (the `directory` in config), and the card comes from that podcast's `cardId`.

```
Icons/
  icons.json      what you decide: each competitor's sprite, colours and tier
  progress.md     generated: what's done and what to make next
  uploads.json    generated: which GIF has which yoto:#id
  pixellab/       sheets as you made them
  bases/          16×16 sprites, transparent, facing right
  stills/         generated: one still per competitor
  gifs/           generated: one GIF per episode
```

```json
{
  "sprites": { "longneck": "bases/longneck.png", "rex": "bases/rex.png" },
  "competitors": {
    "Rex": { "sprite": "rex", "tier": 1 },
    "Longneck": { "sprite": "longneck", "palette": { "hue": 175, "sat": 0.45 }, "tier": 2 }
  },
  "teams": { "palette": { "hue": 45, "sat": 0.75 }, "sprites": { "Big": "longneck", "Small": "rex" } }
}
```

Competitor names are written exactly as in the episode titles. Look-alike competitors can share a sprite and get their own `palette`: a `hue` (0–360) and a `sat` (0–1, default 0.5). The sprite's colours are sorted by brightness and swapped for the same number of steps along a ramp of that hue, which turns cooler in the shadows and warmer in the highlights, so the drawing stays exactly as drawn. Near-black outline pixels stay as they are. Without a palette, a competitor keeps its sprite's colours. `tier` (1 = best known) orders the "Next up" list. Team episodes use the `teams` sprites, all in the team palette.

```bash
npx tsx src/cli.ts iconset crop sheet.png 2 4 "<podcast>/Icons/bases/longneck.png"   # tile row 2, column 4 of an 8x8 sheet
npx tsx src/cli.ts iconset build "<podcast>/Icons" [--dry-run]   # stills, GIFs, then progress.md
npx tsx src/cli.ts iconset status "<podcast>/Icons"              # just rewrite progress.md
npx tsx src/cli.ts iconset apply "<podcast>/Icons" --dry-run     # then without --dry-run; --episode <n> for one
```

- `crop` takes 16 px tiles as they are and halves 32 px tiles by keeping every second pixel. Check a halved tile before using it.
- `build` lists sprites that are missing or not 16×16, and warns about a sprite that's mostly dark, since dark pixels barely show on the player.
- A GIF is made once both sides of an episode have a still. Running `build` again rewrites the same files byte for byte.
- `apply` finds each GIF's chapter by its episode number and sets it on the chapter and its track, in one save. It only replaces the default icon or a GIF it set before, so a hand-picked icon is left alone and reported. A GIF is uploaded once: `uploads.json` remembers it by its contents, so a rebuilt but unchanged GIF isn't uploaded again.

## Albums

Library root: `YOTO_LIBRARY` from `.env`. A finished album is `<Stories|Songs|Non-fiction>/<Series> - <Title>/` holding `NN - Title.mp3` files with ID3v2.3 tags and embedded art, `track_guide.md` and `album.json`, plus its cover at `Cover images/<slug>.jpg`.

`album.json` describes the album: metadata, cover source, `stories` (one icon per multi-track story), and per track the source file, title, description, its story or its own icon (an emoji, or a `:label:` such as `:bingo:`), and optional `yotoIcon` and `leaveOff`. Fields are documented in `src/services/album-manifest.ts`.

```bash
npx tsx src/cli.ts prepare path/to/album.json --dry-run   # list what would change
npx tsx src/cli.ts prepare path/to/album.json             # write it
```

- Writes only what differs from the manifest: tags, embedded cover, audio, cover image, guide. A re-run with nothing changed writes nothing.
- Embeds `embedCover` if set, otherwise `cover`, shrunk to fit 800 px. `"embedCover": "keep"` keeps each file's existing art instead.
- Saves the cover full size, losslessly optimised and stripped of metadata other than its colour profile.
- A re-run that shifts tracks (inserting or removing one) copies any source it would overwrite aside first, so no track's audio is lost.
- A source outside the library (a rip, a download) is only read; the finished files are copies.
- A source already in the library (outside `_To delete/`) is renamed and retagged in place, never copied: its folder is renamed too when it holds only the album; otherwise the tracks move and the folder keeps its other files. The dry run shows each `would move … → …` and `would retag`.
- Nothing is deleted. Files the manifest doesn't produce are listed as "left alone".
- Online-only Box files can't be read; `prepare` stops and names the folder to make available offline.
- The saved `album.json` points at the finished files, so edit it in place and re-run. For a later disc, append its tracks with absolute paths to the new rip.
- Needs `ffmpeg`, `ffprobe` and `jpegtran` (Homebrew `jpeg-turbo`) on the PATH, plus macOS's `sips`.

## Card labels

A4 sheets of card labels go in `Yoto/Labels/`. `Yoto/Labels/catalogue.json` lists every MYO card, newest first, with its cover file in `Cover images/` and `printed`: the sheet its label is on, or `null`.

```bash
npx tsx src/cli.ts labels sync --dry-run                          # new cards, and covers that would be downloaded
npx tsx src/cli.ts labels sync                                    # add them to the catalogue
npx tsx src/cli.ts labels todo                                    # cards not printed yet, newest first
npx tsx src/cli.ts labels sheet --next --dry-run                  # a page of the 12 newest unprinted cards
npx tsx src/cli.ts labels sheet "nim sea" fOXxm --next            # these two, then fill the page
npx tsx src/cli.ts labels sheet --format 2025 kipper
```

- `sync` takes a new card's cover from the `Cover images/` file named after its title; otherwise it downloads the card's cover from Yoto (adding the card ID to the name if that name is taken).
- Cards are named by card ID or words from the title. An ambiguous name lists the matches.
- `--format 2026` (default): 4×3 portrait labels, 45×74 mm. `--format 2025`: 2×5 landscape labels, 72.6×41.6 mm, cover turned on its side, light cut lines.
- Writing the PDF marks its cards printed. Set `printed` back to `null` if a sheet doesn't get printed, or to any text (such as `"no label"`) to keep a card out of `todo`.
- Needs Google Chrome (renders the PDF) and ImageMagick.

## Watching the players

```bash
npx tsx src/cli.ts watch           # live view, redrawn every second
npx tsx src/cli.ts watch --once    # one frame, then exit
```

Each player shows whether it's online, its battery, the card and chapter playing with a progress bar, the volume (in the player's own steps, such as 8/11), the sleep timer and the download speed while it's downloading. An offline player shows when it was last seen and its battery then.

In the live view, ↑↓ picks a player and the other keys act on it:

- `-` and `+` step the volume down and up, within the player's own limit, which is lower at night.
- Space pauses or resumes.
- `s` twice within 3 seconds stops the card.
- `t` sets the sleep timer: then `e` for the end of the chapter, `1`–`6` for 10–60 minutes or `0` to turn it off.
- Enter opens the card's chapter list, with the one playing marked (MYO cards only). There ↑↓ pick a chapter, Enter plays it from the start and Esc goes back to the players.
- `q` quits.

Keys do nothing while a player is offline or still connecting, and `--once` never changes anything. "End of the chapter" sends the seconds left in it, which is what the Yoto app does too.

- Live state and the controls go over MQTT, which needs the `family:devices:control` scope.
- Yoto doesn't report how far a download has got, only that one is running and how fast.
- Card titles show for MYO cards. Other cards show their card ID.

## Scheduling (launchd)

The repo doesn't ship a plist — you create one for your machine. A working example lives at `~/Library/LaunchAgents/com.yoto-podcast.check.plist` and runs daily at 14:00:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.yoto-podcast.check</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/you/.nvm/versions/node/v24.14.0/bin/npx</string>
    <string>tsx</string>
    <string>src/cli.ts</string>
    <string>check</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/you/Code/yoto-podcast</string>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>14</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>/Users/you/Library/Logs/yoto-podcast/check.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/you/Library/Logs/yoto-podcast/check.log</string>
</dict>
</plist>
```

Note: the node path is hardcoded. If you upgrade Node via nvm, update the plist.

Useful commands:

```bash
launchctl load   ~/Library/LaunchAgents/com.yoto-podcast.check.plist
launchctl unload ~/Library/LaunchAgents/com.yoto-podcast.check.plist
launchctl list   com.yoto-podcast.check     # check LastExitStatus
launchctl start  com.yoto-podcast.check     # trigger a manual run
```

## Logs

```bash
tail -f ~/Library/Logs/yoto-podcast/check.log
```

Each run writes a header: `--- yoto-podcast check @ <date> ---`.

## Custom notification icon

`YotoPodcast.app` is a tiny AppleScript applet bundle whose only purpose is to give macOS notifications a custom icon (replace `Contents/Resources/applet.icns` with your own). `src/services/notify.ts` recompiles the bundled script on each notification and runs the applet — if anything goes wrong it falls back to a plain `osascript` notification.

## Project layout

```
src/
  cli.ts                  # commander entry point
  config.ts               # config, .env + token IO
  types.ts                # shared types
  commands/
    auth.ts               # OAuth browser sign-in (PKCE) + token refresh
    check.ts              # poll feeds, download, push to Yoto
    backfill.ts           # full-catalogue download + card replace
    myo.ts                # MYO card/chapter/icon commands
    labels.ts             # card label sheets + printed catalogue
    watch.ts              # live player view: frame rendering + key loop
    fix-formats.ts        # patch each chapter's format label to its real codec
    prepare.ts            # album.json -> finished album in the library
  services/
    album.ts              # scan "NN - Title.mp3" folders, ID3 title fallback
    album-manifest.ts     # album.json schema, names, tags, track guide
    card-edit.ts          # pure card edits + change diff
    icons.ts              # public icon search, yotoicons paste-in
    tinker.ts             # Tinker Icons search, usage limits, download and results sheet
    icon-library.ts       # your uploaded icons: pixel matching, contact sheet
    icon-resolve.ts       # turn an icon reference into an uploaded icon
    batch.ts              # run uploads a few at a time
    feed.ts               # RSS parse + skip-pattern + title normalize
    download.ts           # filename math + atomic download via .tmp
    yoto.ts               # Yoto SDK wrapper (upload, transcode poll, card edit, cover/icon upload)
    notify.ts             # macOS notification via the bundled .app
    players.ts            # player list + snapshot (REST), live reports (MQTT)
    player-state.ts       # each player's state, updated from MQTT reports
tests/                    # vitest unit tests + RSS fixtures
YotoPodcast.app/          # AppleScript bundle for icon'd notifications
```

## Tests

```bash
npm test          # one-shot
npm run test:watch
npm run check     # typecheck, then tests
```

`npm install` points git at `.githooks/`, whose pre-commit hook runs `npm run check`.

## Troubleshooting

1. **Missed run?** `cat ~/Library/Logs/yoto-podcast/check.log` and `launchctl list com.yoto-podcast.check`.
2. **Tokens revoked?** Re-run `npx tsx src/cli.ts auth`. If the refresh token is dead, `check` will fail to upload but downloads still work.
3. **`EPERM: operation not permitted, scandir ...`?** The process running `check` isn't allowed to read the episode folder (common with Box/cloud-sync folders, which macOS gates per app). `check` stops rather than treating the folder as empty. Trigger manual runs with `launchctl start com.yoto-podcast.check` instead of from a terminal or editor that lacks access.
4. **Node moved?** nvm upgrades change the binary path — update the plist.

## Limitations

- macOS only.
- Single-machine: no shared state, no remote queue.
- One card per podcast, and a card holds at most 100 chapters.
- MP3 only (the Yoto API transcodes it on its side).
- No retry/backoff on transient feed or network errors — the next scheduled run picks them up.
