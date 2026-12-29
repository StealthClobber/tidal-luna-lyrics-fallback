import type { LunaUnloads } from "@luna/core";
import { PlayState, redux, StyleTag } from "@luna/lib";

import { PROVIDER_NAMES, type Lyrics, type Provider } from "./sources";

/** What the panel shows: lyrics, or a message while loading or when none were found. */
export type PanelContent = { lyrics: Lyrics } | { message: string };

/** How long after the user scrolls the lyrics before the panel follows the song again (ms). */
const MANUAL_SCROLL_PAUSE = 4000;
/** Lines switch this much before their timestamp (seconds), so the highlight doesn't lag the voice. */
const LEAD = 0.15;
/** Where the sung line is kept, as a share of the panel's height from the top (TIDAL's own value). */
const LINE_POSITION = 0.25;
/** Holding a nudge button: the wait before it repeats, then the time between repeats (ms). */
const HOLD_DELAY = 400;
const HOLD_REPEAT = 80;
/** Lines further than this from the sung one all look the same (TIDAL's own value). */
const MAX_DISTANCE = 3;

/**
 * Where the song is, in seconds. TIDAL plays through a <video> element; the one
 * playing has the exact position. While paused, TIDAL's last saved position is
 * used (it saves it when pausing and seeking, not while playing).
 */
export const playPosition = () => {
	for (const media of document.querySelectorAll<HTMLMediaElement>("video, audio")) {
		if (!media.paused && !media.ended) return media.currentTime;
	}
	const { latestCurrentTime, latestCurrentTimeSyncTimestamp, playbackState } = redux.store.getState().playbackControls as {
		latestCurrentTime?: number;
		latestCurrentTimeSyncTimestamp?: number;
		playbackState?: string;
	};
	const saved = latestCurrentTime ?? 0;
	if (playbackState === "PLAYING" && latestCurrentTimeSyncTimestamp) return saved + (Date.now() - latestCurrentTimeSyncTimestamp) / 1000;
	return saved;
};

export const isPlaying = () => [...document.querySelectorAll<HTMLMediaElement>("video, audio")].some((media) => !media.paused);

/**
 * TIDAL's own lyrics look (its now-playing lyrics stylesheet), rebuilt under
 * our own names: TIDAL's class names change with every TIDAL update.
 */
