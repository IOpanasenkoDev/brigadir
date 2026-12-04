import { contextBridge, ipcRenderer } from 'electron';
/**
 * spec/voice#voice-transport: the preload of the hidden voice window. It holds the microphone and the peer; main hears its signals, sends
 * its SDP offer on to Codex and tells it to start, mute and stop. No other channel reaches this window, and it reaches no other.
 */
contextBridge.exposeInMainWorld('voiceWindow', {
	signal: (value: unknown) => ipcRenderer.send('voice-window:signal', value),
	offer: (sdp: string): Promise<string> => ipcRenderer.invoke('voice-window:offer', sdp),
	onControl: (listener: (control: unknown) => void) => {
		ipcRenderer.on('voice-window:control', (_event, control: unknown) => listener(control));
	},
});
