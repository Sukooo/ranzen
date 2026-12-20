import { beforeAll, describe, expect, test } from 'bun:test';
import { messages } from '../../src/apps/messages/index.js';
import {
	berlin,
	decodeEntities,
	parseGroupMembers,
	parseHeaders,
	parseRecipients,
	parseThread,
	parseThreadUpdate,
	parseUnreadCount
} from '../../src/apps/messages/parse.js';
import { createPortal, isRanzenError, type Drift, type RanzenError } from '../../src/index.js';
import { seal, unseal } from '../../src/protocol/cipher.js';
import { fakeFetch, portalRoutes, reply, type Route } from '../fake-portal.js';
import { driftLog, failureCode } from '../failure.js';

const PAGE = 'https://start.schulportal.hessen.de/nachrichten.php';
const plain = (value: string) => value;
const unix = (iso: string) => Date.parse(iso) / 1000;
const badge = (icon: string, name: string) =>
	`<span class="label label-info"><i class="fa ${icon}"></i> ${name}</span>`;

const ROW = {
	Id: 101,
	Uniquid: 'u-101',
	Sender: '815',
	Betreff: 'Fahrt &amp; Kosten &quot;Q1&quot;',
	Papierkorb: 'nein',
	private: 25,
	WeitereEmpfaenger: badge('fa-users', 'Q1 Mathematik'),
	empf: [
		badge('fa-user', 'Muster, Max'),
		badge('fa-child', 'Kim'),
		badge('fa-user-circle', 'Eltern Kim')
	],
	SenderName: badge('fa-user', 'Muster, Max (MUS)'),
	kuerzel: 'MUS',
	Datum: '16.10.2026 11:58',
	// 09:58 UTC is 11:58 in Berlin summer time.
	DatumUnix: unix('2026-10-16T09:58:00Z'),
	unread: 2
};

const headers = (...rows: unknown[]) =>
	JSON.stringify({ total: rows.length, rows: JSON.stringify(rows) });

describe('headers', () => {
	test('reads a conversation with badges, entities and a Berlin timestamp', () => {
		const { drift, details } = driftLog();
		expect(parseHeaders(headers(ROW), plain, drift)).toEqual([
			{
				id: 'u-101',
				subject: 'Fahrt & Kosten "Q1"',
				sender: { name: 'Muster, Max (MUS)', role: 'teacher' },
				senderCode: 'MUS',
				recipients: [
					{ name: 'Muster, Max', role: 'teacher' },
					{ name: 'Kim', role: 'student' },
					{ name: 'Eltern Kim', role: 'parent' }
				],
				otherRecipients: [{ name: 'Q1 Mathematik', role: 'group' }],
				recipientCount: 25,
				sentAt: '2026-10-16T11:58',
				hidden: false,
				unread: 2
			}
		]);
		expect(details).toEqual([]);
	});

	test('reads winter time and relative dates without a timestamp', () => {
		const now = Date.parse('2026-12-19T10:00:00Z');
		const list = parseHeaders(
			headers(
				{ ...ROW, DatumUnix: unix('2026-12-01T07:05:00Z') },
				{ ...ROW, DatumUnix: undefined, Datum: 'heute 08:30' },
				{ ...ROW, DatumUnix: null, Datum: 'gestern 23:59' },
				{ ...ROW, DatumUnix: undefined, Datum: '01.03.2026 07:00' }
			),
			plain,
			undefined,
			now
		);
		expect(list.map(({ sentAt }) => sentAt)).toEqual([
			'2026-12-01T08:05',
			'2026-12-19T08:30',
			'2026-12-18T23:59',
			'2026-03-01T07:00'
		]);
	});

	test('reads empty lists, blank recipients and hidden conversations', () => {
		expect(parseHeaders('{"total":0,"rows":""}', plain)).toEqual([]);
		expect(parseHeaders('{"total":0}', plain)).toEqual([]);
		const { drift, details } = driftLog();
		const [row] = parseHeaders(
			headers({
				...ROW,
				Papierkorb: 'ja',
				empf: '',
				WeitereEmpfaenger: null,
				unread: undefined,
				kuerzel: ''
			}),
			plain,
			drift
		);
		expect([
			row?.hidden,
			row?.recipients,
			row?.otherRecipients,
			row?.unread,
			row?.senderCode
		]).toEqual([true, [], [], 0, null]);
		expect(details).toEqual([]);
	});

	test('reports drift for unreadable fields and fails rows without an id', () => {
		const { drift, details } = driftLog();
		const [row] = parseHeaders(
			headers({ ...ROW, Papierkorb: '?', DatumUnix: 0, Datum: 'bald', private: 'viele' }),
			plain,
			drift
		);
		expect([row?.hidden, row?.sentAt, row?.recipientCount]).toEqual([false, null, 0]);
		expect(details).toEqual([
			'A message header has an unreadable date.',
			'A message header has no recipient count.',
			'A message header has an unknown hidden flag.'
		]);
		expect(failureCode(() => parseHeaders(headers({ ...ROW, Uniquid: '' }), plain))).toBe(
			'LAYOUT_CHANGED'
		);
		expect(failureCode(() => parseHeaders('{"total":1,"rows":"{}"}', plain))).toBe(
			'LAYOUT_CHANGED'
		);
		expect(failureCode(() => parseHeaders('<html>', plain))).toBe('LAYOUT_CHANGED');
	});

	test('fails a list that claims rows but sends none, or has no readable total', () => {
		expect(parseHeaders('{"total":"0","rows":""}', plain)).toEqual([]);
		for (const body of [
			'{"total":5}',
			'{"total":5,"rows":""}',
			'{"total":5,"rows":null}',
			'{"total":"5","rows":[]}',
			'{"rows":""}',
			'{"total":"viele","rows":""}',
			'{"total":-1,"rows":""}',
			'{"total":1.5,"rows":""}'
		]) {
			expect([body, failureCode(() => parseHeaders(body, plain))]).toEqual([
				body,
				'LAYOUT_CHANGED'
			]);
		}
	});
});

