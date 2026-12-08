import { useEffect, useMemo, useRef, useState } from 'react';
import {
	brigadirCards,
	brigadirSecretGuides,
	brigadirSecretPage,
	brigadirSecretScopes,
	mcpCall,
	mcpVerb,
	memoryNotices,
	type MemoryEntry,
	settingEdit,
	type ToolPatch,
	t,
	type BrigadirCard,
	type BrigadirChatRow,
	type BrigadirSecretKind,
	type Locale,
	type MessageKey,
	type Project,
	type SettingsTab,
} from '@brigadir/core';
import { brigadirCardValueText, brigadirPlaceLabel, settingLocation } from '@brigadir/core';
import { Button, IconButton } from './ui/Controls';
import { Glyph, type GlyphName } from './ui/Glyph';
import { TextArea, TextInput } from './ui/Input';
import { ChatComposer, useChatSlash, type ChatMentions } from './ChatComposer';
import { PromptText } from './ui/PromptText';
import { ChatCard } from './ui/ChatCard';
import { ProjectIcon } from './ui/ProjectIcon';
import { WebLink } from './ui/WebLink';
import { MarkdownStill, markdown } from './MarkdownBlock';
import { toastError } from './ui/Toast';
import { chatLogLinkClick, chatMenuMouseDown, openChatMenu } from './chat-menu';
import { useBrigadirChat, useBrigadirMemory } from './brigadir-data';
import { MemoryNotice } from './MemoryNotice';
import { useWorkspace } from './store';
import { ReminderChip } from './TodoReminder';
import n from './NoteChat.module.css';
import s from './BrigadirChat.module.css';

type Part =
	| { kind: 'text'; text: string; key: string }
	| { kind: 'tool'; title: string; status: string; key: string; tool: ToolPatch }
	| { kind: 'card'; id: string; key: string }
	| { kind: 'row'; row: BrigadirChatRow; key: string };
