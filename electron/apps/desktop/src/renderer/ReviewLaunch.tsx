import { reviewerCrews } from './review-crews';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import {
	providerName,
	actionChoice,
	agentProviders,
	crewLabel,
	modelDisplayName,
	noteLineCount,
	selectOption,
	t,
	type CrewLibrary,
	type HelperRun,
	type Locale,
	type ProjectReviewNotes,
	type TaskReviewChoice,
	fileCount,
} from '@brigadir/core';
import { ChangeCounts } from './ui/ChangeCounts';
import {
	saveActionAgent,
	saveActionCrew,
	useHelperSettings,
	useProviderCatalogs,
} from './HelperAgent';
import { PromptEditor, type PromptEditorHandle } from './PromptEditor';
import { useWorkspace } from './store';
import { Button, Popup, Segments } from './ui/Controls';
import { Glyph } from './ui/Glyph';
import { TextArea } from './ui/Input';
import { Spinner } from './ui/Loading';
import { ModalDialog } from './ui/ModalDialog';
import { RememberCheck } from './ui/RememberCheck';
import styles from './ReviewLaunch.module.css';

/** spec/pull-requests-and-ci#review-launch: what the person chose for one review. */
export type ReviewChoice = {
	where: 'quick' | 'worktree';
	/** The agent of this review; null — the action's own agent, else the Default agent. */
	agent: HelperRun | null;
	/** A library crew instead of one agent; excludes `agent`. */
	crew: string | null;
	/** The person's instructions as typed; empty — none. */
	notes: string;
};
/** spec/pull-requests-and-ci#review-launch: who opens the dialog and what starts the review; `start` answers whether the task started. */
export type ReviewLaunchRequest = PullRequestReviewRequest | TaskReviewRequest;
export type PullRequestReviewRequest = {
	kind?: 'pr';
	projectId: string;
	scopeId: string;
	number: number;
	title: string;
	/** spec/appearance#evolution-redesign: from the review modal it is «agent suggestions in review», its own row of Customize per action. */
	action: 'review' | 'reviewSuggestions';
	start(choice: ReviewChoice): Promise<boolean>;
};
/**
 * spec/reviews#start: `Review before PR` of a task — no `Where` (reviewers work in their own worktree), `What` instead;
 * `start` resolves the reason it did not start, else null.
 */
export type TaskReviewRequest = {
	kind: 'task';
	projectId: string;
	taskId: string;
	title: string;
	changes: { files: number; additions: number; deletions: number };
	/** Files changed since the last finished review and its last round; null — none to start from. */
	last: { files: number; round: number } | null;
	/** The task's agent by name, for the caption of `Who`. */
	agent: string;
	start(choice: TaskReviewChoice): Promise<string | null>;
};

/** spec/reviews#start: the reviewer `Auto` resolves to, or why none is available. */
type AutoReviewer = { text: string; failure: boolean };
/** spec/reviews#start: the closed `Who` popup on `Auto` names the resolved reviewer as its detail: `Auto · Codex · gpt-5.5`. */
export function autoEntryText(locale: Locale, auto: AutoReviewer | null): string {
	return auto && !auto.failure ? `${t(locale, 'Auto')} · ${auto.text}` : t(locale, 'Auto');
}

type LaunchStore = {
	launch: ReviewLaunchRequest | null;
	/** spec/pull-requests-and-ci#review-notes: the project whose notes are edited; `over` — opened from the launch dialog, which stays under it. */
	notes: { projectId: string } | null;
	openLaunch(request: ReviewLaunchRequest): void;
	closeLaunch(): void;
	openNotes(projectId: string): void;
	closeNotes(): void;
};
export const useReviewLaunch = create<LaunchStore>((set) => ({
	launch: null,
	notes: null,
	openLaunch: (launch) => set({ launch }),
	closeLaunch: () => set({ launch: null }),
	openNotes: (projectId) => set({ notes: { projectId } }),
	closeNotes: () => set({ notes: null }),
}));
/**
 * spec/task-window#detached-panel «Where things open»: a panel tab's own window has no dialogs; its PR's launch dialog opens in
 * the main window, whose own `start` runs the review.
 */
let launchElsewhere: ((request: PullRequestReviewRequest) => void) | null = null;
export function setReviewLaunchElsewhere(open: (request: PullRequestReviewRequest) => void) {
	launchElsewhere = open;
	return () => {
		if (launchElsewhere === open) launchElsewhere = null;
	};
}
export const openReviewLaunch = (request: ReviewLaunchRequest) =>
	launchElsewhere && request.kind !== 'task'
		? launchElsewhere(request)
		: useReviewLaunch.getState().openLaunch(request);
