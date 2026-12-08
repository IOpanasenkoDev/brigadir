import { useEffect, useRef, useState } from 'react';
import { t, withShortcut, type Locale } from '@brigadir/core';
import { IconButton } from './ui/Controls';
import { Popover } from './ui/Popover';
import {
	VoiceStrip,
	VoiceTileFace,
	VoiceTitle,
	voicePopoverClass,
	voiceTileLook,
} from './ui/VoiceStrip';
import { useWorkspace } from './store';
import { useCommandShortcut } from './ui/use-command-shortcut';
import {
	subscribeVoiceLevel,
	useModalOpen,
	useVoiceAutoOpen,
	useVoiceState,
	voiceCard,
	voiceCommand,
	voiceWaits,
} from './voice-data';
import s from './VoiceTile.module.css';

/**
 * spec/voice#voice-tile, spec/voice#voice-start, spec/sidebar#rail-foot: the rail-foot tile `Talk to Brigadir` and its popover. No session:
 * `mic`, a click starts one and opens the popover. Live: the tile shows the state (a spinner, the level bars, `mic-muted`, a dot) and a
 * click opens or closes the popover — it never ends the session; `End` is in the popover. While a session is live it tells main what the
 * window shows, and opens a note a card asks for.
 */
export function VoiceTile({ locale }: { locale: Locale }) {
	const state = useVoiceState(),
		shortcut = useCommandShortcut()('voice'),
		anchor = useRef<HTMLButtonElement>(null),
		[open, setOpen] = useState(false),
		/** The person opened it: focus goes into it. Opened by itself, it leaves the focus where it is. */
		[asked, setAsked] = useState(false),
		modal = useModalOpen();
	// spec/voice#voice-strip: a new session while this window is in front opens the popover (the tile, the menu, the key); a consent card or a
	// problem opens it by itself.
	useVoiceAutoOpen(
		state,
		(value) => {
			setOpen(value);
			if (!value) setAsked(false);
		},
		() => document.hasFocus()
	);
	// spec/voice#voice-strip-background: Brigadir's window comes to the front — a waiting consent card opens the tile's popover.
	useEffect(() => {
		const front = () => {
			if (voiceWaits(state)) setOpen(true);
		};
		addEventListener('focus', front);
		return () => removeEventListener('focus', front);
	}, [state]);
	const shown = open && !modal && state.kind !== 'off';
	// spec/voice#voice-tile: a popover the person sees with a new card or a problem clears the tile's dot — not one open in a window
	// behind other apps.
	useEffect(() => {
		const unseen =
			(state.kind === 'live' && state.unseen) || (state.kind === 'problem' && !state.seen);
		if (!shown || !unseen) return;
		const see = () => {
			if (document.hasFocus()) voiceCommand('seen');
		};
		see();
		addEventListener('focus', see);
		return () => removeEventListener('focus', see);
	}, [shown, state]);
	// spec/voice#voice-session: «this task» and «here» — what the window shows, told to main while a session is live.
	const live = state.kind === 'live',
		project = useWorkspace((store) => store.selectedProject),
		task = useWorkspace((store) => store.selectedTask),
		chat = useWorkspace((store) => store.brigadir?.chat ?? null);
	useEffect(() => {
		if (!live) return;
		void window.brigadir
			.setVoicePlace({
				project,
				task: task ? { projectId: task.projectId, id: task.id } : null,
				chat,
			})
			.catch(() => {});
	}, [live, project, task?.projectId, task?.id, chat]);
	useEffect(
		() => window.brigadir.onVoiceOpenNote((note) => useWorkspace.getState().openNotes(note)),
		[]
	);
	const name = t(locale, 'Talk to Brigadir'),
		look = voiceTileLook(locale, state),
		hint = look.word ? `${name} · ${look.word}` : name;
	const close = () => {
		setOpen(false);
		setAsked(false);
		// spec/voice#voice-problems: a problem's popover closed — the problem has been seen and goes.
		if (state.kind === 'problem') voiceCommand('dismiss');
	};
	return (
		<span className={s.slot}>
			<IconButton
				ref={anchor}
				size="xl"
				label={name}
				hint={withShortcut(hint, shortcut)}
				dot={look.dot}
				held={look.held}
				opensPopover
				aria-haspopup="dialog"
				aria-expanded={shown}
				data-voice-tile={state.kind === 'live' ? state.phase : state.kind}
				onClick={() => {
					if (shown) return close();
					setAsked(true);
					setOpen(true);
					if (state.kind === 'off') voiceCommand('start');
				}}>
				<VoiceTileFace state={state} subscribe={subscribeVoiceLevel} />
			</IconButton>
			{state.kind !== 'off' && (
				<Popover
					open={shown}
					onClose={close}
					anchor={anchor}
					label={t(locale, 'Voice')}
					title={<VoiceTitle locale={locale} />}
					locale={locale}
					side="right"
					align="end"
					width={340}
					size="s"
					className={voicePopoverClass}
					focusOnOpen={asked}
					data-voice-popover>
					<VoiceStrip
						state={state}
						locale={locale}
						shortcut={shortcut}
						subscribeLevel={subscribeVoiceLevel}
						onCommand={voiceCommand}
						onCard={voiceCard}
					/>
				</Popover>
			)}
		</span>
	);
}
