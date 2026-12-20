import { RanzenError, fail, layoutChanged } from '../../errors.js';
import { all, hasClass, one, parseHtml, text, type Element } from '../../html.js';
import { isText } from 'domhandler';
import {
	identifier,
	ignoreDrift,
	isRecord,
	isoDate,
	nonEmpty,
	parseJson,
	type DriftSink
} from '../../util.js';
import type {
	MessageHeader,
	MessageThread,
	Participant,
	ParticipantRole,
	RecipientPage,
	ThreadMessage,
	ThreadPermissions,
	ThreadUpdate
} from './types.js';

/** Opens a value the portal sealed for its own $.decrypt(). */
export type Decrypt = (sealed: string) => string;

/** The portal pages recipient searches by 30, as its own select box assumes. */
export const RECIPIENT_PAGE_SIZE = 30;

/** The unread count on the messages page's #unreadBtn; blank means none. */
export function parseUnreadCount(html: string, drift: DriftSink = ignoreDrift): number {
	const button = one('#unreadBtn', parseHtml(html));
	if (!button) {
		drift('The messages page shows no unread count.');
		return 0;
	}
	const count = text(button);
	if (!count) return 0;
	if (/^\d+$/.test(count)) return Number(count);
	drift('The unread count is not a number.');
	return 0;
}

/** The conversation list; callers treat it as complete, so a row without an id fails it. */
export function parseHeaders(
	body: string,
	decrypt: Decrypt,
	drift: DriftSink = ignoreDrift,
	now = Date.now()
): MessageHeader[] {
	const data = parseJson(body, 'the message list');
	if (!isRecord(data) || Array.isArray(data)) throw layoutChanged('the message list as an object');
	const total =
		typeof data.total === 'string' && data.total.trim() ? Number(data.total) : data.total;
	if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) {
		throw layoutChanged('a total in the message list');
	}
	if (total === 0) return [];
	if (typeof data.rows !== 'string' || !data.rows) {
		throw layoutChanged('sealed rows in the message list');
	}
	const rows = parseJson(decrypt(data.rows), 'the decrypted message list');
	if (!Array.isArray(rows)) throw layoutChanged('the decrypted message list as a list');
	const today = berlin(now).date;
	return rows.map((row) => parseHeader(row, today, drift));
}

function parseHeader(raw: unknown, today: string, drift: DriftSink): MessageHeader {
	if (!isRecord(raw)) throw layoutChanged('every message header as an object');
	const id = idOf(raw.Uniquid);
	if (!id) throw layoutChanged('an id on every message header');
	const sentAt = stampOf(raw.DatumUnix, raw.Datum, today);
	if (!sentAt) drift('A message header has an unreadable date.');
	return {
		id,
		subject: decodeEntities(typeof raw.Betreff === 'string' ? raw.Betreff : '').trim(),
		sender: participants(raw.SenderName, drift)[0] ?? null,
		senderCode: nonEmpty(raw.kuerzel),
		recipients: participants(raw.empf, drift),
		otherRecipients: participants(raw.WeitereEmpfaenger, drift),
		recipientCount: count(raw.private, drift, 'A message header has no recipient count.'),
		sentAt,
		hidden: flag(raw.Papierkorb, drift),
		unread: raw.unread == null ? 0 : count(raw.unread, drift, 'An unread count is not a number.')
	};
}

/**
 * One conversation from the portal's "read" answer. Its message dates lack a timestamp,
 * so "heute" and "gestern" are read against the answer's own time.
 */
export function parseThread(
	body: string,
	decrypt: Decrypt,
	drift: DriftSink = ignoreDrift,
	now = Date.now()
): MessageThread {
	const data = answer(body, 'a message thread');
	if (typeof data.message !== 'string') throw layoutChanged('a sealed message in the thread');
	const root = parseJson(decrypt(data.message), 'the decrypted message thread');
	if (!isRecord(root) || Array.isArray(root)) {
		throw layoutChanged('the decrypted message thread as an object');
	}
	const id = idOf(root.Uniquid);
	if (!id) throw layoutChanged('an id on the message thread');
	const refreshCursor = cursorOf(data.time);
	const today = referenceDay(data.time, now);
	if (root.reply != null && !Array.isArray(root.reply))
		drift('A message thread has no reply list.');
	const replies: unknown[] = Array.isArray(root.reply) ? root.reply : [];
	const statistics = isRecord(root.statistik) ? root.statistik : {};
	if (!isRecord(root.statistik)) drift('A message thread has no statistics.');
	return {
		id,
		subject: decodeEntities(typeof root.Betreff === 'string' ? root.Betreff : '').trim(),
		messages: [root, ...replies].map((raw) => parseMessage(raw, today, drift)),
		statistics: {
			teachers: count(statistics.betreuer ?? 0, drift, 'A thread statistic is not a number.'),
			students: count(statistics.teilnehmer ?? 0, drift, 'A thread statistic is not a number.'),
			parents: count(statistics.eltern ?? 0, drift, 'A thread statistic is not a number.')
		},
		recipients: participants(root.empf, drift),
		otherRecipients: participants(root.WeitereEmpfaenger, drift),
		permissions: permissions(data, root, replies),
		viewerId: idOf(data.userId),
		refreshCursor
	};
}