const ROOT = {
	Id: 101,
	Uniquid: 'u-101',
	Sender: '815',
	SenderArt: 'Betreuer',
	username: 'Max Muster',
	SenderName: badge('fa-user', 'Muster, Max'),
	Betreff: 'Fahrt &amp; Kosten',
	Datum: 'heute 07:45',
	Inhalt: 'Hallo &amp; willkommen,<br />\r\nbitte --fett-- &lt;b&gt;lesen&lt;/b&gt;.<br>Danke',
	own: false,
	ungelesen: false,
	private: 25,
	Papierkorb: 'nein',
	groupOnly: 'nein',
	privateAnswerOnly: 'nein',
	noAnswerAllowed: 'nein',
	AntwortAufAusgeblendeteNachricht: false,
	empf: [badge('fa-child', 'Kim')],
	WeitereEmpfaenger: badge('fa-users', 'Q1 Mathematik'),
	statistik: { teilnehmer: 24, betreuer: 1, eltern: 0 },
	reply: [
		{
			Id: 102,
			Sender: '900',
			SenderArt: 'Teilnehmer',
			username: 'Kim',
			Datum: 'gestern 18:00',
			Inhalt: 'Ok',
			own: true,
			ungelesen: true
		}
	]
};

// 2026-12-19 00:30 in Berlin is still the 18th in UTC.
const TIME = unix('2026-12-18T23:30:00Z');

const read = (root: unknown, extra: Record<string, unknown> = {}) =>
	JSON.stringify({
		error: '',
		own: false,
		time: TIME,
		options: {},
		userId: '900',
		UserTyp: 'Teilnehmer',
		message: JSON.stringify(root),
		...extra
	});

