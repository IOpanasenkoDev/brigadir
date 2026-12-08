import type { VoiceWindowControl, VoiceWindowSignal } from '@brigadir/core';
/**
 * spec/voice#voice-transport, spec/voice#voice-microphone: the hidden voice window. It opens the microphone only while a session is
 * live, holds one `RTCPeerConnection` to the provider and plays its voice. A sample (spec/voice#voice-sample) sends silence: no microphone. Main gets our offer and hands back the provider's answer;
 * the data channel's events reach main as signals in our words. Sound never leaves this window except to the provider.
 */
declare global {
	interface Window {
		voiceWindow: {
			signal(value: VoiceWindowSignal): void;
			offer(sdp: string): Promise<string>;
			onControl(listener: (control: VoiceWindowControl) => void): void;
		};
	}
}
const api = window.voiceWindow;
const send = (signal: VoiceWindowSignal) => api.signal(signal);

type Live = {
	stream: MediaStream;
	peer: RTCPeerConnection;
	channel: RTCDataChannel;
	audio: HTMLAudioElement;
	context: AudioContext;
	input: AnalyserNode;
	output: AnalyserNode | null;
	timer: ReturnType<typeof setInterval>;
	muted: boolean;
	connected: boolean;
	ended: boolean;
	drop: ReturnType<typeof setTimeout> | null;
};
let live: Live | null = null;
/** A start that is still opening the microphone or waiting for the answer; a stop cancels it. */
let generation = 0;

const audioConstraints = (microphone: string | null): MediaTrackConstraints => ({
	...(microphone ? { deviceId: { exact: microphone } } : {}),
	echoCancellation: true,
	noiseSuppression: true,
	autoGainControl: true,
});
async function microphoneStream(microphone: string | null): Promise<MediaStream> {
	try {
		return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(microphone) });
	} catch (error) {
		// spec/voice#voice-module: a chosen microphone that is gone falls back to the system's.
		const name = error instanceof DOMException ? error.name : '';
		if (microphone && (name === 'OverconstrainedError' || name === 'NotFoundError'))
			return navigator.mediaDevices.getUserMedia({ audio: audioConstraints(null) });
		throw error;
	}
}
/** 0…1 from the analyser's waveform: the root mean square, stretched so speech fills the bars. */
function level(analyser: AnalyserNode, buffer: Float32Array<ArrayBuffer>): number {
	analyser.getFloatTimeDomainData(buffer);
	let sum = 0;
	for (const sample of buffer) sum += sample * sample;
	return Math.min(1, Math.sqrt(sum / buffer.length) * 4);
}
function waitForCandidates(peer: RTCPeerConnection): Promise<void> {
	return new Promise((resolve) => {
		if (peer.iceGatheringState === 'complete') return resolve();
		const done = () => {
			if (peer.iceGatheringState !== 'complete') return;
			peer.removeEventListener('icegatheringstatechange', done);
			resolve();
		};
		peer.addEventListener('icegatheringstatechange', done);
		setTimeout(resolve, 3_000);
	});
}
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const roleOf = (value: unknown): 'user' | 'assistant' | null =>
	value === 'user' || value === 'assistant' ? value : null;