export const openReviewNotes = (projectId: string) =>
	useReviewLaunch.getState().openNotes(projectId);

/** spec/pull-requests-and-ci#review-launch: the instructions of a PR wait here until its review starts or the window reloads. */
const drafts = new Map<string, string>();
const draftKey = (request: ReviewLaunchRequest) =>
	request.kind === 'task'
		? `task·${request.projectId}·${request.taskId}`
		: `${request.projectId}·${request.scopeId}·${request.number}`;

/** The dialogs of the window: the review launch and the project's review notes, one of each at a time. */
export function ReviewLaunchHost({ locale }: { locale: Locale }) {
	const launch = useReviewLaunch((state) => state.launch),
		notes = useReviewLaunch((state) => state.notes);
	return (
		<>
			{launch && (
				<ReviewLaunchDialog
					key={draftKey(launch)}
					request={launch}
					locale={locale}
					close={() => useReviewLaunch.getState().closeLaunch()}
				/>
			)}
			{notes && (
				<ReviewNotesDialog
					key={notes.projectId}
					projectId={notes.projectId}
					locale={locale}
					close={() => useReviewLaunch.getState().closeNotes()}
				/>
			)}
		</>
	);
}

function ReviewLaunchDialog({
	request,
	locale,
	close,
}: {
	request: ReviewLaunchRequest;
	locale: Locale;
	close(): void;
}) {
	const key = draftKey(request),
		task = request.kind === 'task' ? request : null,
		pr = request.kind === 'task' ? null : request,
		action = pr ? pr.action : ('taskReview' as const);
	const [since, setSince] = useState<'start' | 'last'>('start'),
		[error, setError] = useState<string | null>(null);
	const [text, setText] = useState(() => drafts.get(key) ?? ''),
		[where, setWhere] = useState<'quick' | 'worktree'>(
			() => useWorkspace.getState().appearance.reviewWhere ?? 'quick'
		),
		[busy, setBusy] = useState(false),
		[failed, setFailed] = useState(false);
	const editor = useRef<PromptEditorHandle>(null),
		form = useRef<HTMLFormElement>(null);
	const project = useWorkspace((state) =>
		state.workspace?.projects.find((item) => item.id === request.projectId)
	);
	const settings = useHelperSettings(),
		catalogs = useProviderCatalogs(settings?.enabled ?? null),
		[library, setLibrary] = useState<CrewLibrary | null>(null),
		[agent, setAgent] = useState<HelperRun | null>(null),
		[crew, setCrew] = useState<string | null>(null),
		[segment, setSegment] = useState<'agent' | 'crew' | null>(null),
		[remember, setRemember] = useState(false),
		// spec/reviews#start: a task's review offers `Auto` — the reviewer the app resolves (spec/reviews#who) — as its inherited entry.
		[auto, setAuto] = useState<AutoReviewer | null>(null);
	useEffect(() => {
		if (!task) return;
		let live = true;
		void window.brigadir
			.readTaskReviewer({ projectId: task.projectId, id: task.taskId }, 'pre-pr')
			.then(
				(value) =>
					live &&
					setAuto(
						'failure' in value
							? { text: value.failure, failure: true }
							: {
									text: [providerName(value.provider), value.model].filter(Boolean).join(' · '),
									failure: false,
								}
					),
				() => {}
			);
		return () => {
			live = false;
		};
	}, [task?.taskId]);
	useEffect(() => {
		let live = true;
		void window.brigadir.readTemplates().then(
			(value) => live && setLibrary(value),
			() => live && setLibrary({ agents: [], crews: [], issues: [], hiddenCrews: [] })
		);
		return () => {
			live = false;
		};
	}, []);
	useEffect(() => {
		// The focus lands in the field once its editor exists (ModalDialog focuses itself first).
		const frame = requestAnimationFrame(() => editor.current?.focus());
		return () => cancelAnimationFrame(frame);
	}, []);
	const write = (value: string) => {
		setText(value);
		if (value) drafts.set(key, value);
		else drafts.delete(key);
	};
	const agents = settings
		? agentProviders
				.filter((provider) => settings.enabled[provider])
				.flatMap((provider) => {
					const catalog = catalogs[provider],
						model = catalog ? selectOption(catalog.options, 'model') : undefined;
					return (model?.choices ?? [])
						.filter((choice) => choice.value !== 'default')
						.map((choice) => ({
							provider,
							model: choice.value,
							name: modelDisplayName(choice.name, provider),
							default: provider === settings.defaultProvider && choice.value === model!.value,
						}));
				})
		: [];
	// The one-time choice, else the action's own agent or crew of Settings; none — the Default agent (spec/pull-requests-and-ci#review-crew).
	const own = settings
			? actionChoice(action, null, settings.actionAgents, settings.enabled, catalogs).run
			: null,
		ownCrew = settings?.actionCrews[action] ?? null,
		chosenCrew = crew ?? (agent ? null : (ownCrew?.templateId ?? null)),
		chosen = chosenCrew ? null : (agent ?? own),
		shown = segment ?? (chosenCrew ? 'crew' : 'agent'),
		fallback = agents.find((item) => item.default),
		isDefault = (pick: HelperRun | null) =>
			!pick || (!task && pick.provider === fallback?.provider && pick.model === fallback.model);
	// spec/pull-requests-and-ci#review-crew: only crews of reviewers.
	const crews = library ? reviewerCrews(library) : [];
	const rememberPick = (pick: HelperRun | null) => {
		if (isDefault(pick) && ownCrew) void saveActionCrew(action, null).catch(() => {});
		void saveActionAgent(
			action,
			isDefault(pick)
				? null
				: {
						provider: pick!.provider,
						model: pick!.model,
						name:
							agents.find((item) => item.provider === pick!.provider && item.model === pick!.model)
								?.name ?? null,
						effort: pick!.effort,
					}
		).catch(() => {});
	};
	const rememberCrew = (id: string) => {
		const template = crews.find((item) => item.id === id);
		if (template)
			void saveActionCrew(action, { templateId: template.id, name: template.name }).catch(() => {});
	};
	const chooseAgent = (value: string) => {
		const item =
				value === 'auto'
					? null
					: (agents.find((entry) => `${entry.provider}:${entry.model}` === value) ?? null),
			pick = item ? { provider: item.provider, model: item.model, effort: null } : null;
		setCrew(null);
		// Over a remembered agent or crew the Default agent for one review is named explicitly, else the setting would win.
		setAgent(pick && isDefault(pick) && !(own || ownCrew) ? null : (pick ?? null));
		if (remember) rememberPick(pick);
	};
	const chooseCrew = (id: string) => {
		setAgent(null);
		setCrew(id);
		if (remember) rememberCrew(id);
	};
	const agentValue = chosen
		? `${chosen.provider}:${chosen.model}`
		: task
			? 'auto'
			: fallback
				? `${fallback.provider}:${fallback.model}`
				: '';
	const crewValue =
		(chosenCrew && crews.some((item) => item.id === chosenCrew) ? chosenCrew : crews[0]?.id) ?? '';
	async function start() {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		// A crew picked by switching the segment without opening the list is the first one.
		const pickedCrew = shown === 'crew' ? (crew ?? (chosenCrew ? null : crewValue || null)) : null;
		const reason = task
			? await task
					.start({ agent: shown === 'crew' ? null : agent, crew: pickedCrew, notes: text, since })
					.catch((cause: unknown) => (cause instanceof Error ? cause.message : String(cause)))
			: (await pr!
						.start({ where, agent: shown === 'crew' ? null : agent, crew: pickedCrew, notes: text })
						.catch(() => false))
				? null
				: '';
		setBusy(false);
		if (reason !== null) {
			setFailed(true);
			setError(reason || null);
			return;
		}
		drafts.delete(key);
		close();
	}
	const notes = project?.reviewNotes;
	const caption =
		where === 'quick'
			? t(locale, 'In the main tree, the branch stays')
			: t(locale, 'Branch {branch}, dependencies can be installed and run').replace(
					'{branch}',
					`pr-${pr?.number ?? 0}-review`
				);
	return (
		<ModalDialog
			title={t(locale, task ? 'Review before PR' : 'Review with an agent')}
			note={
				task ? (
					// spec/reviews#start: the note is the task and its changes, `<task title> · +N −M`.
					<>
						{task.title} ·{' '}
						<ChangeCounts
							additions={task.changes.additions}
							deletions={task.changes.deletions}
							locale={locale}
						/>
					</>
				) : (
					`#${pr!.number} · ${request.title}`
				)
			}
			locale={locale}
			width={560}
			close={close}
			data-review-launch
			onKeyDown={(event) => {
				if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
					event.preventDefault();
					void start();
				}
			}}
			footer={
				<>
					<Button onClick={close}>{t(locale, 'Cancel')}</Button>
					<Button
						appearance="primary"
						disabled={busy}
						aria-busy={busy}
						title="⌘↩"
						onClick={() => void start()}>
						{busy && <Spinner />}
						{t(locale, busy ? 'Starting…' : failed ? 'Retry' : 'Start review')}
					</Button>
				</>
			}>
			<form
				ref={form}
				className={styles.form}
				onSubmit={(event) => {
					event.preventDefault();
					void start();
				}}>
				<div className={styles.field}>
					<PromptEditor
						ref={editor}
						value={text}
						onChange={write}
						locale={locale}
						ariaLabel={t(locale, 'Notes for the reviewer')}
						placeholder={t(
							locale,
							shown === 'crew'
								? 'What should the reviewers look at? (optional)'
								: 'What should the reviewer look at? (optional)'
						)}
						crew={[]}
						searchFiles={(query) => window.brigadir.searchProjectFiles(request.projectId, query)}
						onSubmit={() => void start()}
						disabled={busy}
					/>
				</div>
				<p className={styles.hint}>
					<span aria-hidden="true">@</span>
					{t(locale, 'file or folder')}
				</p>
				{notes && (
					<div className={styles.project} data-size="s" data-review-notes-row>
						<Glyph name={notes.source === 'file' ? 'file' : 'list-bullets'} size={12} />
						<span>
							<b>{t(locale, 'Project review notes')}</b> ·{' '}
							{notes.source === 'file'
								? 'REVIEW.md'
								: noteLineCount(
										locale,
										notes.text.split('\n').filter((line) => line.trim()).length
									)}
						</span>
						<Button
							variant="ghost"
							onClick={() => useReviewLaunch.getState().openNotes(request.projectId)}>
							{t(locale, 'Edit…')}
						</Button>
					</div>
				)}
				<div className={styles.grid} data-size="m">
					{task ? (
						<>
							<span className={styles.label}>{t(locale, 'What')}</span>
							<Segments
								label={t(locale, 'What the reviewers read')}
								value={since}
								disabled={busy}
								onChange={(value) => setSince(value as 'start' | 'last')}
								options={[
									{ value: 'start', label: t(locale, 'All changes') },
									...(task.last
										? [{ value: 'last', label: t(locale, 'Since the last review') }]
										: []),
								]}
							/>
							<span className={styles.caption}>
								{since === 'last' && task.last
									? `${t(locale, 'Changed since the review')} · ${fileCount(locale, task.last.files)}`
									: `${t(locale, 'From the task start')} · ${fileCount(locale, task.changes.files)}`}
							</span>
						</>
					) : (
						<>
							<span className={styles.label}>{t(locale, 'Where the agent works')}</span>
							<Segments
								label={t(locale, 'Where the agent reviews')}
								value={where}
								disabled={busy}
								onChange={(value) => setWhere(value as 'quick' | 'worktree')}
								options={[
									{ value: 'quick', label: t(locale, 'Quickly') },
									{ value: 'worktree', label: t(locale, 'In a worktree') },
								]}
							/>
							<span className={styles.caption}>{caption}</span>
						</>
					)}
					<span className={styles.label}>{t(locale, 'Who reviews')}</span>
					<div className={styles.who}>
						<Segments
							label={t(locale, 'Agent · Crew')}
							value={shown}
							disabled={busy}
							onChange={(value) => setSegment(value as 'agent' | 'crew')}
							options={[
								{ value: 'agent', label: t(locale, 'Agent') },
								{ value: 'crew', label: t(locale, 'Crew') },
							]}
						/>
						{shown === 'agent' ? (
							<Popup
								label={t(locale, 'Agent')}
								value={agentValue}
								{...(agentValue === 'auto' ? { displayValue: autoEntryText(locale, auto) } : {})}
								disabled={busy || !agents.length}
								icon={
									<Glyph
										name={
											(chosen?.provider ?? fallback?.provider) === 'codex' ? 'openai' : 'claude'
										}
										size={12}
									/>
								}
								onChange={chooseAgent}
								options={[
									...(task
										? [
												{
													value: 'auto',
													label: t(locale, 'Auto'),
													icon: <Glyph name="review" size={12} />,
													...(auto ? { tail: auto.text } : {}),
												},
											]
										: []),
									...agents.map((item) => ({
										value: `${item.provider}:${item.model}`,
										label: item.name,
										icon: (
											<Glyph name={item.provider === 'codex' ? 'openai' : 'claude'} size={12} />
										),
										...(item.default && !task ? { tail: t(locale, 'Default agent') } : {}),
									})),
								]}
							/>
						) : (
							<Popup
								label={t(locale, 'Crew')}
								value={crewValue}
								disabled={busy || !crews.length}
								displayValue={crews.length ? undefined : t(locale, 'No crews')}
								icon={<Glyph name="helmet" size={12} />}
								onChange={chooseCrew}
								options={crews.map((item) => ({
									value: item.id,
									label: `${crewLabel(locale, item.name)} · ${(item.root.agents ?? [])
										.map((member) => crewLabel(locale, member.name))
										.join(' · ')}`,
									icon: <Glyph name="helmet" size={12} />,
								}))}
							/>
						)}
					</div>
					{task ? (
						<span className={styles.caption}>
							{t(
								locale,
								'One read: findings go to {agent}, the reviewer checks only that they are closed'
							).replace('{agent}', task.agent)}
						</span>
					) : (
						shown === 'crew' && (
							<span className={styles.caption}>
								{t(locale, 'The foreman passes your notes to each reviewer')}
							</span>
						)
					)}
				</div>
				<div className={styles.remember}>
					<RememberCheck
						label={t(
							locale,
							action === 'taskReview'
								? 'Remember for code reviews'
								: action === 'review'
									? 'Remember for reviews with an agent'
									: 'Remember for agent suggestions in review'
						)}
						checked={remember}
						onChange={(checked) => {
							setRemember(checked);
							if (!checked) return;
							if (shown === 'crew' && (crew ?? crewValue)) rememberCrew(crew ?? crewValue);
							else if (agent) rememberPick(agent);
						}}
					/>
				</div>
				{failed && (
					<p className={styles.error} role="alert">
						{task
							? `${t(locale, 'Could not start the review')}${error ? `: ${error}` : '.'}`
							: t(locale, 'Could not start the review task.')}
					</p>
				)}
			</form>
		</ModalDialog>
	);
}

