import { ReactiveStore, Tracer, type LunaUnload } from "@luna/core";
import { MediaItem } from "@luna/lib";

import { Panel, type Placement } from "./panel";
import { TapSession } from "./tap";
import { fromLrclib, fromTidal, PROVIDER_NAMES, type Lyrics, type Provider } from "./sources";

export const { trace } = Tracer("[LyricsFallback]");
export const unloads = new Set<LunaUnload>();

export const storage = await ReactiveStore.getPluginStorage("LyricsFallback", {
	/** Open the lyrics by themselves when the now-playing view opens, like TIDAL does with its own. */
	autoOpen: true,
	/** Try TIDAL's own lyrics before LRCLIB. Off by default: TIDAL's timings are often off, LRCLIB's usually right. */
	tidalFirst: false,
	/** Songs the user switched the lyrics provider on, by track id, and the provider they left it on. */
	picks: {} as Record<string, Provider>,
	/** How many seconds later (or earlier, below 0) the user moved a song's lyrics, by "provider:track id". */
	nudges: {} as Record<string, number>,
});

/** Lyrics the user timed by tapping along, by "provider:track id". Apart from the settings, as it's a lot more to save. */
const timing = await ReactiveStore.getPluginStorage("LyricsFallback-timing", { songs: {} as Record<string, Lyrics> });

export { Settings } from "./Settings";
/** Exported so the lookups can be tried from TIDAL's developer console. */
export { fromLrclib, fromTidal };

/** Our Lyrics tab replaces TIDAL's: this class on the page hides TIDAL's Lyrics buttons. */
document.body.classList.add("lf-replace");
unloads.add(() => document.body.classList.remove("lf-replace"));

/** TIDAL's elements this plugin works with (all from TIDAL's own data-test attributes). */
const NOW_PLAYING = '[data-test="new-now-playing"]';
/** TIDAL's own Lyrics button: the wide-window one, or the narrow-window one. */
const TIDAL_LYRICS_BUTTON = '[data-test="toggle-lyrics"], [data-test="mobile-toggle-lyrics"]';
const CLOSE_BUTTON = '[data-test="new-now-playing-close"]';
const CREDITS_BUTTON = '[data-test="toggle-credits"]';
const FOOTER = '[data-test="footer-player"]';
const OUR_BUTTON = "lyrics-fallback-toggle";

/**
 * The now-playing view that's showing. TIDAL keeps two sections marked
 * new-now-playing (a fullscreen one and the normal one) and only the one in
 * use has the header with the Credits button, so that's the one picked.
 */
const findNowPlaying = () => {
	for (const view of document.querySelectorAll(NOW_PLAYING)) {
		const credits = view.querySelector(CREDITS_BUTTON);
		if (credits && view.getClientRects().length > 0) return view;
	}
};

/** How long after we click one of TIDAL's tabs before its on/off state can be trusted (ms). */
const TAB_SETTLE = 2000;

// #region Lyrics
/** How long one lyrics source gets before the next is tried (ms). */
const SOURCE_TIMEOUT = 10000;
const cache = new Map<string, Promise<Lyrics | undefined>>();

type LyricsSource = (mediaItem: MediaItem) => Promise<Lyrics | undefined>;

/**
 * How good a result is, so the best of the sources can be picked: a higher
 * number wins, and equal numbers keep the preferred source (LRCLIB, or TIDAL
 * with "TIDAL's lyrics first" on). Synced lyrics must rank highest of all:
 * the sources stop being asked as soon as one has them.
 */
export const lyricsRank = (lyrics: Lyrics): number => {
	if (lyrics.synced) return 4;
	// Real words beat LRCLIB's "instrumental" flag, which is crowd-submitted and sometimes wrong.
	// A plain result of only a line or two is usually a stub ("[Instrumental]", one hook line),
	// so it ranks below the flag: a known instrumental shows a clear message instead.
	const sung = lyrics.lines.filter((line) => line.text.trim() !== "").length;
	if (sung >= MIN_PLAIN_LINES) return 3;
	if (lyrics.instrumental) return 2;
	return sung > 0 ? 1 : 0;
};
/** Fewer non-empty lines than this and plain lyrics count as a stub. */
const MIN_PLAIN_LINES = 3;