type Turn = { prompt: Extract<BrigadirChatRow, { kind: 'prompt' }> | null; parts: Part[] };
/** Rows into turns: the person's message, the agent's text and tool rows, each card once (at its first state), the end. */
function turns(rows: readonly BrigadirChatRow[]): Turn[] {
	const out: Turn[] = [];
	let turn: Turn | null = null;
	const tools = new Map<string, { title: string; status: string; key: string; tool: ToolPatch }>(),
		cards = new Set<string>();
	for (const row of rows) {
		if (row.kind === 'prompt') {
			turn = { prompt: row, parts: [] };
			out.push(turn);
			continue;
		}
		if (!turn) {
			turn = { prompt: null, parts: [] };
			out.push(turn);
		}
		if (row.kind === 'event') {
			const event = row.event;
			if (
				event.kind === 'message.delta' &&
				event.role === 'assistant' &&
				event.content.kind === 'text' &&
				!event.subagentId
			) {
				const last = turn.parts.at(-1);
				if (last?.kind === 'text') last.text += event.content.text;
				else turn.parts.push({ kind: 'text', text: event.content.text, key: `t${row.seq}` });
			} else if (event.kind === 'tool.changed' && !event.patch.parentId) {
				const known = tools.get(event.patch.id);
				if (known) {
					known.tool = { ...known.tool, ...event.patch };
					if (event.patch.title) known.title = event.patch.title;
					if (event.patch.status) known.status = event.patch.status;
				} else {
					// Claude's own loader of deferred tools says nothing to the person.
					if (event.patch.title === 'ToolSearch') continue;
					const part = {
						kind: 'tool' as const,
						title: event.patch.title ?? '',
						status: event.patch.status ?? '',
						key: `x${row.seq}`,
						tool: event.patch,
					};
					tools.set(event.patch.id, part);
					turn.parts.push(part);
				}
			}
		} else if (row.kind === 'card') {
			if (!cards.has(row.card.id)) {
				cards.add(row.card.id);
				turn.parts.push({ kind: 'card', id: row.card.id, key: `c${row.card.id}` });
			}
		} else turn.parts.push({ kind: 'row', row, key: `r${row.seq}` });
	}
	return out;
}
const seconds = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s`;
const valueText = brigadirCardValueText;
const placeLabel = brigadirPlaceLabel;

export const brigadirExamples = (
	project: string | null
): { glyph: GlyphName; text: MessageKey; project?: string }[] => [
	{ glyph: 'slack', text: 'Set up a Slack bot for me' },
	{ glyph: 'font-larger', text: 'Make the code font one size bigger' },
	{ glyph: 'layout-three', text: 'Three columns instead of two' },
	...(project
		? [
				{
					glyph: 'agents' as const,
					text: 'What is up with my tasks in {project}?' as const,
					project,
				},
				{
					glyph: 'search' as const,
					text: 'How is the main flow built in {project}?' as const,
					project,
				},
			]
		: []),
	{ glyph: 'remote', text: 'Turn on access from my laptop' },
];
/** spec/settings-modules-and-onboarding#project-chat: a project chat's three tiles, all about that project. */
export const projectChatExamples = (
	project: string
): { glyph: GlyphName; text: MessageKey; project: string }[] => [
	{ glyph: 'search', text: 'How is the main flow built in {project}?', project },
	{ glyph: 'history', text: 'What changed in {project} this week?', project },
	{ glyph: 'agents', text: 'What is up with my tasks in {project}?', project },
];
/** spec/composer#chat-composer: the Brigadir chat's `@` — every project's tasks and the projects; no files. */
const brigadirMentions: ChatMentions = {
	tasksOf: null,
	projects: true,
	filesOf: null,
	taskWay: 'Goes to Brigadir as the task: its title, id and project.',
};
/**
 * spec/settings-modules-and-onboarding#brigadir-chat-entry: the Brigadir section's screen — the open chat with its cards, or the example tiles when
 * none is open; the composer under either. The log is the note chat's look (rule 17); the cards are `ui/ChatCard`.
 */
export function BrigadirChat({
	locale,
	chat,
	ask,
	project,
	scope,
	projects,
	onOpenChat,
	onOpenSettings,
	onOpenTask,
}: {
	locale: Locale;
	chat: string | null;
	/** A message to send in a new chat once the screen is up (Search Everywhere's `Ask Brigadir`). */
	ask: string | null;
	/** A project's name for the example tiles. */
	project: string | null;
	/** spec/settings-modules-and-onboarding#project-chat: the project a new chat is about (its id); an open chat's comes from its meta. */
	scope: string | null;
	projects: readonly Project[];
	onOpenChat(id: string | null, ask?: string): void;
	onOpenSettings(target: { tab: SettingsTab; setting?: string }): void;
	onOpenTask(task: { projectId: string; id: string }): void;
}) {
	const { rows, busy, title, project: chatProject } = useBrigadirChat(chat),
		ownId = chat ? chatProject : scope,
		slot = ownId ? projects.findIndex((item) => item.id === ownId) : -1,
		// A removed project's chat goes on as a plain one.
		own = slot >= 0 ? projects[slot]! : null,
		[draft, setDraft] = useState(''),
		log = useRef<HTMLDivElement>(null);
	const all = useMemo(() => turns(rows ?? []), [rows]);
	// spec/settings-modules-and-onboarding#memory-notices: the facts each turn left, from memory itself (not the chat's journal).
	const memory = useBrigadirMemory(),
		notices = useMemo(() => {
			const byTurn = new Map<number, MemoryEntry[]>();
			if (chat && memory)
				for (const entry of memoryNotices(memory.entries, { chat }))
					byTurn.set(entry.source.turn ?? 0, [
						...(byTurn.get(entry.source.turn ?? 0) ?? []),
						entry,
					]);
			return byTurn;
		}, [memory, chat]);
	const noticesOf = (turn: Turn) =>
		(notices.get(turn.prompt?.seq ?? -1) ?? []).map((entry) => (
			<MemoryNotice
				key={`memory-${entry.id}`}
				entry={entry}
				locale={locale}
				onOpen={(id) => useWorkspace.getState().openMemory(id)}
			/>
		));
	/** Brigadir's own tools read as what they did (`Changed a setting`); another tool keeps its title. */
	const toolTitle = (part: Extract<Part, { kind: 'tool' }>) => {
		const call = mcpCall(part.tool);
		return call
			? mcpVerb(
					locale,
					call,
					part.status === 'completed' ? 'done' : part.status === 'failed' ? 'failed' : 'running'
				)
			: part.title;
	};
	const cards = useMemo(
		() => new Map(brigadirCards(rows ?? []).map((card) => [card.id, card])),
		[rows]
	);
	useEffect(() => {
		log.current?.scrollTo({ top: log.current.scrollHeight });
	}, [rows?.length]);
	// spec/composer#chat-composer: `/` lists the agent's commands (from disk until it announces them) and the chat's own tools; `@` every
	// project's tasks and the projects.
	const events = useMemo(
		() => (rows ?? []).flatMap((row) => (row.kind === 'event' ? [row] : [])),
		[rows]
	);
	const slash = useChatSlash(
		'brigadir',
		() => window.brigadir.readBrigadirSlashCatalog(),
		events,
		locale
	);
	// A new chat is made for its first attachment, so the file has a folder to live in.
	const made = useRef<string | null>(null);
	const ensureChat = async () => {
		if (chat) return chat;
		if (made.current) return made.current;
		const id = (await window.brigadir.createBrigadirChat(own?.id ?? null)).id;
		made.current = id;
		onOpenChat(id);
		return id;
	};
	useEffect(() => {
		if (chat !== made.current) made.current = null;
	}, [chat]);
	const start = async (text: string, attachments: string[] = []) => {
		const message = text.trim();
		if (!message) return;
		try {
			const id = await ensureChat();
			await window.brigadir.sendBrigadirChat(id, message, attachments);
		} catch {
			setDraft(message);
			toastError(t(locale, 'Could not send the message.'));
		}
	};
	// `Ask Brigadir: «…»` opens the section with the query: a new chat takes it as its first message.
	const asked = useRef<string | null>(null);
	useEffect(() => {
		if (!ask || asked.current === ask) return;
		asked.current = ask;
		void start(ask);
	}, [ask]);
	const send = (attachments: string[]) => {
		if (busy) return;
		const message = draft;
		setDraft('');
		void start(message, attachments);
	};
	const answer = (
		card: string,
		action: 'apply' | 'cancel' | 'secret' | 'start' | 'decline' | 'close',
		value: string | null = null
	) =>
		chat &&
		void window.brigadir
			.answerBrigadirCard(chat, card, action, value)
			.catch(() => toastError(t(locale, 'Could not change the setting.')));
	const card = (item: BrigadirCard) => (
		<BrigadirCardView
			key={item.id}
			card={item}
			locale={locale}
			onAnswer={answer}
			onUndo={(id) =>
				chat &&
				void window.brigadir
					.undoBrigadirCard(chat, id)
					.catch(() => toastError(t(locale, 'Could not undo the change.')))
			}
			onOpenLink={(id) => chat && void window.brigadir.openBrigadirLink(chat, id)}
			onOpenSettings={(key) => {
				const edit = settingEdit(key),
					place = edit && settingLocation(edit.id, locale);
				onOpenSettings(place && edit ? { tab: place.tab, setting: edit.id } : { tab: 'modules' });
			}}
			onOpenTask={onOpenTask}
		/>
	);
	return (
		<section
			className={s.screen}
			aria-label={t(locale, 'Brigadir (section)')}
			data-brigadir-chat={chat ?? ''}>
			<header className={s.head} data-size="m">
				<Glyph name="helmet" size={16} />
				{chat || own ? (
					<span className={s.titles}>
						<strong>{(chat && title) || t(locale, 'New chat')}</strong>
						{own ? (
							<small className={s.scope} data-brigadir-project={own.id}>
								<ProjectIcon project={own} slot={slot} size={14} />
								{`${own.name} · ${t(locale, 'Brigadir (section)')}`}
							</small>
						) : (
							<small>{t(locale, 'Brigadir (section)')}</small>
						)}
					</span>
				) : (
					<strong>{t(locale, 'Brigadir (section)')}</strong>
				)}
				<span className={n.gap} />
				<Button size="m" variant="ghost" onClick={() => onOpenSettings({ tab: 'appearance' })}>
					<Glyph name="settings" size={13} />
					{t(locale, 'Open Settings')}
				</Button>
				<Button size="m" variant="ghost" onClick={() => onOpenChat(null)}>
					<Glyph name="plus" size={13} />
					{t(locale, 'New chat')}
				</Button>
			</header>
			{!chat ? (
				<div className={s.empty}>
					<span className={s.mark}>
						<Glyph name="helmet-chat" size={26} />
					</span>
					{own ? (
						<h2 className={s.about}>
							{t(locale, 'Ask about')}
							<span>
								<ProjectIcon project={own} slot={slot} size={20} />
								{own.name}
							</span>
						</h2>
					) : (
						<h2>{t(locale, 'Brigadir (section)')}</h2>
					)}
					<div className={s.examples}>
						{(own ? projectChatExamples(own.name) : brigadirExamples(project)).map((item) => {
							const text = t(locale, item.text).replace('{project}', item.project ?? '');
							return (
								<button
									key={item.text}
									type="button"
									className={s.example}
									onClick={() => void start(text)}>
									<Glyph name={item.glyph} size={15} />
									<span>{text}</span>
								</button>
							);
						})}
					</div>
				</div>
			) : (
				<div
					className={`${n.log} ${s.log}`}
					ref={log}
					role="log"
					onClick={chatLogLinkClick}
					onMouseDown={chatMenuMouseDown}
					onContextMenu={(event) =>
						void openChatMenu(
							event,
							null,
							() => null,
							() => toastError(t(locale, 'Could not run the menu action.'))
						)
					}>
					<div className={s.column}>
						{all.map((turn, index) => (
							<div key={turn.prompt?.seq ?? `p${index}`} className={n.turn}>
								{turn.prompt && (
									<div className={n.user}>
										<PromptText
											owner={{ chat: 'brigadir', id: chat }}
											locale={locale}
											text={turn.prompt.text}
											rowId={`brigadir/${chat}/${turn.prompt.seq}`}
											attachments={turn.prompt.attachments ?? []}
											commands={slash.commands}
										/>
									</div>
								)}
								{turn.parts.flatMap((part, index) => [
									// The notices stand after the answer, above its `Done` line.
									...(part.kind === 'row' && part.row.kind === 'done' ? noticesOf(turn) : []),
									part.kind === 'text' ? (
										<div key={part.key} className={n.text}>
											<MarkdownStill html={markdown.render(part.text)} />
										</div>
									) : part.kind === 'tool' && !toolTitle(part) ? null : part.kind === 'tool' ? (
										<div key={part.key} className={n.tool} data-status={part.status}>
											<Glyph
												name={
													part.status === 'completed'
														? 'tick'
														: part.status === 'failed'
															? 'agent-failed'
															: 'agent-run'
												}
												size={12}
											/>
											<span>{toolTitle(part)}</span>
										</div>
									) : part.kind === 'card' ? (
										cards.get(part.id) && card(cards.get(part.id)!)
									) : part.row.kind === 'done' ? (
										<div key={part.key} className={n.foot}>
											{t(locale, part.row.stopped ? 'Stopped' : 'Done')} ·{' '}
											{seconds(part.row.milliseconds)}
										</div>
									) : part.row.kind === 'failed' ? (
										<div key={part.key} className={n.failed} role="alert">
											<Glyph name="agent-failed" size={13} />
											<span>{part.row.message}</span>
										</div>
									) : null,
								])}
								{!turn.parts.some((part) => part.kind === 'row' && part.row.kind === 'done') &&
									noticesOf(turn)}
							</div>
						))}
						{busy && (
							<div className={n.tool} data-status="working">
								<Glyph name="agent-run" size={12} />
								<span>{t(locale, 'Working')}</span>
							</div>
						)}
					</div>
				</div>
			)}
			<div className={`${n.compose} ${s.compose}`}>
				<ChatComposer
					locale={locale}
					value={draft}
					onChange={setDraft}
					placeholder={
						own
							? t(locale, 'Ask about {project}').replace('{project}', own.name)
							: t(locale, 'Ask about tasks, code or settings')
					}
					busy={busy && !!chat}
					onSend={send}
					onStop={() => chat && void window.brigadir.stopBrigadirChat(chat)}
					holder={chat ? { chat: 'brigadir', id: chat } : undefined}
					onNeedHolder={async () => ({ chat: 'brigadir' as const, id: await ensureChat() })}
					mentions={brigadirMentions}
					slash={slash}
				/>
			</div>
		</section>
	);
}

/** spec/settings-modules-and-onboarding#brigadir-chat-cards: one card in its latest state. */
function BrigadirCardView({
	card,
	locale,
	onAnswer,
	onUndo,
	onOpenLink,
	onOpenSettings,
	onOpenTask,
}: {
	card: BrigadirCard;
	locale: Locale;
	onAnswer(
		card: string,
		action: 'apply' | 'cancel' | 'secret' | 'start' | 'decline' | 'close',
		value?: string | null
	): void;
	onUndo(card: string): void;
	onOpenLink(card: string): void;
	onOpenSettings(key: string): void;
	onOpenTask(task: { projectId: string; id: string }): void;
}) {
	if (card.type === 'setting') {
		const values = (
			<span className={s.values}>
				{card.state === 'undone' ? (
					<b>{valueText(locale, card.before)}</b>
				) : (
					<>
						<s>{valueText(locale, card.before)}</s> → <b>{valueText(locale, card.after)}</b>
					</>
				)}
			</span>
		);
		if (card.state === 'pending' || card.state === 'cancelled')
			return (
				<ChatCard
					className={s.card}
					glyph="settings"
					title={placeLabel(card.place)}
					hint={card.place.split(' ▸ ')[1]}
					waiting={card.state === 'pending'}
					noteWraps
					data-brigadir-card="setting"
					note={card.state === 'cancelled' ? t(locale, 'Cancelled') : card.fact}
					actions={
						card.state === 'pending' && (
							<>
								<Button size="s" onClick={() => onAnswer(card.id, 'cancel')}>
									{t(locale, 'Cancel')}
								</Button>
								<Button size="s" appearance="primary" onClick={() => onAnswer(card.id, 'apply')}>
									{t(locale, 'Apply')}
								</Button>
							</>
						)
					}>
					{values}
				</ChatCard>
			);
		return (
			<div className={s.setting} data-brigadir-card="setting" data-state={card.state} data-size="m">
				<Glyph name={card.state === 'undone' ? 'undo' : 'check-pass'} size={14} />
				<span className={s.settingName}>{placeLabel(card.place)}</span>
				{values}
				{card.state === 'undone' && <small>{t(locale, 'Undone')}</small>}
				<span className={n.gap} />
				{card.state === 'done' && (
					<Button onClick={() => onUndo(card.id)}>{t(locale, 'Undo')}</Button>
				)}
				<Button appearance="primary" variant="ghost" onClick={() => onOpenSettings(card.key)}>
					{t(locale, 'Open in Settings')}
				</Button>
			</div>
		);
	}
	if (card.type === 'steps') {
		const done = card.steps.filter((step) => step.done).length,
			current = card.steps.findIndex((step) => !step.done);
		return (
			<ChatCard
				className={s.card}
				plainGlyph
				glyph={card.setup === 'slack' ? 'slack' : 'remote'}
				title={t(locale, 'Slack setup')}
				aside={
					current < 0
						? t(locale, 'Done')
						: t(locale, '{n} of {total}')
								.replace('{n}', String(done))
								.replace('{total}', String(card.steps.length))
				}
				data-brigadir-card="steps">
				<ol className={s.steps}>
					{card.steps.map((step, index) => (
						<li
							key={step.name}
							data-state={step.done ? 'done' : index === current ? 'current' : 'waiting'}>
							<span className={s.dot}>
								{step.done ? <Glyph name="tick" size={11} /> : index + 1}
							</span>
							<span>
								<b>{step.name}</b>
								<small>{step.detail}</small>
							</span>
						</li>
					))}
				</ol>
			</ChatCard>
		);
	}
	if (card.type === 'secret') return <SecretCard card={card} locale={locale} onAnswer={onAnswer} />;
	if (card.type === 'note')
		return (
			<div className={s.link} data-brigadir-card="note" data-size="m">
				<Glyph name="note" size={14} />
				<span>
					<b>{t(locale, 'Note saved')}</b>
					<small>{card.title}</small>
				</span>
				<Button onClick={() => useWorkspace.getState().openNotes(card.note)}>
					{t(locale, 'Open note')}
				</Button>
			</div>
		);
	// spec/todo-and-slack-inbox#todo-chat-tools: a to-do the agent added — its title, where it went, `Open list`.
	if (card.type === 'todo')
		return (
			<div className={s.link} data-brigadir-card="todo" data-size="m">
				<Glyph name="todo" size={14} />
				<span>
					<b>{card.title}</b>
					<small>
						{card.project ? `${card.project} › ` : ''}
						{card.listName || t(locale, 'Untitled list')}
					</small>
					{card.remind && (
						<span className={s.todoReminder}>
							<ReminderChip
								locale={locale}
								item={{ done: false, remind: card.remind }}
								hint="Open list"
								onOpen={() => useWorkspace.getState().openTodo(card.list, card.item)}
							/>
						</span>
					)}
				</span>
				<Button onClick={() => useWorkspace.getState().openTodo(card.list)}>
					{t(locale, 'Open list')}
				</Button>
			</div>
		);
	if (card.type === 'event')
		return (
			<div className={s.setting} data-brigadir-card="event" data-tone={card.tone} data-size="m">
				<span className={s.eventDot} data-tone={card.tone} aria-hidden="true" />
				<span className={s.settingName}>{card.text}</span>
				<span className={n.gap} />
				{card.link && (
					<a className={s.fix} href={card.link} target="_blank" rel="noreferrer">
						GitHub
					</a>
				)}
				{card.task && (
					<Button onClick={() => onOpenTask(card.task!)}>{t(locale, 'Open task')}</Button>
				)}
			</div>
		);
	if (card.type === 'link')
		return (
			<div className={s.link} data-brigadir-card="link" data-size="m">
				<span>
					<b>{card.title}</b>
					<small>{card.detail}</small>
				</span>
				<Button
					appearance={card.opened ? 'neutral' : 'primary'}
					onClick={() => onOpenLink(card.id)}>
					<Glyph name="external" size={12} />
					{card.opened ? t(locale, 'Open again') : card.label}
				</Button>
			</div>
		);
	return (
		<ChatCard
			className={s.card}
			glyph="task-new"
			title={t(locale, 'New task')}
			hint={`${card.project}${card.base ? ` · ${card.base}` : ''}`}
			waiting={card.state === 'proposed'}
			data-brigadir-card="task"
			note={
				card.state === 'declined'
					? t(locale, 'Declined')
					: card.state === 'started'
						? t(locale, 'Started')
						: null
			}
			actions={
				card.state === 'proposed' ? (
					<>
						<Button size="s" onClick={() => onAnswer(card.id, 'decline')}>
							{t(locale, 'Decline')}
						</Button>
						<Button size="s" appearance="primary" onClick={() => onAnswer(card.id, 'start')}>
							{t(locale, 'Start')}
						</Button>
					</>
				) : card.state === 'started' && card.task ? (
					<Button size="s" onClick={() => onOpenTask(card.task!)}>
						{t(locale, 'Open task')}
					</Button>
				) : null
			}>
			<b className={s.taskTitle}>{card.title}</b>
			<p className={s.taskPrompt}>{card.prompt}</p>
		</ChatCard>
	);
}

/**
 * spec/settings-modules-and-onboarding#secret-guide: what the token is and how to get it, so the card explains itself whatever the agent
 * wrote. The first step links the app's page (or the list of the person's apps while the app's id is unknown).
 */
function SecretGuide({
	kind,
	page,
	locale,
}: {
	kind: BrigadirSecretKind;
	page: string | undefined;
	locale: Locale;
}) {
	const guide = brigadirSecretGuides[kind];
	const href = page ?? brigadirSecretPage(kind, null);
	const known = href !== brigadirSecretPage(kind, null);
	const [before, after = ''] = t(
		locale,
		known ? 'Open {page} in your Slack app.' : 'Open {page} in your Slack app: pick the app first.'
	).split('{page}');
	return (
		<div className={s.guide} data-secret-guide>
			<p>{t(locale, guide.what)}</p>
			<ol>
				<li>
					{before}
					<WebLink href={href} data-secret-page>
						{guide.pageName}
					</WebLink>
					{after}
				</li>
				{guide.steps.map((step) => (
					<li key={step}>{t(locale, step).replace('{scopes}', brigadirSecretScopes(kind))}</li>
				))}
			</ol>
		</div>
	);
}

/** The secret field: the value goes from here to main and the key store; the log keeps only the check's result. */
function SecretCard({
	card,
	locale,
	onAnswer,
}: {
	card: Extract<BrigadirCard, { type: 'secret' }>;
	locale: Locale;
	onAnswer(card: string, action: 'secret' | 'close', value?: string | null): void;
}) {
	const [value, setValue] = useState('');
	const label = t(
		locale,
		card.kind === 'slackBotToken'
			? 'Bot token (field)'
			: card.kind === 'slackUserToken'
				? 'User token (field)'
				: 'App-level token (field)'
	);
	const open = card.state === 'waiting' || card.state === 'error' || card.state === 'scopes';
	const result =
		card.state === 'checking' ? (
			<span className={s.result}>{t(locale, 'Checking with Slack…')}</span>
		) : card.state === 'connected' ? (
			<span className={s.result} data-tone="green">
				{t(locale, 'Connected as {who}').replace('{who}', card.result ?? '')}
			</span>
		) : card.state === 'scopes' ? (
			<span className={s.result} data-tone="amber">
				{card.result} · {t(locale, 'Add them in OAuth & Permissions, then Reinstall to Workspace.')}
			</span>
		) : card.state === 'error' ? (
			<span className={s.result} data-tone="red">
				{card.result}
			</span>
		) : card.state === 'closed' ? (
			<span className={s.result}>{t(locale, 'Cancelled')}</span>
		) : (
			<span className={s.result}>{t(locale, 'Goes to the Keychain, not to the agent.')}</span>
		);
	return (
		<ChatCard
			className={s.card}
			plainGlyph
			glyph="agent-key"
			title={label}
			aside={t(locale, 'Secret')}
			waiting={card.state === 'waiting'}
			data-brigadir-card="secret">
			{(card.state === 'waiting' || card.state === 'error') && (
				<SecretGuide kind={card.kind} page={card.page} locale={locale} />
			)}
			{open ? (
				<form
					className={s.secret}
					data-size="m"
					onSubmit={(event) => {
						event.preventDefault();
						if (!value.trim()) return;
						onAnswer(card.id, 'secret', value.trim());
						setValue('');
					}}>
					<TextInput
						size="m"
						type="password"
						autoComplete="off"
						spellCheck={false}
						placeholder={
							card.kind === 'slackBotToken'
								? 'xoxb-…'
								: card.kind === 'slackUserToken'
									? 'xoxp-…'
									: 'xapp-…'
						}
						value={value}
						aria-label={label}
						onChange={(event) => setValue(event.currentTarget.value)}
					/>
					<Button size="m" appearance="primary" type="submit" disabled={!value.trim()}>
						{t(locale, 'Connect')}
					</Button>
					<Button size="m" onClick={() => onAnswer(card.id, 'close')}>
						{t(locale, 'Cancel')}
					</Button>
				</form>
			) : card.state === 'connected' ? (
				<div className={s.sealed}>
					<Glyph name="agent-key" size={13} />
					{t(locale, 'Token in Keychain')}
				</div>
			) : null}
			{result}
			{card.state === 'scopes' && card.link && (
				<a className={s.fix} href={card.link} target="_blank" rel="noreferrer">
					OAuth & Permissions
				</a>
			)}
		</ChatCard>
	);
}