const CSS = `
#lyrics-fallback-panel {
	position: absolute;
	z-index: 3;
	display: flex;
	flex-direction: column;
	box-sizing: border-box;
	container-type: inline-size;
	color: #fff;
}
#lyrics-fallback-panel[hidden] { display: none; }
/* The provider switch, on its own row so the lyrics never scroll under it. */
#lyrics-fallback-panel .lf-providers {
	display: flex;
	flex: none;
	flex-wrap: wrap;
	gap: 4px;
	padding-left: var(--market-core-metrics-spacing-100, 8px);
}
#lyrics-fallback-panel .lf-providers button {
	display: flex;
	align-items: center;
	gap: 5px;
	padding: 6px 12px;
	border: none;
	border-radius: 1000px;
	background: transparent;
	color: rgb(255 255 255 / 0.55);
	font: inherit;
	font-size: 12px;
	font-weight: 600;
	cursor: pointer;
}
#lyrics-fallback-panel .lf-providers button:hover { color: #fff; }
#lyrics-fallback-panel .lf-providers button[aria-pressed="true"] { background: rgb(255 255 255 / 0.16); color: #fff; }
/* Everything after the sources goes to the right. */
#lyrics-fallback-panel .lf-right { display: flex; margin: 0 16px 0 auto; }
#lyrics-fallback-panel .lf-nudge { display: flex; }
/* The same width whatever it says, so the buttons don't move under the mouse. */
#lyrics-fallback-panel .lf-nudge .lf-amount { justify-content: center; width: 64px; padding: 6px 0; }
#lyrics-fallback-panel .lf-providers .lf-hint { padding: 6px 12px 6px 0; font-size: 12px; font-weight: 600; }
#lyrics-fallback-panel .lf-providers[hidden],
#lyrics-fallback-panel .lf-providers [hidden] { display: none; }
#lyrics-fallback-panel .lf-providers svg { width: 11px; height: 11px; }
#lyrics-fallback-panel .lf-scroll {
	flex: 1;
	min-height: 0;
	overflow-y: auto;
	scrollbar-width: none;
	mask-image: linear-gradient(to bottom, transparent, #000 64px, #000 calc(100% - 64px), transparent);
}
#lyrics-fallback-panel .lf-scroll:hover { scrollbar-width: thin; scrollbar-color: rgb(255 255 255 / 0.3) transparent; }
#lyrics-fallback-panel .lf-content {
	position: relative;
	padding: 64px var(--market-core-metrics-spacing-200, 16px) 184px var(--market-core-metrics-spacing-100, 8px);
}
#lyrics-fallback-panel .lf-text {
	font-weight: var(--market-core-type-bold-weight, 700);
	font-size: clamp(26px, 7cqw, 48px);
	line-height: 1.15;
	--lf-ease: cubic-bezier(0.4, 0, 0.2, 1);
	--lf-duration: 0.46s;
	--lf-blur: 0;
}
#lyrics-fallback-panel .lf-text > span {
	display: block;
	margin: 0 var(--market-core-metrics-spacing-600, 48px) var(--market-core-metrics-spacing-300, 24px) 0;
	white-space: pre-wrap;
}
@media (width <= 768px) { #lyrics-fallback-panel .lf-text > span { margin-right: 0; } }
#lyrics-fallback-panel .lf-text > span.lf-stanza-end { margin-bottom: var(--market-core-metrics-spacing-800, 64px); }
#lyrics-fallback-panel .lf-rtl { direction: rtl; --lf-origin: right center; }

/* Synced: dimmed, smaller lines, a little blurred while following, the sung one full size. */
#lyrics-fallback-panel .lf-synced { cursor: pointer; }
#lyrics-fallback-panel .lf-synced[data-following] { --lf-blur: 1; }
#lyrics-fallback-panel .lf-synced > span {
	opacity: 0.55;
	filter: blur(calc(1.2px * var(--lf-blur)));
}
#lyrics-fallback-panel .lf-synced > span[data-distance="2"] { filter: blur(calc(0.7px * var(--lf-blur))); }
#lyrics-fallback-panel .lf-synced > span[data-distance="1"] { filter: blur(calc(0.3px * var(--lf-blur))); }
#lyrics-fallback-panel .lf-synced > span.lf-current { opacity: 1; filter: none; }
@media (prefers-reduced-motion: no-preference) {
	#lyrics-fallback-panel .lf-synced > span {
		transform: scale(0.9);
		transform-origin: var(--lf-origin, left center);
		transition: opacity var(--lf-duration) var(--lf-ease) 90ms, transform var(--lf-duration) var(--lf-ease) 90ms;
	}
	#lyrics-fallback-panel .lf-synced > span.lf-current { transform: scale(1); transition-delay: 0s; }
}

/* Tapping along: the line to tap next is bright, the ones done are half so. */
#lyrics-fallback-panel .lf-tap { cursor: pointer; }
#lyrics-fallback-panel .lf-tap > span { opacity: 0.3; transition: opacity 0.15s; }
#lyrics-fallback-panel .lf-tap > span.lf-done { opacity: 0.6; }
#lyrics-fallback-panel .lf-tap > span.lf-next { opacity: 1; }
#lyrics-fallback-panel .lf-tap + .lf-footer { display: none; }

/* The three dots before the first line, pulsing while they're the "current line". */
#lyrics-fallback-panel .lf-dot {
	display: inline-block;
	width: 0.3em;
	height: 0.3em;
	margin-right: 0.3em;
	border-radius: 50%;
	background-color: currentColor;
	vertical-align: middle;
}
#lyrics-fallback-panel .lf-current > .lf-dot { animation: 1.6s ease-in-out infinite lf-dot-pulse; }
#lyrics-fallback-panel .lf-current > .lf-dot:nth-child(2) { animation-delay: 0.2s; }
#lyrics-fallback-panel .lf-current > .lf-dot:nth-child(3) { animation-delay: 0.4s; }
#lyrics-fallback-panel .lf-paused .lf-dot { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) { #lyrics-fallback-panel .lf-dot { animation: none !important; } }
@keyframes lf-dot-pulse {
	0%, 100% { opacity: 0.85; transform: scale(0.7); }
	50% { opacity: 1; transform: scale(1); }
}

#lyrics-fallback-panel .lf-footer,
#lyrics-fallback-panel .lf-message {
	display: block;
	margin: var(--market-core-metrics-spacing-800, 64px) 0;
	font-size: 14px;
	font-weight: 400;
	opacity: 0.5;
}
#lyrics-fallback-panel .lf-message { margin-top: 0; font-size: 18px; }

/* Replacing TIDAL's Lyrics tab: its buttons are hidden (the tab itself may still open underneath ours). */
body.lf-replace [data-test="toggle-lyrics"],
body.lf-replace [data-test="mobile-toggle-lyrics"] { display: none !important; }
/* While the lyrics are open, the TIDAL tab open underneath to make room (Credits, or its own Lyrics) stays hidden and unhighlighted. */
/* (Everything inside too: TIDAL's scrollbars set themselves visible, which beats a hidden parent.) */
body.lf-open [data-test="now-playing-credits"],
body.lf-open [data-test="now-playing-credits"] *,
body.lf-open [data-test="now-playing-lyrics"],
body.lf-open [data-test="now-playing-lyrics"] *,
body.lf-open [data-test="now-playing-lyrics-loading"],
body.lf-open [data-test="now-playing-lyrics-loading"] * { visibility: hidden !important; }
body.lf-open [data-test="toggle-credits"] {
	background: transparent !important;
	color: rgb(255 255 255 / 0.55) !important;
}
[data-test="lyrics-fallback-toggle"][aria-pressed="true"] {
	background: rgb(255 255 255) !important;
	color: rgb(0 0 0) !important;
}`;