/**
 * Asks the sources in order and keeps the best result by lyricsRank, stopping
 * at the first synced one. Undefined if none has lyrics; an error only if none
 * has lyrics and one of them failed (a dropped connection), so it's retried.
 */
export const pickLyrics = async (sources: LyricsSource[], mediaItem: MediaItem): Promise<Lyrics | undefined> => {
	let best: Lyrics | undefined;
	let failure: unknown;
	for (const source of sources) {
		try {
			const found = await source(mediaItem);
			if (!found) continue;
			if (best === undefined || lyricsRank(found) > lyricsRank(best)) best = found;
			if (found.synced) break;
		} catch (error) {
			failure = error;
			trace.warn.withContext(`Getting lyrics from ${source.name || "a source"}`)(error);
		}
	}
	if (best) return best;
	if (failure) throw failure;
};

/**
 * One provider's lyrics for a track, kept so switching back and forth is instant.
 * A provider that hangs counts as failed, so the other one still gets its turn.
 */
const fetchFrom = (provider: Provider, mediaItem: MediaItem) => {
	const key = `${provider}:${mediaItem.id}`;
	const own = timing.songs[key];
	if (own) return Promise.resolve(own);
	let lyrics = cache.get(key);
	if (lyrics === undefined) {
		const source = provider === "tidal" ? fromTidal : fromLrclib;
		lyrics = Promise.race([
			source(mediaItem),
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${PROVIDER_NAMES[provider]} timed out`)), SOURCE_TIMEOUT)),
		]).then((found) => found && { ...found, provider });
		cache.set(key, lyrics);
		// Don't keep failures (a dropped connection), so opening the panel again retries.
		lyrics.catch(() => cache.delete(key));
	}
	return lyrics;
};
const lrclib: LyricsSource = (mediaItem) => fetchFrom("lrclib", mediaItem);
const tidal: LyricsSource = (mediaItem) => fetchFrom("tidal", mediaItem);

/**
 * The track's lyrics: from the provider the user picked for this song, if they
 * picked one and it still has them. Otherwise synced ones from either provider,
 * preferring LRCLIB (or TIDAL), else plain ones.
 */
const lyricsFor = async (mediaItem: MediaItem) => {
	const picked = storage.picks[String(mediaItem.id)];
	if (picked) {
		try {
			const lyrics = await fetchFrom(picked, mediaItem);
			if (lyrics) return lyrics;
		} catch (error) {
			trace.warn.withContext(`Getting the picked lyrics from ${PROVIDER_NAMES[picked]}`)(error);
		}
	}
	return pickLyrics(storage.tidalFirst ? [tidal, lrclib] : [lrclib, tidal], mediaItem);
};
/** Show the open panel's lyrics again (the preferred provider changed). */
export const reloadLyrics = () => {
	if (panel.isOpen && current) void load(current);
};
// #endregion

// #region Panel
let current: MediaItem | undefined;

/**
 * Whether it's a song (not a music video). Read from TIDAL's own details for
 * the item: Luna's contentType can say "video" for a song right after TIDAL
 * starts (it checks the playback's video quality for null, and TIDAL leaves it unset then).
 */
const isSong = (mediaItem: MediaItem) => (mediaItem.tidalItem?.contentType ?? mediaItem.contentType) === "track";

/**
 * TIDAL opens the now-playing view on its Lyrics tab, then keeps whichever tab
 * the user picks until the view closes. This is set once the user picks
 * another tab (or closes our lyrics), and cleared when the view closes, so the
 * lyrics open by themselves the same way.
 */
let userChoseOtherTab = false;
/** Whether the now-playing view was open the last time we looked. */
let viewWasOpen = false;
/** The view closed while we had Credits on under the lyrics, so TIDAL will reopen it on Credits. */
let creditsLeftOn = false;

/**
 * TIDAL's side panel slot: where its Credits, Similar tracks and Lyrics tabs
 * show, with the cover moved left to make room. The lyrics go over it.
 */
const SIDE_PANEL = '[class*="_panelWrapper_"]';

/**
 * TIDAL only makes room for its side panel while one of its own tabs is open,
 * so the lyrics need a tab open underneath them (hidden by them). That's
 * TIDAL's own Lyrics tab if it's already open (it opens on it by itself),
 * otherwise Credits, which we turn on. Closing the lyrics turns off whichever
 * it was. True while we're the reason Credits is on.
 */
let borrowedCredits = false;
/** Set while we click one of TIDAL's tabs ourselves, so the header listener ignores that click. */
let clickingTab = false;
/** When we last clicked one of TIDAL's tabs. TIDAL takes about a second to show a tab as on. */
let lastTabClick = 0;
const creditsButton = () => findNowPlaying()?.querySelector<HTMLElement>(CREDITS_BUTTON) ?? undefined;
const tidalLyricsButton = () => findNowPlaying()?.querySelector<HTMLElement>(TIDAL_LYRICS_BUTTON) ?? undefined;
const isOn = (button: Element | undefined) => button?.getAttribute("aria-pressed") === "true";
const clickTab = (button: HTMLElement | undefined) => {
	if (!button) return;
	clickingTab = true;
	lastTabClick = performance.now();
	try {
		button.click();
	} finally {
		clickingTab = false;
	}
};
const clickCredits = () => clickTab(creditsButton());
/** Turn off the tab under the lyrics, if it's one the user didn't pick: Credits we turned on, or TIDAL's hidden Lyrics tab. */
const returnCredits = () => {
	if (borrowedCredits && isOn(creditsButton())) clickCredits();
	borrowedCredits = false;
	if (isOn(tidalLyricsButton())) clickTab(tidalLyricsButton());
};

/** Over TIDAL's side panel, or (before it has appeared) the right half of the view, below its header and above the player bar. */
const place = (): Placement | undefined => {
	const nowPlaying = findNowPlaying();
	if (!nowPlaying) return;
	const view = nowPlaying.getBoundingClientRect();
	const slot = [...nowPlaying.querySelectorAll(SIDE_PANEL)].map((el) => el.getBoundingClientRect()).find((rect) => rect.width > 100);
	if (slot) {
		return {
			container: nowPlaying,
			top: slot.top - view.top,
			left: slot.left - view.left,
			width: slot.width,
			// Not under the player bar.
			height: Math.min(slot.height, (document.querySelector(FOOTER)?.getBoundingClientRect().top ?? window.innerHeight) - slot.top - 16),
		};
	}
	const header = nowPlaying.querySelector(CREDITS_BUTTON)?.closest("header")?.getBoundingClientRect();
	const footer = document.querySelector(FOOTER)?.getBoundingClientRect();
	const top = (header ? header.bottom : view.top + 72) + 8;
	// The view can reach below the window, under the player bar.
	const bottom = Math.min(view.bottom, window.innerHeight, footer && footer.top > top ? footer.top : Infinity) - 16;
	// The right half, or nearly all of it when the view is too narrow to split.
	const left = view.width > 900 ? view.left + view.width / 2 : view.left + 16;
	const width = view.right - (view.width > 900 ? 24 : 16) - left;
	return {
		container: nowPlaying,
		top: top - view.top,
		left: left - view.left,
		width: Math.max(width, 240),
		height: Math.max(bottom - top, 120),
	};
};

/** Close the lyrics. `byUser`: they stay closed (like picking another tab) until the view is next opened. */
const closePanel = (byUser = true) => {
	if (byUser) userChoseOtherTab = true;
	panel.close();
	returnCredits();
	syncButton();
};
const panel = new Panel(unloads, place, {
	provider: (provider) => void switchTo(provider),
	nudge: (steps) => nudge(steps),
	close: () => endTap(true),
	tapStart: () => startTap(),
	tapTick: () => tap?.session.tick(),
	tapLine: (line) => tap?.session.goTo(line),
	tapUndo: () => tap?.session.undo(),
	tapRestart: () => tap?.session.restart(),
	tapEnd: (save) => {
		endTap(save);
		reloadLyrics();
	},
	tapRemove: () => {
		if (!tap) return;
		const { [tap.key]: _, ...others } = timing.songs;
		endTap(false);
		timing.songs = others;
		reloadLyrics();
	},
});
unloads.add(() => {
	if (panel.isOpen) returnCredits();
});

/** Counts loads, so a slow one that a newer one (another track or provider) replaced is dropped. */
let loads = 0;

/** The lyrics showing, and their key ("provider:track id") for what's saved about them. */
let shown: { key: string; trackId: string; lyrics: Lyrics } | undefined;
/** Seconds per press of a nudge button. */
const NUDGE_STEP = 0.25;
/** Move the lyrics showing by some steps (later above 0, earlier below), or back to their own timing with 0. */
const nudge = (steps: number) => {
	if (!shown?.lyrics.synced) return;
	const { [shown.key]: before = 0, ...others } = storage.nudges;
	const seconds = steps === 0 ? 0 : before + steps * NUDGE_STEP;
	storage.nudges = seconds === 0 ? others : { ...others, [shown.key]: seconds };
	panel.setNudge(seconds);
};

/** The user tapping along to the lyrics that were showing. */
let tap: { session: TapSession; key: string; trackId: string } | undefined;
const startTap = () => {
	if (tap || !shown) return;
	const { key, trackId, lyrics } = shown;
	tap = { key, trackId, session: new TapSession(panel, lyrics, storage.nudges[key] ?? 0) };
};
/** Stop tapping along (also when the song or view changes), keeping the new timing unless it's cancelled. */
const endTap = (save: boolean) => {
	if (!tap) return;
	const { session, key, trackId } = tap;
	tap = undefined;
	session.stop();
	const lyrics = save ? session.result() : undefined;
	if (!lyrics) return;
	timing.songs = { ...timing.songs, [key]: lyrics };
	// The new times have the nudge in them already.
	const { [key]: _, ...nudges } = storage.nudges;
	storage.nudges = nudges;
	storage.picks = { ...storage.picks, [trackId]: lyrics.provider! };
};

// Give the space key back if the plugin is turned off meanwhile.
unloads.add(() => endTap(true));

/** Fill the panel with what `find` returns, or `none` if that's nothing. True once lyrics are showing. */
const fill = async (mediaItem: MediaItem, find: () => Promise<Lyrics | undefined>, none: string, provider?: Provider) => {
	const id = ++loads;
	endTap(true);
	shown = undefined;
	panel.setNudge(undefined);
	panel.setTappable(undefined);
	panel.setProvider(provider);
	panel.show({ message: "Looking for lyrics..." });
	try {
		const lyrics = await find();
		if (id !== loads) return false;
		panel.setProvider(lyrics?.provider ?? provider);
		if (lyrics?.instrumental) panel.show({ message: "This track is instrumental." });
		else if (lyrics) panel.show({ lyrics });
		else panel.show({ message: none });
		if (lyrics && !lyrics.instrumental) {
			const key = `${lyrics.provider}:${mediaItem.id}`;
			shown = { key, trackId: String(mediaItem.id), lyrics };
			panel.setNudge(lyrics.synced ? (storage.nudges[key] ?? 0) : undefined);
			panel.setTappable(lyrics);
		}
		return lyrics !== undefined;
	} catch (error) {
		if (id !== loads) return false;
		panel.show({ message: "Couldn't load lyrics. Close and reopen to try again." });
		trace.err.withContext("Loading lyrics")(error);
		return false;
	}
};

/**
 * Mark the providers whose lyrics for the song aren't synced, or that have none
 * (LRCLIB's "instrumental" counts: there's nothing to show). One that couldn't
 * be asked isn't marked.
 */
const markProviders = (mediaItem: MediaItem) => {
	for (const provider of Object.keys(PROVIDER_NAMES) as Provider[]) {
		fetchFrom(provider, mediaItem)
			.then((lyrics) => (!lyrics || lyrics.instrumental ? "missing" : lyrics.synced ? undefined : "unsynced"))
			.catch(() => undefined)
			.then((mark) => mediaItem === current && panel.setMark(provider, mark));
	}
};

/** Fill the panel with the current track's lyrics. */
const load = (mediaItem: MediaItem) => {
	panel.clearMarks(); // The last song's.
	markProviders(mediaItem);
	return fill(mediaItem, () => lyricsFor(mediaItem), "No lyrics found for this track on TIDAL or LRCLIB.");
};

/** Show this song's lyrics from the provider the user clicked, and remember it for the song if it has any. */
const switchTo = async (provider: Provider) => {
	const mediaItem = current;
	if (!mediaItem) return;
	const shown = await fill(mediaItem, () => fetchFrom(provider, mediaItem), `${PROVIDER_NAMES[provider]} doesn't have lyrics for this song.`, provider);
	// It may have been asked again after failing the first time.
	if (mediaItem === current) markProviders(mediaItem);
	// A new object rather than a changed one, so the saved settings notice.
	if (shown) storage.picks = { ...storage.picks, [String(mediaItem.id)]: provider };
};

const openPanel = () => {
	if (!current) return;
	userChoseOtherTab = false;
	const credits = creditsButton();
	// Credits or TIDAL's own Lyrics tab already open: the lyrics go over it. Otherwise turn Credits on.
	if (credits && !isOn(credits) && !isOn(tidalLyricsButton())) {
		clickCredits();
		borrowedCredits = true;
	}
	panel.open();
	void load(current);
	syncButton();
};
// #endregion

// #region Button and now-playing view
/** Header buttons whose clicks we already listen to, so another of TIDAL's tabs closes the panel. */
const watchedHeaders = new WeakSet<Element>();

/**
 * Keeps our Lyrics button in the now-playing view's header (beside Credits)
 * when it's wanted, and the panel closed when that view isn't open.
 */
const syncButton = () => {
	ensureCurrent();
	const nowPlaying = findNowPlaying();
	const credits = nowPlaying?.querySelector<HTMLElement>(CREDITS_BUTTON);
	const tidalButton = nowPlaying?.querySelector(TIDAL_LYRICS_BUTTON);
	let ours = document.querySelector<HTMLButtonElement>(`[data-test="${OUR_BUTTON}"]`);

	const isTrack = current !== undefined && isSong(current);
	const wanted = !!credits && isTrack;

	if (!!nowPlaying !== viewWasOpen) {
		viewWasOpen = !!nowPlaying;
		if (!nowPlaying) {
			// The view closed. TIDAL keeps its tab for next time (Credits, if we had it on),
			// and opens on Lyrics again next time.
			userChoseOtherTab = false;
			creditsLeftOn = panel.isOpen && borrowedCredits;
			panel.close();
			borrowedCredits = false;
		}
	}

	if (!wanted) {
		ours?.remove();
		// A video started: no lyrics for those.
		if (nowPlaying && panel.isOpen && !isTrack) closePanel(false);
		return;
	}

	if (!ours) {
		ours = document.createElement("button");
		ours.dataset.test = OUR_BUTTON;
		ours.addEventListener("click", () => (panel.isOpen ? closePanel() : openPanel()));
	}
	// Look like TIDAL's own header buttons. Only touched when different: changing the text
	// replaces its text node, which would wake the page observer again every frame.
	const label = "Lyrics";
	// Without TIDAL's "pressed" class, which Credits has while we borrow it; ours gets its own pressed look.
	const className = credits.className.replace(/\s*_toggleButtonActive_\S+/g, "");
	if (ours.className !== className) ours.className = className;
	if (ours.textContent !== label) ours.textContent = label;
	ours.title = "Lyrics from the Lyrics Fallback plugin";
	ours.setAttribute("aria-pressed", String(panel.isOpen));
	// In a narrow window (576px or less) TIDAL hides the row Credits is in and keeps only
	// its icon buttons (where its own Lyrics button moves too), so ours goes there instead.
	const creditsShown = credits.getClientRects().length > 0;
	const actions = nowPlaying!.querySelector(CLOSE_BUTTON)?.closest('[class*="_actionButtons_"]');
	if (creditsShown || !actions) {
		if (credits.nextElementSibling !== ours) credits.after(ours);
	} else if (actions.firstElementChild !== ours) actions.prepend(ours);

	const header = credits.closest("header");
	if (header && !watchedHeaders.has(header)) {
		watchedHeaders.add(header);
		// Runs before TIDAL's own click handling (which listens further up the page).
		header.addEventListener("click", (event) => {
			if (clickingTab) return;
			const button = (event.target as HTMLElement).closest("button");
			if (!button || button.dataset.test === OUR_BUTTON || !button.hasAttribute("aria-pressed")) return;
			userChoseOtherTab = true;
			if (!panel.isOpen) return;
			// Credits is already on under the lyrics: just uncover it, rather than TIDAL turning it off.
			if (button.dataset.test === "toggle-credits" && borrowedCredits) event.stopPropagation();
			// Any other tab: TIDAL switches to it, so Credits needn't be turned off first.
			borrowedCredits = false;
			panel.close();
			syncButton();
		});
	}

	const settled = performance.now() - lastTabClick > TAB_SETTLE;
	// The lyrics are open but no tab is under them any more (TIDAL drops its Lyrics tab
	// for a track without lyrics): turn Credits on to keep the room for them.
	if (panel.isOpen && settled && !header?.querySelector('[aria-pressed="true"]:not([data-test="' + OUR_BUTTON + '"])')) {
		clickCredits();
		borrowedCredits = true;
	}
	// TIDAL opened on its (hidden) Lyrics tab but ours aren't opening by themselves: turn it off.
	if (!panel.isOpen && settled && isOn(tidalButton ?? undefined) && (!storage.autoOpen || userChoseOtherTab)) {
		clickTab(tidalButton as HTMLElement);
	}

	if (panel.isOpen || !storage.autoOpen || userChoseOtherTab || !current) {
		// Reopened on the Credits we left on, but the lyrics aren't opening by themselves: turn it back off.
		if (creditsLeftOn && !panel.isOpen && (!storage.autoOpen || userChoseOtherTab)) {
			creditsLeftOn = false;
			clickCredits();
		}
		return;
	}
	// Like TIDAL opening on its Lyrics tab. If TIDAL reopened on the Credits we left on,
	// it's ours again, to turn off when the lyrics close.
	if (creditsLeftOn) borrowedCredits = isOn(credits);
	creditsLeftOn = false;
	openPanel();
};
export const refresh = () => syncButton();

/** Check the page after TIDAL changes it, at most once a frame. */
let queued = 0;
const observer = new MutationObserver(() => {
	if (queued) return;
	queued = requestAnimationFrame(() => {
		queued = 0;
		syncButton();
	});
});
observer.observe(document.body, { childList: true, subtree: true });
unloads.add(() => {
	observer.disconnect();
	cancelAnimationFrame(queued);
	document.querySelector(`[data-test="${OUR_BUTTON}"]`)?.remove();
});
// #endregion

/**
 * The playing track, if we don't know it yet. When the plugin loads with TIDAL
 * (before playback is set up) the first lookup finds nothing, and no track
 * change comes until the next song, so it's asked again while the page changes.
 */
let lookingUp = false;
const ensureCurrent = () => {
	if (current || lookingUp) return;
	lookingUp = true;
	MediaItem.fromPlaybackContext()
		.then(onTrack)
		.catch(() => {})
		.finally(() => setTimeout(() => (lookingUp = false), 1000));
};

const onTrack = (mediaItem: MediaItem | undefined) => {
	if (mediaItem === undefined || mediaItem === current) return;
	current = mediaItem;
	if (panel.isOpen) {
		if (isSong(mediaItem)) void load(mediaItem);
		else panel.close();
	}
	syncButton();
};

MediaItem.onMediaTransition(unloads, onTrack);
ensureCurrent();
// Have the next track's lyrics ready before it starts.
MediaItem.onPreload(unloads, (mediaItem) => {
	if (isSong(mediaItem)) void lyricsFor(mediaItem).catch(() => {});
});
