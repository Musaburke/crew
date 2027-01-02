// ../core/gh.ts
var ROUTES = [
	["GET", /^issues\/\d+$/],
	["POST", /^issues$/],
	["PATCH", /^issues\/\d+$/],
	["POST", /^issues\/\d+\/comments$/],
	["POST", /^milestones$/],
	["PATCH", /^milestones\/\d+$/],
	["DELETE", /^milestones\/\d+$/],
	["PATCH", /^issues\/comments\/\d+$/],
	["POST", /^issues\/comments\/\d+\/reactions$/],
	["DELETE", /^issues\/comments\/\d+\/reactions\/\d+$/],
	["GET", /^contents\/docs\/plan\.md(\?ref=[\w./-]+)?$/],
	["GET", /^commits\?path=docs\/plan\.md&per_page=\d{1,3}$/],
	["PUT", /^contents\/docs\/plan\.md$/],
	["GET", /^contents\/crew\.json(\?ref=[\w./-]+)?$/],
	["PUT", /^contents\/crew\.json$/],
	["GET", /^contents\/(plugin\/\.claude-plugin\/plugin|package)\.json\?ref=crew-release-v\d+-\d+-\d+$/],
	["PUT", /^contents\/(plugin\/\.claude-plugin\/plugin|package)\.json$/],
	["POST", /^releases$/],
	["GET", /^pulls\/\d{1,9}$/],
	["GET", /^pulls\/\d{1,9}\/files\?per_page=100$/],
	["GET", /^pulls\?state=open&per_page=100$/],
	["GET", /^commits\/[0-9a-f]{40}\/(check-runs\?per_page=100|status)$/],
	["PUT", /^pulls\/\d{1,9}\/merge$/],
	["GET", /^git\/ref\/heads\/[\w./-]+$/],
	["POST", /^git\/refs$/],
	["POST", /^pulls$/],
	["GET", /^contents\/(\.github\/(workflows\/crew-check\.yml|pull_request_template\.md|ISSUE_TEMPLATE\/task\.md)|AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json|docs\/(contract|decisions|notes|plan)\.md|crew\.json)\?ref=crew-remove-[a-z0-9-]+$/],
	["PUT", /^contents\/(AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json)$/],
	["DELETE", /^contents\/(\.github\/(workflows\/crew-check\.yml|pull_request_template\.md|ISSUE_TEMPLATE\/task\.md)|AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json|docs\/(contract|decisions|notes|plan)\.md|crew\.json)$/],
	["GET", /^labels\?per_page=100$/],
	["DELETE", /^labels\/(doing|paused|area%3Ashared|crew%3A(unreviewed|review|board)|priority%3A(urgent|high|low))$/]
];
/** A new branch or pull request is only ever crew's own crew-plan-*, crew-settings-* or crew-release-* or crew-remove-* branch. */
var PLAN_BRANCH = /^crew-(plan|settings|release|remove)-[a-z0-9-]{1,60}$/;
var RELEASE_BRANCH = /^crew-release-v\d+-\d+-\d+$/;
var REMOVE_BRANCH = /^crew-remove-[a-z0-9-]{1,60}$/;
var VERSION_FILE = /^contents\/(plugin\/\.claude-plugin\/plugin|package)\.json$/;
var MERGE_KEYS = [
	"sha",
	"merge_method",
	"commit_title"
];
var RELEASE_KEYS = [
	"tag_name",
	"target_commitish",
	"name",
	"generate_release_notes"
];
var bodyOk = (method, path, body) => method === "DELETE" && path.startsWith("contents/") || method === "PUT" && /^contents\/(AGENTS\.md|CLAUDE\.md|\.claude\/settings\.json)$/.test(path) ? typeof body?.branch === "string" && REMOVE_BRANCH.test(body.branch) : method === "POST" && path === "git/refs" ? typeof body?.ref === "string" && PLAN_BRANCH.test(body.ref.replace(/^refs\/heads\//, "")) && body.ref.startsWith("refs/heads/") : method === "POST" && path === "pulls" ? typeof body?.head === "string" && PLAN_BRANCH.test(body.head) : method === "PUT" && (path === "contents/docs/plan.md" || path === "contents/crew.json") ? typeof body?.branch === "string" && /^[\w.-]+(\/[\w.-]+)*$/.test(body.branch) && body.branch.length <= 100 && !/\.\.|(^|\/)\.|\.lock$|\/$/.test(body.branch) && (path === "contents/docs/plan.md" ? /^crew-plan-/.test(body.branch) || !/^crew-/.test(body.branch) : /^crew-settings-/.test(body.branch) || !/^crew-/.test(body.branch)) : method === "PUT" && VERSION_FILE.test(path) ? typeof body?.branch === "string" && RELEASE_BRANCH.test(body.branch) : method === "PUT" && /^pulls\/\d+\/merge$/.test(path) ? Boolean(body) && Object.keys(body).every((k) => MERGE_KEYS.includes(k)) && /^[0-9a-f]{40}$/.test(body.sha) && body.merge_method === "squash" && /^Release v\d+\.\d+\.\d+ \(#\d+\)$/.test(String(body.commit_title)) : method === "POST" && path === "releases" ? Boolean(body) && Object.keys(body).every((k) => RELEASE_KEYS.includes(k)) && /^v\d+\.\d+\.\d+$/.test(body.tag_name) && body.name === body.tag_name && /^[0-9a-f]{40}$/.test(body.target_commitish) && body.generate_release_notes === true : true;
/** Is this REST call allowed? Paths are relative to the repo ("issues/12"). */
var allowed = (method, path, body) => ROUTES.some(([m, re]) => m === method && re.test(path)) && bodyOk(method, path, body);
/** Going live touches crew's own releases: never any other repo, whatever a page or a bug asks for. */
var releaseRoute = (path, body) => path === "releases" || /^pulls(\/\d+(\/files)?(\?|$)|\?)/.test(path) || /^pulls\/\d+\/merge$/.test(path) || /^commits\/[0-9a-f]{40}\//.test(path) || VERSION_FILE.test(path.replace(/\?.*$/, "")) || path === "git/refs" && /^refs\/heads\/crew-release-/.test(String(body?.ref)) || path === "pulls" && /^crew-release-/.test(String(body?.head));
var CREW_REPO$1 = {
	owner: "Musaburke",
	name: "crew"
};
var crewRepo = (r) => r.owner.toLowerCase() === CREW_REPO$1.owner.toLowerCase() && r.name.toLowerCase() === CREW_REPO$1.name.toLowerCase();
/** GraphQL: reads, plus the one mutation that pins the crew board. */
var allowedQuery = (q) => /^\s*query\b/.test(q) || /^\s*mutation PinBoard\(\$id: ID!\) \{ pinIssue\(input: \{issueId: \$id\}\) \{ issue \{ number \} \} \}\s*$/.test(q);
/** An ETag sent back by the page: only the shape GitHub gives, so nothing else reaches a request header. */
var cleanTag = (v) => typeof v === "string" && /^(W\/)?"[\w-]{1,128}"$/.test(v) ? v : null;
var GitHubError = class extends Error {
	status;
	constructor(message, status = 0) {
		super(message);
		this.status = status;
	}
};
/** Refusals that have nothing to do with the person's own access: saying "no write access" would send them the wrong way. */
function refused(text) {
	if (/SAML/i.test(text)) return "This organisation uses single sign-on (SAML SSO). Sign in to it on GitHub, then sign in to crew again.";
	if (/archived/i.test(text)) return "This repo is archived on GitHub, so nothing in it can change.";
	return null;
}
function friendly(status, text) {
	if (status === 401) return "GitHub sign-in has expired. Ask Claude to sign you in to GitHub again.";
	if (status === 403 && /rate limit/i.test(text)) return "GitHub says too many requests for now. Try again in a few minutes.";
	if (status === 410) return "Issues are turned off in this repo, and crew keeps its tasks there. A repo admin can turn them on in the repo’s settings on GitHub.";
	if (status === 403 && refused(text)) return refused(text);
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
				...body === void 0 ? {} : { body: JSON.stringify(body) }
			});
		} catch {
			throw new GitHubError(friendly(0, ""));
		}
		let text;
		try {
			text = await res.text();
		} catch {
			throw new GitHubError(friendly(0, ""));
		}
		if (!res.ok) throw new GitHubError(friendly(res.status, text), res.status);
		try {
			return text ? JSON.parse(text) : null;
		} catch {
			throw new GitHubError(`GitHub sent an answer crew couldn’t read (${res.status}). Try again in a moment.`, res.status);
		}
	};
	return {
		async graphql(query, variables = {}) {
			if (!allowedQuery(query)) throw new GitHubError("crew blocked a GitHub call it does not allow.");
			const out = await call("POST", `${api}/graphql`, {
				query,
				variables
			});
			const hidden = out?.data?.repository === null && out.errors?.find((e) => e?.path?.length === 1 && e.path[0] === "repository");
			if (hidden) throw new GitHubError(...hidden.type === "NOT_FOUND" ? ["You can’t see that repo: it was renamed, deleted or is private, or crew isn’t installed on it.", 404] : [refused(String(hidden.message)) || `GitHub: ${String(hidden.message).slice(0, 160)}`, 403]);
			if (out?.errors?.length && !out.data) throw new GitHubError(`GitHub: ${String(out.errors[0].message).slice(0, 160)}`);
			return out.data;
		},
		async rest(method, path, body) {
			if (!allowed(method, path, body) || releaseRoute(path, body) && !crewRepo(repo)) throw new GitHubError("crew blocked a GitHub call it does not allow.");
			return call(method, `${api}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/${path}`, body);
		},
		async changed(etag) {
			const url = `${api}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues?state=all&sort=updated&direction=desc&per_page=1`;
			let res;
			try {
				res = await f(url, {
					method: "GET",
					headers: {
						...headers,
						...etag ? { "if-none-match": etag } : {}
					}
				});
			} catch {
				throw new GitHubError(friendly(0, ""));
			}
			if (res.status === 304) return {
				changed: false,
				etag
			};
			const text = await res.text().catch(() => "");
			if (!res.ok) throw new GitHubError(friendly(res.status, text), res.status);
			return {
				changed: true,
				etag: res.headers.get("etag")
			};
		}
	};
}
// ../core/logic.ts
var LEVELS = [
	"urgent",
	"high",
	"low"
];
var levelWord = {
	urgent: "Urgent",
	high: "High",
	normal: "Normal",
	low: "Low"
};
var IDEA_LABEL = "idea";
var NOTE_MAX = 4e3;
var STATES = [
	"todo",
	"doing",
	"paused",
	"review",
	"done"
];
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
	if (task && task.state === "done" && action !== "postNote") {
		if (action === "setState") return actor.role === "lead" ? yes : {
			ok: false,
			reason: "Only a lead can reopen a done task."
		};
		return {
			ok: false,
			reason: "This task is done, so it can’t be changed."
		};
	}
	if (actor.role === "lead") return yes;
	const owner = task?.assignee ?? null;
	const ownerName = nameIn(ctx, owner);
	const runs = ownsTask(task, actor.login);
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
			return owner === null ? yes : runs ? {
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
			if (runs) return yes;
			return {
				ok: false,
				reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change its date.` : "Only a lead can set a date on a free task."
			};
		case "setLevel":
			if (runs) return yes;
			return {
				ok: false,
				reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change how urgent it is.` : "Only a lead can set how urgent a free task is."
			};
		case "setState":
		case "tick":
			if (runs) return yes;
			return {
				ok: false,
				reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can ${action === "tick" ? "tick its checklist" : "change its status"}.` : "Nobody has this task yet. Take it first."
			};
		case "editTask":
			if (runs) return yes;
			return {
				ok: false,
				reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can edit it.` : "Only a lead can edit a free task. Take it first."
			};
		case "setHelpers":
			if (runs) return yes;
			return {
				ok: false,
				reason: owner ? `This is ${ownerName}’s task. Only ${ownerName} or a lead can change who works on it with them.` : "Give the task an owner first."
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
/** Whoever may run a task: its owner, or a helper the owner made equal. */
var ownsTask = (t, login) => Boolean(t && login && (t.assignee === login || (t.equal || []).includes(login)));
/** Who takes a task over if its owner steps off while others help: a helper with the owner's rights first, then the
* first helper. Null when nobody (on the team) helps. */
function heirOf(t, ctx) {
	if (!t.assignee) return null;
	const helpers = (t.helpers || []).filter((h) => inTeam(ctx, h));
	return (t.equal || []).find((h) => helpers.includes(h)) || helpers[0] || null;
}
/** When someone becomes the owner they stop being a helper; with no owner left, nobody helps. */
function withoutHelper(t, owner) {
	if (owner === null) return {
		helpers: void 0,
		equal: void 0
	};
	const helpers = (t.helpers || []).filter((h) => h !== owner);
	const equal = (t.equal || []).filter((h) => h !== owner);
	return {
		helpers: helpers.length ? helpers : void 0,
		equal: equal.length ? equal : void 0
	};
}
/** Change a task's title, description and checklist (ticks kept as given). */
function editTask(tasks, n, input, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	const allowed = can(actor, "editTask", t, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	const title = cleanTitle(input.title);
	if (!title) return {
		ok: false,
		error: "Give the task a title."
	};
	if (title.length > 120) return {
		ok: false,
		error: `Keep the title under 120 characters.`
	};
	const body = (input.body || "").replace(/\r\n?/g, "\n").trim();
	if (body.length > 4e3) return {
		ok: false,
		error: `Keep the description under ${NOTE_MAX} characters.`
	};
	const checklist = input.checklist.map((i) => {
		const note = cleanTitle(i.note);
		return {
			text: cleanTitle(i.text),
			done: Boolean(i.done),
			...note ? { note } : {}
		};
	}).filter((i) => i.text);
	if (checklist.length > 30) return {
		ok: false,
		error: `Up to 30 checklist items.`
	};
	if (checklist.some((i) => i.text.length > 200)) return {
		ok: false,
		error: `Keep each checklist item under 200 characters.`
	};
	if (checklist.some((i) => (i.note || "").length > 300)) return {
		ok: false,
		error: `Keep each step's description under 300 characters.`
	};
	if (title === t.title && body === (t.body || "").trim() && JSON.stringify(checklist) === JSON.stringify((t.checklist || []).map((i) => ({
		text: i.text,
		done: i.done,
		...i.note ? { note: i.note } : {}
	})))) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const activity = title !== t.title ? `renamed #${n} to ${title}` : `edited #${n}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			title,
			body,
			checklist
		}, ctx, activity, actor.login)),
		activity
	};
}
/** Who works on a task with its owner, and which of them are equal to the owner. */
function setHelpers(tasks, n, input, actor, ctx, confirmed = false) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	const before = t.helpers || [], beforeEq = t.equal || [];
	const leaving = before.includes(actor.login) && !input.helpers.includes(actor.login) && input.helpers.length === before.length - 1 && input.helpers.every((h) => before.includes(h)) && [...new Set(input.equal)].sort().join() === beforeEq.filter((h) => h !== actor.login).sort().join();
	if (!leaving) {
		const allowed = can(actor, "setHelpers", t, ctx);
		if (!allowed.ok) return {
			ok: false,
			error: allowed.reason
		};
	} else if (t.state === "done") return {
		ok: false,
		error: "This task is done, so it can’t be changed."
	};
	if (!t.assignee) return {
		ok: false,
		error: "Give the task an owner first."
	};
	const helpers = [...new Set(input.helpers)];
	if (helpers.length > 5) return {
		ok: false,
		error: `Up to 5 people can help on one task.`
	};
	for (const h of helpers) {
		if (!inTeam(ctx, h) && !before.includes(h)) return {
			ok: false,
			error: `${h} isn’t on this team.`
		};
		if (h === t.assignee) return {
			ok: false,
			error: `${nameIn(ctx, h)} already owns this task.`
		};
	}
	const equal = [...new Set(input.equal)].filter((h) => helpers.includes(h) && inTeam(ctx, h));
	const added = helpers.filter((h) => !before.includes(h)), gone = before.filter((h) => !helpers.includes(h));
	const madeEq = equal.filter((h) => !beforeEq.includes(h)), unEq = beforeEq.filter((h) => helpers.includes(h) && !equal.includes(h));
	if (!added.length && !gone.length && !madeEq.length && !unEq.length) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const names = (l) => andList(l.map((h) => nameIn(ctx, h)));
	if (gone.length && !confirmed) return leaving ? {
		ok: false,
		confirmTitle: `Leave #${n}?`,
		confirmYes: "Leave task",
		confirm: `You stop helping on #${n} ${t.title}. ${nameIn(ctx, t.assignee)} can add you back.`
	} : {
		ok: false,
		danger: true,
		confirmTitle: `Take ${names(gone)} off #${n}?`,
		confirmYes: "Take off",
		confirm: `${names(gone)} ${gone.length === 1 ? "stops" : "stop"} helping on #${n} ${t.title}. You can add them back later.`
	};
	const activity = [
		added.length && `added ${names(added)} to #${n}`,
		gone.length && (leaving ? `left #${n}` : `took ${names(gone)} off #${n}`),
		madeEq.length && `made ${names(madeEq)} equal on #${n}`,
		unEq.length && `made ${names(unEq)} a helper again on #${n}`
	].filter(Boolean).join(", ");
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			helpers: helpers.length ? helpers : void 0,
			equal: equal.length ? equal : void 0
		}, ctx, activity, actor.login)),
		activity
	};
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
	const heir = to === null ? heirOf(t, ctx) : null;
	if (heir) {
		if (!confirmed) {
			const leaver = t.assignee === actor.login ? "You leave" : `${from} leaves`;
			return {
				ok: false,
				confirmTitle: `Hand #${n} to ${nameIn(ctx, heir)}?`,
				confirmYes: `Yes, ${nameIn(ctx, heir)} takes it`,
				confirm: `${leaver} #${n} and ${nameIn(ctx, heir)} becomes the owner, because they help on it.${inProgress ? " It is paused until they carry on." : ""} To make it free for anyone instead, take the helpers off first.`
			};
		}
		return {
			ok: true,
			value: replace(tasks, withHistory({
				...t,
				...withoutHelper(t, heir),
				assignee: heir,
				state: inProgress ? handedOn(t) : t.state,
				offer: void 0
			}, ctx, `handed #${n} to {to}`, actor.login, heir)),
			activity: `handed #${n} to ${nameIn(ctx, heir)}`
		};
	}
	if (!inProgress && !confirmed && t.assignee !== null && t.assignee !== actor.login) return {
		ok: false,
		danger: true,
		confirmTitle: `Take #${n} off ${from}?`,
		confirmYes: to === null ? "Yes, make it free" : `Yes, give it to ${to === actor.login ? "me" : nameIn(ctx, to)}`,
		confirm: to === null ? `${from} stops owning #${n} ${t.title}, and anyone can pick it up.` : `${from} stops owning #${n} ${t.title}, and ${to === actor.login ? "you take" : `${nameIn(ctx, to)} takes`} it over.`
	};
	if (inProgress && !confirmed) return {
		ok: false,
		danger: true,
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
			...withoutHelper(t, to),
			assignee: to,
			state,
			offer: void 0
		}, ctx, words, actor.login, to && to !== actor.login ? to : null)),
		activity
	};
}
/** The person asked answers a request: accept takes the task over, decline leaves it with its owner. */
function respondOffer(tasks, n, accept, actor, ctx, reason = "") {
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
		const why = cleanTitle(reason);
		if (why.length > 280) return {
			ok: false,
			error: `Keep the reason under 280 characters.`
		};
		const activity = `said no to taking #${n} from ${from}${why ? `: ${why}` : ""}`;
		const declined = {
			by: actor.login,
			from: t.offer.from,
			reason: why,
			when: stamp(ctx)
		};
		return {
			ok: true,
			value: replace(tasks, withHistory({
				...t,
				offer: void 0,
				declined
			}, ctx, `said no to taking #${n} from {to}${why ? `: ${why}` : ""}`, actor.login, t.offer.from)),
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
			...withoutHelper(t, actor.login),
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
function setLevel(tasks, n, level, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	if (level !== null && !LEVELS.includes(level)) return {
		ok: false,
		error: "That isn’t a level."
	};
	const allowed = can(actor, "setLevel", t, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (level === (t.level ?? null)) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const activity = `set #${n} to ${levelWord[level ?? "normal"].toLowerCase()}`;
	const { level: _old, ...rest } = t;
	return {
		ok: true,
		value: replace(tasks, withHistory(level ? {
			...rest,
			level
		} : rest, ctx, activity, actor.login)),
		activity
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
var STATE_WORDS = {
	todo: "set #N back to not started",
	doing: "started #N",
	paused: "paused #N",
	review: "put #N up for review",
	done: "marked #N done"
};
/**
* The owner or a lead changes a task's status. Done closes the issue and asks first if checklist items are left.
* Only a lead reopens a done task.
*/
function setState(tasks, n, state, actor, ctx, confirmed = false) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	if (!STATES.includes(state)) return {
		ok: false,
		error: "That isn’t a status."
	};
	const allowed = can(actor, "setState", t, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (state === t.state) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const left = (t.checklist || []).filter((i) => !i.done).length;
	if (state === "done" && left && !confirmed) return {
		ok: false,
		confirmTitle: `Mark #${n} done?`,
		confirmYes: "Mark done",
		confirm: `${left} checklist item${left === 1 ? " is" : "s are"} not ticked. Mark it done anyway?`
	};
	const words = t.state === "done" ? `reopened #${n}` : STATE_WORDS[state].replace("#N", `#${n}`);
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			state,
			closedAt: state === "done" ? stamp(ctx) : void 0
		}, ctx, words, actor.login)),
		activity: words
	};
}
/** Tick or untick one checklist line (the owner or a lead). Only that line of the issue body changes. */
function tick(tasks, n, index, done, actor, ctx) {
	const t = find(tasks, n);
	if (!t) return {
		ok: false,
		error: `There is no task #${n}.`
	};
	const list = t.checklist || [];
	const item = list[index];
	if (!item) return {
		ok: false,
		error: "That checklist item isn’t there any more."
	};
	const allowed = can(actor, "tick", t, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (item.done === done) return {
		ok: true,
		value: tasks,
		activity: "",
		unchanged: true
	};
	const label = item.text.length > 60 ? item.text.slice(0, 59) + "…" : item.text;
	const activity = `${done ? "ticked" : "unticked"} “${label}” on #${n}`;
	return {
		ok: true,
		value: replace(tasks, withHistory({
			...t,
			checklist: list.map((x, i) => i === index ? {
				...x,
				done
			} : x)
		}, ctx, activity, actor.login)),
		activity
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
	const body = (input.body || "").replace(/\r\n?/g, "\n").trim();
	if (body.length > 4e3) return {
		ok: false,
		error: `Keep the description under ${NOTE_MAX} characters.`
	};
	const checklist = (input.checklist || []).map((x) => cleanTitle(x)).filter(Boolean);
	if (checklist.length > 30) return {
		ok: false,
		error: `Up to 30 checklist items.`
	};
	if (checklist.some((x) => x.length > 200)) return {
		ok: false,
		error: `Keep each checklist item under 200 characters.`
	};
	const helpers = [...new Set(input.helpers || [])];
	if (helpers.length && !input.assignee) return {
		ok: false,
		error: "Pick an owner before adding helpers."
	};
	if (helpers.length > 5) return {
		ok: false,
		error: `Up to 5 people can help on one task.`
	};
	for (const h of helpers) {
		if (!inTeam(ctx, h)) return {
			ok: false,
			error: `${h} isn’t on this team.`
		};
		if (h === input.assignee) return {
			ok: false,
			error: `${nameIn(ctx, h)} already owns this task.`
		};
	}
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
		...helpers.length ? { helpers } : {},
		...body ? { body } : {},
		createdBy: actor.login,
		checklist: checklist.map((text) => ({
			text,
			done: false
		})),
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
	if (input.replyTo) return reply(notes, raw, input.replyTo, actor, ctx);
	const list = [...new Set(recipients(input.to))];
	if (input.to !== "all") {
		if (!list.length || list.some((l) => !inTeam(ctx, l))) return {
			ok: false,
			error: "Pick who the note is for."
		};
		if (list.includes(actor.login)) return {
			ok: false,
			error: "Pick someone else, or Everyone."
		};
		if (list.length > 8) return {
			ok: false,
			error: `Send it to up to 8 people, or to Everyone.`
		};
	}
	const to = input.to === "all" ? "all" : list.join(",");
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
			id: noteId(),
			kind: "note",
			who: actor.login,
			to,
			about: input.about || void 0,
			title,
			text: text.trim(),
			ago: 0
		}, ...notes],
		activity: `left a note${to === "all" ? "" : ` for ${andList(list.map((l) => nameIn(ctx, l)))}`}`
	};
}
/** Who a note is for. `to` is 'all' or logins joined by commas; an empty list means everyone. */
var recipients = (to) => to === "all" ? [] : to.split(",").filter(Boolean);
/** "Amira", "Amira and Priya", "Amira, Priya and Sam". */
var andList = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
var noteId = () => `n${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
/** A reply joins the thread of the note it answers (one level: a reply to a reply joins the same thread). It goes
* to the note's author, or back to whoever the note was for when the author replies. */
function reply(notes, raw, replyTo, actor, ctx) {
	const hit = notes.find((n) => n.id === replyTo);
	const root = hit?.replyTo ? notes.find((n) => n.id === hit.replyTo) : hit;
	if (!root) return {
		ok: false,
		error: "That note isn’t there any more."
	};
	if (root.deleted) return {
		ok: false,
		error: "That note was deleted, so it can’t take replies."
	};
	const others = root.to === "all" ? [] : [root.who, ...recipients(root.to)].filter((l, i, a) => l !== actor.login && inTeam(ctx, l) && a.indexOf(l) === i);
	const to = others.length ? others.join(",") : "all";
	const [first, ...rest] = raw.split("\n");
	const title = first.length > 90 ? first.slice(0, 89).trimEnd() + "…" : first;
	const text = ((first.length > 90 ? first + "\n" : "") + rest.join("\n")).trim();
	return {
		ok: true,
		value: [{
			id: noteId(),
			kind: "note",
			who: actor.login,
			to,
			about: root.about,
			title,
			text,
			ago: 0,
			replyTo: root.id
		}, ...notes],
		activity: `replied to ${root.who === actor.login ? "their own note" : `${nameIn(ctx, root.who)}’s note`}`
	};
}
/** The author or a lead deletes a note. It stays as "deleted note" so its replies keep their place. */
function deleteNote(notes, id, actor, ctx) {
	const n = notes.find((x) => x.id === id);
	if (!n) return {
		ok: false,
		error: "That note isn’t there any more."
	};
	if (n.deleted) return {
		ok: true,
		value: notes,
		activity: "",
		unchanged: true
	};
	if (n.who !== actor.login && actor.role !== "lead") return {
		ok: false,
		error: `Only ${nameIn(ctx, n.who)} or a lead can delete this note.`
	};
	return {
		ok: true,
		value: notes.map((x) => x.id === id ? {
			...x,
			deleted: true,
			deletedBy: actor.login,
			title: "",
			text: "",
			handoff: void 0
		} : x),
		activity: n.who === actor.login ? "deleted a note" : `deleted ${nameIn(ctx, n.who)}’s note`
	};
}
/** Mark a note read or unread for yourself (a 👀 reaction on GitHub). Never edits the note. */
function markRead(notes, id, read, actor) {
	const n = notes.find((x) => x.id === id);
	if (!n || n.deleted) return {
		ok: false,
		error: "That note isn’t there any more."
	};
	if (n.who === actor.login) return {
		ok: false,
		error: "This is your own note."
	};
	if ((n.readBy || []).includes(actor.login) === read) return {
		ok: true,
		value: notes,
		activity: "",
		unchanged: true
	};
	const readBy = read ? [...n.readBy || [], actor.login] : (n.readBy || []).filter((l) => l !== actor.login);
	return {
		ok: true,
		value: notes.map((x) => x.id === id ? {
			...x,
			readBy
		} : x),
		activity: read ? "marked a note read" : "marked a note unread"
	};
}
/** A 👍 on a note: yours to give or take back. */
function react(notes, id, on, actor) {
	const n = notes.find((x) => x.id === id);
	if (!n || n.deleted) return {
		ok: false,
		error: "That note isn’t there any more."
	};
	if ((n.likedBy || []).includes(actor.login) === on) return {
		ok: true,
		value: notes,
		activity: "",
		unchanged: true
	};
	const likedBy = on ? [...n.likedBy || [], actor.login] : (n.likedBy || []).filter((l) => l !== actor.login);
	return {
		ok: true,
		value: notes.map((x) => x.id === id ? {
			...x,
			likedBy
		} : x),
		activity: on ? "gave a note a 👍" : "took back a 👍"
	};
}
var onTeam = (ctx, login) => ctx.team.some((m) => m.login === login);
/** Anyone on the team can add an idea: a title, and a few words on why if they like. */
function addIdea(ideas, input, actor, ctx) {
	if (!onTeam(ctx, actor.login)) return {
		ok: false,
		error: "Only people on the team can add ideas."
	};
	const title = cleanTitle(input.title);
	if (!title) return {
		ok: false,
		error: "Give the idea a title."
	};
	if (title.length > 120) return {
		ok: false,
		error: `Keep the title under 120 characters.`
	};
	const body = typeof input.body === "string" ? input.body.replace(/\r\n?/g, "\n").trim() : "";
	if (body.length > 4e3) return {
		ok: false,
		error: `Keep the details under ${NOTE_MAX} characters.`
	};
	return {
		ok: true,
		value: [{
			number: ideas.reduce((m, x) => Math.max(m, x.number), 0) + 1,
			title,
			body,
			by: actor.login,
			when: stamp(ctx),
			backers: []
		}, ...ideas],
		activity: `added the idea “${title}”`
	};
}
/** Back an idea with a 👍, or take yours back. Your own idea can be backed too: it counts like anyone's. */
function backIdea(ideas, n, on, actor, ctx) {
	if (!onTeam(ctx, actor.login)) return {
		ok: false,
		error: "Only people on the team can back ideas."
	};
	const idea = ideas.find((x) => x.number === n);
	if (!idea) return {
		ok: false,
		error: "That idea isn’t there any more."
	};
	if (idea.backers.includes(actor.login) === on) return {
		ok: true,
		value: ideas,
		activity: "",
		unchanged: true
	};
	const backers = on ? [...idea.backers, actor.login] : idea.backers.filter((l) => l !== actor.login);
	return {
		ok: true,
		value: ideas.map((x) => x.number === n ? {
			...x,
			backers
		} : x),
		activity: on ? `backed the idea #${n}` : `took back a 👍 on #${n}`
	};
}
/** A lead turns an idea into a task: the same issue, now with a phase, maybe an owner and a date. The task follows
* every rule a new task does. */
function makeTask(ideas, tasks, n, input, actor, ctx) {
	const idea = ideas.find((x) => x.number === n);
	if (!idea) return {
		ok: false,
		error: "That idea isn’t there any more."
	};
	if (actor.role !== "lead") return {
		ok: false,
		error: "Only a lead can turn an idea into a task."
	};
	const r = createTask(tasks, input, actor, ctx);
	if (!r.ok) return r;
	const task = {
		...r.value.at(-1),
		number: n,
		createdBy: idea.by,
		history: [{
			when: idea.when,
			text: "added it as an idea",
			by: idea.by
		}, {
			when: stamp(ctx),
			text: `made #${n} a task`,
			by: actor.login
		}]
	};
	return {
		ok: true,
		value: {
			ideas: ideas.filter((x) => x.number !== n),
			tasks: [...tasks, task]
		},
		activity: `made the idea #${n} a task`,
		warning: r.warning
	};
}
/** Not doing it: a lead, or whoever had the idea, closes it with a reason everyone can read. */
function dropIdea(ideas, n, reason, actor, ctx) {
	const idea = ideas.find((x) => x.number === n);
	if (!idea) return {
		ok: false,
		error: "That idea isn’t there any more."
	};
	if (actor.role !== "lead" && idea.by !== actor.login) return {
		ok: false,
		error: "Only a lead, or whoever had the idea, can close it."
	};
	const why = typeof reason === "string" ? reason.replace(/[\u0000-\u001f\u007f]+/g, " ").trim() : "";
	if (why.length > 280) return {
		ok: false,
		error: `Keep the reason under 280 characters.`
	};
	if (actor.role === "lead" && idea.by !== actor.login && !why) return {
		ok: false,
		error: "Say why, so whoever had the idea knows."
	};
	return {
		ok: true,
		value: ideas.filter((x) => x.number !== n),
		activity: `closed the idea #${n}${why ? `: ${why}` : ""}`
	};
}
/** A display name (1–40 characters) and a colour. The GitHub login always shows under the name. */
function checkProfile(input) {
	const name = cleanTitle(input.name);
	if (!name) return {
		ok: false,
		error: "Write a name."
	};
	if (name.length > 40) return {
		ok: false,
		error: `Keep your name under 40 characters.`
	};
	const colour = input.colour == null ? null : typeof input.colour === "string" && /^#[0-9a-f]{6}$/i.test(input.colour) ? input.colour.toLowerCase() : void 0;
	if (colour === void 0) return {
		ok: false,
		error: "That colour isn’t a colour."
	};
	return {
		ok: true,
		value: {
			name,
			colour
		},
		activity: "changed their profile"
	};
}
var PLAN_MAX = 4e4;
/** A lead rewrites the written project plan (docs/plan.md). Members read it. */
function setPlanDoc(current, text, actor, ctx, base) {
	const allowed = can(actor, "editPlan", null, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	if (typeof text !== "string") return {
		ok: false,
		error: "Write the plan first."
	};
	if (base !== void 0 && base.trim() !== current.trim()) return {
		ok: false,
		error: "Someone changed the plan while you were editing. Your draft is kept: copy what you need, press Cancel to see their version, then edit again."
	};
	const next = text.replace(/\r\n/g, "\n").replace(/\s+$/, "") + "\n";
	if (next.length > 4e4) return {
		ok: false,
		error: `Keep the plan under ${PLAN_MAX.toLocaleString("en-GB")} characters.`
	};
	if (next.trim() === current.trim()) return {
		ok: true,
		value: current,
		activity: "",
		unchanged: true
	};
	return {
		ok: true,
		value: next,
		activity: "changed the project plan"
	};
}
/** A lead renames a phase, moves its deadline or rewrites its goal. Same checks as adding one. */
/** `base` is the phase as the form opened with it, so a teammate's change in between is never overwritten. */
function editPhase(phases, n, input, actor, ctx, base) {
	const allowed = can(actor, "editPlan", null, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	const p = phases.find((x) => x.number === n);
	if (!p) return {
		ok: false,
		error: "That phase isn’t there any more."
	};
	if (base && (base.title !== p.title || base.due !== p.due || base.goal !== p.goal)) return {
		ok: false,
		error: "Someone changed this phase while you were editing. Press Cancel to see their version, then edit again."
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
	if (phases.some((x) => x.number !== n && x.title.toLowerCase() === title.toLowerCase())) return {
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
	if (title === p.title && input.due === p.due && goal === p.goal) return {
		ok: true,
		value: phases,
		activity: "",
		unchanged: true
	};
	const what = title !== p.title ? `renamed the phase ${p.title} to ${title}` : `changed the phase ${title}`;
	const warning = input.due !== p.due && daysBetween(ctx.today, input.due) < 0 ? "That deadline is already past." : void 0;
	return {
		ok: true,
		value: phases.map((x) => x.number === n ? {
			...x,
			title,
			due: input.due,
			goal
		} : x),
		activity: what,
		warning
	};
}
/** A lead removes a phase. Its tasks stay, with no phase, until someone moves them. Always asks first. */
function removePhase(phases, tasks, n, actor, ctx, confirmed = false) {
	const allowed = can(actor, "editPlan", null, ctx);
	if (!allowed.ok) return {
		ok: false,
		error: allowed.reason
	};
	const p = phases.find((x) => x.number === n);
	if (!p) return {
		ok: false,
		error: "That phase isn’t there any more."
	};
	const inIt = tasks.filter((t) => t.phase === n).length;
	if (!confirmed) return {
		ok: false,
		danger: true,
		confirmTitle: `Remove ${p.title}?`,
		confirmYes: "Remove phase",
		confirm: `${inIt ? `Its ${inIt === 1 ? "task stays" : `${inIt} tasks stay`}, with no phase, until you move ${inIt === 1 ? "it" : "them"}. ` : ""}This deletes its milestone on GitHub and can’t be undone.`
	};
	return {
		ok: true,
		value: {
			phases: phases.filter((x) => x.number !== n),
			tasks: tasks.map((t) => t.phase === n ? {
				...t,
				phase: 0
			} : t)
		},
		activity: `removed the phase ${p.title}`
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
/** The crew.json settings a lead can change in the dashboard. Nothing else in crew.json is ever written by it. */
var CHECK_RULES = [
	"issue",
	"area",
	"shared",
	"secrets",
	"tests"
];
/** Who must approve a pull request before it merges: nobody, anyone else on the team, or a lead. */
var REVIEW_MODES = [
	"off",
	"teammate",
	"lead"
];
var DEFAULT_SETTINGS = {
	staleDays: 2,
	review: "teammate",
	checks: {
		issue: true,
		area: false,
		shared: true,
		secrets: true,
		tests: true
	}
};
var CHECK_WORDS = {
	issue: "a linked task",
	area: "staying in your area",
	shared: "everyone’s OK on shared files",
	secrets: "no secrets",
	tests: "tests passing"
};
/** Settings from crew.json, with crew's defaults where it says nothing (the same defaults the checks use). */
function settingsOf(c) {
	const checks = {
		...DEFAULT_SETTINGS.checks,
		area: Boolean(c?.areas && typeof c.areas === "object" && Object.keys(c.areas).length)
	};
	for (const k of CHECK_RULES) if (typeof c?.checks?.[k] === "boolean") checks[k] = c.checks[k];
	const d = Number(c?.staleDays);
	const review = REVIEW_MODES.includes(c?.review) ? c.review : DEFAULT_SETTINGS.review;
	return {
		staleDays: Number.isInteger(d) && d >= 1 && d <= 30 ? d : DEFAULT_SETTINGS.staleDays,
		checks,
		review
	};
}
var sameSettings = (a, b) => a.staleDays === b.staleDays && a.review === b.review && CHECK_RULES.every((k) => a.checks[k] === b.checks[k]);
/** A lead changes team settings. `base` is what the page showed, so a teammate's change in between is never undone. */
function setSettings(current, next, actor, ctx, base, confirmed = false) {
	if (!inTeam(ctx, actor.login) || actor.role !== "lead") return {
		ok: false,
		error: "Only a lead can change team settings."
	};
	if (!Number.isInteger(next.staleDays) || next.staleDays < 1 || next.staleDays > 30) return {
		ok: false,
		error: `Pick between 1 and 30 days.`
	};
	if (!REVIEW_MODES.includes(next.review)) return {
		ok: false,
		error: "Pick off, a teammate or a lead for reviews."
	};
	if (base && !sameSettings(base, current)) return {
		ok: false,
		error: "Someone changed the settings while you had them open. Showing theirs now."
	};
	if (sameSettings(current, next)) return {
		ok: true,
		value: current,
		activity: "",
		unchanged: true
	};
	const off = CHECK_RULES.filter((k) => current.checks[k] && !next.checks[k]);
	if (current.review !== "off" && next.review === "off" && !confirmed) return {
		ok: false,
		danger: true,
		confirm: "Anyone on the team will be able to merge their own pull requests without a review, and nothing will be flagged as merged without review. Turn reviews off?",
		confirmTitle: "Turn reviews off?",
		confirmYes: "Turn off"
	};
	if (off.length && !confirmed) return {
		ok: false,
		danger: true,
		confirm: `Pull requests will no longer be checked for ${andList(off.map((k) => CHECK_WORDS[k]))}, for everyone on the team. Turn ${off.length > 1 ? "these checks" : "this check"} off?`,
		confirmTitle: `Turn off ${off.length > 1 ? "checks" : "a check"}?`,
		confirmYes: "Turn off"
	};
	const said = [];
	if (next.staleDays !== current.staleDays) said.push(`work counts as stale after ${next.staleDays} day${next.staleDays === 1 ? "" : "s"}`);
	for (const k of CHECK_RULES) if (next.checks[k] !== current.checks[k]) said.push(`crew check ${next.checks[k] ? "now asks for" : "no longer asks for"} ${CHECK_WORDS[k]}`);
	if (next.review !== current.review) said.push(next.review === "off" ? "pull requests no longer need a review" : next.review === "lead" ? "pull requests need a lead’s review" : "pull requests need a teammate’s review");
	return {
		ok: true,
		value: {
			staleDays: next.staleDays,
			checks: { ...next.checks },
			review: next.review
		},
		activity: `changed team settings: ${said.join(", ")}`
	};
}
/** The one repo whose releases are crew itself. Go live exists nowhere else. */
var CREW_REPO = "Musaburke/crew";
var isCrewRepo = (owner, name) => `${owner}/${name}`.toLowerCase() === CREW_REPO.toLowerCase();
var SEMVER = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
var parseVersion = (v) => {
	const m = SEMVER.exec(String(v).replace(/^v/, ""));
	return m ? [
		Number(m[1]),
		Number(m[2]),
		Number(m[3])
	] : null;
};
function newer(a, b) {
	const x = parseVersion(a), y = b ? parseVersion(b) : [
		0,
		0,
		0
	];
	if (!x || !y) return false;
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
	return false;
}
/** The newest crew anyone here is known to have: the dashboard's own version and every teammate's. */
var latestCrew = (known) => known.reduce((best, v) => v && newer(v, best) ? v.replace(/^v/, "") : best, null);
/** Is this person's crew the newest known one? unknown: they haven't opened a chat here with a crew that says its version. */
var crewState = (version, latest) => !version || !parseVersion(version) ? "unknown" : latest && newer(latest, version) ? "behind" : "current";
/** A fix only: 1.6.1. Anything new: 1.7.0. Read from the merged pull requests' titles; the lead can change it. */
function suggestVersion(r) {
	const base = parseVersion(r.lastTag || "") || parseVersion(r.mainVersion) || [
		0,
		0,
		0
	];
	const next = r.changes.length > 0 && r.changes.every((c) => /^(fix|fixes|fixed|repair|correct|tidy|typo|docs?)\b/i.test(c.title.trim())) ? `${base[0]}.${base[1]}.${base[2] + 1}` : `${base[0]}.${base[1] + 1}.0`;
	return newer(r.mainVersion, r.lastTag) && !newer(next, r.mainVersion) ? r.mainVersion : next;
}
/** A lead puts a new crew version live. Two steps: when main isn't on that version yet, a pull request that sets it
* ("bump"); once that is merged and main's checks pass, the release itself ("publish"). Always asks first, in red. */
function goLive(release, version, actor, ctx, confirmed = false, only) {
	if (!release) return {
		ok: false,
		error: "Go live is only for crew’s own repo."
	};
	if (!inTeam(ctx, actor.login) || actor.role !== "lead") return {
		ok: false,
		error: "Only a lead can put a new crew live."
	};
	const v = typeof version === "string" ? version.replace(/^v/, "").trim() : "";
	if (!parseVersion(v)) return {
		ok: false,
		error: "Write the version as three numbers, like 1.7.0."
	};
	if (!newer(v, release.lastTag)) return {
		ok: false,
		error: `Pick a version newer than the last release (${release.lastTag}).`
	};
	if (!release.waiting && release.lastTag) return {
		ok: false,
		error: `Nothing has changed since ${release.lastTag}.`
	};
	if (only === "publish" && v !== release.mainVersion) return {
		ok: false,
		error: `main isn’t on ${v} yet.`,
		wait: true
	};
	if (v !== release.mainVersion) {
		if (newer(release.mainVersion, release.lastTag) && newer(v, release.mainVersion) === false) return {
			ok: false,
			error: `main is already on ${release.mainVersion}. Go live with that, or pick a newer one.`
		};
		if (!confirmed) return {
			ok: false,
			danger: true,
			confirmTitle: `Get v${v} ready?`,
			confirmYes: "Open the version PR",
			confirm: `This opens a pull request that sets crew’s version to ${v}. Nothing goes live yet: once it is merged and the checks pass, press Go live again to publish.`
		};
		return {
			ok: true,
			value: {
				step: "bump",
				version: v
			},
			activity: `opened the pull request for crew v${v}`
		};
	}
	if (release.mainChecks === "running") return {
		ok: false,
		error: "main’s checks are still running (Mac included). Go live once they pass.",
		wait: true
	};
	if (release.mainChecks !== "passing") return {
		ok: false,
		error: "main’s checks aren’t passing, so this can’t go live. Fix them first."
	};
	if (!confirmed) return {
		ok: false,
		danger: true,
		confirmTitle: `Put crew v${v} live?`,
		confirmYes: `Go live with v${v}`,
		confirm: `Every team’s crew in Claude Code updates to v${v} within the hour, and the hosted dashboard redeploys. A release can’t be taken back: a mistake needs a newer version.`
	};
	return {
		ok: true,
		value: {
			step: "publish",
			version: v
		},
		activity: `put crew v${v} live`
	};
}
/** Merging the release PR Go live opened: crew's own repo, a lead only. The PR itself (its branch, label, title, checks and
* files) is checked in write.ts on GitHub's fresh copy; this is the part that needs no GitHub. */
function mergeRelease(release, pr, actor, ctx) {
	if (!release) return {
		ok: false,
		error: "Go live is only for crew’s own repo."
	};
	if (!inTeam(ctx, actor.login) || actor.role !== "lead") return {
		ok: false,
		error: "Only a lead can put a new crew live."
	};
	if (typeof pr !== "number" || !Number.isInteger(pr) || pr < 1) return {
		ok: false,
		error: "Which pull request?"
	};
	return {
		ok: true,
		value: { pr },
		activity: `merged release PR #${pr}`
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
var WITH_LINE = /^[ \t]*<!--\s*crew:with(?:\s[^>]*)?-->[ \t]*\r?\n?/m;
function readWith(body) {
	const m = readMarkers(body).find((x) => x.kind === "with");
	if (!m?.attrs.owner) return null;
	const ok = (l) => /^[A-Za-z0-9-]{1,39}$/.test(l);
	return ok(m.attrs.owner) ? {
		owner: m.attrs.owner,
		equal: (m.attrs.equal || "").split(",").filter(ok)
	} : null;
}
/** The body with only its owner line changed. No helpers means no line. Everything else stays byte for byte. */
function writeWith(body, owner, helpers, equal) {
	const b = body || "";
	const line = owner && helpers.length ? marker("with", {
		owner,
		equal: equal.join(",") || void 0
	}) : "";
	if (WITH_LINE.test(b)) return b.replace(WITH_LINE, line ? line + "\n" : "");
	return line ? `${line}\n${b}` : b;
}
var CHECK_LINE = /^(\s*[-*] \[)( |x|X)(\] )(.+)$/;
/** A step's description: an indented, non-empty line right under it (2+ spaces or a tab). */
var NOTE_LINE = /^(?: {2,}|\t)\s*\S/;
var oneLine = (s) => s.replace(/\s+/g, " ").trim();
var isMarkerLine = (l) => /^[ \t]*<!--\s*crew:[a-z][a-z-]*(?:\s[^>]*)?-->[ \t]*$/.test(l);
/** A body with a new description and checklist, changing as little as it can. crew's marker lines (due date, owner)
* stay at the top. Only the checklist changed: its lines change where they are. The description changed: the steps
* go back under a "Done when" line if there is one, else at the end. */
function writeContent(body, oldText, text, checklist) {
	const lines = (body || "").split(/\r?\n/);
	const noteLine = (i, indent = "  ") => i.note?.trim() ? [`${indent}${oneLine(i.note)}`] : [];
	const item = (i) => [`- [${i.done ? "x" : " "}] ${i.text}`, ...noteLine(i)];
	if (text.trim() === oldText.trim()) {
		const at = lines.map((l, k) => CHECK_LINE.test(l) ? k : -1).filter((k) => k >= 0);
		const notesOf = (k) => {
			const n = [];
			for (let j = k + 1; j < lines.length && NOTE_LINE.test(lines[j]) && !CHECK_LINE.test(lines[j]); j++) n.push(j);
			return n;
		};
		const replaced = /* @__PURE__ */ new Map();
		const drop = /* @__PURE__ */ new Set();
		at.forEach((k, idx) => {
			for (const j of notesOf(k)) drop.add(j);
			if (idx >= checklist.length) {
				drop.add(k);
				return;
			}
			const m = CHECK_LINE.exec(lines[k]);
			replaced.set(k, [`${m[1]}${checklist[idx].done ? "x" : " "}${m[3]}${checklist[idx].text}`, ...noteLine(checklist[idx], `${m[1].match(/^\s*/)[0]}  `)]);
		});
		const extra = checklist.slice(at.length).flatMap(item);
		const last = at.length ? Math.max(at.at(-1), ...notesOf(at.at(-1))) : -1;
		const kept = [];
		lines.forEach((l, k) => {
			if (replaced.has(k)) kept.push(...replaced.get(k));
			else if (!drop.has(k)) kept.push(l);
			if (extra.length && k === last) kept.push(...extra);
		});
		if (extra.length && !at.length) {
			while (kept.length && !kept.at(-1).trim()) kept.pop();
			if (kept.length) kept.push("");
			kept.push(...extra);
		}
		return kept.join("\n");
	}
	const keep = lines.filter(isMarkerLine);
	const words = text.trim().split("\n");
	const list = checklist.flatMap(item);
	if (list.length) {
		const done = words.findIndex((l) => /^\W*done when\b/i.test(l));
		if (done >= 0) words.splice(done + 1, 0, ...list);
		else words.push(...words.join("").trim() ? [""] : [], ...list);
	}
	return [...keep, ...words].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
function readChecklist(body) {
	const lines = (body || "").split(/\r?\n/);
	const out = [];
	lines.forEach((l, k) => {
		const m = /^\s*[-*] \[( |x|X)\] (.+)$/.exec(l);
		if (!m) return;
		const notes = [];
		for (let j = k + 1; j < lines.length && NOTE_LINE.test(lines[j]) && !CHECK_LINE.test(lines[j]); j++) notes.push(lines[j].trim());
		out.push({
			text: m[2].trim(),
			done: m[1] !== " ",
			...notes.length ? { note: notes.join(" ") } : {}
		});
	});
	return out;
}
/** The body without its checklist (step lines and their descriptions): what the task's "What it is" shows. */
function stripChecklist(body) {
	const lines = body.split(/\r?\n/);
	const out = [];
	let inStep = false;
	for (const l of lines) {
		if (CHECK_LINE.test(l)) {
			inStep = true;
			continue;
		}
		if (inStep && NOTE_LINE.test(l)) continue;
		inStep = false;
		out.push(l);
	}
	return out.join("\n");
}
/** The body with only one checklist line ticked or unticked (counted the way readChecklist counts). Null if that
* line isn't there. Everything else stays byte for byte. */
function writeTick(body, index, done) {
	let i = -1;
	let hit = false;
	const out = (body || "").replace(/^(\s*[-*] \[)( |x|X)(\] .+)$/gm, (line, a, _b, c) => {
		if (++i !== index) return line;
		hit = true;
		return `${a}${done ? "x" : " "}${c}`;
	});
	return hit ? out : null;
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
var COMMENT = `databaseId body createdAt author { login } editor { login } reactions(content: EYES, first: 20) { nodes { databaseId user { login } } } thumbs: reactions(content: THUMBS_UP, first: 30) { nodes { databaseId user { login } } }`;
var BROKEN = "This repo’s crew.json can’t be read: it isn’t valid JSON, or its people list is missing.";
var QUERY = `query Snapshot($owner: String!, $name: String!, $crew: Boolean = false) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    viewerPermission
    deleteBranchOnMerge
    collaborators(first: 50) { edges { permission node { login } } }
    board: issues(first: 1, labels: ["crew:board"], states: OPEN) { nodes { number author { login } comments(last: 100) { nodes { ${COMMENT} } } early: comments(first: 100) { nodes { databaseId body author { login } } } } }
    defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { state } history(first: 20) { nodes { messageHeadline committedDate author { user { login } } } } } } }
    crew: object(expression: "HEAD:crew.json") { ... on Blob { text } }
    plan: object(expression: "HEAD:docs/plan.md") { ... on Blob { text } }
    pluginJson: object(expression: "HEAD:plugin/.claude-plugin/plugin.json") @include(if: $crew) { ... on Blob { text } }
    tags: refs(refPrefix: "refs/tags/", first: 1, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) @include(if: $crew) { nodes {
      name compare(headRef: "main") { aheadBy commits(last: 100) { nodes { messageHeadline } } }
      target { ... on Commit { committedDate } ... on Tag { target { ... on Commit { committedDate } } } }
    } }
    refs(refPrefix: "refs/heads/", first: 100) { nodes { name } }
    milestones(first: 100, states: [OPEN, CLOSED]) { nodes { number title description dueOn state createdAt } }
    issues(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title body state createdAt updatedAt closedAt
      author { login }
      assignees(first: 10) { nodes { login } }
      labels(first: 20) { nodes { name } }
      milestone { number }
      thumbs: reactions(content: THUMBS_UP, first: 50) { nodes { databaseId user { login } } }
      comments(last: 40) { nodes { ${COMMENT} } }
      timelineItems(last: 20, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, MILESTONED_EVENT, CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT]) { nodes {
        __typename
        ... on AssignedEvent { createdAt actor { login } assignee { ... on User { login } } }
        ... on UnassignedEvent { createdAt actor { login } assignee { ... on User { login } } }
        ... on MilestonedEvent { createdAt actor { login } milestoneTitle }
        ... on ClosedEvent { createdAt actor { login } }
        ... on ReopenedEvent { createdAt actor { login } }
        ... on LabeledEvent { createdAt actor { login } label { name } }
      } }
    } }
    donePrs: pullRequests(first: 20, states: [MERGED, CLOSED], orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title headRefName isCrossRepository merged mergedAt closedAt author { login } mergedBy { login }
    } }
    pullRequests(first: 50, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes {
      number title isDraft headRefName isCrossRepository body createdAt updatedAt
      author { login }
      reviewDecision
      reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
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
		const left = Array.isArray(c.left) ? c.left.filter((l) => typeof l === "string") : void 0;
		return {
			mainBranch: typeof c.mainBranch === "string" ? c.mainBranch : "main",
			people: left ? people.filter((p) => !left.some((l) => l.toLowerCase() === p.github.toLowerCase())) : people,
			leads,
			...left ? { left } : {},
			staleDays: Number(c.staleDays) > 0 ? Number(c.staleDays) : 2
		};
	} catch {
		return null;
	}
}
/** crew.json's people plus the repo's live collaborators with write access, so someone a lead adds to the repo is on
* the team at once, with no crew.json change. People in crew.json keep their name and area; new ones show by login.
* When the whole list could be read (it needs push access, and stops at 50), people no longer on the repo drop out. */
function withCollaborators(cfg, collaborators) {
	const edges = collaborators?.edges;
	if (!Array.isArray(edges)) return cfg;
	const writers = edges.filter((e) => [
		"WRITE",
		"MAINTAIN",
		"ADMIN"
	].includes(e?.permission) && typeof e.node?.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(e.node.login)).map((e) => e.node.login);
	if (!writers.length) return cfg;
	const live = new Set(writers.map(lower));
	const gone = new Set((cfg.left || []).map(lower));
	const whole = edges.length < 50;
	const people = cfg.people.filter((p) => !whole || live.has(lower(p.github)));
	for (const login of writers) if (!gone.has(lower(login)) && !people.some((p) => lower(p.github) === lower(login))) people.push({
		name: login,
		github: login,
		area: void 0
	});
	return {
		...cfg,
		people
	};
}
/** Leads: crew.json's leads list, plus the repo's admins and maintainers. With no list (older setups), everyone on
* the team is a lead. Names: a person's own profile name on the board wins over crew.json. */
function membersOf(cfg, admins = /* @__PURE__ */ new Set(), names = /* @__PURE__ */ new Map()) {
	const leads = cfg.leads ? new Set(cfg.leads.map(lower)) : null;
	return cfg.people.map((p) => ({
		login: p.github,
		name: names.get(lower(p.github)) || p.name,
		role: !leads || leads.has(lower(p.github)) || admins.has(lower(p.github)) ? "lead" : "member"
	}));
}
/** Repo admins and maintainers, lower-case. The viewer's own permission always counts, even when the collaborator
* list can't be read (it needs push access). */
function adminsOf(r, me) {
	const out = /* @__PURE__ */ new Set();
	for (const e of r?.collaborators?.edges || []) if (["ADMIN", "MAINTAIN"].includes(e?.permission) && e.node?.login) out.add(lower(e.node.login));
	if (["ADMIN", "MAINTAIN"].includes(r?.viewerPermission)) out.add(lower(me));
	return out;
}
/** GitHub puts null in a list for anything it can't show this person (a deleted or hidden item). Taken out everywhere
* at once: one null in one old issue's history used to stop the whole board from opening. */
function withoutHoles(x) {
	if (Array.isArray(x)) return x.filter((v) => v !== null).map(withoutHoles);
	if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, withoutHoles(v)]));
	return x;
}
async function readSnapshot(gh, repo, now = Date.now()) {
	return buildSnapshot(await gh.graphql(QUERY, {
		owner: repo.owner,
		name: repo.name,
		crew: isCrewRepo(repo.owner, repo.name)
	}), repo, now);
}
function buildSnapshot(given, repo, now = Date.now()) {
	const data = withoutHoles(given);
	const r = data.repository;
	const me = data.viewer.login;
	const today = (/* @__PURE__ */ new Date(now - new Date(now).getTimezoneOffset() * 6e4)).toISOString().slice(0, 10);
	const problems = [];
	const parsed = parseConfig(r.crew?.text);
	const cfg = parsed && withCollaborators(parsed, r.collaborators);
	if (cfg && typeof jsonOf(r.crew?.text)?.mainBranch !== "string" && r.defaultBranchRef?.name) cfg.mainBranch = r.defaultBranchRef.name;
	const noConfig = cfg ? void 0 : r.crew?.text?.trim() ? BROKEN : "This repo has no crew.json yet, so crew can’t check who may do what.";
	const readOnly = r.viewerPermission === "READ";
	if (!cfg) problems.push(noConfig === BROKEN ? `${BROKEN} Nobody shows as a teammate until it is fixed. Ask Claude to fix crew.json.` : "This repo has no crew.json on its main branch yet, so nobody shows as a teammate. Ask Claude to set up crew.");
	const inCfg = (l) => Boolean(l && cfg?.people.some((p) => lower(p.github) === lower(l)));
	const boardIssue = r.board?.nodes?.[0] || null;
	const boardComments = boardIssue?.comments?.nodes || [];
	const standing = [...boardIssue?.early?.nodes || [], ...boardComments];
	const profileOf = /* @__PURE__ */ new Map();
	for (const c of standing) {
		const m = readMarker(c.body);
		if (m?.kind !== "profile" || !inCfg(c.author?.login)) continue;
		const name = String(m.attrs.name || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 40);
		profileOf.set(lower(c.author.login), {
			id: String(c.databaseId),
			name,
			colour: /^#[0-9a-f]{6}$/i.test(m.attrs.colour || "") ? m.attrs.colour.toLowerCase() : ""
		});
	}
	const versionOf = /* @__PURE__ */ new Map();
	for (const c of standing) {
		const m = readMarker(c.body);
		if (m?.kind === "version" && inCfg(c.author?.login) && parseVersion(m.attrs.v || "")) versionOf.set(lower(c.author.login), {
			id: String(c.databaseId),
			v: m.attrs.v
		});
	}
	const admins = adminsOf(r, me);
	const members = cfg ? membersOf(cfg, admins, new Map([...profileOf].filter(([, p]) => p.name).map(([k, p]) => [k, p.name]))) : [];
	const team = new Map(members.map((m) => [lower(m.login), m]));
	const canon = (l) => l ? team.get(lower(l))?.login || l : null;
	const isTeam = (l) => Boolean(l && team.has(lower(l)));
	const isLead = (l) => Boolean(l && team.get(lower(l))?.role === "lead");
	if (cfg && !isTeam(me)) problems.push(`You (${me}) aren't in this repo's crew.json, so you can look but not change anything. Ask a lead to add you.`);
	else if (cfg && readOnly) problems.push("You can only read this repo on GitHub, so you can look but not change anything. Ask its owner for write access.");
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
		config: cfg,
		reactions: /* @__PURE__ */ new Map(),
		thumbs: /* @__PURE__ */ new Map(),
		ideaThumbs: /* @__PURE__ */ new Map(),
		profiles: new Map([...profileOf].map(([k, p]) => [k, p.id])),
		versions: versionOf,
		admins,
		readOnly,
		...noConfig ? { noConfig } : {}
	};
	const prsRaw = r.pullRequests?.nodes || [];
	const issues = r.issues?.nodes || [];
	if (issues.length >= 100) problems.push("Showing the 100 most recently changed issues only.");
	const ours = (p) => isTeam(p.author?.login) || p.isCrossRepository === false;
	const byOf = (p) => {
		const owner = ours(p) ? ownerOfBranch(p.headRefName) : null;
		return isTeam(owner) && canon(owner) || canon(p.author?.login) || "?";
	};
	const prFor = (n) => prsRaw.find((p) => ours(p) && (issueOfBranch(p.headRefName) === n || closes(p.body) === n));
	const tasks = [];
	const activity = [];
	const oldTasks = [];
	const notes = [];
	const ideas = [];
	const whoIsOn = (assignees, w) => {
		const owner = w && assignees.find((a) => lower(a) === lower(w.owner)) || assignees[0] || null;
		const helpers = assignees.filter((a) => a !== owner);
		const equal = helpers.filter((h) => w?.equal.some((e) => lower(e) === lower(h)));
		return {
			assignee: owner,
			...helpers.length ? { helpers } : {},
			...equal.length ? { equal } : {}
		};
	};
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
		if (labels.includes("idea")) {
			if (i.state !== "OPEN") continue;
			const thumbs = /* @__PURE__ */ new Map();
			for (const r of i.thumbs?.nodes || []) if (r.user?.login) thumbs.set(lower(r.user.login), r.databaseId);
			raw.ideaThumbs.set(i.number, thumbs);
			ideas.push({
				number: i.number,
				title: i.title,
				body: stripMarkers(i.body || "").trim().slice(0, 4e3),
				by: canon(i.author?.login) || i.author?.login || "ghost",
				when: i.createdAt,
				backers: [...thumbs.keys()].filter((l) => isTeam(l)).map((l) => canon(l)),
				updatedAt: i.updatedAt
			});
			continue;
		}
		const pr = prFor(i.number);
		const state = i.state === "CLOSED" ? "done" : labels.includes("crew:review") || pr && !pr.isDraft ? "review" : labels.includes("doing") ? "doing" : labels.includes("paused") ? "paused" : "todo";
		if (state === "done" && i.closedAt && now - Date.parse(i.closedAt) > 2592e6) {
			oldTasks.push({
				number: i.number,
				title: i.title,
				who: (i.assignees?.nodes || []).map((a) => canon(a.login)).filter(Boolean),
				when: i.closedAt
			});
			continue;
		}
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
		let declined;
		const comments = [];
		for (const c of i.comments?.nodes || []) {
			const m = readMarker(c.body);
			const author = canon(c.author?.login);
			if (!m && c.author?.login && !/\[bot\]$/i.test(c.author.login) && typeof c.databaseId === "number") {
				const text = stripMarkers(String(c.body || "")).trim().slice(0, 4e3);
				if (text) comments.push({
					id: c.databaseId,
					who: author || c.author.login,
					text,
					ago: minutesAgo(c.createdAt, now)
				});
				continue;
			}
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
				const reason = m.attrs.v === "accept" ? "" : String(m.attrs.reason || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 280);
				history.push({
					when: c.createdAt,
					text: m.attrs.v === "accept" ? `took over #${i.number} from {to}` : `said no to taking #${i.number} from {to}${reason ? `: ${reason}` : ""}`,
					by: author,
					to: offer.from
				});
				declined = m.attrs.v === "accept" ? void 0 : {
					by: author,
					from: offer.from,
					reason,
					when: c.createdAt
				};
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
		const level = LEVELS.find((l) => labels.includes(`priority:${l}`));
		tasks.push({
			...whoIsOn(assignees, readWith(i.body)),
			number: i.number,
			title: i.title,
			due: readDue(i.body),
			phase: i.milestone?.number ?? 0,
			area,
			state,
			createdBy: canon(i.author?.login) || void 0,
			body: stripChecklist(stripMarkers(i.body || "")).trim(),
			checklist: readChecklist(i.body),
			history,
			branch: pr?.headRefName,
			pr: pr?.number,
			offer,
			updatedAt: i.updatedAt,
			...level ? { level } : {},
			...declined ? { declined } : {},
			...comments.length ? { comments: comments.slice(-20) } : {},
			...state === "done" && i.closedAt ? { closedAt: i.closedAt } : {}
		});
	}
	for (const c of boardComments) {
		const m = readMarker(c.body);
		const who = canon(c.author?.login);
		if (!m || m.kind !== "note" || !isTeam(who)) continue;
		const id = String(c.databaseId);
		const named = m.attrs.to === "all" ? [] : [...new Set(String(m.attrs.to || "").split(",").map((l) => canon(login(l))).filter((l) => isTeam(l)))];
		const to = named.length ? named.join(",") : "all";
		const [first = "", ...rest] = stripMarkers(c.body).replace(/^(?:@[A-Za-z0-9-]{1,39}\s+)+/, "").split("\n");
		const kind = m.attrs.kind === "handoff" || m.attrs.kind === "decision" ? m.attrs.kind : "note";
		const eyes = /* @__PURE__ */ new Map();
		for (const r of c.reactions?.nodes || []) if (r.user?.login) eyes.set(lower(r.user.login), r.databaseId);
		raw.reactions.set(id, eyes);
		const thumbs = /* @__PURE__ */ new Map();
		for (const r of c.thumbs?.nodes || []) if (r.user?.login) thumbs.set(lower(r.user.login), r.databaseId);
		raw.thumbs.set(id, thumbs);
		const likedBy = [...thumbs.keys()].filter((l) => isTeam(l)).map((l) => canon(l));
		const readBy = [...eyes.keys()].filter((l) => isTeam(l) && l !== lower(who)).map((l) => canon(l));
		const deleted = m.attrs.deleted === "1";
		const replyTo = /^\d{1,15}$/.test(m.attrs.reply || "") ? m.attrs.reply : void 0;
		const body = rest.join("\n").trim();
		const handoff = kind === "handoff" && !deleted ? readHandoff(body) : void 0;
		const cid = /^[a-z0-9]{6,32}$/.test(m.attrs.cid || "") ? m.attrs.cid : void 0;
		notes.push({
			id,
			kind,
			who,
			to,
			about: m.attrs.about || void 0,
			title: deleted ? "" : first.trim().slice(0, 90) || "Note",
			text: deleted ? "" : body,
			ago: minutesAgo(c.createdAt, now),
			...m.attrs.by === "claude" ? { claude: true } : {},
			...handoff ? { handoff } : {},
			...cid ? { cid } : {},
			...replyTo ? { replyTo } : {},
			...readBy.length ? { readBy } : {},
			...likedBy.length ? { likedBy } : {},
			...deleted ? {
				deleted: true,
				deletedBy: canon(c.editor?.login) || who
			} : {}
		});
		const text = deleted ? "deleted a note" : kind === "handoff" ? "left a handoff" : replyTo ? "replied to a note" : `left a note${to === "all" ? "" : ` for ${andList(named.map((l) => team.get(lower(l))?.name || l))}`}`;
		activity.push({
			who: deleted ? canon(c.editor?.login) || who : who,
			kind: kind === "handoff" ? "handoff" : "note",
			text,
			ago: minutesAgo(c.createdAt, now)
		});
	}
	for (const n of notes) if (n.replyTo && !notes.some((x) => x.id === n.replyTo)) delete n.replyTo;
	notes.sort((a, b) => a.ago - b.ago || Number(b.id) - Number(a.id));
	const prs = [];
	const detail = {};
	const people = /* @__PURE__ */ new Map();
	members.forEach((m, idx) => people.set(lower(m.login), {
		login: m.login,
		name: m.name,
		role: m.role,
		colour: profileOf.get(lower(m.login))?.colour || PALETTE[idx % PALETTE.length],
		state: "idle",
		lastPush: "",
		issue: null,
		area: [].concat(cfg.people[idx].area || []).join(", "),
		files: [],
		pr: null,
		lastCommit: null,
		avatar: `https://avatars.githubusercontent.com/${encodeURIComponent(m.login)}?size=80`,
		...versionOf.has(lower(m.login)) ? { crew: versionOf.get(lower(m.login)).v } : {}
	}));
	const staleMs = (cfg?.staleDays || 2) * 864e5;
	const donePrs = (r.donePrs?.nodes || []).map((p) => ({
		number: p.number,
		title: p.title,
		merged: Boolean(p.merged),
		when: p.mergedAt || p.closedAt,
		by: byOf(p),
		...p.mergedBy?.login ? { mergedBy: canon(p.mergedBy.login) || p.mergedBy.login } : {},
		...(p.merged || ours(p)) && issueOfBranch(p.headRefName) ? { task: issueOfBranch(p.headRefName) } : {}
	})).sort((a, b) => b.when.localeCompare(a.when));
	for (const p of prsRaw) {
		const by = byOf(p);
		const last = p.commits?.nodes?.at(-1)?.commit;
		const checks = checksOf(last?.statusCheckRollup);
		const reviewers = (p.reviewRequests?.nodes || []).map((n) => canon(n.requestedReviewer?.login)).filter(Boolean);
		const reviewer = reviewers[0] || null;
		const review = p.reviewDecision === "APPROVED" ? "approved" : p.reviewDecision === "CHANGES_REQUESTED" ? "changes" : "waiting";
		prs.push({
			number: p.number,
			title: p.title,
			by,
			draft: p.isDraft,
			checks,
			review,
			reviewer,
			reviewers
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
		if (!who) continue;
		const head = String(c.messageHeadline || "").trim();
		const pr = /^Merge pull request #(\d+)\b/.exec(head);
		if (/^Merge (branch|remote-tracking branch)\b/.test(head)) continue;
		activity.push({
			who,
			kind: "commit",
			text: pr ? `merged PR #${pr[1]}` : `committed “${head.slice(0, 100)}”`,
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
			ideas,
			notes,
			phases,
			prs,
			donePrs,
			oldTasks,
			clashes,
			detail,
			activity: activity.slice(0, 40),
			planDoc: r.plan?.text || "",
			branches: (r.refs?.nodes || []).map((b) => b.name),
			board: boardIssue?.number ?? null,
			problems,
			...cfg ? { settings: settingsOf(jsonOf(r.crew?.text)) } : {},
			...isCrewRepo(repo.owner, repo.name) && r.pluginJson ? { release: releaseOf(r, donePrs) } : {},
			...typeof r.deleteBranchOnMerge === "boolean" ? { deleteBranchOnMerge: r.deleteBranchOnMerge } : {},
			...mainChecks(r.defaultBranchRef?.target?.statusCheckRollup?.state) ? { mainChecks: mainChecks(r.defaultBranchRef?.target?.statusCheckRollup?.state) } : {}
		},
		raw
	};
}
/** What merged since the last release: the commits between its tag and main, by the "(#N)" a squash merge ends with,
* newest first (as crew golive lists them). Never by date: a PR's merge time can be a second after its own commit's,
* so a released PR would look like it's still waiting. Dates only when the commits weren't read. */
function changesSince(tag, donePrs, since) {
	const heads = tag?.compare?.commits?.nodes?.map((c) => c?.messageHeadline);
	if (Array.isArray(heads)) return heads.map((h) => /^(.*) \(#(\d+)\)$/.exec(String(h || ""))).filter((m) => Boolean(m)).map((m) => ({
		number: Number(m[2]),
		title: m[1]
	})).reverse();
	return donePrs.filter((p) => p.merged && (!since || p.when > since)).map((p) => ({
		number: p.number,
		title: p.title
	}));
}
/** Go live's facts, from the same request: main's version, the last release tag, and what merged since. */
function releaseOf(r, donePrs) {
	const tag = r.tags?.nodes?.[0];
	const since = tag ? String(tag.target?.committedDate || tag.target?.target?.committedDate || "") : "";
	const version = jsonOf(r.pluginJson?.text)?.version;
	const checks = mainChecks(r.defaultBranchRef?.target?.statusCheckRollup?.state);
	return {
		lastTag: tag?.name || null,
		mainVersion: typeof version === "string" ? version : "0.0.0",
		waiting: tag ? Number(tag.compare?.aheadBy) || 0 : Number(r.defaultBranchRef?.target?.history?.nodes?.length) || 0,
		changes: changesSince(tag, donePrs, since),
		mainSha: String(r.defaultBranchRef?.target?.oid || ""),
		mainChecks: checks || "none"
	};
}
var jsonOf = (t) => {
	try {
		return JSON.parse(String(t));
	} catch {
		return null;
	}
};
/** main's latest commit, from GitHub's rollup of its checks: passing, running or failing (none when it has no checks). */
function mainChecks(state) {
	return state === "SUCCESS" ? "passing" : state === "PENDING" || state === "EXPECTED" ? "running" : state === "FAILURE" || state === "ERROR" ? "failing" : null;
}
/** A handoff's three parts, from lines that start "Done:", "Next:" and "Watch out:". Changed and Uncommitted lines
* join Done and Watch out, so the dashboard's three headings hold everything. */
function readHandoff(text) {
	const get = (label) => new RegExp(`^${label}:\\s*(.*)$`, "mi").exec(text)?.[1].trim() || "";
	const done = [get("Done"), get("Changed") && `Changed: ${get("Changed")}`].filter(Boolean).join(" · ");
	const watch = [get("Watch out"), get("Uncommitted") && `Not committed yet: ${get("Uncommitted")}`].filter(Boolean).join(" · ");
	const next = get("Next");
	return done || next || watch ? {
		done: done || "—",
		next: next || "—",
		watch: watch || "Nothing."
	} : void 0;
}
// ../core/actions.ts
var onTasks = (b, r) => r.ok ? {
	...r,
	value: {
		...b,
		tasks: r.value
	}
} : r;
var onNotes = (b, r) => r.ok ? {
	...r,
	value: {
		...b,
		notes: r.value
	}
} : r;
/** Actions about one task carry its number; the server checks that issue's version before writing. */
var taskOf = (a) => "n" in a && a.name !== "editPhase" && a.name !== "removePhase" ? a.n : null;
/** Run one action on a board. Never changes the input. */
function runAction(a, b, actor, ctx, confirmed = false) {
	switch (a.name) {
		case "assign": return onTasks(b, assign(b.tasks, a.n, a.to, actor, ctx, confirmed));
		case "respond": return onTasks(b, respondOffer(b.tasks, a.n, a.accept, actor, ctx, a.reason));
		case "cancelOffer": return onTasks(b, cancelOffer(b.tasks, a.n, actor, ctx));
		case "setDue": return onTasks(b, setDue(b.tasks, a.n, a.due, actor, ctx));
		case "setLevel": return onTasks(b, setLevel(b.tasks, a.n, a.level, actor, ctx));
		case "setPhase": return onTasks(b, setPhase(b.tasks, a.n, a.phase, actor, ctx));
		case "createTask": return onTasks(b, createTask(b.tasks, {
			title: a.title,
			assignee: a.assignee,
			due: a.due,
			phase: a.phase,
			body: a.body,
			checklist: a.checklist,
			helpers: a.helpers
		}, actor, ctx));
		case "postNote": return onNotes(b, postNote(b.notes, {
			text: a.text,
			to: a.to,
			about: a.about,
			replyTo: a.replyTo
		}, actor, b.tasks, ctx));
		case "setState": return onTasks(b, setState(b.tasks, a.n, a.state, actor, ctx, confirmed));
		case "tick": return onTasks(b, tick(b.tasks, a.n, a.index, a.done, actor, ctx));
		case "editTask": return onTasks(b, editTask(b.tasks, a.n, {
			title: a.title,
			body: a.body,
			checklist: a.checklist
		}, actor, ctx));
		case "setHelpers": return onTasks(b, setHelpers(b.tasks, a.n, {
			helpers: a.helpers,
			equal: a.equal
		}, actor, ctx, confirmed));
		case "deleteNote": return onNotes(b, deleteNote(b.notes, a.id, actor, ctx));
		case "markRead": return onNotes(b, markRead(b.notes, a.id, a.read, actor));
		case "react":
			if (!ctx.team.some((m) => m.login === actor.login)) return {
				ok: false,
				error: "Only people on the team can react to notes."
			};
			return onNotes(b, react(b.notes, a.id, a.on, actor));
		case "setProfile": {
			if (!ctx.team.some((m) => m.login === actor.login)) return {
				ok: false,
				error: "Only people on the team have a profile here."
			};
			const r = checkProfile({
				name: a.display,
				colour: a.colour
			});
			return r.ok ? {
				...r,
				value: b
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
		case "editPhase": {
			const r = editPhase(b.phases, a.n, {
				title: a.title,
				due: a.due,
				goal: a.goal
			}, actor, ctx, a.base);
			return r.ok ? {
				...r,
				value: {
					...b,
					phases: r.value
				}
			} : r;
		}
		case "removePhase": {
			const r = removePhase(b.phases, b.tasks, a.n, actor, ctx, confirmed);
			return r.ok ? {
				...r,
				value: {
					...b,
					...r.value
				}
			} : r;
		}
		case "setPlan": {
			const r = setPlanDoc(b.planDoc || "", a.text, actor, ctx, a.base);
			return r.ok ? {
				...r,
				value: {
					...b,
					planDoc: r.value
				}
			} : r;
		}
		case "addIdea": {
			const r = addIdea(b.ideas || [], {
				title: a.title,
				body: a.body
			}, actor, ctx);
			return r.ok ? {
				...r,
				value: {
					...b,
					ideas: r.value
				}
			} : r;
		}
		case "backIdea": {
			const r = backIdea(b.ideas || [], a.n, a.on, actor, ctx);
			return r.ok ? {
				...r,
				value: {
					...b,
					ideas: r.value
				}
			} : r;
		}
		case "dropIdea": {
			const r = dropIdea(b.ideas || [], a.n, a.reason, actor, ctx);
			return r.ok ? {
				...r,
				value: {
					...b,
					ideas: r.value
				}
			} : r;
		}
		case "makeTask": {
			const r = makeTask(b.ideas || [], b.tasks, a.n, {
				title: a.title,
				assignee: a.assignee,
				due: a.due,
				phase: a.phase,
				body: a.body
			}, actor, ctx);
			return r.ok ? {
				...r,
				value: {
					...b,
					...r.value
				}
			} : r;
		}
		case "goLive": {
			const r = goLive(b.release, a.version, actor, ctx, confirmed, a.only);
			return r.ok ? {
				...r,
				value: b
			} : r;
		}
		case "mergeRelease": {
			const r = mergeRelease(b.release, a.pr, actor, ctx);
			return r.ok ? {
				...r,
				value: b
			} : r;
		}
		case "setSettings": {
			if (!b.settings) return {
				ok: false,
				error: "This repo has no crew.json yet, so there are no team settings to change."
			};
			const r = setSettings(b.settings, a.settings, actor, ctx, a.base, confirmed);
			return r.ok ? {
				...r,
				value: {
					...b,
					settings: r.value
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
	const id = (v) => typeof v === "string" && /^\d{1,15}$/.test(v) ? v : null;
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
		case "respond": {
			const reason = o.reason === void 0 ? void 0 : str(o.reason, 400);
			return n !== null && typeof o.accept === "boolean" && reason !== null ? {
				name: "respond",
				n,
				accept: o.accept,
				...reason ? { reason } : {}
			} : null;
		}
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
		case "setLevel": {
			const level = o.level === null ? null : LEVELS.includes(o.level) ? o.level : void 0;
			return n !== null && level !== void 0 ? {
				name: "setLevel",
				n,
				level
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
			const body = o.body === void 0 ? void 0 : str(o.body, 4e3);
			const strings = (v, max, len, re) => v === void 0 ? void 0 : Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && x.length <= len && (!re || re.test(x))) ? v : null;
			const checklist = strings(o.checklist, 30, 200), helpers = strings(o.helpers, 8, 39, /^[A-Za-z0-9-]{1,39}$/);
			if (body === null || checklist === null || helpers === null) return null;
			return title !== null && assignee !== void 0 && due !== void 0 && phase !== null ? {
				name: "createTask",
				title,
				assignee,
				due,
				phase,
				...body ? { body } : {},
				...checklist?.length ? { checklist } : {},
				...helpers?.length ? { helpers } : {}
			} : null;
		}
		case "postNote": {
			const text = str(o.text, 8e3), to = typeof o.to === "string" && /^(all|[A-Za-z0-9-]{1,39}(,[A-Za-z0-9-]{1,39}){0,7})$/.test(o.to) ? o.to : null, about = o.about === void 0 ? void 0 : str(o.about, 300);
			const replyTo = o.replyTo === void 0 ? void 0 : id(o.replyTo);
			return text !== null && to !== null && about !== null && replyTo !== null ? {
				name: "postNote",
				text,
				to,
				...about ? { about } : {},
				...replyTo ? { replyTo } : {}
			} : null;
		}
		case "setPlan": {
			const text = str(o.text, 4e4);
			if (text === null) return null;
			if (o.base === void 0) return {
				name: "setPlan",
				text
			};
			const base = str(o.base, 2e5);
			return base !== null ? {
				name: "setPlan",
				text,
				base
			} : null;
		}
		case "addIdea": {
			const title = str(o.title, 400), body = o.body === void 0 ? void 0 : str(o.body, 4e3);
			return title !== null && body !== null ? {
				name: "addIdea",
				title,
				...body ? { body } : {}
			} : null;
		}
		case "backIdea": return n !== null && typeof o.on === "boolean" ? {
			name: "backIdea",
			n,
			on: o.on
		} : null;
		case "dropIdea": {
			const reason = o.reason === void 0 ? void 0 : str(o.reason, 400);
			return n !== null && reason !== null ? {
				name: "dropIdea",
				n,
				...reason ? { reason } : {}
			} : null;
		}
		case "makeTask": {
			const title = str(o.title, 400), assignee = who(o.assignee), due = date(o.due), phase = num(o.phase), body = o.body === void 0 ? void 0 : str(o.body, 4e3);
			return n !== null && title !== null && assignee !== void 0 && due !== void 0 && phase !== null && body !== null ? {
				name: "makeTask",
				n,
				title,
				assignee,
				due,
				phase,
				...body ? { body } : {}
			} : null;
		}
		case "goLive": return typeof o.version === "string" && /^v?\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(o.version) && (o.only === void 0 || o.only === "publish") ? {
			name: "goLive",
			version: o.version.replace(/^v/, ""),
			...o.only ? { only: "publish" } : {}
		} : null;
		case "mergeRelease": {
			const pr = num(o.pr);
			return pr !== null && pr > 0 ? {
				name: "mergeRelease",
				pr
			} : null;
		}
		case "setSettings": {
			const settings = settingsShape(o.settings);
			if (!settings) return null;
			if (o.base === void 0) return {
				name: "setSettings",
				settings
			};
			const base = settingsShape(o.base);
			return base ? {
				name: "setSettings",
				settings,
				base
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
		case "editPhase": {
			const title = str(o.title, 400), due = date(o.due), goal = str(o.goal ?? "", 1e3);
			if (n === null || n <= 0 || title === null || typeof due !== "string" || goal === null) return null;
			if (o.base === void 0) return {
				name: "editPhase",
				n,
				title,
				due,
				goal
			};
			const was = o.base || {};
			const base = {
				title: str(was.title, 400),
				due: str(was.due, 10),
				goal: str(was.goal, 1e5)
			};
			return base.title !== null && base.due !== null && base.goal !== null ? {
				name: "editPhase",
				n,
				title,
				due,
				goal,
				base
			} : null;
		}
		case "removePhase": return n !== null && n > 0 ? {
			name: "removePhase",
			n
		} : null;
		case "setState": return n !== null && STATES.includes(o.state) ? {
			name: "setState",
			n,
			state: o.state
		} : null;
		case "tick": {
			const index = num(o.index);
			return n !== null && index !== null && index < 500 && typeof o.done === "boolean" ? {
				name: "tick",
				n,
				index,
				done: o.done
			} : null;
		}
		case "deleteNote": {
			const i = id(o.id);
			return i ? {
				name: "deleteNote",
				id: i
			} : null;
		}
		case "markRead": {
			const i = id(o.id);
			return i && typeof o.read === "boolean" ? {
				name: "markRead",
				id: i,
				read: o.read
			} : null;
		}
		case "editTask": {
			const title = str(o.title, 400), body = str(o.body, 4e3);
			const ok = Array.isArray(o.checklist) && o.checklist.length <= 30 && o.checklist.every((i) => i && typeof i.text === "string" && i.text.length <= 200 && typeof i.done === "boolean" && (i.note === void 0 || typeof i.note === "string" && i.note.length <= 300));
			return n !== null && title !== null && body !== null && ok ? {
				name: "editTask",
				n,
				title,
				body,
				checklist: o.checklist.map((i) => ({
					text: i.text,
					done: i.done,
					...i.note ? { note: i.note } : {}
				}))
			} : null;
		}
		case "setHelpers": {
			const list = (v) => Array.isArray(v) && v.length <= 8 && v.every((x) => typeof x === "string" && /^[A-Za-z0-9-]{1,39}$/.test(x)) ? v : null;
			const helpers = list(o.helpers), equal = list(o.equal);
			return n !== null && helpers && equal ? {
				name: "setHelpers",
				n,
				helpers,
				equal
			} : null;
		}
		case "react": {
			const i = id(o.id);
			return i && typeof o.on === "boolean" ? {
				name: "react",
				id: i,
				on: o.on
			} : null;
		}
		case "setProfile": {
			const display = str(o.display, 200), colour = o.colour === null ? null : typeof o.colour === "string" && /^#[0-9a-f]{6}$/i.test(o.colour) ? o.colour : void 0;
			return display !== null && colour !== void 0 ? {
				name: "setProfile",
				display,
				colour
			} : null;
		}
	}
	return null;
}
/** Exactly a Settings object: a whole number of days and a yes or no for each check, nothing more. */
function settingsShape(v) {
	if (!v || typeof v !== "object") return null;
	const o = v;
	if (Object.keys(o).some((k) => k !== "staleDays" && k !== "checks" && k !== "review")) return null;
	if (!REVIEW_MODES.includes(o.review)) return null;
	if (!Number.isInteger(o.staleDays) || o.staleDays < 1 || o.staleDays > 365) return null;
	if (!o.checks || typeof o.checks !== "object" || Object.keys(o.checks).length !== CHECK_RULES.length) return null;
	if (!CHECK_RULES.every((k) => typeof o.checks[k] === "boolean")) return null;
	return {
		staleDays: o.staleDays,
		review: o.review,
		checks: Object.fromEntries(CHECK_RULES.map((k) => [k, o.checks[k]]))
	};
}
/**
* Undo in the real dashboard: the opposite change, sent through the same rules on what GitHub has now, so it is
* refused with a reason if the task moved on. Null when a change has no safe opposite (a new task, an accepted
* request, a deleted note): those are said plainly instead of offering Undo.
* `before` and `after` are the board either side of the change; `madeId` is the id GitHub gave a new note.
*/
function reverseOf(a, before, after, madeId) {
	const n = taskOf(a);
	const t = n !== null ? before.tasks.find((x) => x.number === n) : void 0;
	const now = n !== null ? after.tasks.find((x) => x.number === n) : void 0;
	switch (a.name) {
		case "assign":
			if (!t || !now) return null;
			if (now.offer && !t.offer) return {
				name: "cancelOffer",
				n: a.n
			};
			if ((t.helpers || []).join() !== (now.helpers || []).join() || (t.equal || []).join() !== (now.equal || []).join()) return null;
			return t.offer || t.assignee === now.assignee ? null : {
				name: "assign",
				n: a.n,
				to: t.assignee
			};
		case "setDue": return t ? {
			name: "setDue",
			n: a.n,
			due: t.due
		} : null;
		case "setLevel": return t ? {
			name: "setLevel",
			n: a.n,
			level: t.level ?? null
		} : null;
		case "setPhase": return t && t.phase ? {
			name: "setPhase",
			n: a.n,
			phase: t.phase
		} : null;
		case "setState": return t ? {
			name: "setState",
			n: a.n,
			state: t.state
		} : null;
		case "tick": return {
			name: "tick",
			n: a.n,
			index: a.index,
			done: !a.done
		};
		case "editTask": return t ? {
			name: "editTask",
			n: a.n,
			title: t.title,
			body: t.body || "",
			checklist: (t.checklist || []).map((i) => ({
				text: i.text,
				done: i.done,
				...i.note ? { note: i.note } : {}
			}))
		} : null;
		case "setHelpers": return t ? {
			name: "setHelpers",
			n: a.n,
			helpers: t.helpers || [],
			equal: t.equal || []
		} : null;
		case "markRead": return {
			name: "markRead",
			id: a.id,
			read: !a.read
		};
		case "react": return {
			name: "react",
			id: a.id,
			on: !a.on
		};
		case "backIdea": return {
			name: "backIdea",
			n: a.n,
			on: !a.on
		};
		case "postNote": return madeId ? {
			name: "deleteNote",
			id: madeId
		} : null;
		case "editPhase": {
			const p = before.phases.find((x) => x.number === a.n), q = after.phases.find((x) => x.number === a.n);
			return p && q ? {
				name: "editPhase",
				n: a.n,
				title: p.title,
				due: p.due,
				goal: p.goal,
				base: {
					title: q.title,
					due: q.due,
					goal: q.goal
				}
			} : null;
		}
		case "setPlan": return before.planDoc?.trim() && after.planDoc !== void 0 ? {
			name: "setPlan",
			text: before.planDoc,
			base: after.planDoc
		} : null;
		case "setSettings": return before.settings && after.settings ? {
			name: "setSettings",
			settings: before.settings,
			base: after.settings
		} : null;
		default: return null;
	}
}
// ../core/write.ts
var READ_ONLY = "You can only read this repo on GitHub, so crew can’t save changes for you. Ask its owner for write access.";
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
/** Typed text can't pose as one of crew's hidden markers; other HTML comments (issue templates) are left alone. */
var noMarkers = (s) => s.replace(/<!--(\s*crew:)/gi, "&lt;!--$1");
var safeText = (s) => s.replace(/<!--/g, "&lt;!--").replace(/-->/g, "--&gt;");
var pings = (to) => recipients(to).map((l) => `@${l} `).join("");
var PIN = "mutation PinBoard($id: ID!) { pinIssue(input: {issueId: $id}) { issue { number } } }";
var b64 = (text) => {
	const bytes = new TextEncoder().encode(text);
	let bin = "";
	for (const x of bytes) bin += String.fromCharCode(x);
	return btoa(bin);
};
/** Save docs/plan.md on main as one commit. When main is protected, the same change goes on a crew-plan-* branch
* with a pull request instead. Returns the PR number in that case. `expected`: the plan the change was made from;
* if main says something else now, a teammate saved in between and nothing is written. */
function savePlan(gh, main, text, me, now = Date.now(), expected) {
	return saveFile(gh, main, {
		path: "docs/plan.md",
		kind: "plan",
		text,
		message: "Update the project plan",
		expected
	}, me, now);
}
var CLASH = {
	plan: "Someone changed the plan while you were editing. Your draft is kept: copy what you need, press Cancel to see their version, then edit again.",
	settings: "Someone changed crew.json while you were saving. Showing the latest now."
};
/** One crew-owned file saved as one commit on main, or (main protected) on its own branch with a pull request.
* Never last-write-wins: the file on main must still be what the change was made from (`expected`), the save names
* the version it read, and when GitHub refuses, main is read again: if the file moved, it was a teammate's save
* (refused, nothing written); if not, main is protected (a pull request built on that same version). */
async function saveFile(gh, main, f, me, now = Date.now()) {
	const read = async (ref) => {
		try {
			const g = await gh.rest("GET", `contents/${f.path}?ref=${ref}`);
			return {
				sha: String(g?.sha || ""),
				text: typeof g?.content === "string" ? unb64(g.content) : null
			};
		} catch (e) {
			if (e instanceof GitHubError && e.status === 404) return null;
			throw e;
		}
	};
	const put = async (branch, sha) => gh.rest("PUT", `contents/${f.path}`, {
		message: f.message,
		content: b64(f.text),
		branch,
		...sha ? { sha } : {}
	});
	const before = await read(main);
	if (f.expected !== void 0 && before?.text != null && before.text.trim() !== f.expected.trim()) throw new GitHubError(CLASH[f.kind], 409);
	if (f.expected !== void 0 && !before && f.expected.trim()) throw new GitHubError(CLASH[f.kind], 409);
	try {
		await put(main, before?.sha);
		return {};
	} catch (e) {
		if (!(e instanceof GitHubError) || ![
			403,
			409,
			422
		].includes(e.status)) throw e;
		if (((await read(main))?.sha || "") !== (before?.sha || "")) throw new GitHubError(CLASH[f.kind], 409);
	}
	const head = (await gh.rest("GET", `git/ref/heads/${main}`)).object.sha;
	const branch = `crew-${f.kind}-${me.toLowerCase().replace(/[^a-z0-9-]/g, "")}-${now.toString(36)}`;
	await gh.rest("POST", "git/refs", {
		ref: `refs/heads/${branch}`,
		sha: head
	});
	await put(branch, (await read(branch))?.sha);
	return { pr: (await gh.rest("POST", "pulls", {
		title: f.message,
		head: branch,
		base: main,
		body: "Changed in the crew dashboard. Main is protected, so this waits for a review."
	})).number };
}
/** The version PR: a crew-release-vX-Y-Z branch from main where plugin.json and package.json say the new version.
* Only their "version" line changes; the result must still parse with that version, or nothing is opened. */
async function openVersionPr(gh, main, sha, v) {
	const branch = `crew-release-v${v.replace(/\./g, "-")}`;
	try {
		await gh.rest("POST", "git/refs", {
			ref: `refs/heads/${branch}`,
			sha
		});
	} catch (e) {
		if (!(e instanceof GitHubError && e.status === 422)) throw e;
		const open = await openReleasePr(gh, branch, v);
		if (open) return {
			pr: open,
			resumed: true
		};
		throw new GitHubError(`A pull request for v${v} is already being made (branch ${branch}). Merge or close it first.`, 422);
	}
	for (const file of ["plugin/.claude-plugin/plugin.json", "package.json"]) {
		const got = await gh.rest("GET", `contents/${file}?ref=${branch}`);
		const next = unb64(String(got?.content || "")).replace(/("version"\s*:\s*")[^"]*(")/, `$1${v}$2`);
		let ok = false;
		try {
			ok = JSON.parse(next).version === v;
		} catch {}
		if (!ok) throw new GitHubError(`${file} doesn’t have a version crew can change. Nothing was opened.`);
		await gh.rest("PUT", `contents/${file}`, {
			message: `Release v${v}`,
			content: b64(next),
			branch,
			sha: got.sha
		});
	}
	const pr = await gh.rest("POST", "pulls", {
		title: `Release v${v}`,
		head: branch,
		base: main,
		body: `Sets crew's version to ${v}. Opened by Go live in the crew dashboard. Once this is merged and main's checks pass, Go live publishes v${v}.`
	});
	try {
		await gh.rest("PATCH", `issues/${pr.number}`, { labels: ["release"] });
	} catch {}
	return { pr: pr.number };
}
/** The open pull request on this release branch, if Go live already made one. */
async function openReleasePr(gh, branch, v) {
	const list = await gh.rest("GET", "pulls?state=open&per_page=100");
	const hit = (Array.isArray(list) ? list : []).find((p) => p?.head?.ref === branch && p?.title === `Release v${v}`);
	return hit && Number.isInteger(hit.number) ? hit.number : null;
}
var RELEASE_TITLE = /^Release v(\d{1,4}\.\d{1,4}\.\d{1,4})$/;
var VERSION_FILES = ["package.json", "plugin/.claude-plugin/plugin.json"];
var VERSION_LINE = /^\s*"version"\s*:\s*"[^"]*",?\s*$/;
/** Merges a pull request only if Go live opened it, read fresh from GitHub: its branch is crew-release-vX-Y-Z from this
* repo (not a fork), its title is "Release vX.Y.Z", it carries the `release` label, a lead opened it, its checks all
* passed, and the only change is the "version" line of the two version files. Anything else is refused and nothing merges. */
async function mergeReleasePr(gh, main, n, isLead) {
	const no = (why) => ({
		ok: false,
		error: `PR #${n} isn’t a release pull request that Go live opened (${why}), so crew won’t merge it.`
	});
	const pr = await gh.rest("GET", `pulls/${n}`);
	const m = RELEASE_TITLE.exec(String(pr?.title || ""));
	if (!pr || !m) return no("its title isn’t “Release vX.Y.Z”");
	const v = m[1];
	if (pr.head?.ref !== `crew-release-v${v.replace(/\./g, "-")}`) return no("its branch isn’t crew-release-v" + v.replace(/\./g, "-"));
	if (!pr.head?.repo || !pr.base?.repo || pr.head.repo.full_name !== pr.base.repo.full_name) return no("it comes from a fork");
	if (pr.base?.ref !== main) return no(`it doesn’t target ${main}`);
	if (!(pr.labels || []).some((l) => (typeof l === "string" ? l : l?.name) === "release")) return no("it has no release label");
	if (!isLead(String(pr.user?.login || ""))) return no("a lead didn’t open it");
	if (pr.merged) return {
		ok: true,
		version: v,
		merged: false
	};
	if (pr.state !== "open") return {
		ok: false,
		error: `PR #${n} is closed without being merged.`
	};
	const files = await gh.rest("GET", `pulls/${n}/files?per_page=100`);
	const names = (Array.isArray(files) ? files : []).map((f) => String(f?.filename));
	if (names.length !== VERSION_FILES.length || !VERSION_FILES.every((f) => names.includes(f))) return no("it changes more than the two version files");
	for (const f of files) {
		const lines = String(f.patch || "").split("\n").filter((l) => /^[+-]/.test(l));
		const del = lines.filter((l) => l[0] === "-"), add = lines.filter((l) => l[0] === "+");
		if (f.status !== "modified" || del.length !== 1 || add.length !== 1 || !VERSION_LINE.test(del[0].slice(1)) || !VERSION_LINE.test(add[0].slice(1))) return no(`${f.filename} changes more than its version line`);
		if (!add[0].includes(`"${v}"`)) return no(`${f.filename} doesn’t set version ${v}`);
	}
	const sha = String(pr.head?.sha || "");
	if (!/^[0-9a-f]{40}$/.test(sha)) return no("its latest commit can’t be read");
	const runs = (await gh.rest("GET", `commits/${sha}/check-runs?per_page=100`))?.check_runs || [];
	const status = await gh.rest("GET", `commits/${sha}/status`);
	const statuses = Array.isArray(status?.statuses) ? status.statuses : [];
	const bad = runs.find((r) => r.status === "completed" && ![
		"success",
		"neutral",
		"skipped"
	].includes(r.conclusion));
	if (bad || ["failure", "error"].includes(status?.state)) return {
		ok: false,
		error: `PR #${n}’s checks failed${bad ? ` (${String(bad.name).slice(0, 60)})` : ""}. Nothing was merged and nothing goes live.`
	};
	if (!runs.length && !statuses.length) return {
		ok: false,
		error: `PR #${n}’s checks haven’t started yet.`,
		wait: true
	};
	if (runs.some((r) => r.status !== "completed") || statuses.length && status?.state === "pending") return {
		ok: false,
		error: `PR #${n}’s checks are still running.`,
		wait: true
	};
	if (pr.mergeable === false) return {
		ok: false,
		error: `PR #${n} has a merge conflict. Close it and press Go live again.`
	};
	await gh.rest("PUT", `pulls/${n}/merge`, {
		sha,
		merge_method: "squash",
		commit_title: `Release v${v} (#${n})`
	});
	return {
		ok: true,
		version: v,
		merged: true
	};
}
var unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
/** Team settings, written into crew.json as GitHub has it right now. Only staleDays, checks and review change; every other
* line of the file stays as it is. The lead check runs again on this fresh copy, so a stale page can't slip past it. */
async function saveSettings(gh, main, next, seen, raw, team, me, message) {
	const file = await gh.rest("GET", `contents/crew.json?ref=${main}`);
	const text = typeof file?.content === "string" ? unb64(file.content) : "";
	let obj;
	try {
		obj = JSON.parse(text);
	} catch {
		return { error: "crew.json on GitHub isn’t valid JSON right now, so crew won’t touch it. The crew doctor skill finds what is wrong." };
	}
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { error: "crew.json on GitHub isn’t a crew config right now, so crew won’t touch it." };
	const cfg = parseConfig(text);
	if (!(cfg && membersOf(cfg, raw.admins, team).find((m) => m.login.toLowerCase() === me.toLowerCase())?.role === "lead")) return { error: "Only a lead can change team settings." };
	const now = settingsOf(obj);
	if (now.staleDays !== seen.staleDays || now.review !== seen.review || Object.keys(now.checks).some((k) => now.checks[k] !== seen.checks[k])) return { error: "Someone changed the settings while you had them open. Showing theirs now." };
	obj.staleDays = next.staleDays;
	obj.review = next.review;
	obj.checks = {
		...obj.checks && typeof obj.checks === "object" && !Array.isArray(obj.checks) ? obj.checks : {},
		...next.checks
	};
	return saveFile(gh, main, {
		path: "crew.json",
		kind: "settings",
		text: JSON.stringify(obj, null, 2) + "\n",
		message,
		expected: text
	}, me);
}
async function perform(gh, repo, a, opts = {}) {
	const t0 = opts.now ?? Date.now();
	const recent = opts.cached && t0 - opts.cached.at < 1e4 && ![
		"goLive",
		"mergeRelease",
		"editPhase"
	].includes(a.name) ? opts.cached : null;
	let { snap, raw } = recent || await readSnapshot(gh, repo, opts.now);
	const n = taskOf(a);
	let fresh = null;
	if (n !== null && recent) {
		let got = null;
		try {
			got = await gh.rest("GET", `issues/${n}`);
		} catch (e) {
			if (!(e instanceof GitHubError && e.status === 404)) throw e;
		}
		if (got && got.updated_at === raw.issues.get(n)?.updatedAt) fresh = {
			body: got.body || "",
			labels: (got.labels || []).map((l) => typeof l === "string" ? l : l.name),
			updatedAt: got.updated_at
		};
		else ({snap, raw} = await readSnapshot(gh, repo, opts.now));
	}
	if (!raw.config) return {
		ok: false,
		error: raw.noConfig
	};
	const members = membersOf(raw.config, raw.admins, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])));
	const me = members.find((m) => m.login.toLowerCase() === snap.me.toLowerCase());
	if (!me) return {
		ok: false,
		error: `You (${snap.me}) aren’t in this repo’s crew.json. Ask a lead to add you.`
	};
	if (raw.readOnly) return {
		ok: false,
		error: READ_ONLY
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
	if (n !== null) {
		const issue = raw.issues.get(n);
		if (!issue) return {
			ok: false,
			error: `#${n} isn’t ${a.name.endsWith("Idea") || a.name === "makeTask" ? "an idea" : "a task"} in this repo any more.`
		};
		if (opts.base && opts.base !== issue.updatedAt) return {
			ok: false,
			error: `#${n} changed on GitHub since you opened it. Showing the latest now.`
		};
	}
	const r = runAction(a, {
		tasks: snap.tasks,
		notes: snap.notes,
		phases: snap.phases,
		ideas: snap.ideas || [],
		planDoc: snap.planDoc,
		settings: snap.settings,
		release: snap.release
	}, actor, ctx, opts.confirmed);
	if (!r.ok) return {
		ok: false,
		error: r.error || r.confirm || "That change isn’t allowed.",
		...r.wait ? { wait: true } : {}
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
			const t = r.value.tasks.at(-1);
			const body = writeWith(writeDue([noMarkers(t.body || ""), (t.checklist || []).map((i) => `- [ ] ${noMarkers(i.text)}`).join("\n")].filter(Boolean).join("\n\n"), a.due), t.assignee, t.helpers || [], []);
			const made = await gh.rest("POST", "issues", {
				title: t.title,
				body,
				assignees: t.assignee ? [t.assignee, ...t.helpers || []] : [],
				...a.phase ? { milestone: a.phase } : {}
			});
			return {
				...done,
				activity: `added #${made.number} ${made.title}`,
				number: made.number
			};
		}
		case "addIdea": {
			const idea = r.value.ideas[0];
			const made = await gh.rest("POST", "issues", {
				title: idea.title,
				body: noMarkers(idea.body),
				labels: [IDEA_LABEL]
			});
			return {
				...done,
				activity: `added the idea #${made.number} ${made.title}`,
				number: made.number
			};
		}
		case "backIdea":
			if (a.on) await gh.rest("POST", `issues/${a.n}/reactions`, { content: "+1" });
			else {
				const mine = raw.ideaThumbs.get(a.n)?.get(snap.me.toLowerCase());
				if (mine) await gh.rest("DELETE", `issues/${a.n}/reactions/${mine}`);
			}
			return done;
		case "dropIdea": {
			const why = (a.reason || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
			await gh.rest("POST", `issues/${a.n}/comments`, { body: `Not doing this idea${why ? `: ${safeText(why)}` : "."}` });
			await gh.rest("PATCH", `issues/${a.n}`, {
				state: "closed",
				state_reason: "not_planned"
			});
			return done;
		}
		case "makeTask": {
			const t = r.value.tasks.find((x) => x.number === a.n);
			const issue = raw.issues.get(a.n);
			const body = writeWith(writeDue(noMarkers(t.body || ""), t.due), t.assignee, [], []);
			const saved = await gh.rest("PATCH", `issues/${a.n}`, {
				title: t.title,
				body,
				assignees: t.assignee ? [t.assignee] : [],
				labels: issue.labels.filter((l) => l !== IDEA_LABEL),
				milestone: t.phase || null
			});
			return {
				...done,
				number: a.n,
				...saved?.updated_at ? { updatedAt: saved.updated_at } : {}
			};
		}
		case "setPlan": {
			const main = raw.config.mainBranch || "main";
			const out = await savePlan(gh, main, r.value.planDoc || "", snap.me, Date.now(), snap.planDoc);
			return out.pr ? {
				...done,
				activity: `proposed a plan change in PR #${out.pr}`,
				warning: `${main} is protected, so the change is a pull request (#${out.pr}). It shows here once it is merged.`
			} : done;
		}
		case "goLive": {
			const rel = snap.release;
			const step = goLive(rel, a.version, actor, ctx, true, a.only);
			if (!step.ok) return {
				ok: false,
				error: step.error || "That isn’t allowed.",
				...step.wait ? { wait: true } : {}
			};
			const v = step.value.version;
			if (step.value.step === "publish") {
				await gh.rest("POST", "releases", {
					tag_name: `v${v}`,
					target_commitish: rel.mainSha,
					name: `v${v}`,
					generate_release_notes: true
				});
				return {
					...done,
					warning: `Every team’s crew updates within the hour; the hosted dashboard deploys from the release.`
				};
			}
			const out = await openVersionPr(gh, raw.config.mainBranch || "main", rel.mainSha, v);
			return {
				...done,
				number: out.pr,
				activity: out.resumed ? `carried on with PR #${out.pr} for crew v${v}` : `opened PR #${out.pr} to set crew’s version to ${v}`,
				warning: `Merge PR #${out.pr} once its checks pass, then press Go live again to publish v${v}.`
			};
		}
		case "mergeRelease": {
			const leads = new Set(members.filter((m) => m.role === "lead").map((m) => m.login.toLowerCase()));
			const out = await mergeReleasePr(gh, raw.config.mainBranch || "main", a.pr, (login) => leads.has(login.toLowerCase()));
			if (!out.ok) return {
				ok: false,
				error: out.error,
				...out.wait ? { wait: true } : {}
			};
			return {
				...done,
				number: a.pr,
				activity: out.merged ? `merged PR #${a.pr}, which sets crew’s version to ${out.version}` : `found PR #${a.pr} already merged`
			};
		}
		case "setSettings": {
			const main = raw.config.mainBranch || "main";
			const words = r.activity.replace(/^changed team settings: /, "");
			const out = await saveSettings(gh, main, r.value.settings, snap.settings, raw, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])), snap.me, `Team settings: ${words}`.slice(0, 200));
			if ("error" in out) return {
				ok: false,
				error: out.error
			};
			return out.pr ? {
				...done,
				activity: `proposed a settings change in PR #${out.pr}`,
				warning: `${main} is protected, so the change is a pull request (#${out.pr}). It takes effect once it is merged.`
			} : done;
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
		case "editPhase": {
			const p = r.value.phases.find((x) => x.number === a.n);
			await gh.rest("PATCH", `milestones/${a.n}`, {
				title: p.title,
				due_on: `${p.due}T12:00:00Z`,
				description: p.goal
			});
			return done;
		}
		case "removePhase":
			await gh.rest("DELETE", `milestones/${a.n}`);
			return done;
		case "postNote": {
			const board = await ensureBoard(gh, repo, snap.board);
			const note = r.value.notes[0];
			const text = [note.title, note.text].filter(Boolean).join("\n");
			const ping = pings(note.to);
			const made = await gh.rest("POST", `issues/${board}/comments`, { body: `${marker("note", {
				kind: "note",
				to: note.to,
				about: note.about,
				reply: note.replyTo
			})}\n${ping}${safeText(text)}` });
			return {
				...done,
				id: String(made.id)
			};
		}
		case "deleteNote": {
			const note = snap.notes.find((x) => x.id === a.id);
			await gh.rest("PATCH", `issues/comments/${a.id}`, { body: `${marker("note", {
				kind: note.kind,
				to: note.to,
				about: note.about,
				reply: note.replyTo,
				deleted: 1
			})}\nDeleted.` });
			return done;
		}
		case "markRead":
			if (a.read) await gh.rest("POST", `issues/comments/${a.id}/reactions`, { content: "eyes" });
			else {
				const mine = raw.reactions.get(a.id)?.get(snap.me.toLowerCase());
				if (mine) await gh.rest("DELETE", `issues/comments/${a.id}/reactions/${mine}`);
			}
			return done;
		case "react":
			if (a.on) await gh.rest("POST", `issues/comments/${a.id}/reactions`, { content: "+1" });
			else {
				const mine = raw.thumbs.get(a.id)?.get(snap.me.toLowerCase());
				if (mine) await gh.rest("DELETE", `issues/comments/${a.id}/reactions/${mine}`);
			}
			return done;
		case "setProfile": {
			const board = await ensureBoard(gh, repo, snap.board);
			const p = {
				name: a.display.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim(),
				colour: a.colour || void 0
			};
			const body = `${marker("profile", p)}\n${safeText(p.name)}’s crew profile.`;
			const mine = raw.profiles.get(snap.me.toLowerCase());
			if (mine) await gh.rest("PATCH", `issues/comments/${mine}`, { body });
			else await gh.rest("POST", `issues/${board}/comments`, { body });
			return done;
		}
		default: {
			const before = snap.tasks.find((t) => t.number === n);
			const after = r.value.tasks.find((t) => t.number === n);
			const known = raw.issues.get(n);
			const issue = fresh ? {
				...known,
				...fresh
			} : known;
			const reason = a.name === "respond" && !a.accept ? after.declined?.reason || "" : "";
			if (a.name === "respond") await gh.rest("POST", `issues/${n}/comments`, { body: `${marker("answer", {
				v: a.accept ? "accept" : "decline",
				reason
			})}\n${a.accept ? "Accepted: taking this over." : `Said no to taking this over${reason ? `: ${safeText(reason)}` : "."}`}` });
			if (a.name === "cancelOffer") await gh.rest("POST", `issues/${n}/comments`, { body: `${marker("cancel")}\nCancelled the request to take this over.` });
			if (after.offer && after.offer.to !== before.offer?.to) {
				const asker = members.find((m) => m.login === after.offer.from)?.name || after.offer.from;
				await gh.rest("POST", `issues/${n}/comments`, { body: `${marker("offer", {
					to: "@" + after.offer.to,
					from: "@" + after.offer.from
				})}\n@${after.offer.to}, ${asker} asked you to take over this task. Answer in the crew dashboard; it stays theirs until you accept.` });
			}
			const patch = issuePatch(before, after, issue);
			if (a.name === "tick") {
				const body = writeTick(issue.body, a.index, a.done);
				if (body === null) return {
					ok: false,
					error: `#${n}’s checklist changed on GitHub since you opened it. Showing the latest now.`
				};
				patch.body = body;
			}
			if (a.name === "editTask") {
				if (after.title !== before.title) patch.title = after.title;
				patch.body = writeContent(issue.body, before.body || "", noMarkers(after.body || ""), (after.checklist || []).map((i) => ({
					text: noMarkers(i.text),
					done: i.done,
					...i.note ? { note: noMarkers(i.note) } : {}
				})));
			}
			if (!Object.keys(patch).length) return done;
			const saved = await gh.rest("PATCH", `issues/${n}`, patch);
			return {
				...done,
				...saved?.updated_at ? { updatedAt: saved.updated_at } : {}
			};
		}
	}
}
async function postOnce(gh, repo, n, opts = {}) {
	if (n.kind === "version") return postVersion(gh, repo, n.text, opts);
	if (!/^[a-z0-9]{6,32}$/.test(n.cid)) return {
		ok: false,
		error: "A note needs a proper id."
	};
	const { snap, raw } = await readSnapshot(gh, repo, opts.now);
	const already = snap.notes.find((x) => x.cid === n.cid);
	if (already) return {
		ok: true,
		activity: "already posted",
		id: already.id
	};
	if (!raw.config) return {
		ok: false,
		error: raw.noConfig
	};
	const members = membersOf(raw.config, raw.admins, new Map(snap.team.map((p) => [p.login.toLowerCase(), p.name])));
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
	if (raw.readOnly) return {
		ok: false,
		error: READ_ONLY
	};
	const text = n.text.replace(/\r\n?/g, "\n").trim();
	if (n.kind === "handoff") {
		if (!text || text.length > 8e3) return {
			ok: false,
			error: "A handoff needs some text, up to 8000 characters."
		};
		const about = /^#\d{1,9}$/.test(n.about || "") ? n.about : void 0;
		const last = snap.notes.find((x) => x.kind === "handoff" && x.claude && !x.deleted && x.who.toLowerCase() === me.login.toLowerCase() && x.about === about && x.ago < 60);
		const body = (t) => `${marker("note", {
			kind: "handoff",
			to: "all",
			about,
			by: "claude",
			cid: n.cid
		})}\n${safeText(t)}`;
		if (last) {
			await gh.rest("PATCH", `issues/comments/${last.id}`, { body: body(mergeHandoff([last.title, last.text].join("\n"), text)) });
			return {
				ok: true,
				activity: "updated the handoff",
				id: last.id
			};
		}
		const board = await ensureBoard(gh, repo, snap.board);
		const made = await gh.rest("POST", `issues/${board}/comments`, { body: body(text) });
		return {
			ok: true,
			activity: "left a handoff",
			id: String(made.id)
		};
	}
	const r = runAction({
		name: "postNote",
		text,
		to: n.to,
		about: n.about,
		replyTo: n.replyTo
	}, {
		tasks: snap.tasks,
		notes: snap.notes,
		phases: snap.phases
	}, actor, ctx);
	if (!r.ok) return {
		ok: false,
		error: r.error || "That note isn’t allowed."
	};
	const note = r.value.notes[0];
	const board = await ensureBoard(gh, repo, snap.board);
	const ping = pings(note.to);
	const made = await gh.rest("POST", `issues/${board}/comments`, { body: `${marker("note", {
		kind: "note",
		to: note.to,
		about: note.about,
		reply: note.replyTo,
		cid: n.cid
	})}\n${ping}${safeText([note.title, note.text].filter(Boolean).join("\n"))}` });
	return {
		ok: true,
		activity: r.activity,
		id: String(made.id)
	};
}
/** The crew version this person runs, in one comment of theirs on the crew board, edited when it changes. No board yet:
* nothing is written, because a version is not worth opening an issue for. */
async function postVersion(gh, repo, version, opts) {
	if (!parseVersion(version)) return {
		ok: false,
		error: "That isn’t a crew version."
	};
	const { snap, raw } = await readSnapshot(gh, repo, opts.now);
	if (!snap.team.some((p) => p.login.toLowerCase() === snap.me.toLowerCase())) return {
		ok: false,
		error: `You (${snap.me}) aren’t in this repo’s crew.json.`
	};
	if (!snap.board) return {
		ok: false,
		error: "This repo has no crew board yet."
	};
	const mine = raw.versions.get(snap.me.toLowerCase());
	if (mine?.v === version) return {
		ok: true,
		activity: "already up to date",
		id: mine.id
	};
	const body = `${marker("version", { v: version })}\nUses crew ${version}. crew keeps this comment up to date for the Members page.`;
	if (mine) {
		await gh.rest("PATCH", `issues/comments/${mine.id}`, { body });
		return {
			ok: true,
			activity: "updated the crew version",
			id: mine.id
		};
	}
	const made = await gh.rest("POST", `issues/${snap.board}/comments`, { body });
	return {
		ok: true,
		activity: "noted the crew version",
		id: String(made.id)
	};
}
/** Two chats' handoffs on one task within the hour become one: commits and changed files add up, Next and Watch out
* come from the newer chat unless it wrote none, and Uncommitted is always the newer (it is what is left now). */
function mergeHandoff(older, newer) {
	const LABELS = [
		"Done",
		"Next",
		"Watch out",
		"Changed",
		"Uncommitted"
	];
	const parse = (t) => Object.fromEntries(LABELS.map((l) => [l, new RegExp(`^${l}:\\s*(.*)$`, "mi").exec(t)?.[1].trim() || ""]));
	const a = parse(older), b = parse(newer);
	const empty = (v) => !v || /^(no commits this chat|not written down|nothing noted)/.test(v);
	const out = {
		Done: empty(a.Done) ? b.Done : empty(b.Done) ? a.Done : `${a.Done}; ${b.Done}`,
		Next: empty(b.Next) ? a.Next || b.Next : b.Next,
		"Watch out": empty(b["Watch out"]) ? a["Watch out"] || b["Watch out"] : b["Watch out"],
		Changed: [...new Set([a.Changed, b.Changed].filter(Boolean).flatMap((v) => v.split(", ")))].join(", "),
		Uncommitted: b.Uncommitted
	};
	return [newer.split("\n")[0], ...LABELS.filter((l) => out[l]).map((l) => `${l}: ${out[l].slice(0, 600)}`)].join("\n");
}
var BOARD = `query Board($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { board: issues(first: 1, labels: ["${BOARD_LABEL}"], states: OPEN) { nodes { number } } } }`;
/** The crew board's number, making and pinning it first if the team has none yet. GitHub is asked again right before
* making one: a teammate's first note may have made it since the board was read, and notes on a second one never show. */
async function ensureBoard(gh, repo, board) {
	const open = board ?? (await gh.graphql(BOARD, {
		owner: repo.owner,
		name: repo.name
	}))?.repository?.board?.nodes?.[0]?.number;
	if (open) return open;
	const made = await gh.rest("POST", "issues", {
		title: "crew board",
		labels: [BOARD_LABEL],
		body: `${marker("board")}\nThe team's notes from the crew dashboard live here as comments. Leave this issue open.`
	});
	try {
		await gh.graphql(PIN, { id: made.node_id });
	} catch {}
	return made.number;
}
/** The fields of one issue that a change touched, and nothing else. Assignees are an exact list, never added to. */
function issuePatch(before, after, issue) {
	const patch = {};
	const same = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));
	const peopleChanged = after.assignee !== before.assignee || !same(after.helpers, before.helpers) || !same(after.equal, before.equal);
	if (after.assignee !== before.assignee || !same(after.helpers, before.helpers)) patch.assignees = after.assignee ? [after.assignee, ...after.helpers || []] : [];
	if (after.state !== before.state) {
		const keep = issue.labels.filter((l) => !ALL_STATE_LABELS.includes(l));
		const add = STATE_LABEL[after.state];
		patch.labels = add ? [...keep, add] : keep;
		if (after.state === "done") patch.state = "closed";
		if (before.state === "done") patch.state = "open";
	}
	if ((after.level ?? null) !== (before.level ?? null)) {
		const keep = (patch.labels || issue.labels).filter((l) => !l.startsWith("priority:"));
		patch.labels = after.level ? [...keep, `priority:${after.level}`] : keep;
	}
	let body = issue.body;
	if (after.due !== before.due) body = writeDue(body, after.due);
	if (peopleChanged) body = writeWith(body, after.assignee, after.helpers || [], after.equal || []);
	if (body !== issue.body) patch.body = body;
	if (after.phase !== before.phase) patch.milestone = after.phase || null;
	return patch;
}
// ../core/plan.ts
/** The last 30 saves of docs/plan.md on main, newest first. */
async function planHistory(gh) {
	return (await gh.rest("GET", "commits?path=docs/plan.md&per_page=30") || []).map((c) => ({
		sha: String(c.sha),
		by: c.author?.login || c.commit?.author?.name || "someone",
		at: c.commit?.author?.date || c.commit?.committer?.date || "",
		message: String(c.commit?.message || "").split("\n")[0].slice(0, 120)
	}));
}
var fromB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
/** docs/plan.md as it was at one commit; '' if the file did not exist there. */
async function planAt(gh, sha) {
	if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw new GitHubError("That isn’t a version of the plan.", 400);
	try {
		const r = await gh.rest("GET", `contents/docs/plan.md?ref=${sha}`);
		return r?.content ? fromB64(r.content) : "";
	} catch (e) {
		if (e instanceof GitHubError && e.status === 404) return "";
		throw e;
	}
}
export { CREW_REPO, GitHubError, QUERY, allowed, allowedQuery, buildSnapshot, cleanTag, crewState, github, goLive, isCrewRepo, issuePatch, latestCrew, marker, membersOf, mergeRelease, newer, parseAction, parseConfig, perform, planAt, planHistory, postOnce, readChecklist, readDue, readHandoff, readMarker, readMarkers, readSnapshot, reverseOf, runAction, savePlan, setSettings, settingsOf, stripMarkers, suggestVersion, withCollaborators, writeDue, writeTick };
