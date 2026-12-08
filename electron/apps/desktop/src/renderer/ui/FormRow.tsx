import type { ReactNode } from 'react';
import s from './FormRow.module.css';

/**
 * A labelled row of a small form (rule 17): the label in its column, the control beside it, a line under the control (an error) when
 * there is one. Rows are M (rule 16); a lone control spans its row. The schedule editor (spec/notifications-slack-notes-and-schedules#schedules)
 * and the reminder's popover (spec/todo-and-slack-inbox#todo-reminder) use it.
 */
export function FormRow({
	label,
	labelId,
	under,
	children,
}: {
	label: ReactNode;
	labelId?: string | undefined;
	/** A line under the control: why the value is refused. */ under?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className={s.row} data-size="m" data-form-row>
			<span className={s.label} id={labelId}>
				{label}
			</span>
			<div className={s.control}>{children}</div>
			{under && <div className={s.under}>{under}</div>}
		</div>
	);
}