/** Replies after a cursor, from the portal's "refresh" answer. */
export function parseThreadUpdate(
	body: string,
	decrypt: Decrypt,
	drift: DriftSink = ignoreDrift,
	now = Date.now()
): ThreadUpdate {
	const data = answer(body, 'a message refresh');
	const cursor = cursorOf(data.time);
	// The portal always answers with a sealed string, an empty one when nothing is new.
	if (typeof data.reply !== 'string') throw layoutChanged('sealed replies in the message refresh');
	if (!data.reply) return { cursor, messages: [] };
	const replies = parseJson(decrypt(data.reply), 'the decrypted message refresh');
	if (!Array.isArray(replies)) throw layoutChanged('the decrypted message refresh as a list');
	const today = referenceDay(data.time, now);
	return { cursor, messages: replies.map((raw) => parseMessage(raw, today, drift)) };
}

// The portal answers an unknown or foreign conversation with error -1 or back false.
function answer(body: string, what: string): Record<string, unknown> {
	const data = parseJson(body, what);
	if (!isRecord(data) || Array.isArray(data)) throw layoutChanged(`${what} as an object`);
	if (data.back === false || String(data.error) === '-1') {
		throw fail('NOT_FOUND', 'The portal has no such conversation for this account.');
	}
	return data;
}

const SENDER_ROLES: Record<string, ParticipantRole> = {
	Betreuer: 'teacher',
	Teilnehmer: 'student',
	Eltern: 'parent'
};

function parseMessage(raw: unknown, today: string, drift: DriftSink): ThreadMessage {
	if (!isRecord(raw)) throw layoutChanged('every message as an object');
	const id = idOf(raw.Id);
	if (!id) throw layoutChanged('an id on every message');
	const badge = participants(raw.SenderName, drift)[0] ?? null;
	const name = (typeof raw.username === 'string' && text(parseHtml(raw.username))) || badge?.name;
	const role = typeof raw.SenderArt === 'string' ? SENDER_ROLES[raw.SenderArt] : undefined;
	if (raw.SenderArt != null && !role) drift('A message has an unknown sender kind.');
	const sentAt = stampOf(raw.DatumUnix, raw.Datum, today);
	if (!sentAt) drift('A message has an unreadable date.');
	return {
		id,
		sender: name ? { name, role: role ?? badge?.role ?? null } : null,
		senderId: idOf(raw.Sender),
		own: raw.own === true,
		unread: raw.ungelesen === true,
		sentAt,
		body: messageBody(raw.Inhalt)
	};
}

// The rules the portal's read.js applies before it shows the reply form and its buttons.
function permissions(
	data: Record<string, unknown>,
	root: Record<string, unknown>,
	replies: unknown[]
): ThreadPermissions {
	const senderId = idOf(root.Sender);
	const userId = idOf(data.userId);
	const mine = (message: Record<string, unknown>) =>
		message.own === true || (userId !== null && userId === idOf(message.Sender));
	const isSender = mine(root);
	const groupOnly = root.groupOnly === 'ja';
	const privateOnly = root.privateAnswerOnly === 'ja';
	const noAnswer = root.noAnswerAllowed === 'ja';
	const hiddenBySender = root.Papierkorb === 'ja' && !isSender;
	const answersHidden =
		root.AntwortAufAusgeblendeteNachricht === 'on' ||
		root.AntwortAufAusgeblendeteNachricht === true;
	const canReply = !(noAnswer && !isSender) && !(hiddenBySender && !answersHidden);
	const onlyToSender = canReply && privateOnly && !isSender;
	const tools = isRecord(data.ToolOptions) ? data.ToolOptions : {};
	const allowStudentToStudent = tools.AllowSuSToSuSMessages === 'on';
	// read.js shows a message's private-reply arrow unless a student views another student's message.
	const studentsOnlyToTeachers = data.UserTyp === 'Teilnehmer' && !allowStudentToStudent;
	const privateTarget = [root, ...replies].some(
		(message) =>
			isRecord(message) &&
			!mine(message) &&
			idOf(message.Sender) !== null &&
			!(studentsOnlyToTeachers && message.SenderArt === 'Teilnehmer')
	);
	return {
		canReply,
		canReplyAll: canReply && !onlyToSender,
		canReplyPrivately: canReply && !groupOnly && !privateOnly && !noAnswer && privateTarget,
		privateReplyOnlyTo: onlyToSender ? senderId : null,
		allowStudentToStudent,
		hiddenBySender
	};
}

