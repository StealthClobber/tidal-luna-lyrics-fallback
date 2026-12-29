import { PlayState } from "@luna/lib";

import { isPlaying, playPosition, type Panel } from "./panel";
import type { Line, Lyrics } from "./sources";

/** How far before a line the song goes when going back to it (seconds), to hear it coming. */
const LEAD_IN = 3;
/** The song moving more than this between two frames (seconds) means somebody moved it. */
const JUMP = 1.5;

/**
 * Tapping along: the user presses space as each line starts, and those times
 * become the song's own timing. Lines they don't tap keep the time they had.
 */
export class TapSession {
	/** The lines with words; the blank ones between them (gaps) aren't tapped. */
	private readonly texts: string[];
	private times: (number | undefined)[];
	/** Which times are the user's own, rather than the ones the lyrics came with. */
	private tapped: boolean[];
	/** The line the next tap is for. Past the last one when all are done. */
	private next: number;
	private readonly undos: { times: (number | undefined)[]; tapped: boolean[]; next: number; at: number }[] = [];
	private lastPosition = playPosition();
	/** Where we're moving the song to ourselves, so that isn't taken for the user moving it. */
	private seekingTo?: number;

	constructor(
		private readonly panel: Panel,
		private readonly lyrics: Lyrics,
		/** How much later the user had nudged these lyrics. It becomes part of the times. */
		nudge: number,
	) {
		const lines = lyrics.lines.filter((line) => line.text !== "");
		this.texts = lines.map((line) => line.text);
		this.times = lines.map((line) => (line.time === undefined ? undefined : line.time + nudge));
		this.tapped = lines.map((line) => !!lyrics.own && line.time !== undefined);

		panel.showTap(lyrics);
		const lastTapped = this.tapped.lastIndexOf(true);
		if (!lyrics.synced) {
			this.next = 0;
			this.seek(0);
		} else if (lyrics.own && lastTapped < this.texts.length - 1) {
			// Unfinished last time: carry on after the last tap.
			this.next = lastTapped + 1;
			this.seek(this.times[lastTapped]! - LEAD_IN);
		} else {
			// Timed already: start from where the song is.
			const coming = this.times.findIndex((time) => time !== undefined && time > this.lastPosition);
			this.next = coming === -1 ? this.texts.length : coming;
		}
		this.draw();

		// On the window and before anything else on the page, as space is also TIDAL's play/pause.
		for (const type of KEY_EVENTS) window.addEventListener(type, this.onKey, true);
	}

	public stop() {
		for (const type of KEY_EVENTS) window.removeEventListener(type, this.onKey, true);
		this.panel.hideTap();
	}

	/** The lyrics with the new times, or undefined if nothing was tapped. */
	public result(): Lyrics | undefined {
		if (this.undos.length === 0) return;
		let i = 0;
		const lines: Line[] = this.lyrics.lines.map(({ text }) => {
			const time = text === "" ? undefined : this.times[i++];
			return time === undefined ? { text } : { text, time };
		});
		return { ...this.lyrics, lines, synced: true, own: true };
	}

	/** Every frame: notice the user moving the song, to move the bright line with it. */
	public tick() {
		const position = playPosition();
		const jumped = Math.abs(position - this.lastPosition) > JUMP;
		this.lastPosition = position;
		if (!jumped) return;
		if (this.seekingTo !== undefined && Math.abs(position - this.seekingTo) < JUMP) {
			this.seekingTo = undefined;
			return;
		}
		// Back before some of the taps: redo from the first of those. Forward past them all again: carry on after them.
		const ahead = this.times.findIndex((time, i) => this.tapped[i] && time! > position);
		if (ahead !== -1) this.next = ahead;
		else this.next = Math.max(this.next, this.tapped.lastIndexOf(true) + 1);
		this.draw();
	}

	public goTo(line: number) {
		this.next = line;
		if (this.tapped[line]) this.seek(this.times[line]! - LEAD_IN);
		this.draw();
	}

	public restart() {
		this.next = 0;
		this.seek(0);
		this.draw();
	}

	public undo() {
		const last = this.undos.pop();
		if (!last) return;
		({ times: this.times, tapped: this.tapped, next: this.next } = last);
		this.seek(last.at - LEAD_IN);
		this.draw();
	}

	private tap() {
		if (!isPlaying()) return void PlayState.play();
		const line = this.next;
		if (line >= this.texts.length) return;
		const at = playPosition();
		// Still in the lead-in, before a line that's already tapped.
		if (this.times.some((time, i) => i < line && this.tapped[i] && time! >= at)) return;

		this.undos.push({ times: this.times, tapped: this.tapped, next: line, at });
		// Times that are now out of order were wrong: those lines go without one until they're tapped.
		const wrong = this.times.map((time, i) => time !== undefined && (i < line ? time >= at : i > line && time <= at));
		this.times = this.times.map((time, i) => (i === line ? at : wrong[i] ? undefined : time));
		this.tapped = this.tapped.map((tapped, i) => i === line || (tapped && !wrong[i]));
		this.next = line + 1;
		this.draw();
	}

	private seek(to: number) {
		const target = Math.max(0, to);
		this.seekingTo = Math.abs(target - playPosition()) > JUMP ? target : undefined;
		PlayState.seek(target);
	}

	private draw() {
		this.panel.setTap(this.next, this.tapped);
	}

	private onKey = (event: KeyboardEvent) => {
		if (event.code !== "Space" && event.code !== "Backspace") return;
		if (event.ctrlKey || event.altKey || event.metaKey) return;
		if ((event.target as Element | null)?.closest?.("input, textarea, [contenteditable]")) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (event.type !== "keydown" || event.repeat) return;
		if (event.code === "Space") this.tap();
		else this.undo();
	};
}

/** All of them, so TIDAL doesn't get half a key press. */
const KEY_EVENTS = ["keydown", "keypress", "keyup"] as const;
