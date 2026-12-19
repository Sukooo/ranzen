import { defineApp } from '../../app.js';
import type { SignalOption } from '../../connection.js';
import { RanzenError, fail } from '../../errors.js';
import { positive } from '../../util.js';
import {
	parseGroupMembers,
	parseHeaders,
	parseRecipients,
	parseReplied,
	parseSent,
	parseThread,
	parseThreadUpdate,
	parseUnreadCount
} from './parse.js';
import type {
	MessageFilter,
	MessageHeader,
	MessageThread,
	NewMessage,
	RecipientPage,
	Reply,
	Sent,
	ThreadUpdate
} from './types.js';

export type * from './types.js';

const PAGE = 'nachrichten.php';

const FILTERS: Record<MessageFilter, string> = {
	visible: 'visibleOnly',
	hidden: 'unvisibleOnly',
	all: 'All'
};

export interface ListOptions extends SignalOption {
	/** Which conversations to list; visible by default, as the portal opens. */
	filter?: MessageFilter;
}

export interface RefreshOptions extends SignalOption {
	/** MessageThread.refreshCursor or the previous ThreadUpdate.cursor. */
	since: string;
}

export interface SearchOptions extends SignalOption {
	/** 1-based; the portal pages by 30. */
	page?: number;
}

export interface MessagesApi {
	/** Unread replies across all conversations, as the messages page counts them. */
	unreadCount(options?: SignalOption): Promise<number>;
	/** Conversations without their messages, in the portal's order. */
	list(options?: ListOptions): Promise<MessageHeader[]>;
	/**
	 * One conversation with all its messages, by MessageHeader.id; NOT_FOUND for an unknown id.
	 * The portal marks the conversation as read for this account when it is opened.
	 */
	thread(id: string, options?: SignalOption): Promise<MessageThread>;
	/** Replies to a conversation since a cursor, the way the portal's page polls for them. */
	refresh(id: string, options: RefreshOptions): Promise<ThreadUpdate>;
	/** People and groups this account may write to, matching at least two characters. */
	searchRecipients(query: string, options?: SearchOptions): Promise<RecipientPage>;
	/** Member names of a group recipient, by Recipient.id. */
	groupMembers(groupId: string, options?: SignalOption): Promise<string[]>;
	/** Starts a conversation; not idempotent on retry, as a timed-out call may have landed. */
	send(message: NewMessage, options?: SignalOption): Promise<Sent>;
	/** Replies to a conversation; not idempotent on retry, as a timed-out call may have landed. */
	reply(reply: Reply, options?: SignalOption): Promise<void>;
	/** Hides a conversation for this account; a new reply shows it again. */
	hide(id: string, options?: SignalOption): Promise<void>;
	/** Shows a hidden conversation again. */
	unhide(id: string, options?: SignalOption): Promise<void>;
}

/** "Nachrichten": conversations with teachers, students and parents. */
export const messages = defineApp<MessagesApi>({ id: 'messages', page: PAGE }, (context) => {
	const toggle = async (a: string, id: string, signal: AbortSignal | undefined, notice: string) => {
		const { text } = await context.page({
			path: PAGE,
			form: { a, uniqid: required(id, 'The conversation id') },
			ajax: true,
			signal
		});
		if (text.trim() !== 'true') {
			throw new RanzenError(
				{ code: 'PORTAL_ERROR', notice },
				'The portal did not change the conversation.'
			);
		}
	};

	return {
		async unreadCount({ signal } = {}) {
			const { text } = await context.page({ path: PAGE, signal });
			return parseUnreadCount(text, context.drift);
		},

		async list({ filter = 'visible', signal } = {}) {
			if (!Object.hasOwn(FILTERS, filter)) {
				throw fail('INVALID_OPTION', 'filter must be "visible", "hidden" or "all".');
			}
			const getType = FILTERS[filter];
			const { text } = await context.page({
				path: PAGE,
				form: { a: 'headers', getType, last: '0' },
				ajax: true,
				signal
			});
			return parseHeaders(text, context.decrypt, context.drift);
		},

		async thread(id, { signal } = {}) {
			const { text } = await context.page({
				path: PAGE,
				form: { a: 'read', uniqid: context.encrypt(required(id, 'The conversation id')) },
				ajax: true,
				signal
			});
			return parseThread(text, context.decrypt, context.drift);
		},

		async refresh(id, { since, signal }) {
			const uniqid = context.encrypt(required(id, 'The conversation id'));
			const { text } = await context.page({
				path: PAGE,
				form: { a: 'refresh', last: required(since, 'since'), uniqid },
				ajax: true,
				signal
			});
			return parseThreadUpdate(text, context.decrypt, context.drift);
		},

		async searchRecipients(query, { page = 1, signal } = {}) {
			if (typeof query !== 'string' || query.trim().length < 2) {
				throw fail('INVALID_OPTION', 'The search needs at least two characters.');
			}
			positive(page, 'page');
			const { text } = await context.page({
				path: PAGE,
				query: { a: 'searchRecipt', q: query.trim(), page: String(page) },
				ajax: true,
				signal
			});
			return parseRecipients(text, page, context.drift);
		},

		async groupMembers(groupId, { signal } = {}) {
			const { text } = await context.page({
				path: PAGE,
				form: { a: 'getUserNamesFromGroups', q: required(groupId, 'The group id') },
				ajax: true,
				signal
			});
			return parseGroupMembers(text);
		},

		async send(
			{ to, subject, body, groupOnly, privateRepliesOnly, allowReplies },
			{ signal } = {}
		) {
			if (!Array.isArray(to) || !to.length) {
				throw fail('INVALID_OPTION', 'send() needs at least one recipient.');
			}
			// The portal reads its form as jQuery's serializeArray() lists it; unchecked boxes are left out.
			const entries = [
				...to.map((id) => ({ name: 'to[]', value: required(id, 'Every recipient id') })),
				{ name: 'subject', value: required(subject, 'The subject') },
				{ name: 'text', value: required(body, 'The message') }
			];
			if (groupOnly) entries.push({ name: 'groupOnly', value: 'ja' });
			if (privateRepliesOnly) entries.push({ name: 'privateAnswerOnly', value: 'ja' });
			if (allowReplies === false) entries.push({ name: 'noAnswerAllowed', value: 'ja' });
			const { text } = await context.page({
				path: PAGE,
				form: { a: 'newmessage', c: context.encrypt(JSON.stringify(entries)) },
				ajax: true,
				signal
			});
			return { id: parseSent(text, context.drift) };
		},

		async reply({ thread, body, to }, { signal } = {}) {
			const data = {
				to: to === undefined ? 'all' : required(to, 'to'),
				message: required(body, 'The reply'),
				replyToMsg: required(thread, 'The conversation id')
			};
			const { text } = await context.page({
				path: PAGE,
				form: { a: 'reply', c: context.encrypt(JSON.stringify(data)) },
				ajax: true,
				signal
			});
			parseReplied(text);
		},

		hide(id, { signal } = {}) {
			return toggle(
				'deleteAll',
				id,
				signal,
				'Diese Unterhaltung konnte leider nicht gelöscht werden!'
			);
		},

		unhide(id, { signal } = {}) {
			return toggle('recycleMsg', id, signal, 'Unbekannter Fehler!');
		}
	};
});

// Ids are sent as given; only blanks are refused, before any request.
function required(value: unknown, name: string): string {
	if (typeof value !== 'string' || !value.trim()) {
		throw fail('INVALID_OPTION', `${name} must not be empty.`);
	}
	return value;
}
