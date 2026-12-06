// ../core/gh.ts
var ROUTES = [
	["POST", /^issues$/],
	["PATCH", /^issues\/\d+$/],
	["POST", /^issues\/\d+\/comments$/],
	["POST", /^milestones$/],
	["PATCH", /^milestones\/\d+$/]
];
/** Is this REST call allowed? Paths are relative to the repo ("issues/12"). */
var allowed = (method, path) => ROUTES.some(([m, re]) => m === method && re.test(path));
/** GraphQL: reads, plus the one mutation that pins the crew board. */
var allowedQuery = (q) => /^\s*query\b/.test(q) || /^\s*mutation PinBoard\(\$id: ID!\) \{ pinIssue\(input: \{issueId: \$id\}\) \{ issue \{ number \} \} \}\s*$/.test(q);
var GitHubError = class extends Error {
	status;
	constructor(message, status = 0) {
		super(message);
		this.status = status;
	}
};
function friendly(status, text) {
	if (status === 401) return "GitHub sign-in has expired. Ask Claude to sign you in to GitHub again.";
	if (status === 403 && /rate limit/i.test(text)) return "GitHub says too many requests for now. Try again in a few minutes.";
	if (status === 403 || status === 404) return "GitHub refused this: your account may not have write access to this repo.";
	if (status === 422 && /"field":\s*"assignees?"/.test(text)) return "GitHub can only assign people who have access to this repo. Check their GitHub login in crew.json, or invite them to the repo.";
	if (status === 422) return `GitHub could not save that: ${(/"message":\s*"([^"]+)"/.exec(text)?.[1] || "it did not accept the change").slice(0, 160)}.`;
	return `GitHub did not answer (${status || "offline"}). Try again in a moment.`;
}
function github(token, repo, f = fetch, api = "https://api.github.com") {
	const headers = {
		authorization: `Bearer ${token}`,
		accept: "application/vnd.github+json",
		"x-github-api-version": "2022-11-28",
		"user-agent": "crew-dashboard",
		"content-type": "application/json"
	};
	const call = async (method, url, body) => {
		let res;
		try {
			res = await f(url, {
				method,
				headers,
				body: JSON.stringify(body)
			});
		} catch {
			throw new GitHubError(friendly(0, ""));
		}
		const text = await res.text();
		if (!res.ok) throw new GitHubError(friendly(res.status, text), res.status);
		return text ? JSON.parse(text) : null;
	};
	return {
		async graphql(query, variables = {}) {
			if (!allowedQuery(query)) throw new GitHubError("crew blocked a GitHub call it does not allow.");
			const out = await call("POST", `${api}/graphql`, {
				query,
				variables
			});
			if (out?.errors?.length && !out.data) throw new GitHubError(`GitHub: ${String(out.errors[0].message).slice(0, 160)}`);
			return out.data;
		},
		async rest(method, path, body) {
			if (!allowed(method, path)) throw new GitHubError("crew blocked a GitHub call it does not allow.");
			return call(method, `${api}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/${path}`, body);
		}
	};
}
var NOTE_MAX = 4e3;
var ACTIVE = [
	"doing",
	"paused",
	"review"
];
/** A real calendar date in strict YYYY-MM-DD form (rejects 2026-02-30, 2026-2-3, " 2026-01-01"). */
function isDate(s) {
	if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const [y, m, d] = s.split("-").map(Number);
	const t = new Date(Date.UTC(y, m - 1, d));
	return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
var daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
var nameIn = (ctx, login) => login ? ctx.team.find((m) => m.login === login)?.name || `${login} (former member)` : "nobody";
var inTeam = (ctx, login) => ctx.team.some((m) => m.login === login);
/** Can this person do this? Always gives a plain reason when not. */
function can(actor, action, task, ctx, to) {
	const yes = {
		ok: true,
		reason: ""
	};
	if (task && task.state === "done" && action !== "postNote") return {
		ok: false,
		reason: "This task is done, so it can’t be changed."
	};
	if (actor.role === "lead") return yes;
	const owner = task?.assignee ?? null;
	const ownerName = nameIn(ctx, owner);
	switch (action) {
		case "postNote": return yes;
		case "create": return to == null || to === actor.login ? yes : {
			ok: false,
			reason: "Members can add tasks for themselves or leave them unassigned. Ask a lead to assign someone else."
		};
		case "take":
			if (!task) return {
				ok: false,
				reason: "No task."
			};
			return owner === null ? yes : owner === actor.login ? {
				ok: false,
				reason: "This is already yours."
			} : {
				ok: false,
				reason: `This is ${ownerName}’s task.`
			};
		case "handoff": return owner === actor.login ? yes : {
			ok: false,
			reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can hand it on.` : "Nobody has this task yet."
		};
		case "assign":
			if (owner === actor.login) return yes;
			if (owner === null && to === actor.login) return yes;
			if (owner === null) return {
				ok: false,
				reason: "Only a lead can give a free task to someone else. You can take it yourself."
			};
			return {
				ok: false,
				reason: `This is ${ownerName}’s task. Only ${ownerName} or a lead can change who has it.`
			};
		case "setDue":
			if (owner === actor.login) return yes;
			return {
				ok: false,
				reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change its date.` : "Only a lead can set a date on a free task."
			};
		case "setPhase":
		case "editPlan": return {
			ok: false,
			reason: "Only a lead can change the plan."
		};
	}
}
var find = (tasks, n) => tasks.find((t) => t.number === n) || null;
var replace = (tasks, next) => tasks.map((t) => t.number === next.number ? next : t);
var stamp = (ctx) => ctx.now || ctx.today;
var withHistory = (t, ctx, text, by, to) => ({
	...t,
	history: [...t.history || [], {
		when: stamp(ctx),
		text,
		by,
		...to ? { to } : {}
	}]
});
/** The state work goes into when it changes hands: doing pauses, a task with an open PR stays in review. */
var handedOn = (t) => t.state === "doing" ? "paused" : t.state === "review" && !t.pr ? "paused" : t.state;
/** Is a request still good? Only while the person who sent it still has the task and it isn't done. */
function offerCurrent(t, ctx) {
	return Boolean(t.offer && t.state !== "done" && t.offer.from === t.assignee && inTeam(ctx, t.offer.to) && inTeam(ctx, t.offer.from));
}
/** Requests that went out of date (the task moved on, or someone left the team) are dropped. */
function voidOffers(tasks, ctx) {
	return tasks.map((t) => t.offer && !offerCurrent(t, ctx) ? {
		...t,
		offer: void 0
	} : t);
}
/** One warning for a due date, used by every change that sets one. */
function dueWarning(due, phase, today) {
	if (!due) return void 0;
	if (daysBetween(today, due) < 0) return "That date is already past, so the task shows as overdue.";
	if (phase && daysBetween(phase.due, due) > 0) return `That is after the “${phase.title}” deadline.`;
}
/**
* Change who has a task.
* - Handing your own task to someone else only sends them a request: nobody gets work dumped on them.
*   It stays yours until they accept (respondOffer).
* - Taking a free task, giving yours up, or a lead assigning work happen straight away.
* - Work already in progress needs a confirm, then pauses so the next person continues from the handoff.
*/
function assign(tasks, n, to, actor, ctx, confirmed = false) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	if (t.state === "done") return {
		ok: false,
		error: "This task is done, so it can’t be changed."
	};
	if (to !== null && !inTeam(ctx, to)) return {
		ok: false,
		error: `${to} isn’t on this team.`
	};
	if (to === t.assignee) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const action = t.assignee === null && to === actor.login ? "take" : t.assignee === actor.login && actor.role !== "lead" ? "handoff" : "assign";
	const allowed = can(actor, action, t, ctx, to);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (action === "handoff" && to !== null) {
		if (t.offer?.to === to) return {
			ok: true,
			value: tasks,
			activity: "",
			unchanged: true
		};
		if (t.offer) return {
			ok: false,
			error: `You already asked ${nameIn(ctx, t.offer.to)} to take this. Cancel that request first.`
		};
		const activity = `asked ${nameIn(ctx, to)} to take #${n}`;
		return {
			ok: true,
			value: replace(tasks, withHistory({
				...t,
				offer: {
					to,
					from: actor.login,
					when: ctx.today
				}
			}, ctx, `asked {to} to take #${n}`, actor.login, to)),
			activity,
			warning: `It stays yours until ${nameIn(ctx, to)} accepts.`
		};
	}
	const inProgress = t.assignee !== null && ACTIVE.includes(t.state);
	const from = nameIn(ctx, t.assignee);
	if (inProgress && !confirmed) return {
		ok: false,
		confirmTitle: "Change who has this task?",
		confirmYes: "Yes, change it",
		confirm: to === null ? `${t.assignee === actor.login ? "You have" : `${from} has`} work in progress on #${n}. Unassigning pauses it, so whoever picks it up continues from the last handoff.` : `${from} has work in progress on #${n}. ${nameIn(ctx, to)} will continue from the last handoff, and the task is paused until they start.`
	};
	const state = inProgress ? handedOn(t) : t.state;
	const activity = action === "take" ? `took #${n} ${t.title}` : to === null ? `unassigned #${n} ${t.title}` : to === actor.login ? `took over #${n} ${t.title}` : `assigned #${n} to ${nameIn(ctx, to)}`;
	const words = action === "take" ? `took #${n}` : to === null ? `unassigned #${n}` : to === actor.login ? `took over #${n}` : `assigned #${n} to {to}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			assignee: to,
			state,
			offer: void 0
		}, ctx, words, actor.login, to && to !== actor.login ? to : null)),
		activity
	};
}
/** The person asked answers a request: accept takes the task over, decline leaves it with its owner. */
function respondOffer(tasks, n, accept, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	if (!t.offer) return {
		ok: false,
		error: "There is no request on this task any more."
	};
	if (t.offer.to !== actor.login) return {
		ok: false,
		error: `Only ${nameIn(ctx, t.offer.to)} can answer this request.`
	};
	if (t.state === "done") return {
		ok: false,
		error: "This task is done, so it can’t be changed."
	};
	const from = nameIn(ctx, t.offer.from);
	if (!accept) {
		const activity = `said no to taking #${n} from ${from}`;
		return {
			ok: true,
			value: replace(tasks, withHistory({
				...t,
				offer: void 0
			}, ctx, `said no to taking #${n} from {to}`, actor.login, t.offer.from)),
			activity
		};
	}
	if (!offerCurrent(t, ctx)) return {
		ok: false,
		error: "This request is out of date: the task changed since it was sent."
	};
	const state = t.assignee !== null && ACTIVE.includes(t.state) ? handedOn(t) : t.state;
	const activity = `took over #${n} from ${from}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			assignee: actor.login,
			state,
			offer: void 0
		}, ctx, `took over #${n} from {to}`, actor.login, t.offer.from)),
		activity
	};
}
/** Whoever sent a request (or a lead) can take it back before it is answered. */
function cancelOffer(tasks, n, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	if (!t.offer) return {
		ok: false,
		error: "There is no request on this task any more."
	};
	if (t.offer.from !== actor.login && actor.role !== "lead") return {
		ok: false,
		error: `Only ${nameIn(ctx, t.offer.from)} or a lead can cancel this request.`
	};
	const activity = `cancelled the request for ${nameIn(ctx, t.offer.to)} to take #${n}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			offer: void 0
		}, ctx, `cancelled the request for {to} to take #${n}`, actor.login, t.offer.to)),
		activity
	};
}
function setDue(tasks, n, due, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	if (due !== null && !isDate(due)) return {
		ok: false,
		error: "That isn’t a real date."
	};
	const allowed = can(actor, "setDue", t, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (due === t.due) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const warning = dueWarning(due, ctx.phases.find((p) => p.number === t.phase), ctx.today);
	const activity = due ? `set #${n} due ${due}` : `cleared the date on #${n}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			due
		}, ctx, activity, actor.login)),
		activity,
		warning
	};
}
function setPhase(tasks, n, phase, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	const ph = ctx.phases.find((p) => p.number === phase);
	if (!ph) return {
		ok: false,
		error: "That phase doesn’t exist."
	};
	const allowed = can(actor, "setPhase", t, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (phase === t.phase) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const warning = t.due && daysBetween(ph.due, t.due) > 0 ? `Its date is after the “${ph.title}” deadline.` : void 0;
	const activity = `moved #${n} to ${ph.title}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			phase
		}, ctx, activity, actor.login)),
		activity,
		warning
	};
}
var cleanTitle = (s) => typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "";
function createTask(tasks, input, actor, ctx) {
	const title = cleanTitle(input.title);
	if (!title) return {
		ok: false,
		error: "Give the task a title."
	};
	if (title.length > 120) return {
		ok: false,
		error: `Keep the title under 120 characters.`
	};
	if (input.assignee !== null && !inTeam(ctx, input.assignee)) return {
		ok: false,
		error: `${input.assignee} isn’t on this team.`
	};
	const allowed = can(actor, "create", null, ctx, input.assignee);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	const phase = ctx.phases.find((p) => p.number === input.phase);
	if (!phase && (input.phase !== 0 || ctx.phases.length)) return {
		ok: false,
		error: "Pick a phase."
	};
	if (input.due !== null && !isDate(input.due)) return {
		ok: false,
		error: "That isn’t a real date."
	};
	const number = tasks.reduce((m, t) => Math.max(m, t.number), 0) + 1;
	const warning = dueWarning(input.due, phase, ctx.today);
	const task = {
		number,
		title,
		assignee: input.assignee,
		due: input.due,
		phase: phase?.number ?? 0,
		area: input.area || "site",
		state: "todo",
		createdBy: actor.login,
		checklist: [],
		history: [{
			when: stamp(ctx),
			text: "created it",
			by: actor.login
		}]
	};
	return {
		ok: true,
		value: [...tasks, task],
		activity: `added #${number} ${title}`,
		warning
	};
}
function postNote(notes, input, actor, tasks, ctx) {
	const raw = typeof input.text === "string" ? input.text.replace(/\r\n?/g, "\n").trim() : "";
	if (!raw) return {
		ok: false,
		error: "Write something first."
	};
	if (raw.length > 4e3) return {
		ok: false,
		error: `Notes can be up to ${NOTE_MAX} characters.`
	};
	if (input.to !== "all" && !inTeam(ctx, input.to)) return {
		ok: false,
		error: "Pick who the note is for."
	};
	if (input.to === actor.login) return {
		ok: false,
		error: "Pick someone else, or Everyone."
	};
	if (input.about?.startsWith("branch:")) {
		const b = input.about.slice(7);
		const known = ctx.branches || tasks.map((t) => t.branch).filter(Boolean);
		if (!b || !known.includes(b)) return {
			ok: false,
			error: "That branch doesn’t exist."
		};
	} else if (input.about) {
		const n = /^#(\d+)$/.exec(input.about);
		const t = n ? find(tasks, Number(n[1])) : null;
		if (!t || t.state === "done") return {
			ok: false,
			error: "That task isn’t open."
		};
	}
	const [first, ...rest] = raw.split("\n");
	const title = first.length > 90 ? first.slice(0, 89).trimEnd() + "…" : first;
	const text = (first.length > 90 ? first + "\n" : "") + rest.join("\n").trim();
	return {
		ok: true,
		value: [{
			id: `n${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
			kind: "note",
			who: actor.login,
			to: input.to,
			about: input.about || void 0,
			title,
			text: text.trim(),
			ago: 0
		}, ...notes],
		activity: `left a note${input.to === "all" ? "" : ` for ${nameIn(ctx, input.to)}`}`
	};
}
/** A lead adds a phase (a GitHub milestone): a title, a deadline and a one-line goal. */
function createPhase(phases, input, actor, ctx) {
	const allowed = can(actor, "editPlan", null, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	const title = cleanTitle(input.title);
	if (!title) return {
		ok: false,
		error: "Give the phase a name."
	};
	if (title.length > 120) return {
		ok: false,
		error: `Keep the name under 120 characters.`
	};
	if (phases.some((p) => p.title.toLowerCase() === title.toLowerCase())) return {
		ok: false,
		error: "There is already a phase with that name."
	};
	if (!isDate(input.due)) return {
		ok: false,
		error: "Pick a deadline."
	};
	const goal = cleanTitle(input.goal);
	if (goal.length > 280) return {
		ok: false,
		error: `Keep the goal under 280 characters.`
	};
	const number = phases.reduce((m, p) => Math.max(m, p.number), 0) + 1;
	const warning = daysBetween(ctx.today, input.due) < 0 ? "That deadline is already past." : void 0;
	return {
		ok: true,
		value: [...phases, {
			number,
			title,
			due: input.due,
			goal
		}],
		activity: `added the phase ${title}`,
		warning
	};
}
// ../core/markers.ts
var ONE = /<!--\s*crew:([a-z][a-z-]*)((?:\s+[^\s>]+)*)\s*-->/;
var ALL = new RegExp(ONE.source, "g");
function parse(m) {
	const attrs = {};
	let arg;
	for (const part of (m[2] || "").trim().split(/\s+/).filter(Boolean)) {
		const eq = part.indexOf("=");
		if (eq < 1) {
			arg ??= part;
			continue;
		}
		try {
			attrs[part.slice(0, eq)] = decodeURIComponent(part.slice(eq + 1));
		} catch {}
	}
	return {
		kind: m[1],
		attrs,
		...arg ? { arg } : {}
	};
}
/** The first crew marker in a text, or null. */
function readMarker(text) {
	const m = ONE.exec(text || "");
	return m ? parse(m) : null;
}
function readMarkers(text) {
	return [...(text || "").matchAll(ALL)].map(parse);
}
/** Write a marker. Logins lose a leading @; every value is encoded. */
function marker(kind, attrs = {}, arg) {
	const parts = Object.entries(attrs).filter(([, v]) => v !== void 0 && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
	return `<!-- crew:${kind}${arg ? " " + arg : ""}${parts.length ? " " + parts.join(" ") : ""} -->`;
}
/** Text with every crew marker taken out, for showing to people. */
var stripMarkers = (text) => text.replace(ALL, "").replace(/\n{3,}/g, "\n\n").trim();
var login = (v) => (v || "").replace(/^@/, "");
var DUE_LINE = /^[ \t]*<!--\s*crew:due(?:\s[^>]*)?-->[ \t]*\r?\n?/m;
function readDue(body) {
	const m = readMarkers(body).find((x) => x.kind === "due");
	const v = m?.arg || m?.attrs.date;
	return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
/** The body with only its due line changed (added, replaced or removed). Everything else stays byte for byte. */
function writeDue(body, due) {
	const b = body || "";
	const line = due ? `<!-- crew:due ${due} -->` : "";
	if (DUE_LINE.test(b)) return b.replace(DUE_LINE, line ? line + "\n" : "");
	return line ? `${line}\n${b}` : b;
}
function readChecklist(body) {
	return [...(body || "").matchAll(/^\s*[-*] \[( |x|X)\] (.+)$/gm)].map((m) => ({
		text: m[2].trim(),
		done: m[1] !== " "
	}));
}
// ../core/snapshot.ts
var PALETTE = [
	"#8fb8e8",
	"#9fd0b4",
	"#d9a6c4",
	"#e0c08a",
	"#7fd3d6",
	"#b8d08f",
	"#ee9a86",
	"#cfd6df"
];
var BOARD_LABEL = "crew:board";
var STATE_LABELS = [
	"doing",
	"paused",
	"crew:review"
];
var QUERY = `query Snapshot($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { ... on Commit { history(first: 20) { nodes { messageHeadline committedDate author { user { login } } } } } } }
    crew: object(expression: "HEAD:crew.json") { ... on Blob { text } }
    plan: object(expression: "HEAD:docs/plan.md") { ... on Blob { text } }
    refs(refPrefix: "refs/heads/", first: 100) { nodes { name } }
    milestones(first: 50, states: [OPEN, CLOSED]) { nodes { number title description dueOn state createdAt } }
    issues(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title body state createdAt updatedAt closedAt
      author { login }
      assignees(first: 5) { nodes { login } }
      labels(first: 20) { nodes { name } }
      milestone { number }
      comments(last: 60) { nodes { databaseId body createdAt author { login } reactions(content: EYES, first: 10) { nodes { user { login } } } } }
      timelineItems(last: 30, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, MILESTONED_EVENT, CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT]) { nodes {
        __typename
        ... on AssignedEvent { createdAt actor { login } assignee { ... on User { login } } }
        ... on UnassignedEvent { createdAt actor { login } assignee { ... on User { login } } }
        ... on MilestonedEvent { createdAt actor { login } milestoneTitle }
        ... on ClosedEvent { createdAt actor { login } }
        ... on ReopenedEvent { createdAt actor { login } }
        ... on LabeledEvent { createdAt actor { login } label { name } }
      } }
    } }
    pullRequests(first: 50, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title isDraft headRefName body createdAt updatedAt
      author { login }
      reviewDecision
      reviewRequests(first: 5) { nodes { requestedReviewer { ... on User { login } } } }
      files(first: 60) { nodes { path } }
      commits(last: 5) { nodes { commit { messageHeadline committedDate statusCheckRollup { state contexts(first: 20) { nodes {
        __typename ... on CheckRun { name conclusion status } ... on StatusContext { context state }
      } } } } } }
    } }
  }
}`;
var lower = (s) => (s || "").toLowerCase();
var minutesAgo = (iso, now) => Math.max(0, Math.round((now - Date.parse(iso)) / 6e4));
function agoWords(iso, now) {
	const m = minutesAgo(iso, now);
	if (m < 60) return `${m} min ago`;
	if (m < 1440) return `${Math.round(m / 60)} h ago`;
	const d = Math.round(m / 1440);
	return `${d} day${d === 1 ? "" : "s"} ago`;
}
/** The issue a branch is for: crew names branches login/12-short-name. */
var issueOfBranch = (branch) => Number(/^[^/]+\/(\d+)-/.exec(branch)?.[1]) || null;
var ownerOfBranch = (branch) => /^([^/]+)\/\d+-/.exec(branch)?.[1] || null;
var closes = (body) => Number(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i.exec(body || "")?.[1]) || null;
function checksOf(rollup) {
	const s = rollup?.state;
	if (!s) return "passing";
	if (s === "SUCCESS") return "passing";
	if (s === "PENDING" || s === "EXPECTED") return "running";
	return "failing";
}
function checkList(rollup) {
	return (rollup?.contexts?.nodes || []).map((c) => {
		if (c.__typename === "CheckRun") return {
			name: c.name,
			state: c.status !== "COMPLETED" ? "running" : [
				"SUCCESS",
				"NEUTRAL",
				"SKIPPED"
			].includes(c.conclusion) ? "passing" : "failing"
		};
		return {
			name: c.context,
			state: c.state === "SUCCESS" ? "passing" : c.state === "PENDING" || c.state === "EXPECTED" ? "running" : "failing"
		};
	});
}
function parseConfig(text) {
	if (!text) return null;
	try {
		const c = JSON.parse(text);
		if (!c || !Array.isArray(c.people)) return null;
		const people = c.people.filter((p) => p && typeof p.github === "string" && /^[A-Za-z0-9-]{1,39}$/.test(p.github)).map((p) => ({
			name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 40) : p.github,
			github: p.github,
			area: p.area
		}));
		const leads = Array.isArray(c.leads) ? c.leads.filter((l) => typeof l === "string") : void 0;
		return {
			mainBranch: typeof c.mainBranch === "string" ? c.mainBranch : "main",
			people,
			leads,
			staleDays: Number(c.staleDays) > 0 ? Number(c.staleDays) : 2
		};
	} catch {
		return null;
	}
}
/** Leads come from crew.json's leads list. With no list (older setups), everyone on the team is a lead. */
function membersOf(cfg) {
	const leads = cfg.leads ? new Set(cfg.leads.map(lower)) : null;
	return cfg.people.map((p) => ({
		login: p.github,
		name: p.name,
		role: !leads || leads.has(lower(p.github)) ? "lead" : "member"
	}));
}
async function readSnapshot(gh, repo, now = Date.now()) {
	return buildSnapshot(await gh.graphql(QUERY, {
		owner: repo.owner,
		name: repo.name
	}), repo, now);
}
function buildSnapshot(data, repo, now = Date.now()) {
	const r = data.repository;
	const me = data.viewer.login;
	const today = (/* @__PURE__ */ new Date(now - new Date(now).getTimezoneOffset() * 6e4)).toISOString().slice(0, 10);
	const problems = [];
	const cfg = parseConfig(r.crew?.text);
	if (!cfg) problems.push("This repo has no crew.json on its main branch yet, so nobody shows as a teammate. Ask Claude to set up crew.");
	const members = cfg ? membersOf(cfg) : [];
	const team = new Map(members.map((m) => [lower(m.login), m]));
	const canon = (l) => l ? team.get(lower(l))?.login || l : null;
	const isTeam = (l) => Boolean(l && team.has(lower(l)));
	const isLead = (l) => Boolean(l && team.get(lower(l))?.role === "lead");
	if (cfg && !isTeam(me)) problems.push(`You (${me}) aren't in this repo's crew.json, so you can look but not change anything. Ask a lead to add you.`);
	const phases = (r.milestones?.nodes || []).map((m) => {
		const due = m.dueOn ? String(m.dueOn).slice(0, 10) : "";
		const made = String(m.createdAt || "").slice(0, 10);
		return {
			number: m.number,
			title: m.title,
			due,
			goal: m.description || "",
			...made && (!due || made <= due) ? { start: made } : {}
		};
	});
	const raw = {
		issues: /* @__PURE__ */ new Map(),
		config: cfg
	};
	const prsRaw = r.pullRequests?.nodes || [];
	const issues = r.issues?.nodes || [];
	const boardIssue = issues.find((i) => i.state === "OPEN" && i.labels.nodes.some((l) => l.name === "crew:board") && isTeam(i.author?.login));
	if (issues.length >= 100) problems.push("Showing the 100 most recently changed issues only.");
	const prFor = (n) => prsRaw.find((p) => issueOfBranch(p.headRefName) === n || closes(p.body) === n);
	const tasks = [];
	const activity = [];
	const notes = [];
	for (const i of issues) {
		if (i.labels.nodes.some((l) => l.name === "crew:board")) continue;
		const labels = i.labels.nodes.map((l) => l.name);
		const assignees = i.assignees.nodes.map((a) => canon(a.login));
		raw.issues.set(i.number, {
			body: i.body || "",
			labels,
			assignees,
			milestone: i.milestone?.number ?? null,
			updatedAt: i.updatedAt,
			state: i.state,
			title: i.title
		});
		const pr = prFor(i.number);
		const state = i.state === "CLOSED" ? "done" : labels.includes("crew:review") || pr && !pr.isDraft ? "review" : labels.includes("doing") ? "doing" : labels.includes("paused") ? "paused" : "todo";
		if (state === "done" && i.closedAt && now - Date.parse(i.closedAt) > 2592e6) continue;
		const history = [{
			when: i.createdAt,
			text: "created it",
			by: canon(i.author?.login) || void 0
		}];
		for (const e of i.timelineItems?.nodes || []) {
			const by = canon(e.actor?.login) || void 0;
			const who = canon(e.assignee?.login);
			if (e.__typename === "AssignedEvent" && who) history.push(who === by ? {
				when: e.createdAt,
				text: `took #${i.number}`,
				by
			} : {
				when: e.createdAt,
				text: `assigned #${i.number} to {to}`,
				by,
				to: who
			});
			else if (e.__typename === "UnassignedEvent" && who) history.push(who === by ? {
				when: e.createdAt,
				text: `gave up #${i.number}`,
				by
			} : {
				when: e.createdAt,
				text: `unassigned {to} from #${i.number}`,
				by,
				to: who
			});
			else if (e.__typename === "MilestonedEvent") history.push({
				when: e.createdAt,
				text: `moved #${i.number} to ${e.milestoneTitle}`,
				by
			});
			else if (e.__typename === "ClosedEvent") history.push({
				when: e.createdAt,
				text: `marked #${i.number} done`,
				by
			});
			else if (e.__typename === "ReopenedEvent") history.push({
				when: e.createdAt,
				text: `reopened #${i.number}`,
				by
			});
			else if (e.__typename === "LabeledEvent" && STATE_LABELS.includes(e.label?.name)) history.push({
				when: e.createdAt,
				text: e.label.name === "doing" ? `started #${i.number}` : e.label.name === "paused" ? `paused #${i.number}` : `put #${i.number} up for review`,
				by
			});
		}
		let offer;
		for (const c of i.comments?.nodes || []) {
			const m = readMarker(c.body);
			const author = canon(c.author?.login);
			if (!m || !isTeam(author)) continue;
			if (m.kind === "offer" && lower(login(m.attrs.from)) === lower(author) && isTeam(login(m.attrs.to))) {
				offer = {
					to: canon(login(m.attrs.to)),
					from: author,
					when: String(c.createdAt).slice(0, 10)
				};
				history.push({
					when: c.createdAt,
					text: `asked {to} to take #${i.number}`,
					by: author,
					to: offer.to
				});
			} else if (m.kind === "answer" && offer && lower(offer.to) === lower(author)) {
				history.push({
					when: c.createdAt,
					text: m.attrs.v === "accept" ? `took over #${i.number} from {to}` : `said no to taking #${i.number} from {to}`,
					by: author,
					to: offer.from
				});
				offer = void 0;
			} else if (m.kind === "cancel" && offer && (lower(offer.from) === lower(author) || isLead(author))) {
				history.push({
					when: c.createdAt,
					text: `cancelled the request for {to} to take #${i.number}`,
					by: author,
					to: offer.to
				});
				offer = void 0;
			}
		}
		history.sort((a, b) => a.when.localeCompare(b.when));
		for (const h of history.slice(1)) if (h.by) activity.push({
			who: h.by,
			kind: "task",
			text: h.text.replace("{to}", team.get(lower(h.to))?.name || h.to || ""),
			ago: minutesAgo(h.when, now)
		});
		const area = labels.find((l) => l.startsWith("area:"))?.slice(5) || "";
		tasks.push({
			number: i.number,
			title: i.title,
			assignee: assignees[0] || null,
			due: readDue(i.body),
			phase: i.milestone?.number ?? 0,
			area,
			state,
			createdBy: canon(i.author?.login) || void 0,
			body: stripMarkers(i.body || "").replace(/^\s*[-*] \[( |x|X)\] .+$/gm, "").trim(),
			checklist: readChecklist(i.body),
			history,
			branch: pr?.headRefName,
			pr: pr?.number,
			offer,
			updatedAt: i.updatedAt,
			...assignees.length > 1 ? { shared: assignees } : {}
		});
	}
	for (const c of boardIssue?.comments?.nodes || []) {
		const m = readMarker(c.body);
		const who = canon(c.author?.login);
		if (!m || m.kind !== "note" || !isTeam(who)) continue;
		const to = m.attrs.to === "all" ? "all" : canon(login(m.attrs.to)) || "all";
		const [first = "", ...rest] = stripMarkers(c.body).split("\n");
		const kind = m.attrs.kind === "handoff" || m.attrs.kind === "decision" ? m.attrs.kind : "note";
		notes.push({
			id: String(c.databaseId),
			kind,
			who,
			to,
			about: m.attrs.about || void 0,
			title: first.trim().slice(0, 90) || "Note",
			text: rest.join("\n").trim(),
			ago: minutesAgo(c.createdAt, now),
			...m.attrs.by === "claude" ? { claude: true } : {}
		});
		activity.push({
			who,
			kind: kind === "handoff" ? "handoff" : "note",
			text: kind === "handoff" ? "left a handoff" : `left a note${to === "all" ? "" : ` for ${team.get(lower(to))?.name || to}`}`,
			ago: minutesAgo(c.createdAt, now)
		});
	}
	notes.sort((a, b) => a.ago - b.ago);
	const prs = [];
	const detail = {};
	const people = /* @__PURE__ */ new Map();
	members.forEach((m, idx) => people.set(lower(m.login), {
		login: m.login,
		name: m.name,
		role: m.role,
		colour: PALETTE[idx % PALETTE.length],
		state: "idle",
		lastPush: "",
		issue: null,
		area: [].concat(cfg.people[idx].area || []).join(", "),
		files: [],
		pr: null,
		lastCommit: null,
		avatar: `https://avatars.githubusercontent.com/${encodeURIComponent(m.login)}?size=80`
	}));
	const staleMs = (cfg?.staleDays || 2) * 864e5;
	for (const p of prsRaw) {
		const by = canon(ownerOfBranch(p.headRefName)) && isTeam(ownerOfBranch(p.headRefName)) ? canon(ownerOfBranch(p.headRefName)) : canon(p.author?.login) || p.author?.login || "?";
		const last = p.commits?.nodes?.at(-1)?.commit;
		const checks = checksOf(last?.statusCheckRollup);
		const reviewer = canon(p.reviewRequests?.nodes?.map((n) => n.requestedReviewer?.login).find(Boolean)) || null;
		const review = p.reviewDecision === "APPROVED" ? "approved" : p.reviewDecision === "CHANGES_REQUESTED" ? "changes" : "waiting";
		prs.push({
			number: p.number,
			title: p.title,
			by,
			draft: p.isDraft,
			checks,
			review,
			reviewer
		});
		activity.push({
			who: by,
			kind: "pr",
			text: `opened PR #${p.number}, ${p.title}`,
			ago: minutesAgo(p.createdAt, now)
		});
		const person = people.get(lower(by));
		if (!person || person.pr) continue;
		const n = issueOfBranch(p.headRefName) || closes(p.body);
		const task = tasks.find((t) => t.number === n);
		const pushed = last?.committedDate || p.updatedAt;
		person.pr = {
			number: p.number,
			checks,
			draft: p.isDraft
		};
		person.issue = n ? {
			number: n,
			title: task?.title || p.title
		} : {
			number: p.number,
			title: p.title
		};
		person.files = (p.files?.nodes || []).map((f) => f.path);
		person.lastCommit = last ? {
			message: last.messageHeadline,
			when: agoWords(last.committedDate, now)
		} : null;
		person.lastPush = `pushed ${agoWords(pushed, now)}`;
		person.state = task?.state === "paused" ? "paused" : now - Date.parse(pushed) > staleMs ? "stale" : "working";
		detail[person.login] = {
			body: task?.body || stripMarkers(p.body || "") || "No description.",
			commits: (p.commits?.nodes || []).slice().reverse().map((c) => ({
				message: c.commit.messageHeadline,
				when: agoWords(c.commit.committedDate, now)
			})),
			checks: checkList(last?.statusCheckRollup)
		};
	}
	for (const t of tasks) {
		const person = t.assignee ? people.get(lower(t.assignee)) : null;
		if (!person || person.issue || ![
			"doing",
			"paused",
			"review"
		].includes(t.state)) continue;
		person.issue = {
			number: t.number,
			title: t.title
		};
		person.state = t.state === "paused" ? "paused" : "working";
		person.lastPush = t.updatedAt ? `updated ${agoWords(t.updatedAt, now)}` : "";
		detail[person.login] = {
			body: t.body || "No description.",
			commits: [],
			checks: []
		};
	}
	for (const p of people.values()) detail[p.login] ??= {
		body: "",
		commits: [],
		checks: []
	};
	const clashes = [];
	const list = [...people.values()].filter((p) => p.state !== "paused");
	list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
		for (const f of a.files) if (b.files.includes(f)) clashes.push({
			a: a.login,
			b: b.login,
			file: f
		});
	}));
	for (const c of r.defaultBranchRef?.target?.history?.nodes || []) {
		const who = canon(c.author?.user?.login);
		if (who) activity.push({
			who,
			kind: "commit",
			text: c.messageHeadline,
			ago: minutesAgo(c.committedDate, now)
		});
	}
	activity.sort((a, b) => a.ago - b.ago);
	return {
		snap: {
			repo,
			me: canon(me) || me,
			today,
			team: [...people.values()],
			tasks: voidOffers(tasks, {
				today,
				team: members,
				phases
			}),
			notes,
			phases,
			prs,
			clashes,
			detail,
			activity: activity.slice(0, 40),
			planDoc: r.plan?.text || "",
			branches: (r.refs?.nodes || []).map((b) => b.name),
			board: boardIssue?.number ?? null,
			problems
		},
		raw
	};
}
// ../core/actions.ts
var onTasks = (b, r) => r.ok ? {
	...r,
	value: {
		...b,
		tasks: r.value
	}
} : r;
/** Run one action on a board. Never changes the input. */
function runAction(a, b, actor, ctx, confirmed = false) {
	switch (a.name) {
		case "assign": return onTasks(b, assign(b.tasks, a.n, a.to, actor, ctx, confirmed));
		case "respond": return onTasks(b, respondOffer(b.tasks, a.n, a.accept, actor, ctx));
		case "cancelOffer": return onTasks(b, cancelOffer(b.tasks, a.n, actor, ctx));
		case "setDue": return onTasks(b, setDue(b.tasks, a.n, a.due, actor, ctx));
		case "setPhase": return onTasks(b, setPhase(b.tasks, a.n, a.phase, actor, ctx));
		case "createTask": return onTasks(b, createTask(b.tasks, {
			title: a.title,
			assignee: a.assignee,
			due: a.due,
			phase: a.phase
		}, actor, ctx));
		case "postNote": {
			const r = postNote(b.notes, {
				text: a.text,
				to: a.to,
				about: a.about
			}, actor, b.tasks, ctx);
			return r.ok ? {
				...r,
				value: {
					...b,
					notes: r.value
				}
			} : r;
		}
		case "createPhase": {
			const r = createPhase(b.phases, {
				title: a.title,
				due: a.due,
				goal: a.goal
			}, actor, {
				...ctx,
				phases: b.phases
			});
			return r.ok ? {
				...r,
				value: {
					...b,
					phases: r.value
				}
			} : r;
		}
	}
}
/** Only these shapes are accepted from a page: anything else is refused before any rule runs. */
function parseAction(x) {
	if (!x || typeof x !== "object") return null;
	const o = x;
	const num = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null;
	const str = (v, max) => typeof v === "string" && v.length <= max ? v : null;
	const who = (v) => v === null ? null : typeof v === "string" && /^[A-Za-z0-9-]{1,39}$/.test(v) ? v : void 0;
	const date = (v) => v === null ? null : typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : void 0;
	const n = num(o.n);
	switch (o.name) {
		case "assign": {
			const to = who(o.to);
			return n !== null && to !== void 0 ? {
				name: "assign",
				n,
				to
			} : null;
		}
		case "respond": return n !== null && typeof o.accept === "boolean" ? {
			name: "respond",
			n,
			accept: o.accept
		} : null;
		case "cancelOffer": return n !== null ? {
			name: "cancelOffer",
			n
		} : null;
		case "setDue": {
			const due = date(o.due);
			return n !== null && due !== void 0 ? {
				name: "setDue",
				n,
				due
			} : null;
		}
		case "setPhase": {
			const phase = num(o.phase);
			return n !== null && phase !== null ? {
				name: "setPhase",
				n,
				phase
			} : null;
		}
		case "createTask": {
			const title = str(o.title, 400), assignee = who(o.assignee), due = date(o.due), phase = num(o.phase);
			return title !== null && assignee !== void 0 && due !== void 0 && phase !== null ? {
				name: "createTask",
				title,
				assignee,
				due,
				phase
			} : null;
		}
		case "postNote": {
			const text = str(o.text, 8e3), to = str(o.to, 39), about = o.about === void 0 ? void 0 : str(o.about, 300);
			return text !== null && to !== null && about !== null ? {
				name: "postNote",
				text,
				to,
				...about ? { about } : {}
			} : null;
		}
		case "createPhase": {
			const title = str(o.title, 400), due = date(o.due), goal = str(o.goal ?? "", 1e3);
			return title !== null && typeof due === "string" && goal !== null ? {
				name: "createPhase",
				title,
				due,
				goal
			} : null;
		}
	}
	return null;
}
// ../core/write.ts
var STATE_LABEL = {
	doing: "doing",
	paused: "paused",
	review: "crew:review"
};
var ALL_STATE_LABELS = [
	"doing",
	"paused",
	"crew:review"
];
/** People's text can't carry markers of its own: an HTML comment opener is shown, not hidden. */
var safeText = (s) => s.replace(/<!--/g, "&lt;!--").replace(/-->/g, "--&gt;");
var PIN = "mutation PinBoard($id: ID!) { pinIssue(input: {issueId: $id}) { issue { number } } }";
async function perform(gh, repo, a, opts = {}) {
	const { snap, raw } = await readSnapshot(gh, repo, opts.now);
	if (!raw.config) return {
		ok: false,
		error: "This repo has no crew.json yet, so crew can’t check who may do what."
	};
	const members = membersOf(raw.config);
	const me = members.find((m) => m.login.toLowerCase() === snap.me.toLowerCase());
	if (!me) return {
		ok: false,
		error: `You (${snap.me}) aren’t in this repo’s crew.json. Ask a lead to add you.`
	};
	const actor = {
		login: me.login,
		role: me.role
	};
	const ctx = {
		today: snap.today,
		team: members,
		phases: snap.phases,
		now: new Date(opts.now ?? Date.now()).toISOString(),
		branches: snap.branches
	};
	const n = "n" in a ? a.n : null;
	if (n !== null) {
		const issue = raw.issues.get(n);
		if (!issue) return {
			ok: false,
			error: `#${n} isn’t a task in this repo any more.`
		};
		if (opts.base && opts.base !== issue.updatedAt) return {
			ok: false,
			error: `#${n} changed on GitHub since you opened it. Showing the latest now.`
		};
	}
	const r = runAction(a, {
		tasks: snap.tasks,
		notes: snap.notes,
		phases: snap.phases
	}, actor, ctx, opts.confirmed);
	if (!r.ok) return {
		ok: false,
		error: r.error || r.confirm || "That change isn’t allowed."
	};
	if (r.unchanged) return {
		ok: true,
		activity: ""
	};
	const done = {
		ok: true,
		activity: r.activity,
		...r.warning ? { warning: r.warning } : {}
	};
	switch (a.name) {
		case "createTask": {
			const body = writeDue("", a.due);
			const made = await gh.rest("POST", "issues", {
				title: r.value.tasks.at(-1).title,
				body,
				assignees: a.assignee ? [a.assignee] : [],
				...a.phase ? { milestone: a.phase } : {}
			});
			return {
				...done,
				activity: `added #${made.number} ${made.title}`,
				number: made.number
			};
		}
		case "createPhase": {
			const p = r.value.phases.at(-1);
			await gh.rest("POST", "milestones", {
				title: p.title,
				due_on: `${p.due}T12:00:00Z`,
				description: p.goal
			});
			return done;
		}
		case "postNote": {
			let board = snap.board;
			if (!board) {
				const made = await gh.rest("POST", "issues", {
					title: "crew board",
					labels: [BOARD_LABEL],
					body: `${marker("board")}\nThe team's notes from the crew dashboard live here as comments. Leave this issue open.`
				});
				board = made.number;
				try {
					await gh.graphql(PIN, { id: made.node_id });
				} catch {}
			}
			const note = r.value.notes[0];
			const text = [note.title, note.text].filter(Boolean).join("\n");
			await gh.rest("POST", `issues/${board}/comments`, { body: `${marker("note", {
				kind: "note",
				to: a.to,
				about: a.about
			})}\n${safeText(text)}` });
			return done;
		}
		default: {
			const before = snap.tasks.find((t) => t.number === n);
			const after = r.value.tasks.find((t) => t.number === n);
			const issue = raw.issues.get(n);
			if (a.name === "respond") await gh.rest("POST", `issues/${n}/comments`, { body: `${marker("answer", { v: a.accept ? "accept" : "decline" })}\n${a.accept ? "Accepted: taking this over." : "Said no to taking this over."}` });
			if (a.name === "cancelOffer") await gh.rest("POST", `issues/${n}/comments`, { body: `${marker("cancel")}\nCancelled the request to take this over.` });
			if (after.offer && after.offer.to !== before.offer?.to) {
				const asker = members.find((m) => m.login === after.offer.from)?.name || after.offer.from;
				await gh.rest("POST", `issues/${n}/comments`, { body: `${marker("offer", {
					to: "@" + after.offer.to,
					from: "@" + after.offer.from
				})}\n@${after.offer.to}, ${asker} asked you to take over this task. Answer in the crew dashboard; it stays theirs until you accept.` });
			}
			const patch = issuePatch(before, after, issue);
			if (Object.keys(patch).length) await gh.rest("PATCH", `issues/${n}`, patch);
			return done;
		}
	}
}
/** The fields of one issue that a change touched, and nothing else. Assignees are an exact list, never added to. */
function issuePatch(before, after, issue) {
	const patch = {};
	if (after.assignee !== before.assignee) patch.assignees = after.assignee ? [after.assignee] : [];
	if (after.state !== before.state) {
		const keep = issue.labels.filter((l) => !ALL_STATE_LABELS.includes(l));
		const add = STATE_LABEL[after.state];
		patch.labels = add ? [...keep, add] : keep;
		if (after.state === "done") patch.state = "closed";
		if (before.state === "done") patch.state = "open";
	}
	if (after.due !== before.due) patch.body = writeDue(issue.body, after.due);
	if (after.phase !== before.phase) patch.milestone = after.phase || null;
	return patch;
}
export { GitHubError, QUERY, allowed, allowedQuery, buildSnapshot, github, issuePatch, marker, membersOf, parseAction, parseConfig, perform, readChecklist, readDue, readMarker, readMarkers, readSnapshot, runAction, stripMarkers, writeDue };