const RECIPIENT_ROLES: Record<string, ParticipantRole> = {
	lul: 'teacher',
	l: 'teacher',
	sus: 'student',
	p: 'parent',
	ps: 'parent',
	lgt: 'group',
	lgs: 'group',
	lgg: 'group',
	lgsus: 'group',
	lgp: 'group',
	k: 'group'
};

/** One page of the portal's recipient search; a match without an id is skipped. */
export function parseRecipients(
	body: string,
	page: number,
	drift: DriftSink = ignoreDrift
): RecipientPage {
	const data = parseJson(body, 'recipient search results');
	if (!isRecord(data) || Array.isArray(data)) {
		throw layoutChanged('recipient search results as an object');
	}
	if (data.items != null && !Array.isArray(data.items)) {
		throw layoutChanged('recipient search results as a list');
	}
	const items: unknown[] = Array.isArray(data.items) ? data.items : [];
	const recipients = items.flatMap((item) => {
		const id = isRecord(item) ? idOf(item.id) : null;
		const name = isRecord(item) && typeof item.text === 'string' ? text(parseHtml(item.text)) : '';
		if (!isRecord(item) || !id || !name) {
			drift('A recipient search result has no id or name.');
			return [];
		}
		const type = typeof item.type === 'string' ? item.type : '';
		const role = RECIPIENT_ROLES[type] ?? null;
		if (type && !role) drift(`A recipient has the unknown type ${identifier(type)}.`);
		return [{ id, name, role }];
	});
	const total = Number(data.total_count);
	if (!Number.isSafeInteger(total) || total < 0) {
		drift('Recipient search results have no total.');
		return { recipients, total: recipients.length, more: false };
	}
	return { recipients, total, more: page * RECIPIENT_PAGE_SIZE < total };
}

/** Member names of a recipient group; may name people, so review them before logging. */
export function parseGroupMembers(body: string): string[] {
	const data = parseJson(body, 'group members');
	if (!isRecord(data) || Array.isArray(data)) throw layoutChanged('group members as an object');
	if (data.back === false) {
		throw new RanzenError(
			{ code: 'PORTAL_ERROR', notice: typeof data.error === 'string' ? data.error.trim() : '' },
			'The portal did not list the group members.'
		);
	}
	const names = Array.isArray(data.names)
		? data.names
		: isRecord(data.names)
			? Object.values(data.names)
			: null;
	if (data.back !== true || !names) throw layoutChanged('group members as a list of names');
	return names.flatMap((name) => {
		const plain = typeof name === 'string' ? text(parseHtml(name)) : '';
		return plain ? [plain] : [];
	});
}

/** The id of a new conversation in the portal's answer to "newmessage". */
export function parseSent(body: string, drift: DriftSink = ignoreDrift): string | null {
	const data = writeAnswer(body, 'the answer to a new message');
	const id = idOf(data.data) ?? idOf(data.id);
	if (!id) drift('The portal sent no id for the new conversation.');
	return id;
}

/** Checks the portal's answer to "reply", which its own page only parses as JSON. */
export function parseReplied(body: string): void {
	writeAnswer(body, 'the answer to a reply');
}

const NO_ERROR: unknown[] = [undefined, null, false, 0, '', '0'];

// Only an object without a failure flag counts as sent; `false` or an error is the portal saying no.
function writeAnswer(body: string, what: string): Record<string, unknown> {
	const data = parseJson(body, what);
	if (data === false) throw notSent('');
	if (!isRecord(data) || Array.isArray(data)) throw layoutChanged(`${what} as an object`);
	const error = typeof data.error === 'string' ? data.error.trim() : data.error;
	// Any error value but an empty one, including an object or a list, is a failure.
	const failed = !NO_ERROR.includes(error);
	if (data.back === false || failed) {
		// Numeric error codes mean nothing to a reader, so only a worded error becomes the notice.
		throw notSent(typeof error === 'string' && !/^-?\d+$/.test(error) ? error : '');
	}
	return data;
}

function notSent(notice: string): RanzenError {
	return new RanzenError({ code: 'PORTAL_ERROR', notice }, 'The portal did not send the message.');
}

