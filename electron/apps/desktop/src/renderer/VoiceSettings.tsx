import { useEffect, useRef, useState } from 'react';
import {
	assignShortcut,
	commandAccelerator,
	keymapConflicts,
	menuCommands,
	shortcutConflict,
	t,
	type AppSettings,
	type Locale,
	type VoiceOptions,
} from '@brigadir/core';
import { IconButton, Popup } from './ui/Controls';
import { Glyph } from './ui/Glyph';
import { ShortcutField, shortcutConflictText } from './ui/ShortcutField';
import { VoiceBars, voiceProblemText } from './ui/VoiceStrip';
import { SettingsRow, SettingsSection } from './SettingsForm';
import { subscribeVoiceLevel, useVoiceSample, useVoiceState } from './voice-data';
import s from './VoiceSettings.module.css';

/**
 * spec/voice#voice-module: the Voice module's popup — the provider's voices (its default first) with a sample of each, the microphone, and
 * the system-wide key of `Talk to Brigadir` with the keymap's key field; amber `Taken by another app` when the system refuses the registration.
 */
export function VoiceSettings({
	locale,
	settings,
	busy,
	update,
}: {
	locale: Locale;
	settings: AppSettings;
	busy: boolean;
	update(patch: Partial<AppSettings>): void;
}) {
	const [options, setOptions] = useState<VoiceOptions | null>(null),
		[recording, setRecording] = useState(false),
		[clash, setClash] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		void window.brigadir
			.readVoiceOptions()
			.then((value) => live && setOptions(value))
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [settings.keymap]);
	// The menu and the system-wide registration would take the key before the field sees it.
	useEffect(() => {
		void window.brigadir.setShortcutRecording(recording).catch(() => {});
	}, [recording]);
	useEffect(() => () => void window.brigadir.setShortcutRecording(false).catch(() => {}), []);
	const voice = settings.voice,
		keymap = settings.keymap,
		modules = settings.modules,
		command = menuCommands.find((item) => item.id === 'voice'),
		key = command ? (commandAccelerator(command, keymap) ?? null) : null,
		conflict = keymapConflicts(keymap, modules).some((pair) => pair.includes('voice')),
		taken = options?.shortcutTaken === true,
		voiceLabel = t(locale, 'Voice'),
		microphoneLabel = t(locale, 'Microphone'),
		shortcutLabel = t(locale, 'System-wide shortcut');
	const voices = options?.voices ?? [];
	const microphones = options?.microphones ?? [];
	// spec/voice#voice-sample: a sample plays while no voice session is live; it stops when the popup closes.
	const sample = useVoiceSample(),
		session = useVoiceState(),
		playing = sample.kind === 'playing',
		sampleOff = busy || voices.length === 0 || session.kind === 'live',
		chosen = voice.voice ?? voices[0] ?? null,
		playingRef = useRef(playing);
	playingRef.current = playing;
	useEffect(
		() => () => {
			if (playingRef.current) void window.brigadir.voiceSample('stop', null).catch(() => {});
		},
		[]
	);
	const play = (name: string | null) =>
		void window.brigadir.voiceSample('play', name).catch(() => {});
	const sampleLabel = playing ? t(locale, 'Stop the sample') : t(locale, 'Play a sample');
	return (
		<SettingsSection label={voiceLabel} disabled={busy}>
			<SettingsRow
				label={voiceLabel}
				hint={
					playing
						? t(locale, 'Playing a sample…')
						: sample.kind === 'problem'
							? voiceProblemText(locale, sample)
							: undefined
				}
				warning={sample.kind === 'problem'}>
				<span className={s.voice}>
					<IconButton
						label={sampleLabel}
						held={playing}
						aria-pressed={playing}
						disabled={sampleOff && !playing}
						data-voice-sample={sample.kind}
						onClick={() =>
							playing
								? void window.brigadir.voiceSample('stop', null).catch(() => {})
								: play(chosen)
						}>
						{playing ? (
							<VoiceBars size="sample" tone="fg" source="output" subscribe={subscribeVoiceLevel} />
						) : (
							<Glyph name="speaker" size={14} />
						)}
					</IconButton>
					<Popup
						label={voiceLabel}
						value={voice.voice ?? voices[0] ?? ''}
						disabled={busy || voices.length === 0}
						options={voices
							.concat(voice.voice && !voices.includes(voice.voice) ? [voice.voice] : [])
							.map((name) => ({ value: name, label: name }))}
						// The provider's first voice is its default: choosing it stores null, so a new default follows. Choosing plays its sample.
						onChange={(value) => {
							update({ voice: { ...voice, voice: value === voices[0] ? null : value } });
							if (session.kind !== 'live') play(value);
						}}
					/>
				</span>
			</SettingsRow>
			<SettingsRow
				label={shortcutLabel}
				hint={
					clash ??
					(taken
						? t(locale, 'Taken by another app')
						: t(locale, 'Works when Brigadir is in the background.'))
				}
				warning={clash !== null || taken}>
				<ShortcutField
					locale={locale}
					label={t(locale, 'Talk to Brigadir')}
					value={key}
					recording={recording}
					conflict={conflict || taken}
					disabled={busy}
					onRecording={(on) => {
						if (on) setClash(null);
						setRecording(on);
					}}
					onKey={(accelerator) => {
						// A key another command or the system holds is not taken from it here: the line says who has it.
						const found = shortcutConflict(keymap, 'voice', accelerator, modules);
						if (found) {
							setClash(shortcutConflictText(locale, accelerator, found));
							return;
						}
						setClash(null);
						update({ keymap: assignShortcut(keymap, 'voice', accelerator, false, modules) });
					}}
				/>
			</SettingsRow>
			<SettingsRow label={microphoneLabel}>
				<Popup
					label={microphoneLabel}
					value={voice.microphone ?? ''}
					disabled={busy}
					options={[
						{ value: '', label: t(locale, 'System default') },
						...microphones.map((device) => ({
							value: device.id,
							label: device.label || device.id,
						})),
						...(voice.microphone && !microphones.some((device) => device.id === voice.microphone)
							? [{ value: voice.microphone, label: voice.microphone }]
							: []),
					]}
					onChange={(value) => update({ voice: { ...voice, microphone: value || null } })}
				/>
			</SettingsRow>
		</SettingsSection>
	);
}