/**
 * Where the panel sits: the element it goes in (TIDAL's now-playing view,
 * so it stacks and slides with it) and its box, in pixels from that element's edges.
 */
export type Placement = { container: Element; top: number; left: number; width: number; height: number };

/** What's wrong with a provider's lyrics for the song: there are none, or they're plain text without timings. */
export type Mark = "missing" | "unsynced";

/** A crossed-out circle, and lines of text. */
const MARK_ICONS: Record<Mark, string> = {
	missing: `<circle cx="6" cy="6" r="5"/><path d="M2.5 9.5l7-7"/>`,
	unsynced: `<path d="M1 2.5h10M1 6h10M1 9.5h6"/>`,
};
const icon = (mark: Mark) =>
	`<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">${MARK_ICONS[mark]}</svg>`;

/** What the user does in the panel. */
export type PanelEvents = {
	provider: (provider: Provider) => void;
	/** Move the lyrics by some steps, or back to their own timing with 0. */
	nudge: (steps: number) => void;
	/** The panel closes, for whatever reason. */
	close: () => void;
	tapStart: () => void;
	/** Every frame while tapping along. */
	tapTick: () => void;
	tapLine: (line: number) => void;
	tapUndo: () => void;
	tapRestart: () => void;
	tapEnd: (save: boolean) => void;
	/** Throw away the timing the user made before. */
	tapRemove: () => void;
};

/** A button that leaves the focus where it was, or pressing space to pause would click it again. */
const makeButton = (text: string, title: string, onClick?: () => void) => {
	const button = document.createElement("button");
	button.textContent = text;
	button.title = title;
	button.addEventListener("mousedown", (event) => event.preventDefault());
	if (onClick) button.addEventListener("click", onClick);
	return button;
};

export class Panel {
	private readonly element = document.createElement("div");
	private readonly scroller = document.createElement("div");
	private readonly content = document.createElement("div");
	private readonly providers = new Map<Provider, HTMLButtonElement>();
	private readonly topRow = document.createElement("div");
	private readonly tapRow = document.createElement("div");
	private readonly tapStart: HTMLButtonElement;
	private readonly tapRemove: HTMLButtonElement;
	private tapping = false;
	private readonly nudgeBox = document.createElement("div");
	private readonly nudgeAmount = document.createElement("button");
	/** How many seconds later than their own times the lines come. */
	private nudge = 0;