const ROLE_ICONS: [string, ParticipantRole][] = [
	['fa-user-circle', 'parent'],
	['fa-users', 'group'],
	['fa-child', 'student'],
	['fa-user', 'teacher']
];

// The portal labels people as badges, e.g. <span class="label label-info"><i class="fa fa-user"></i> Name</span>.
function participants(value: unknown, drift: DriftSink): Participant[] {
	const values = Array.isArray(value) ? value : [value];
	return values.flatMap((html) => {
		if (typeof html !== 'string' || !html.trim()) return [];
		const document = parseHtml(html);
		const labels = all('.label', document).filter(
			(label) => !all('.label', label).length && text(label)
		);
		if (labels.length) return labels.map((label) => ({ name: text(label), role: roleOf(label) }));
		const name = text(document);
		if (!name) return [];
		if (/<\w/.test(html)) drift('A participant is not shown as a badge.');
		return [{ name, role: null }];
	});
}

function roleOf(label: Element): ParticipantRole | null {
	const icons = [label, ...all('*', label)];
	for (const [icon, role] of ROLE_ICONS) {
		if (icons.some((node) => hasClass(node, icon))) return role;
	}
	return null;
}

// Message text is escaped HTML with <br> line breaks; the portal's formatting marks stay as written.
function messageBody(value: unknown): string {
	if (typeof value !== 'string') return '';
	const lines = value.replace(/\r\n?/g, '\n').replace(/<br\s*\/?>\n?/gi, '\n');
	return decodeEntities(lines).trim();
}

// Entities only; a "<" in the text is escaped first so it cannot start a tag, and whitespace stays.
export function decodeEntities(value: string): string {
	if (!value.includes('&')) return value;
	return parseHtml(value.replaceAll('<', '&lt;'))
		.children.map((node) => (isText(node) ? node.data : ''))
		.join('');
}

const BERLIN = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Europe/Berlin',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

/** Europe/Berlin wall clock of an instant, as an ISO date and "HH:MM". */
export function berlin(milliseconds: number): { date: string; time: string } {
	const parts: Record<string, string> = {};
	for (const { type, value } of BERLIN.formatToParts(milliseconds)) parts[type] = value;
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		time: `${parts.hour}:${parts.minute}`
	};
}

const DATUM = /^(heute|gestern|\d{1,2}\.\d{1,2}\.\d{4})\s+([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

// A unix timestamp when the portal sends one, else "heute 09:15", "gestern 09:15" or "19.10.2026 09:15".
function stampOf(unix: unknown, datum: unknown, today: string): string | null {
	const seconds = typeof unix === 'string' && /^\d+$/.test(unix) ? Number(unix) : unix;
	if (typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds > 0) {
		const { date, time } = berlin(seconds * 1000);
		return `${date}T${time}`;
	}
	const match = typeof datum === 'string' ? DATUM.exec(datum.trim()) : null;
	if (!match) return null;
	const [, day = '', hour = '', minute = ''] = match;
	const date = day === 'heute' ? today : day === 'gestern' ? addDays(today, -1) : isoDate(day);
	return date && `${date}T${hour.padStart(2, '0')}:${minute}`;
}

function addDays(date: string, days: number): string {
	return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

// The answer's time as a cursor for the next refresh, passed back as the portal sent it.
function cursorOf(time: unknown): string {
	if (
		(typeof time === 'number' && Number.isFinite(time)) ||
		(typeof time === 'string' && time.trim())
	) {
		return String(time).trim();
	}
	throw layoutChanged('a refresh time in the message thread');
}

// The Berlin day "heute" refers to: the answer's own time when it is readable, else now.
function referenceDay(time: unknown, now: number): string {
	const value = typeof time === 'string' ? time.trim() : time;
	if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
		const number = Number(value);
		// Seconds until the year 5138, milliseconds after.
		if (Number.isFinite(number) && number > 0)
			return berlin(number < 1e11 ? number * 1000 : number).date;
	}
	if (typeof value === 'string') {
		const date = /^(\d{4}-\d{2}-\d{2})[ T]\d{2}:\d{2}/.exec(value)?.[1];
		if (date) return date;
	}
	return berlin(now).date;
}

function idOf(value: unknown): string | null {
	if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
		return null;
	}
	return String(value).trim() || null;
}

function count(value: unknown, drift: DriftSink, detail: string): number {
	const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
	if (typeof number === 'number' && Number.isSafeInteger(number) && number >= 0) return number;
	drift(detail);
	return 0;
}

// 'ja' or 'nein'; anything else is read as off.
function flag(value: unknown, drift: DriftSink): boolean {
	if (value !== 'ja' && value !== 'nein') drift('A message header has an unknown hidden flag.');
	return value === 'ja';
}