describe('thread', () => {
	test('reads the first message and its replies as clean text', () => {
		const { drift, details } = driftLog();
		expect(parseThread(read(ROOT), plain, drift)).toEqual({
			id: 'u-101',
			subject: 'Fahrt & Kosten',
			messages: [
				{
					id: '101',
					sender: { name: 'Max Muster', role: 'teacher' },
					senderId: '815',
					own: false,
					unread: false,
					sentAt: '2026-12-19T07:45',
					body: 'Hallo & willkommen,\nbitte --fett-- <b>lesen</b>.\nDanke'
				},
				{
					id: '102',
					sender: { name: 'Kim', role: 'student' },
					senderId: '900',
					own: true,
					unread: true,
					sentAt: '2026-12-18T18:00',
					body: 'Ok'
				}
			],
			statistics: { teachers: 1, students: 24, parents: 0 },
			recipients: [{ name: 'Kim', role: 'student' }],
			otherRecipients: [{ name: 'Q1 Mathematik', role: 'group' }],
			permissions: {
				canReply: true,
				canReplyAll: true,
				canReplyPrivately: true,
				privateReplyOnlyTo: null,
				allowStudentToStudent: false,
				hiddenBySender: false
			},
			viewerId: '900',
			refreshCursor: String(TIME)
		});
		expect(details).toEqual([]);
		expect(parseThread(read(ROOT, { userId: undefined }), plain).viewerId).toBeNull();
	});

	test('derives reply permissions the way the portal page does', () => {
		const rules = (root: Record<string, unknown>, extra?: Record<string, unknown>) =>
			parseThread(read({ ...ROOT, ...root }, extra), plain).permissions;
		expect(rules({ privateAnswerOnly: 'ja' })).toEqual({
			canReply: true,
			canReplyAll: false,
			canReplyPrivately: false,
			privateReplyOnlyTo: '815',
			allowStudentToStudent: false,
			hiddenBySender: false
		});
		// The sender of a private-answer conversation still replies to everyone.
		expect(rules({ privateAnswerOnly: 'ja', own: true })).toMatchObject({
			canReplyAll: true,
			privateReplyOnlyTo: null
		});
		expect(rules({ groupOnly: 'ja' })).toMatchObject({
			canReplyAll: true,
			canReplyPrivately: false
		});
		expect(rules({ noAnswerAllowed: 'ja' })).toMatchObject({ canReply: false, canReplyAll: false });
		expect(rules({ noAnswerAllowed: 'ja' }, { userId: '815' })).toMatchObject({ canReply: true });
		expect(rules({ Papierkorb: 'ja' })).toMatchObject({ canReply: false, hiddenBySender: true });
		expect(rules({ Papierkorb: 'ja', AntwortAufAusgeblendeteNachricht: 'on' })).toMatchObject({
			canReply: true,
			hiddenBySender: true
		});
		expect(rules({}, { ToolOptions: { AllowSuSToSuSMessages: 'on' } })).toMatchObject({
			allowStudentToStudent: true
		});
	});

	test('offers a student private replies to other students only when the school allows it', () => {
		const rules = (root: Record<string, unknown>, extra?: Record<string, unknown>) =>
			parseThread(read({ ...ROOT, ...root }, extra), plain).permissions;
		const student = { Sender: '816', SenderArt: 'Teilnehmer' };
		const fromStudents = {
			...student,
			reply: [{ ...ROOT.reply[0], ...student, Id: 103, own: false }]
		};
		// Only other students wrote, and the setting is off: no private-reply arrow anywhere.
		expect(rules(fromStudents)).toMatchObject({
			canReply: true,
			canReplyAll: true,
			canReplyPrivately: false,
			allowStudentToStudent: false
		});
		expect(rules(fromStudents, { ToolOptions: { AllowSuSToSuSMessages: 'on' } })).toMatchObject({
			canReplyPrivately: true,
			allowStudentToStudent: true
		});
		// Teachers and parents see the arrow on students' messages either way.
		expect(rules(fromStudents, { UserTyp: 'Betreuer' })).toMatchObject({ canReplyPrivately: true });
		// A teacher's reply in the conversation is still a private target for the student.
		const withTeacher = {
			...student,
			reply: [{ ...ROOT.reply[0], Id: 104, Sender: '815', SenderArt: 'Betreuer', own: false }]
		};
		expect(rules(withTeacher)).toMatchObject({ canReplyPrivately: true });
		// Your own messages are never a private target.
		expect(rules({ own: true, reply: [] })).toMatchObject({ canReplyPrivately: false });
	});

	test('reports unknown and foreign conversations as not found', () => {
		expect(failureCode(() => parseThread('{"error":"-1"}', plain))).toBe('NOT_FOUND');
		expect(failureCode(() => parseThread('{"back":false}', plain))).toBe('NOT_FOUND');
		expect(failureCode(() => parseThread(read(ROOT, { time: undefined }), plain))).toBe(
			'LAYOUT_CHANGED'
		);
		expect(failureCode(() => parseThread(read({ ...ROOT, Id: null }), plain))).toBe(
			'LAYOUT_CHANGED'
		);
	});

	test('reads replies after a cursor', () => {
		const update = parseThreadUpdate(
			JSON.stringify({ time: TIME + 60, reply: JSON.stringify(ROOT.reply) }),
			plain
		);
		expect(update.cursor).toBe(String(TIME + 60));
		expect(update.messages.map(({ id, sentAt }) => [id, sentAt])).toEqual([
			['102', '2026-12-18T18:00']
		]);
		expect(parseThreadUpdate(JSON.stringify({ time: '17', reply: '' }), plain)).toEqual({
			cursor: '17',
			messages: []
		});
		for (const update of [{ time: '17' }, { time: '17', reply: null }, { time: '17', reply: [] }]) {
			expect(failureCode(() => parseThreadUpdate(JSON.stringify(update), plain))).toBe(
				'LAYOUT_CHANGED'
			);
		}
	});
});

