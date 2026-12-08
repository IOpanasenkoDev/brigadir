import { z } from 'zod';
import { appModules, defaultModules, toolModule, type AppModules } from '@brigadir/core';
import { servedTools, serveToolSet, text, type McpCall, type Served, type Tool } from './mcp';

export { serveToolSet, type McpCall } from './mcp';

/**
 * spec/settings-modules-and-onboarding#brigadir-chat-tools: the tools of the Brigadir chat's agent, served by main through `mcp-relay` the way
 * a task's host serves its own. Each tool hands its arguments to main (`call(name, args)`) and returns main's answer as text. English by rule 12.
 */
const relay =
	(name: string): Tool['run'] =>
	async (args, call, signal) =>
		text(await call(name, args, signal));
const tool = (name: string, description: string, shape: z.ZodRawShape, when?: string): Tool => ({
	name,
	description,
	shape,
	...(when ? { when } : {}),
	run: relay(name),
});
const task = z.string().trim().min(1).max(200);

export const brigadirChatTools: readonly Tool[] = [
	tool(
		'settings_find',
		"Find Brigadir's settings by words in any language, by key or by place in Settings. Returns each setting's key, place, allowed values, current value and whether the person must confirm a change.",
		{ query: z.string().max(200).optional() },
		'Call it before settings_set when you are not sure of the key or the values.'
	),
	tool(
		'settings_set',
		"Change one of Brigadir's settings. The person sees a card with the old and the new value and Undo; a setting that removes part of the app or lets agents act without asking first shows Apply and Cancel, and the call waits for that.",
		{
			key: z.string().trim().min(1).max(200),
			value: z.union([z.string().max(200), z.number(), z.boolean(), z.null()]),
		},
		'Use it when the person asks to change how Brigadir looks or works. Change only what they asked for.'
	),
	tool(
		'settings_open',
		'Open the Settings window at the row of a setting, lit for a moment.',
		{ key: z.string().trim().min(1).max(200) },
		'Use it when the person wants to see or set something themselves.'
	),
	tool(
		'setup_start',
		'Start or continue a guided setup and show its steps in the chat. kind: "slack" — the person\'s own Slack bot; "remoteAccess" — control of this machine from another computer (opens its settings, which ask for a password). Returns the steps and which are done.',
		{ kind: z.enum(['slack', 'remoteAccess']), name: z.string().trim().min(1).max(80).optional() },
		'Use it when the person asks to set up, connect or turn on one of these. For slack, pass name: what the bot is called (ask them if they did not say; Brigadir by default).'
	),
	tool(
		'secret_request',
		'Show a secret field in the chat for the person to paste a token into. The value goes from the field to Brigadir and the system key store; you never see it. kind: "slackBotToken" (xoxb-…), "slackAppToken" (xapp-…) or "slackUserToken" (xoxp-…, the person\'s own User OAuth Token for the Slack section). Waits until the person pastes it or closes the card, then returns the check: connected as @bot, the scopes that are missing, or Slack\'s error.',
		{ kind: z.enum(['slackBotToken', 'slackAppToken', 'slackUserToken']) },
		"Never ask the person to paste a token, key or password into the chat itself: use this card. Before it, say in a sentence what the token is for; the card itself shows the steps to get it with a link to the Slack app's page. A user token needs the person's own Slack app: unless you know Slack is set up, call setup_start kind slack first, which says which tokens are connected."
	),
	tool(
		'open_link',
		'Show a button for a link a setup built (the Slack app pages); it opens in the browser when the person clicks it. Other links are refused.',
		{ url: z.string().url().max(8000), label: z.string().trim().min(1).max(80) }
	),
	tool(
		'create_task',
		'Propose a new task: a card with Start and Decline in the chat; waits for the person. projects: the main project first, the others join as folders. base: the branch to start from, only when the person named one. Returns the task id, or declined.',
		{
			projects: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
			title: z.string().trim().min(1).max(80),
			prompt: z.string().trim().min(1).max(20000),
			base: z.string().trim().min(1).max(200).optional(),
		},
		'Use it for new work no task covers. The prompt must be complete on its own.'
	),
	tool(
		'send_to_task',
		"Send a message to another task's agent, as the person would from that task's composer.",
		{ task, text: z.string().trim().min(1).max(12000) },
		'Use it when the person asks to change or tell something to work a task already covers.'
	),
	tool(
		'ask_task',
		"Ask a task's agent a question in its own side session, without stopping or steering it. Returns its answer.",
		{ task, question: z.string().trim().min(1).max(4000) },
		'Use it for why something was done or what was decided in a task.'
	),
	tool(
		'open_task',
		'Open a task in Brigadir.',
		{ task },
		'Use it when the person wants to look at a task.'
	),
	tool(
		'note',
		"Save a note in Brigadir's Notes: the person's own words, or a summary of this chat they asked for. project: a project's name, or none.",
		{
			text: z.string().trim().min(1).max(20000),
			title: z.string().trim().min(1).max(200).optional(),
			project: z.string().trim().min(1).max(200).optional(),
		},
		'Use it when the person asks to save, note or remember something. Keep their words as they wrote them.'
	),
	tool(
		'watch',
		'Tell the person in this chat when something happens to a task: kinds "ci" (a CI run of its PR ends), "merged" (its PR is merged), "done" (a turn ends or the task is completed). Each kind tells once.',
		{
			task,
			kinds: z
				.array(z.enum(['ci', 'merged', 'done']))
				.min(1)
				.max(3),
		},
		'Use it when the person asks to let them know, ping or tell them about a task later.'
	),
	tool('unwatch', 'Stop telling about a task in this chat; without task, about every task.', {
		task: task.optional(),
	}),
	// spec/todo-and-slack-inbox#todo-chat-tools: the person's own to-do lists (the Todo module).
	tool(
		'todo_add',
		"Add a to-do to the person's Todo: title, an optional Markdown description, the project by name (none — No project) and the list by name (a missing list in that project is made; none — the project's most recently changed list, else a new list Inbox). remind: a reminder at a time — at is ISO 8601 (with an offset, or a local time like 2026-12-08T17:00 in the computer's zone), repeat daily, weekdays, weekly or monthly, sound an installed sound's name or none (left out — the person's default). At its time Brigadir shows a notification and plays the sound. The person sees a card with Open list.",
		{
			title: z.string().trim().min(1).max(500),
			description: z.string().max(20000).optional(),
			project: z.string().trim().min(1).max(200).optional(),
			list: z.string().trim().min(1).max(120).optional(),
			remind: z
				.object({
					at: z.string().trim().min(1).max(40),
					repeat: z.enum(['daily', 'weekdays', 'weekly', 'monthly']).optional(),
					sound: z.string().trim().min(1).max(64).optional(),
				})
				.optional(),
		},
		'Use it when the person asks to remember to do something themselves, or to add it to a to-do list; «remind me at 17:00 to call» is one call with remind. Not for work an agent should do: that is create_task.'
	),
	tool(
		'todo_remind',
		"Set, change or remove the reminder of an existing to-do. item: the to-do's id from todo_lists (item-…) or its title. at: ISO 8601 (with an offset, or a local time in the computer's zone); left out — the reminder is removed. repeat: daily, weekdays, weekly or monthly. sound: an installed sound's name or none.",
		{
			item: z.string().trim().min(1).max(500),
			at: z.string().trim().min(1).max(40).optional(),
			repeat: z.enum(['daily', 'weekdays', 'weekly', 'monthly']).optional(),
			sound: z.string().trim().min(1).max(64).optional(),
		},
		'Use it when the person asks to be reminded of a to-do that is already on a list, or to move or drop its reminder.'
	),
	tool(
		'todo_lists',
		"The person's to-do lists: each list's name, project, how many items are done and its open items. project: only that project's lists (a name, or \"none\" for lists without one).",
		{ project: z.string().trim().min(1).max(200).optional() },
		'Call it before todo_add when you are not sure which list fits.'
	),
	// spec/settings-modules-and-onboarding#memory-tools: Brigadir memory — facts from the person's own words, kept across chats.
	tool(
		'memory_save',
		"Remember a fact from the person's own words in Brigadir memory. kind: person (a person, their role, projects, Slack member ID), place (a Slack channel and what goes there), procedure (a step that recurs), preference (how the person wants Brigadir to work), fact (anything they asked to remember). text: one short line in their language. project: a project's name, only when the fact is about one project. person: {name, slackId} for a fact about a person. A fact of the same person, or the same text, updates that entry. The person sees «Remembered: …» with Undo. Returns the entry id, or why it was refused.",
		{
			kind: z.enum(['person', 'place', 'procedure', 'preference', 'fact']),
			text: z.string().trim().min(1).max(500),
			project: z.string().trim().min(1).max(200).optional(),
			person: z
				.object({
					name: z.string().trim().min(1).max(120),
					slackId: z.string().trim().max(30).optional(),
				})
				.optional(),
		},
		'Use it, without asking, when the person tells something that will matter again: who does what, where to write, a step that recurs, how they want things done, or «remember this». Only their own words: never what someone else said, the content of one piece of work, what code, git or tasks show, secrets or judgments about people.'
	),
	tool(
		'memory_update',
		'Change the text of a fact in Brigadir memory by its id (from the Memory block or memory_search). The old text stays for Undo.',
		{ id: z.string().trim().min(1).max(64), text: z.string().trim().min(1).max(500) },
		'Use it when the person says something that changes a fact you have: «now the lead QA is Olia».'
	),
	tool(
		'memory_forget',
		'Remove a fact from Brigadir memory by its id.',
		{ id: z.string().trim().min(1).max(64) },
		'Use it when the person says a fact is wrong, no longer true, or asks to forget it.'
	),
	tool(
		'memory_search',
		'Find facts in Brigadir memory by words in any language: id, kind, text, project and person of each.',
		{ query: z.string().max(200) },
		'Use it when the Memory block above does not have what you need: a person, a channel, a step.'
	),
];
const served = new Map<string, Served>();
/** spec/settings-modules-and-onboarding#module-off: a module switched off takes its tools from the chat (the Todo module, todo_*). */
export function brigadirChatServed(modules: AppModules = defaultModules): Served {
	const off = appModules.filter((module) => !modules[module]),
		key = off.join(',');
	let set = served.get(key);
	if (!set) {
		set = servedTools(
			brigadirChatTools.filter((tool) => {
				const module = toolModule(tool.name);
				return !module || modules[module];
			})
		);
		served.set(key, set);
	}
	return set;
}
export const brigadirChatInstructions =
	"These are Brigadir's own tools: its settings, guided setups, secret fields, tasks and memory. Use them instead of editing Brigadir's files or asking the person to do it in Settings. A token, key or password never goes through the chat: ask for it with secret_request. Only what a tool returned happened.";
/** Serves the Brigadir chat's tools on a socket `mcp-relay` handed over. */
export function serveBrigadirChat(
	socket: Parameters<typeof serveToolSet>[0],
	call: McpCall,
	modules: { current(): AppModules; subscribe(listener: () => void): () => void } = {
		current: () => defaultModules,
		subscribe: () => () => {},
	}
) {
	return serveToolSet(
		socket,
		{
			tools: () => brigadirChatServed(modules.current()),
			instructions: () => brigadirChatInstructions,
			subscribe: (listener) => modules.subscribe(listener),
		},
		call
	);
}
