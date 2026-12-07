import { expect, it } from 'vitest';
import type { TaskLaunch } from './launch';
import { launchLocked } from './workspace';

const launch = (isolation: TaskLaunch['isolation']): TaskLaunch => ({
	isolation,
	branch: 'feature/x',
	baseRef: 'HEAD',
	setupCommand: '',
	scopes: [],
});

// spec/tasks#backlog-edit: a preparation fixes the launch settings, except a failed one without isolation.
it('locks the launch after a preparation, except a failed one without isolation', () => {
	expect(launchLocked({ launch: launch('worktree') })).toBe(false);
	expect(
		launchLocked({
			launch: launch('worktree'),
			preparation: { state: 'failed', step: 'worktree', error: 'boom' },
		})
	).toBe(true);
	expect(
		launchLocked({
			launch: launch('in-place'),
			preparation: { state: 'failed', step: 'switch:x', error: 'boom' },
		})
	).toBe(false);
	expect(
		launchLocked({ launch: launch('in-place'), preparation: { state: 'ready', step: 'done' } })
	).toBe(true);
});