describe('recipients and groups', () => {
	test('maps recipient types to roles and pages by 30', () => {
		const { drift, details } = driftLog();
		const body = JSON.stringify({
			total_count: 31,
			incomplete_results: false,
			items: [
				{ id: 'l-1', text: 'Muster, Max', type: 'lul' },
				{ id: 's-2', text: 'Kim &amp; Co', type: 'sus' },
				{ id: 'p-3', text: 'Eltern', type: 'ps' },
				{ id: 'g-4', text: 'Q1 Mathematik', type: 'lgsus' },
				{ id: 'x-5', text: 'Unbekannt', type: 'zz' },
				{ id: '', text: 'ohne id', type: 'sus' }
			]
		});
		expect(parseRecipients(body, 1, drift)).toEqual({
			recipients: [
				{ id: 'l-1', name: 'Muster, Max', role: 'teacher' },
				{ id: 's-2', name: 'Kim & Co', role: 'student' },
				{ id: 'p-3', name: 'Eltern', role: 'parent' },
				{ id: 'g-4', name: 'Q1 Mathematik', role: 'group' },
				{ id: 'x-5', name: 'Unbekannt', role: null }
			],
			total: 31,
			more: true
		});
		expect(details).toEqual([
			'A recipient has the unknown type "zz".',
			'A recipient search result has no id or name.'
		]);
		expect(parseRecipients(JSON.stringify({ total_count: 31 }), 2)).toEqual({
			recipients: [],
			total: 31,
			more: false
		});
	});

	test('reads group member names and passes refusals on', () => {
		expect(parseGroupMembers('{"back":true,"names":["Kim","Muster, Max"]}')).toEqual([
			'Kim',
			'Muster, Max'
		]);
		expect(parseGroupMembers('{"back":true,"names":{"1":"Kim"}}')).toEqual(['Kim']);
		expect(failureCode(() => parseGroupMembers('{"back":false,"error":"Keine Rechte"}'))).toBe(
			'PORTAL_ERROR'
		);
		expect(failureCode(() => parseGroupMembers('{"names":[]}'))).toBe('LAYOUT_CHANGED');
	});
});

describe('helpers', () => {
	test('reads the unread count', () => {
		const page = (inside: string) =>
			`<h1><button id="unreadBtn" class="btn">${inside}<span class="fa fa-envelope-open-o"></span></button> Unterhaltungen</h1>`;
		expect(parseUnreadCount(page(' 4 '))).toBe(4);
		expect(parseUnreadCount(page(''))).toBe(0);
		const { drift, details } = driftLog();
		expect(parseUnreadCount('<h1>Unterhaltungen</h1>', drift)).toBe(0);
		expect(parseUnreadCount(page('viele'), drift)).toBe(0);
		expect(details).toEqual([
			'The messages page shows no unread count.',
			'The unread count is not a number.'
		]);
	});

	test('decodes entities but keeps tags and whitespace as text', () => {
		expect(decodeEntities('a &lt;b&gt; <i>x</i>\n  &amp;&uuml;')).toBe('a <b> <i>x</i>\n  &ü');
		expect(berlin(Date.parse('2026-03-29T01:30:00Z'))).toEqual({
			date: '2026-03-29',
			time: '03:30'
		});
	});
});