	/** The lines (with the intro dots first, for synced lyrics), and when each starts. */
	private lineElements: HTMLElement[] = [];
	private times: number[] = [];
	private synced = false;
	private text?: HTMLElement;
	private current = -2;
	private manualScrollUntil = 0;
	/** Set while we scroll, so our own scrolling doesn't count as the user's. */
	private ourScrollUntil = 0;
	private frame = 0;

	constructor(
		unloads: LunaUnloads,
		private readonly place: () => Placement | undefined,
		private readonly on: PanelEvents,
	) {
		new StyleTag("LyricsFallback", unloads, CSS);
		this.element.id = "lyrics-fallback-panel";
		this.element.hidden = true;

		this.scroller.className = "lf-scroll";
		this.content.className = "lf-content";
		this.scroller.append(this.content);

		this.topRow.className = "lf-providers";
		for (const provider of Object.keys(PROVIDER_NAMES) as Provider[]) {
			const button = makeButton("", "", () => on.provider(provider));
			button.setAttribute("aria-pressed", "false");
			this.providers.set(provider, button);
			this.topRow.append(button);
		}
		this.tapStart = makeButton("Tap along", "Time this song's lyrics yourself, by pressing space as each line starts", on.tapStart);
		const right = document.createElement("div");
		right.className = "lf-right";
		right.append(this.tapStart, this.nudgeBox);
		this.topRow.append(right);
		this.buildNudge(on.nudge);

		this.tapRow.className = "lf-providers lf-tap-row";
		this.tapRow.hidden = true;
		const hint = document.createElement("span");
		hint.className = "lf-hint";
		hint.textContent = "Press space when the bright line starts";
		this.tapRemove = makeButton("Remove my timing", "Go back to the timing these lyrics came with", on.tapRemove);
		this.tapRow.append(
			hint,
			makeButton("Undo", "Take back the last tap and go back a bit (backspace)", on.tapUndo),
			makeButton("From the top", "Start the song and the lyrics from the beginning", on.tapRestart),
			this.tapRemove,
			makeButton("Cancel", "Stop without keeping these taps", () => on.tapEnd(false)),
			makeButton("Save", "Use this timing for the song from now on. Lines you didn't tap keep theirs", () => on.tapEnd(true)),
		);
		this.element.append(this.topRow, this.tapRow, this.scroller);
		this.setTappable(undefined);
		this.clearMarks();

		const pause = () => {
			this.manualScrollUntil = performance.now() + MANUAL_SCROLL_PAUSE;
			this.text?.removeAttribute("data-following");
		};
		this.scroller.addEventListener("wheel", pause, { passive: true });
		this.scroller.addEventListener("touchmove", pause, { passive: true });
		this.scroller.addEventListener("scroll", () => performance.now() > this.ourScrollUntil && pause(), { passive: true });
		this.content.addEventListener("click", (event) => {
			if (this.tapping) {
				const index = this.lineElements.indexOf((event.target as HTMLElement).closest("span")!);
				if (index !== -1) on.tapLine(index);
				return;
			}
			const line = (event.target as HTMLElement).closest<HTMLElement>("[data-time]");
			if (!line) return;
			const intro = line === this.lineElements[0];
			this.manualScrollUntil = 0;
			this.current = -2; // Scroll to the clicked line even if it's the current one.
			PlayState.seek(intro ? 0 : Math.max(0, Number(line.dataset.time) + this.nudge));
		});

		document.body.append(this.element);
		unloads.add(() => {
			cancelAnimationFrame(this.frame);
			this.element.remove();
			document.body.classList.remove("lf-open");
		});
	}

	public get isOpen() {
		return !this.element.hidden;
	}

	public open() {
		if (this.isOpen) return;
		this.element.hidden = false;
		document.body.classList.add("lf-open");
		this.manualScrollUntil = 0;
		this.current = -2;
		delete this.scroller.dataset.placed;
		this.tick();
	}

	public close() {
		this.on.close();
		this.element.hidden = true;
		document.body.classList.remove("lf-open");
		cancelAnimationFrame(this.frame);
	}

