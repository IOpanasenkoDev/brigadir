import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
	fileCount,
	t,
	type AgentTask,
	type ChangedFile,
	type ChangesSnapshot,
	type DiffBase,
	type EventRecord,
	type Locale,
	type MessageKey,
	type PanelTab,
	type Scope,
	type ScopeLockView,
	type TimelineEntry,
} from '@brigadir/core';
import { rowPosition, useTaskState } from './task-state';
import { ScopeForgeActions, useForge } from './Forge';
import { CommitStrip } from './CommitStrip';
import { ConflictsBanner } from './ConflictsBanner';
import { ContentionChip } from './ContentionChip';
import { UnavailableChip } from './TaskNotices';
import { AddFolderRow, PanelRepoRoot, RepoLock, useRepos, type RepoScope } from './Repos';
import { DiffOptions } from './ui/DiffOptions';
import { useTabStrip } from './ui/use-tab-strip';
import { TurnsPanel } from './TurnsPanel';
import { PullRequestPanel } from './PullRequestPanel';
import { PanelSearch, SearchToggle } from './ui/PanelSearch';
import { FileTree } from './FileTree';
import { GitHistory, ChangesViewSwitch } from './GitHistory';
import { DiffBaseChip } from './ui/DiffBaseChip';
import { Rows } from './ui/Rows';
import { Glyph } from './ui/Glyph';
import { IconButton } from './ui/Controls';
import { notify } from './ui/Toast';
import { ChangeCounts } from './ui/ChangeCounts';
import { StatusLetter, gitFileStatus } from './ui/StatusLetter';
import { PanelEmpty } from './ui/PanelEmpty';
import type { PanelHost } from './panel-actions';
import styles from './TaskView.module.css';

type Owner = ScopeLockView['owners'][number];
/** spec/notifications-slack-notes-and-schedules#notice-chips: the repos this task fights over, and the other tasks holding each repo. */
export function lockViews(locks: ScopeLockView[], task: AgentTask) {
	const own = (owner: Owner) => owner.key.projectId === task.projectId && owner.key.id === task.id;
	return {
		contended: locks.filter((scope) => scope.contended && scope.owners.some(own)),
		heldByOthers: new Map(
			locks.map((scope) => [scope.path, scope.owners.filter((owner) => !own(owner))])
		),
	};
}

/** What the task window knows and the panel shows; in a tab's own window it comes from the main window (spec/task-window#detached-panel). */
export type TaskPanelData = {
	changes: ChangesSnapshot | null;
	timeline: TimelineEntry[];
	records: EventRecord[];
	agentBusy: boolean;
	connected: boolean;
	needsPreparation: boolean;
	diffBase: DiffBase;
	/** The changed file whose diff the work area shows, for the pressed row. */
	activeChange: string | null;
	prActive: { scopeId: string; number: number; path: string } | null;
	prOpening: { scopeId: string; number: number; path: string } | null;
	contended: ScopeLockView[];
	heldByOthers: Map<string, Owner[]>;
};

/** A git change of the task (a checkpoint, the changed files): History, the conflicts banner and dialog read again. */
export const changesKeyOf = (changes: ChangesSnapshot | null) =>
	`${changes?.checkpoint ?? ''}:${changes?.files.map((file) => file.id).join(',') ?? ''}`;

/**
 * spec/task-window#panel: the body of one panel tab — Files, Changes (with History and Turns) or PR. The task window and a tab's own
 * window (spec/task-window#detached-panel) draw the same body; `host` is where its clicks go.
 */