describe('app', () => {
	let state: string;
	let secret: Buffer;

	beforeAll(async () => {
		const { fetch } = fakeFetch(portalRoutes());
		state = (
			await createPortal({ fetch }).login({
				schoolId: 1234,
				username: 'max',
				password: 'geheim!pw'
			})
		).exportState();
		secret = Buffer.from(JSON.parse(state).secret, 'base64');
	});

	function connect(...routes: Route[]) {
		const seen: Drift[] = [];
		const fake = fakeFetch(...routes);
		const portal = createPortal({ fetch: fake.fetch, onDrift: (drift) => void seen.push(drift) });
		return { ...fake, seen, api: portal.restore(state).open(messages) };
	}

	const form = (body: string | null) => Object.fromEntries(new URLSearchParams(body ?? ''));
	const open = (sealed: string | undefined) =>
		new TextDecoder().decode(unseal(sealed ?? '', secret) ?? new Uint8Array());
	const json = (value: unknown) =>
		reply(200, JSON.stringify(value), { 'content-type': 'text/plain; charset=UTF-8' });

	async function caught(work: Promise<unknown>): Promise<RanzenError> {
		try {
			await work;
		} catch (error) {
			if (isRanzenError(error)) return error;
			throw error;
		}
		throw new Error('Expected a RanzenError');
	}

	test('lists conversations from the sealed rows', async () => {
		const { api, sent } = connect(() =>
			json({ total: 1, rows: seal(JSON.stringify([ROW]), secret) })
		);
		const [row] = await api.list({ filter: 'hidden' });
		expect(row?.subject).toBe('Fahrt & Kosten "Q1"');
		expect([sent[0]?.method, sent[0]?.url]).toEqual(['POST', PAGE]);
		expect(form(sent[0]?.body ?? null)).toEqual({
			a: 'headers',
			getType: 'unvisibleOnly',
			last: '0'
		});
		expect((await caught(api.list({ filter: 'trash' as 'all' }))).code).toBe('INVALID_OPTION');
		const broken = connect(() => json({ total: 1, rows: seal('[]', Buffer.alloc(46)) }));
		expect((await caught(broken.api.list())).code).toBe('DECRYPT_FAILED');
	});

	test('reads the unread count from the page', async () => {
		const { api, sent } = connect(() =>
			reply(200, '<button id="unreadBtn"> 3 </button>', { 'content-type': 'text/html' })
		);
		expect(await api.unreadCount()).toBe(3);
		expect([sent[0]?.method, sent[0]?.url]).toEqual(['GET', PAGE]);
	});

	test('opens and refreshes a thread with a sealed id', async () => {
		const { api, sent } = connect(({ body }) => {
			const { a, uniqid } = form(body);
			if (open(uniqid) !== 'u-101') return json({ error: '-1' });
			if (a === 'read')
				return json(JSON.parse(read(ROOT, { message: seal(JSON.stringify(ROOT), secret) })));
			return json({ time: TIME + 30, reply: seal(JSON.stringify(ROOT.reply), secret) });
		});
		const thread = await api.thread('u-101');
		expect(thread.messages).toHaveLength(2);
		const update = await api.refresh('u-101', { since: thread.refreshCursor });
		expect(update).toMatchObject({ cursor: String(TIME + 30), messages: [{ id: '102' }] });
		expect(form(sent[1]?.body ?? null)).toMatchObject({ a: 'refresh', last: String(TIME) });
		expect((await caught(api.thread('u-999'))).code).toBe('NOT_FOUND');
		expect((await caught(api.refresh('u-101', { since: ' ' }))).code).toBe('INVALID_OPTION');
	});

	test('searches recipients and lists group members', async () => {
		const { api, sent } = connect(({ method, body }) =>
			method === 'GET'
				? json({ total_count: 1, items: [{ id: 'g-4', text: 'Q1', type: 'k' }] })
				: json(
						form(body).q === 'g-4' ? { back: true, names: ['Kim'] } : { back: false, error: 'Nein' }
					)
		);
		expect((await api.searchRecipients(' Q1 ', { page: 2 })).recipients).toEqual([
			{ id: 'g-4', name: 'Q1', role: 'group' }
		]);
		expect(sent[0]?.url).toBe(`${PAGE}?a=searchRecipt&q=Q1&page=2`);
		expect(await api.groupMembers('g-4')).toEqual(['Kim']);
		const refused = await caught(api.groupMembers('g-5'));
		expect(refused.failure).toEqual({ code: 'PORTAL_ERROR', notice: 'Nein' });
		expect((await caught(api.searchRecipients('Q'))).code).toBe('INVALID_OPTION');
		expect((await caught(api.searchRecipients('Q1', { page: 0 }))).code).toBe('INVALID_OPTION');
	});

	test('sends a new conversation as the form serializes it', async () => {
		const { api, sent } = connect(() => json({ back: true, data: 'u-202' }));
		const result = await api.send({
			to: ['l-1', 'g-4'],
			subject: 'Frage',
			body: 'Zeile 1\nZeile 2',
			groupOnly: true,
			allowReplies: false
		});
		expect(result).toEqual({ id: 'u-202' });
		const { a, c } = form(sent[0]?.body ?? null);
		expect(a).toBe('newmessage');
		expect(JSON.parse(open(c))).toEqual([
			{ name: 'to[]', value: 'l-1' },
			{ name: 'to[]', value: 'g-4' },
			{ name: 'subject', value: 'Frage' },
			{ name: 'text', value: 'Zeile 1\nZeile 2' },
			{ name: 'groupOnly', value: 'ja' },
			{ name: 'noAnswerAllowed', value: 'ja' }
		]);
	});

	test('fails a send the portal did not confirm', async () => {
		const answers: [string, Record<string, unknown>][] = [
			['false', { code: 'PORTAL_ERROR', notice: '' }],
			[
				'{"back":false,"error":"Kein Empfänger"}',
				{ code: 'PORTAL_ERROR', notice: 'Kein Empfänger' }
			],
			['{"error":"-1"}', { code: 'PORTAL_ERROR', notice: '' }],
			['{"error":true}', { code: 'PORTAL_ERROR', notice: '' }],
			['{"error":{"message":"denied"}}', { code: 'PORTAL_ERROR', notice: '' }],
			['{"error":["denied"]}', { code: 'PORTAL_ERROR', notice: '' }],
			['null', { code: 'LAYOUT_CHANGED' }],
			['[]', { code: 'LAYOUT_CHANGED' }],
			['"ok"', { code: 'LAYOUT_CHANGED' }]
		];
		for (const [answer, failure] of answers) {
			const { api } = connect(() =>
				reply(200, answer, { 'content-type': 'text/plain; charset=UTF-8' })
			);
			const message = { to: ['l-1'], subject: 'Frage', body: 'Hallo!' };
			expect([answer, (await caught(api.send(message))).failure]).toEqual([
				answer,
				expect.objectContaining(failure)
			]);
			expect([
				answer,
				(await caught(api.reply({ thread: 'u-101', body: 'Danke!' }))).failure
			]).toEqual([answer, expect.objectContaining(failure)]);
		}
		// An empty error is no error.
		const { api } = connect(() => json({ back: true, error: '', data: 'u-203' }));
		expect(await api.send({ to: ['l-1'], subject: 'Frage', body: 'Hallo!' })).toEqual({
			id: 'u-203'
		});
		await api.reply({ thread: 'u-101', body: 'Danke!' });
	});

	test('refuses incomplete messages without a request', async () => {
		const { api, sent } = connect(() => json({ back: true }));
		const messagesToRefuse = [
			{ to: [], subject: 'a', body: 'b' },
			{ to: [' '], subject: 'a', body: 'b' },
			{ to: ['l-1'], subject: ' ', body: 'b' },
			{ to: ['l-1'], subject: 'a', body: '' }
		];
		for (const message of messagesToRefuse) {
			expect((await caught(api.send(message))).code).toBe('INVALID_OPTION');
		}
		expect((await caught(api.reply({ thread: '', body: 'x' }))).code).toBe('INVALID_OPTION');
		expect((await caught(api.reply({ thread: 'u-1', body: ' ' }))).code).toBe('INVALID_OPTION');
		expect((await caught(api.hide(''))).code).toBe('INVALID_OPTION');
		expect(sent).toHaveLength(0);
	});

	test('replies and passes refused input on as a portal notice', async () => {
		const { api, sent } = connect(({ body }) => {
			const data = JSON.parse(open(form(body).c));
			return data.to === 'all'
				? json({ back: true })
				: reply(422, JSON.stringify({ title: 'Fehler', detail: 'Nicht erlaubt.' }), {
						'content-type': 'application/json'
					});
		});
		await api.reply({ thread: 'u-101', body: 'Danke!' });
		expect(JSON.parse(open(form(sent[0]?.body ?? null).c))).toEqual({
			to: 'all',
			message: 'Danke!',
			replyToMsg: 'u-101'
		});
		const refused = await caught(api.reply({ thread: 'u-101', body: 'Nur du', to: '815' }));
		expect([refused.failure, refused.message]).toEqual([
			{ code: 'PORTAL_ERROR', notice: 'Nicht erlaubt.' },
			'The portal refused the request.'
		]);
	});

	test('hides and unhides conversations', async () => {
		const { api, sent } = connect(({ body }) =>
			reply(200, form(body).uniqid === 'u-101' ? 'true' : 'false')
		);
		await api.hide('u-101');
		await api.unhide('u-101');
		expect(sent.map(({ body }) => form(body))).toEqual([
			{ a: 'deleteAll', uniqid: 'u-101' },
			{ a: 'recycleMsg', uniqid: 'u-101' }
		]);
		expect((await caught(api.hide('u-1'))).code).toBe('PORTAL_ERROR');
		expect((await caught(api.unhide('u-1'))).code).toBe('PORTAL_ERROR');
	});
});