/** spec/pull-requests-and-ci#review-notes: the project's review notes — its own text, or REVIEW.md in the repo. */
function ReviewNotesDialog({
	projectId,
	locale,
	close,
}: {
	projectId: string;
	locale: Locale;
	close(): void;
}) {
	const project = useWorkspace((state) =>
		state.workspace?.projects.find((item) => item.id === projectId)
	);
	const saved = project?.reviewNotes;
	const [source, setSource] = useState<'text' | 'file'>(saved?.source ?? 'text'),
		[text, setText] = useState(saved?.source === 'text' ? saved.text : ''),
		[busy, setBusy] = useState(false),
		[failed, setFailed] = useState(false);
	const field = useRef<HTMLTextAreaElement>(null);
	async function save() {
		setBusy(true);
		setFailed(false);
		const notes: ProjectReviewNotes | null =
			source === 'file' ? { source: 'file' } : text.trim() ? { source: 'text', text } : null;
		try {
			await window.brigadir.setProjectReviewNotes(projectId, notes);
			await useWorkspace.getState().load();
			close();
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}
	return (
		<ModalDialog
			title={t(locale, 'Review notes')}
			note={project?.name}
			locale={locale}
			width={520}
			close={close}
			initialFocus={field}
			data-review-notes
			onKeyDown={(event) => {
				if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
					event.preventDefault();
					void save();
				}
			}}
			footer={
				<>
					<Button onClick={close}>{t(locale, 'Cancel')}</Button>
					<Button appearance="primary" disabled={busy} onClick={() => void save()}>
						{t(locale, 'Save')}
					</Button>
				</>
			}>
			<p className={styles.note}>
				{t(locale, 'Every review with an agent in this project gets these notes.')}
			</p>
			<div data-size="s" className={styles.source}>
				<Segments
					label={t(locale, 'Review notes')}
					value={source}
					onChange={(value) => setSource(value as 'text' | 'file')}
					options={[
						{ value: 'text', label: t(locale, 'In the project') },
						{ value: 'file', label: t(locale, 'REVIEW.md in the repo') },
					]}
				/>
			</div>
			{source === 'text' ? (
				<TextArea
					ref={field}
					className={styles.notes}
					aria-label={t(locale, 'Review notes text')}
					value={text}
					maxLength={16000}
					onChange={(event) => setText(event.currentTarget.value)}
				/>
			) : (
				<>
					<div className={styles.file}>
						<Glyph name="file" size={12} />
						<span>REVIEW.md</span>
					</div>
					<p className={styles.note}>{t(locale, 'The agent reads it at the PR base.')}</p>
				</>
			)}
			{failed && (
				<p className={styles.error} role="alert">
					{t(locale, 'Could not save the review notes.')}
				</p>
			)}
		</ModalDialog>
	);
}
