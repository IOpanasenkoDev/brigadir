import { timesCount, type Locale } from '@brigadir/core';
import s from './RepeatCount.module.css';
/**
 * spec/notifications-slack-notes-and-schedules#message-classes: the same message again — a ×N pill after its text (rule 17: a toast's
 * counter, M 20 tall; a notification center row's, S 16 tall).
 */
export function RepeatCount({
	count,
	locale,
	size = 'm',
}: {
	count: number;
	locale: Locale;
	size?: 's' | 'm';
}) {
	return (
		<span className={s.count} data-size={size} aria-label={timesCount(locale, count)}>
			×{count}
		</span>
	);
}
