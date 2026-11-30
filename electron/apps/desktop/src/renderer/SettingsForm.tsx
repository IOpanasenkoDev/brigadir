import type { ReactNode } from 'react';
import styles from './LayoutSettings.module.css';
/** spec/appearance#settings-form: every Settings page is built from the same parts — a titled card of rows, labels on the left, controls at the right end, notes under the card. */
export function SettingsSection({
	title,
	label,
	role,
	disabled,
	footnote,
	warning = false,
	children,
}: {
	title?: string;
	label?: string;
	role?: 'radiogroup';
	disabled?: boolean;
	footnote?: ReactNode;
	warning?: boolean;
	children: ReactNode;
}) {
	return (
		<section className={styles.section}>
			{title && <h2 className={styles.sectionTitle}>{title}</h2>}
			<fieldset
				className={styles.group}
				role={role}
				aria-label={label ?? title}
				disabled={disabled}>
				{children}
			</fieldset>
			{footnote && (
				<div className={styles.footnote} data-warning={warning}>
					{footnote}
				</div>
			)}
		</section>
	);
}
/** spec/composer-steering-queue-and-ghost#ghost-headless: `inactive` dims the control while another switch keeps it off; `warning` turns the line under it amber (spec/appearance#settings-form).
 *  spec/appearance#settings-form: the label on the left, the control at the right end, the hint under the label. `text` is a line beside the control (a switch's
 *  sentence, a status): then the label takes a 150 px column, the text and the hint under it follow, the control stays at the right end. */
export function SettingsRow({
	label,
	text,
	hint,
	wide = false,
	inactive = false,
	warning = false,
	children,
}: {
	label: string;
	text?: ReactNode;
	hint?: ReactNode;
	wide?: boolean;
	inactive?: boolean;
	warning?: boolean;
	children: ReactNode;
}) {
	return (
		<div
			className={styles.row}
			data-size="s"
			data-settings-row={label}
			data-text={text !== undefined || undefined}>
			<span className={styles.label}>{label}</span>
			{text !== undefined && <span className={styles.text}>{text}</span>}
			<div className={styles.control} data-wide={wide} data-inactive={inactive || undefined}>
				{children}
			</div>
			{hint && (
				<small className={styles.hint} data-warning={warning || undefined}>
					{hint}
				</small>
			)}
		</div>
	);
}
export function SettingsOption({
	title,
	detail,
	icon,
	children,
}: {
	title: string;
	detail: string;
	icon?: ReactNode;
	children: ReactNode;
}) {
	return (
		<label className={styles.option}>
			{children}
			{icon}
			<span>
				<strong>{title}</strong>
				<small>{detail}</small>
			</span>
		</label>
	);
}