	/** The - and + that move the lyrics, with the amount between them (click it to go back to 0). */
	private buildNudge(onNudge: (steps: number) => void) {
		this.nudgeBox.className = "lf-nudge";
		const stepButton = (text: string, title: string, step: number) => {
			const button = makeButton(text, title);
			let timer = 0;
			const stop = () => clearTimeout(timer);
			const press = (wait: number) => {
				if (this.nudgeBox.hidden) return; // The song changed while holding it.
				onNudge(step);
				timer = window.setTimeout(press, wait, HOLD_REPEAT);
			};
			button.addEventListener("pointerdown", (event) => {
				if (event.button !== 0) return;
				button.setPointerCapture(event.pointerId);
				stop();
				press(HOLD_DELAY);
			});
			// Also fires when the button is let go of, or disappears.
			button.addEventListener("lostpointercapture", stop);
			// From the keyboard: the mouse was handled above.
			button.addEventListener("click", (event) => event.detail === 0 && onNudge(step));
			return button;
		};
		this.nudgeAmount.className = "lf-amount";
		this.nudgeAmount.addEventListener("click", () => onNudge(0));
		this.nudgeBox.append(
			stepButton("\u2212", "Lyrics come too late: move them earlier (hold to keep going)", -1),
			this.nudgeAmount,
			stepButton("+", "Lyrics come too early: move them later (hold to keep going)", 1),
		);
		this.nudgeAmount.addEventListener("mousedown", (event) => event.preventDefault());
		this.setNudge(undefined);
	}

	/** Move the lines this many seconds later, or hide the buttons (undefined: nothing synced is showing). */
	public setNudge(seconds: number | undefined) {
		this.nudgeBox.hidden = seconds === undefined;
		this.nudge = seconds ?? 0;
		this.nudgeAmount.textContent = this.nudge === 0 ? "Timing" : `${this.nudge > 0 ? "+" : "\u2212"}${Math.abs(this.nudge)}s`;
		this.nudgeAmount.title =
			this.nudge === 0 ? "Move this song's lyrics earlier or later" : `Moved ${Math.abs(this.nudge)}s ${this.nudge > 0 ? "later" : "earlier"}. Click to undo`;
		// Follow along again, to see where it lands.
		this.manualScrollUntil = 0;
	}

	/** Offer to tap along to the lyrics showing (undefined: there are none). */
	public setTappable(lyrics: Lyrics | undefined) {
		this.tapStart.hidden = lyrics === undefined;
		this.tapRemove.hidden = !lyrics?.own;
	}

	/** Swap the lyrics for the same ones to tap along to. */
	public showTap(lyrics: Lyrics) {
		this.show({ lyrics: { ...lyrics, synced: false } });
		this.text!.classList.add("lf-tap");
		this.tapping = true;
		this.topRow.hidden = true;
		this.tapRow.hidden = false;
	}
	/** Which line is to be tapped next, and which have been. */
	public setTap(next: number, done: boolean[]) {
		this.lineElements.forEach((line, i) => {
			line.classList.toggle("lf-next", i === next);
			line.classList.toggle("lf-done", done[i]);
		});
		const line = this.lineElements[Math.min(next, this.lineElements.length - 1)];
		if (line) this.scroller.scrollTo({ top: Math.max(0, line.offsetTop - this.scroller.clientHeight * LINE_POSITION), behavior: "smooth" });
	}
	public hideTap() {
		this.tapping = false;
		this.topRow.hidden = false;
		this.tapRow.hidden = true;
	}

	/** Light up the provider whose lyrics are showing (none while looking). */
	public setProvider(shown: Provider | undefined) {
		for (const [provider, button] of this.providers) button.setAttribute("aria-pressed", String(provider === shown));
	}

	/** Put an icon on a provider with no lyrics, or no synced ones, for the song. */
	public setMark(provider: Provider, mark: Mark | undefined) {
		const button = this.providers.get(provider)!;
		const name = PROVIDER_NAMES[provider];
		button.innerHTML = name + (mark ? icon(mark) : "");
		if (mark === "missing") button.title = `${name} has no lyrics for this song`;
		else if (mark === "unsynced") button.title = `${name}'s lyrics for this song aren't synced`;
		else button.title = `Show this song's lyrics from ${name}`;
	}
	public clearMarks() {
		for (const provider of this.providers.keys()) this.setMark(provider, undefined);
	}

