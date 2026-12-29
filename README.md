# Lyrics Fallback for Tidal Luna

A [Tidal Luna](https://github.com/Inrixia/TidaLuna) plugin that shows lyrics when TIDAL's own don't show up.

TIDAL's current client only shows its **Lyrics** in the now-playing view when the track is linked to lyrics on TIDAL's side, so many tracks get none at all. This plugin replaces TIDAL's **Lyrics** tab with its own, for every track: same place (beside **Credits**), same look, but with synced lyrics from [LRCLIB](https://lrclib.net), and TIDAL's own when LRCLIB has no synced lyrics for the track.

I've also found TIDAL's lyrics to be improperly synced sometimes when LRCLIB's aren't, so that's an added benefit of replacing them with LRCLIB.

If the timing's off on a song, switch between **LRCLIB** and **TIDAL** at the top of the lyrics. It only changes that song, and it's remembered for next time. A crossed-out circle means that source has no lyrics for the song, and three lines means its lyrics aren't synced.

If the lyrics are always a bit early or late, move them with **−** and **+** on the right. Hold to go faster, and click the number to undo. That's remembered for the song too, separately for each source.

If the timing's all over the place, or there isn't any, click **Tap along** and time it yourself. Press space each time the bright line starts, and backspace to undo and go back a bit. Click a later line to skip ahead to it, or one you've tapped to go back to it. Lines you don't tap keep the timing they had, so you can fix just part of a song. **Save** keeps it for that song.

## Installing

1. Open **Luna Settings → Plugin Store** and paste this link into the **Install from URL** box:

   ```
   https://github.com/StealthClobber/tidal-luna-lyrics-fallback/releases/download/latest/store.json
   ```

2. The store appears in the list. Click **@stealth/lyrics-fallback** in it to install.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Open automatically | On | Like TIDAL, open on the lyrics whenever the now-playing view opens. Picking another tab or closing the lyrics keeps them closed until the view is opened again. |
| TIDAL's lyrics first | Off | On prefers TIDAL's own lyrics over LRCLIB's. Synced lyrics still win over plain ones either way. Songs you've switched at the top of the lyrics keep what you picked. |

## License

[AGPL-3.0](LICENSE), from the [luna-template](https://github.com/Inrixia/luna-template).