export function TaskPanelBody({
	tab,
	task,
	locale,
	projectName,
	data,
	host,
	headerEnd,
	onChangesHeader,
}: {
	tab: PanelTab;
	task: AgentTask;
	locale: Locale;
	projectName: string;
	data: TaskPanelData;
	host: PanelHost;
	headerEnd?: ReactNode;
	/** The Changes header row, for the panel's minimum width (spec/diff-and-review#changes-header). */
	onChangesHeader?: (node: HTMLElement | null) => void;
}) {
	const {
		changes,
		timeline,
		records,
		agentBusy,
		connected,
		needsPreparation,
		diffBase,
		activeChange,
		prActive,
		prOpening,
		contended,
		heldByOthers,
	} = data;
	const [
		{ changesView, changesSearch, changesFolded, filter, positions, scopeTarget, changeRange },
		setTask,
	] = useTaskState(task);
	const repos = useRepos(),
		forge = useForge();
	const fileName = (path: string) => path.split('/').at(-1) || path;
	const fail = (key: MessageKey, file?: string) => {
		const text = file ? t(locale, key).replace('{file}', file) : t(locale, key);
		notify('error', text, { bold: file });
	};
	/** Search in the History and Turns modes; in Changes the field filters the files. */
	const [changesQuery, setChangesQuery] = useState('');
	/** spec/git#merge: History mounts its Merge button into the shared header of the changes panel. */
	const [historyActions, setHistoryActions] = useState<HTMLSpanElement | null>(null);
	/** spec/diff-and-review#changes-header: past its minimum the header scrolls sideways, by wheel too, like a tab strip. */
	const changesStrip = useTabStrip(null);
	const headerRef = useCallback(
		(node: HTMLElement | null) => {
			onChangesHeader?.(node);
			changesStrip(node);
		},
		[changesStrip, onChangesHeader]
	);
	const changesKey = changesKeyOf(changes);
	const refreshControl = (
		<IconButton
			label={t(locale, 'Create snapshot and refresh changes')}
			onClick={() => {
				void window.brigadir
					.sendCommand(task, { kind: 'checkpoint' })
					.then(host.reload, () => fail('Could not refresh the changes.'));
			}}>
			<Glyph name="refresh" size={14} />
		</IconButton>
	);
	// spec/appearance#evolution-redesign: each repo of the task is a root of Changes with its files under it; «Add folder…» ends the list.
	const repoScopes = repos?.data?.scopes;
	const fileRows = useMemo(() => {
		const rows: (
			| { id: string; scope: Scope; repo?: RepoScope }
			| { id: string; file: ChangedFile }
			| { id: 'add-folder'; add: true }
		)[] = [];
		// A repo the changes know and the repo read does not (a released worktree, a read that failed) keeps its old header.
		const roots: (Scope & { repo?: RepoScope })[] = [
			...(repoScopes ?? []).map((repo) => ({ ...repo, repo })),
			...(changes?.scopes ?? []).filter(
				(scope) => !repoScopes?.some((repo) => repo.id === scope.id)
			),
		];
		for (const scope of roots) {
			const files = (changes?.files ?? []).filter(
				(f) =>
					f.scopeId === scope.id && f.path.toLocaleLowerCase().includes(filter.toLocaleLowerCase())
			);
			if (
				scope.repo ||
				files.length ||
				forge?.data?.scopes.some((item) => item.scope.id === scope.id && item.git.remote)
			) {
				rows.push({ id: `scope-${scope.id}`, scope, ...(scope.repo ? { repo: scope.repo } : {}) });
				if (!changesFolded.has(scope.id))
					rows.push(...files.map((file) => ({ id: file.id, file })));
			}
		}
		if (repos && !repos.mainTree) rows.push({ id: 'add-folder', add: true });
		return rows;
	}, [changes, filter, forge?.data, repoScopes, changesFolded, repos?.mainTree]);
	return (
		<>
			{tab === 'changes' && (
				<header ref={headerRef} className={styles.diffToolbar} data-size="s">
					{changesSearch ? (
						<PanelSearch
							locale={locale}
							label={t(
								locale,
								changesView === 'turns'
									? 'Find a turn'
									: changesView === 'history'
										? 'Find a commit'
										: 'Find file'
							)}
							value={changesView === 'diff' ? filter : changesQuery}
							count={
								changesView === 'diff'
									? fileCount(locale, fileRows.filter((row) => 'file' in row).length)
									: undefined
							}
							onChange={(value) =>
								changesView === 'diff' ? setTask({ filter: value }) : setChangesQuery(value)
							}
							onClose={() => setTask({ changesSearch: false })}
						/>
					) : (
						<>
							<div className={styles.diffModes}>
								<ChangesViewSwitch
									locale={locale}
									value={changesView}
									onChange={(changesView) => {
										setChangesQuery('');
										setTask({ changesView });
									}}
								/>
							</div>
							{changesView === 'history' ? (
								<span ref={setHistoryActions} className={styles.historyActions} />
							) : changesView === 'turns' ? (
								<span className={styles.headerSpace} />
							) : (
								<>
									<DiffBaseChip
										locale={locale}
										base={diffBase}
										range={changeRange}
										onSettings={host.editorSettings}
										onAllChanges={() => host.changeRange(null)}
									/>
									<span className={styles.headerSpace} />
								</>
							)}
							<SearchToggle
								label={t(
									locale,
									changesView === 'turns'
										? 'Find a turn'
										: changesView === 'history'
											? 'Find a commit'
											: 'Find file'
								)}
								onOpen={() => setTask({ changesSearch: true })}
							/>
							{changesView === 'diff' && (
								<>
									{refreshControl}
									<DiffOptions
										locale={locale}
										range={changeRange}
										timeline={timeline}
										onRange={host.changeRange}
									/>
								</>
							)}
							{/* spec/task-window#detached-panel «Button»: in every mode, not while the header is the search field. */}
							{headerEnd}
						</>
					)}
				</header>
			)}
			{/* spec/appearance#evolution-redesign: a merge or rebase that stopped — the way into the Conflicts dialog. */}
			{tab === 'changes' && changesView !== 'turns' && (
				<ConflictsBanner
					task={task}
					locale={locale}
					agentBusy={agentBusy}
					refreshKey={changesKey}
				/>
			)}
			{tab === 'changes' && changesView === 'history' ? (
				<GitHistory
					task={task}
					locale={locale}
					projectName={projectName}
					agentBusy={agentBusy}
					query={changesQuery}
					refreshKey={changesKey}
					actions={historyActions}
					onOpenDiff={host.openHistoryDiff}
					onOpenFile={host.openHistoryFile}
				/>
			) : tab === 'changes' && changesView === 'turns' ? (
				<TurnsPanel
					task={task}
					locale={locale}
					records={records}
					query={changesQuery}
					changes={changes}
					onOpenChange={host.selectChange}
					onWhyChange={host.whyChange}
				/>
			) : tab === 'prs' ? (
				<PullRequestPanel
					task={task}
					locale={locale}
					projectName={projectName}
					onOpenTask={host.openTask}
					onAgentFix={(detail, scopeId, _drafts, _body, sendComments) =>
						host.prFix({ scopeId, number: detail.summary.number }, sendComments)
					}
					onCIFix={host.ciFix}
					onAgentReview={(detail, scopeId, choice) =>
						host.prReview({ scopeId, number: detail.summary.number }, choice)
					}
					onResolveConflicts={host.prResolveConflicts}
					onHandThreads={(detail, scopeId, threads) =>
						host.prHandThreads(detail, { scopeId, number: detail.summary.number }, threads)
					}
					onOverview={host.openPROverview}
					activeFile={prActive}
					openingFile={prOpening}
					onOpenFile={host.openPRFile}
					onOpenCommitFile={(scopeId, sha, value, fileId) =>
						host.openHistoryDiff(
							`history:${sha.slice(0, 7)}:${scopeId}/${value.file.path}`,
							value,
							{ kind: 'history', scopeId, sha, id: fileId }
						)
					}
					headerEnd={headerEnd}
				/>
			) : tab === 'files' ? (
				<FileTree
					task={task}
					locale={locale}
					projectName={projectName}
					scopes={changes?.scopes ?? []}
					refreshControl={refreshControl}
					changeCount={changes?.files.length ?? 0}
					openChanges={host.openChanges}
					open={host.openFile}
					headerEnd={headerEnd}
				/>
			) : (
				<>
					<div className={styles.files}>
						<Rows
							targetId={scopeTarget ?? undefined}
							onInteract={() => setTask({ scopeTarget: null })}
							position={rowPosition(positions, 'changes')}
							rows={fileRows}
							role="list"
							label={t(locale, 'Files')}
							followOutput={false}
							estimatedHeight={28}
							render={(row) =>
								'add' in row ? (
									<AddFolderRow />
								) : 'scope' in row && row.repo ? (
									<PanelRepoRoot
										scope={row.repo}
										expanded={!changesFolded.has(row.scope.id)}
										onToggle={() =>
											setTask((state) => {
												const next = new Set(state.changesFolded);
												if (next.has(row.scope.id)) next.delete(row.scope.id);
												else next.add(row.scope.id);
												return { changesFolded: next };
											})
										}
										rowProps={{ role: 'listitem' }}
										lock={!contended.some((scope) => scope.path === row.scope.path)}
										notices={
											<>
												{row.scope.available === false && (
													<UnavailableChip
														task={task}
														locale={locale}
														scopes={[row.scope]}
														projectName={projectName}
														placement="repo"
													/>
												)}
												{contended.some((scope) => scope.path === row.scope.path) && (
													<ContentionChip
														task={task}
														locale={locale}
														placement="repo"
														scopes={contended.filter((scope) => scope.path === row.scope.path)}
													/>
												)}
											</>
										}
									/>
								) : 'scope' in row ? (
									<h3 title={row.scope.path}>
										{row.scope.kind === 'root' && row.scope.name === '.'
											? projectName
											: row.scope.name}
										<small>{row.scope.branch}</small>
										{row.scope.available === false && (
											<UnavailableChip
												task={task}
												locale={locale}
												scopes={[row.scope]}
												projectName={projectName}
												placement="repo"
											/>
										)}
										{contended.some((scope) => scope.path === row.scope.path) ? (
											<ContentionChip
												task={task}
												locale={locale}
												placement="repo"
												scopes={contended.filter((scope) => scope.path === row.scope.path)}
											/>
										) : heldByOthers.get(row.scope.path)?.length ? (
											<RepoLock locale={locale} owners={heldByOthers.get(row.scope.path)!} />
										) : null}
										<ScopeForgeActions scopeId={row.scope.id} />
									</h3>
								) : (
									<button
										title={
											row.file.oldPath !== row.file.path
												? `${row.file.oldPath} → ${row.file.path}`
												: row.file.path
										}
										className={styles.file}
										aria-pressed={activeChange === row.file.id}
										onContextMenu={(event) => {
											event.preventDefault();
											void window.brigadir.fileMenu(task, row.file.id, 'changes').then(
												(action) => {
													if (action === 'open') host.openChange(row.file.id);
													if (action === 'revert')
														void window.brigadir
															.revertFile(task, row.file.id)
															.then(host.reload, () =>
																fail('Could not revert {file}.', fileName(row.file.path))
															);
													if (action === 'why')
														host.whyChange(row.file.id, `${row.file.scopeId}/${row.file.path}`);
												},
												() => fail('Could not open the menu.')
											);
										}}
										onClick={() => host.selectChange(`${row.file.scopeId}/${row.file.path}`)}>
										{/* spec/task-window#panel: the git letter, then the name over its folder; the repo is the root above. */}
										<StatusLetter
											status={gitFileStatus(row.file.status)}
											letter={row.file.status.charAt(0) || 'M'}
										/>
										<span className={styles.fileText}>
											<span className={styles.fileName}>{row.file.path.split('/').at(-1)}</span>
											{row.file.path.includes('/') && (
												<span className={styles.fileDir}>
													{row.file.path.slice(0, row.file.path.lastIndexOf('/'))}
												</span>
											)}
										</span>
										{row.file.binary ? (
											<span className={styles.fileBinary}>{t(locale, 'Binary file')}</span>
										) : (
											<ChangeCounts
												additions={row.file.additions}
												deletions={row.file.deletions}
												locale={locale}
												className={styles.counts}
												split
											/>
										)}
									</button>
								)
							}
						/>
						{changes && !changes.files.length && (
							<PanelEmpty
								glyph="diff"
								title={t(locale, changes.checkpoint === null ? 'No Git snapshots' : 'No changes')}
							/>
						)}
					</div>
					{/* spec/git#commit-dialog: the foot of the Diff tab is one row — the snapshot picker and the commit. */}
					<CommitStrip
						task={task}
						locale={locale}
						commit={!needsPreparation}
						snapshot={`${t(locale, connected ? 'Current snapshot' : 'Saved snapshots')}${
							changes?.checkpoint !== null && changes?.checkpoint !== undefined
								? ` · ${changes.checkpoint}`
								: ''
						}`}
						snapshotShort={
							changes?.checkpoint !== null && changes?.checkpoint !== undefined
								? `#${changes.checkpoint}`
								: ''
						}
						range={changeRange}
						timeline={timeline}
						onRange={host.changeRange}
					/>
				</>
			)}
		</>
	);
}