	public show(content: PanelContent) {
		this.content.replaceChildren();
		this.lineElements = [];
		this.times = [];
		this.text = undefined;
		this.synced = false;
		this.current = -2;
		this.manualScrollUntil = 0;
		this.scroller.scrollTop = 0;
		delete this.scroller.dataset.placed;

		if ("message" in content) {
			const message = document.createElement("div");
			message.className = "lf-message";
			message.textContent = content.message;
			this.content.append(message);
			return;
		}

		const { lyrics } = content;
		this.synced = lyrics.synced;
		const text = (this.text = document.createElement("div"));
		text.className = `lf-text${lyrics.synced ? " lf-synced" : ""}${lyrics.rightToLeft ? " lf-rtl" : ""}`;
		text.dir = lyrics.rightToLeft ? "rtl" : "auto";

		if (lyrics.synced) {
			// TIDAL's intro: three dots that stand in as the current line until the singing starts.
			const intro = document.createElement("span");
			intro.setAttribute("aria-hidden", "true");
			intro.dataset.time = "0";
			intro.append(...[0, 1, 2].map(() => Object.assign(document.createElement("i"), { className: "lf-dot" })));
			this.lineElements.push(intro);
			this.times.push(-Infinity);
		}

		// TIDAL shows an empty line as a wider gap after the line before it, not as a line of its own.
		lyrics.lines.forEach((line, i) => {
			if (line.text === "") {
				this.lineElements.at(-1)?.classList.add("lf-stanza-end");
				return;
			}
			const span = document.createElement("span");
			span.textContent = line.text;
			if (line.time !== undefined) span.dataset.time = String(line.time);
			this.lineElements.push(span);
			// A line without a time in synced lyrics never gets its turn.
			this.times.push(line.time ?? Infinity);
		});
		text.append(...this.lineElements);

		const footer = document.createElement("div");
		footer.className = "lf-footer";
		footer.textContent = `Lyrics from ${lyrics.source}${lyrics.own ? ", your timing" : lyrics.synced ? "" : " (not synced)"}`;
		this.content.append(text, footer);
		if (this.isOpen) this.tick();
	}

	/** Every frame while open: follow the now-playing view's size and highlight the line being sung. */
	private tick = () => {
		cancelAnimationFrame(this.frame);
		if (!this.isOpen) return;

		const placement = this.place();
		if (placement) {
			if (this.element.parentElement !== placement.container) placement.container.append(this.element);
			const style = this.element.style;
			style.top = `${placement.top}px`;
			style.left = `${placement.left}px`;
			style.width = `${placement.width}px`;
			style.height = `${placement.height}px`;
		}

		if (this.tapping) this.on.tapTick();
		else if (this.synced) this.follow();
		this.frame = requestAnimationFrame(this.tick);
	};

	private follow() {
		const following = performance.now() >= this.manualScrollUntil;
		const time = playPosition() + LEAD - this.nudge;
		this.text?.classList.toggle("lf-paused", !isPlaying());

		// The last line that has started (the intro dots before the first one).
		let index = 0;
		this.times.forEach((start, i) => start <= time && (index = i));

		const changed = index !== this.current;
		if (changed) {
			this.current = index;
			this.lineElements.forEach((line, i) => {
				line.classList.toggle("lf-current", i === index);
				if (i === index) line.removeAttribute("data-distance");
				else line.dataset.distance = String(Math.min(Math.abs(i - index), MAX_DISTANCE));
			});
		}
		if (!following) return;
		// Back to following after the user scrolled: return to the sung line.
		const resumed = !this.text?.hasAttribute("data-following");
		if (resumed) this.text?.setAttribute("data-following", "");
		if (!changed && !resumed && this.scroller.dataset.placed === "1") return;

		const line = this.lineElements[index];
		if (!line) return;
		const target = Math.max(0, line.offsetTop - this.scroller.clientHeight * LINE_POSITION);
		this.ourScrollUntil = performance.now() + 1000;
		this.scroller.scrollTo({ top: target, behavior: this.scroller.dataset.placed === "1" ? "smooth" : "instant" });
		this.scroller.dataset.placed = "1";
	}
}
