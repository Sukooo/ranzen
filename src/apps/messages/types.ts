/** Who a participant is to the school, from the portal's icons; group stands for many people. */
export type ParticipantRole = 'teacher' | 'student' | 'parent' | 'group';

/** A sender or recipient as the portal labels them; name may name a person, so review it before logging. */
export interface Participant {
	name: string;
	/** null when the portal shows no known icon. */
	role: ParticipantRole | null;
}

/** visible: not hidden; hidden: hidden by this account; all: both. */
export type MessageFilter = 'visible' | 'hidden' | 'all';

/** One conversation in the list, without its messages. */
export interface MessageHeader {
	/** The conversation id that thread(), refresh(), reply(), hide() and unhide() take. */
	id: string;
	subject: string;
	sender: Participant | null;
	/** The sender's short code, e.g. a teacher's "MUS"; null when the portal shows none. */
	senderCode: string | null;
	/** Everyone the conversation was sent to, as far as the portal shows them to this account. */
	recipients: Participant[];
	/** The portal's short summary of further recipients, e.g. a course. */
	otherRecipients: Participant[];
	/** How many people received the conversation. */
	recipientCount: number;
	/** Local portal time of the latest activity, e.g. "2026-10-16T11:58"; null if unreadable. */
	sentAt: string | null;
	/** Hidden by this account; shows again when someone replies. */
	hidden: boolean;
	/** Messages this account has not read yet. */
	unread: number;
}

export interface ThreadMessage {
	id: string;
	sender: Participant | null;
	/** What reply() takes as `to` to answer this sender alone; null when the portal names none. */
	senderId: string | null;
	/** Written by this account. */
	own: boolean;
	unread: boolean;
	/** Local portal time, e.g. "2026-10-16T11:58"; null if unreadable. */
	sentAt: string | null;
	/** Plain text with line breaks; the portal's own formatting marks stay as written. */
	body: string;
}

/** How many teachers, students and parents take part in a conversation. */
export interface ThreadStatistics {
	teachers: number;
	students: number;
	parents: number;
}

/** What the portal's own page lets this account do in a conversation. */
export interface ThreadPermissions {
	/** Any reply at all. */
	canReply: boolean;
	/** A reply everyone in the conversation sees (`to: 'all'`). */
	canReplyAll: boolean;
	/**
	 * A reply to one sender of your choice, by ThreadMessage.senderId. False when the conversation
	 * only allows group or forced private replies, or when no message has a sender you may answer
	 * alone. A student without `allowStudentToStudent` may only pick teachers and parents.
	 */
	canReplyPrivately: boolean;
	/**
	 * Set when replies may only go to the first message's sender (`privateAnswerOnly`); reply()
	 * then needs this as `to`. The portal offers no other choice there, so `canReplyPrivately` is false.
	 */
	privateReplyOnlyTo: string | null;
	/** Students may answer other students alone; without it, a student's private replies go to adults only. */
	allowStudentToStudent: boolean;
	/** The sender hid the conversation, so it is marked for deletion. */
	hiddenBySender: boolean;
}

export interface MessageThread {
	id: string;
	subject: string;
	/** The first message, then the replies, oldest first. */
	messages: ThreadMessage[];
	statistics: ThreadStatistics;
	/** Every recipient, which the portal only shows to teachers; empty otherwise. */
	recipients: Participant[];
	/** The portal's short summary of the recipients, e.g. a course. */
	otherRecipients: Participant[];
	permissions: ThreadPermissions;
	/** The logged-in viewer's portal user id, comparable to `ThreadMessage.senderId`; null when the portal omits it. */
	viewerId: string | null;
	/** Pass to refresh() as `since` to fetch only newer replies. */
	refreshCursor: string;
}

export interface ThreadUpdate {
	/** Pass to the next refresh() as `since`. */
	cursor: string;
	/** Replies after `since`, oldest first. */
	messages: ThreadMessage[];
}

export interface Recipient {
	/** What send() takes in `to`, and groupMembers() for groups. */
	id: string;
	/** Display name; may name a person, so review it before logging. */
	name: string;
	role: ParticipantRole | null;
}

export interface RecipientPage {
	recipients: Recipient[];
	/** All matches across pages. */
	total: number;
	/** Whether a later page has more matches. */
	more: boolean;
}

export interface NewMessage {
	/** Recipient ids from searchRecipients(). */
	to: string[];
	subject: string;
	/** Plain text; line breaks are kept. */
	body: string;
	/** Replies go to the whole group only, never to one person. */
	groupOnly?: boolean;
	/** Replies reach only the sender. */
	privateRepliesOnly?: boolean;
	/** false turns replies off; the portal offers these three options to teachers only. */
	allowReplies?: boolean;
}

export interface Reply {
	/** The conversation, by MessageHeader.id. */
	thread: string;
	body: string;
	/** A ThreadMessage.senderId to answer one sender alone; everyone by default. */
	to?: string;
}

export interface Sent {
	/** The new conversation's id, as MessageHeader.id; null when the portal sent none back. */
	id: string | null;
}