/** The provider's data channel in our words; what we do not use is dropped here. */
function providerEvent(raw: unknown) {
	let event: Record<string, any>;
	try {
		event = JSON.parse(String(raw));
	} catch {
		return;
	}
	if (!event || typeof event !== 'object') return;
	switch (event.type) {
		case 'turn.created': {
			const role = roleOf(event.turn?.role);
			if (!role) return;
			send({ kind: 'turn', role, state: 'started' });
			// The words heard before the turn opened are its transcript so far.
			const said = text(event.turn?.transcript);
			if (said) send({ kind: 'heard', role, text: said.slice(0, 2000) });
			return;
		}
		case 'turn.done': {
			const role = roleOf(event.turn?.role);
			if (role) send({ kind: 'turn', role, state: 'done' });
			return;
		}
		case 'input_transcript.added':
		case 'output_transcript.added': {
			const said = text(event.item?.text);
			if (said)
				send({
					kind: 'heard',
					role: event.type === 'input_transcript.added' ? 'user' : 'assistant',
					text: said.slice(0, 2000),
				});
			return;
		}
		case 'session.usage.updated': {
			const audioMs = Number(event.usage?.audio_duration_ms);
			const status = event.usage_limit?.status;
			const reset = event.usage_limit?.reset_seconds;
			if (!Number.isFinite(audioMs) || audioMs < 0) return;
			send({
				kind: 'usage',
				audioMs,
				limit: typeof status === 'string' ? status.slice(0, 100) : null,
				resetSeconds: typeof reset === 'number' && Number.isFinite(reset) ? reset : null,
			});
			return;
		}
		case 'session.closed':
			end({
				kind: 'closed',
				reason: text(event.reason ?? event.session?.close_reason).slice(0, 200),
			});
			return;
	}
}
function stop() {
	generation++;
	const current = live;
	live = null;
	if (!current) return;
	current.ended = true;
	clearInterval(current.timer);
	if (current.drop) clearTimeout(current.drop);
	for (const track of current.stream.getTracks()) track.stop();
	try {
		current.channel.close();
	} catch {}
	current.peer.close();
	current.audio.srcObject = null;
	void current.context.close().catch(() => {});
}
/** The session ended on this side: main hears it once and the microphone closes. */
function end(signal: VoiceWindowSignal) {
	if (!live || live.ended) return;
	stop();
	send(signal);
}
/** spec/voice#voice-sample: the sample's outgoing track — silence, so the peer has its audio line without the microphone. */
function silence(context: AudioContext): MediaStream {
	const source = context.createConstantSource(),
		gain = context.createGain(),
		destination = context.createMediaStreamDestination();
	gain.gain.value = 0;
	source.connect(gain).connect(destination);
	source.start();
	return destination.stream;
}
async function start(microphone: string | null, sample = false) {
	stop();
	const mine = ++generation;
	const context = new AudioContext();
	let stream: MediaStream;
	try {
		stream = sample ? silence(context) : await microphoneStream(microphone);
	} catch (error) {
		void context.close().catch(() => {});
		if (mine === generation)
			send({
				kind: 'failed',
				problem: 'microphone',
				message: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
			});
		return;
	}
	if (mine !== generation) {
		for (const track of stream.getTracks()) track.stop();
		void context.close().catch(() => {});
		return;
	}
	const peer = new RTCPeerConnection();
	const audio = new Audio();
	audio.autoplay = true;
	const input = context.createAnalyser();
	input.fftSize = 512;
	context.createMediaStreamSource(stream).connect(input);
	const channel = peer.createDataChannel('oai-events');
	const buffer = new Float32Array(new ArrayBuffer(512 * 4));
	const current: Live = {
		stream,
		peer,
		channel,
		audio,
		context,
		input,
		output: null,
		muted: false,
		connected: false,
		ended: false,
		drop: null,
		// spec/voice#voice-tile: the bars move about fifteen times a second.
		timer: setInterval(() => {
			if (!current.connected) return;
			send({
				kind: 'level',
				input: current.muted ? 0 : level(current.input, buffer),
				output: current.output ? level(current.output, buffer) : 0,
			});
		}, 66),
	};
	live = current;
	for (const track of stream.getAudioTracks()) peer.addTrack(track, stream);
	peer.addEventListener('track', (event) => {
		const remote = event.streams[0] ?? new MediaStream([event.track]);
		audio.srcObject = remote;
		void audio.play().catch(() => {});
		const output = context.createAnalyser();
		output.fftSize = 512;
		context.createMediaStreamSource(remote).connect(output);
		current.output = output;
	});
	channel.addEventListener('message', (event) => providerEvent(event.data));
	peer.addEventListener('connectionstatechange', () => {
		if (current.ended) return;
		const state = peer.connectionState;
		if (state === 'connected') {
			if (current.drop) clearTimeout(current.drop);
			current.drop = null;
			if (!current.connected) {
				current.connected = true;
				send({ kind: 'connected' });
			}
		} else if (state === 'failed' || state === 'closed')
			end({ kind: 'failed', problem: 'connection', message: state });
		// A short drop may heal; a long one is a lost connection.
		else if (state === 'disconnected' && !current.drop)
			current.drop = setTimeout(
				() => end({ kind: 'failed', problem: 'connection', message: 'disconnected' }),
				5_000
			);
	});
	try {
		await peer.setLocalDescription(await peer.createOffer());
		await waitForCandidates(peer);
		if (mine !== generation) return;
		const answer = await api.offer(peer.localDescription?.sdp ?? '');
		if (mine !== generation) return;
		await peer.setRemoteDescription({ type: 'answer', sdp: answer });
	} catch (error) {
		// Main already knows when Codex refused the offer; this covers the peer's own failures.
		if (mine === generation)
			end({
				kind: 'failed',
				problem: 'connection',
				message: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
			});
	}
}
async function devices() {
	try {
		const all = await navigator.mediaDevices.enumerateDevices();
		send({
			kind: 'devices',
			inputs: all
				.filter(
					(device) =>
						device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default'
				)
				.slice(0, 64)
				.map((device) => ({
					id: device.deviceId.slice(0, 512),
					label: device.label.slice(0, 300),
				})),
		});
	} catch {
		send({ kind: 'devices', inputs: [] });
	}
}
api.onControl((control) => {
	switch (control.kind) {
		case 'start':
			void start(control.microphone);
			return;
		case 'sample':
			void start(null, true);
			return;
		case 'mute':
			if (!live) return;
			live.muted = control.muted;
			for (const track of live.stream.getAudioTracks()) track.enabled = !control.muted;
			return;
		case 'stop':
			stop();
			return;
		case 'devices':
			void devices();
			return;
	}
});
