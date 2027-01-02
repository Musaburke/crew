// End-to-end checks of the dashboard in a real browser: tasks, permissions, fields, notes, history, tour, phone.
// Run after a build: npm run build && npm run test:ui. It serves dist/ itself (vite preview on port 5180).
// Locally it uses your installed Chrome; in CI (CI=true) the Chromium that `npx playwright install` fetched.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';

const PORT = 5180;
const URL = `http://127.0.0.1:${PORT}/demo`;
const root = path.join(import.meta.dirname, '..');
const server = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
process.on('exit', () => server.kill());
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(URL)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 200));
}
const browser = await chromium.launch(process.env.CI ? {} : { channel: process.env.PW_CHANNEL || 'chrome' });
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok  ', name); } else { fail++; console.log('FAIL', name, extra); } };
const fresh = async (hash = '', query = '', w = 1440) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${URL}${query}${hash}`);
  await page.waitForTimeout(500);
  return { page, ctx, errors };
};
const toast = (page) => page.locator('.toast span').first().textContent({ timeout: 3000 }).catch(() => '');
const section = (page, name) => page.locator('section.panel', { has: page.locator(`h2:text-is("${name}"), h2 > .fold-btn:text-is("${name}")`) });

// --- member (Amira) ---
{
  const { page, ctx, errors } = await fresh('#tasks');
  const t9 = page.locator('#task-9');
  check('member: Priya’s task is locked', (await t9.locator('.locked').textContent())?.includes('Priya’s task'));
  await t9.locator('.locked').click();
  check('member: tapping the lock says why', (await t9.locator('.locked-why').textContent())?.includes('Only Priya or a lead'));
  check('member: no assign dropdown on Priya’s task', (await t9.locator('.field-btn').count()) === 0);
  check('member: no date picker on Priya’s task', (await t9.locator('.field-btn.date').count()) === 0);
  check('member: can ask Priya', await t9.locator('button:has-text("Ask Priya")').isVisible());

  await page.click('a[href="#tasks/unassigned"]');
  await page.waitForTimeout(300);
  check('member: free task has Take it', await page.locator('#task-19 button:has-text("Take it")').isVisible());
  check('member: no assign dropdown on free task', (await page.locator('#task-19 .editors .field-btn:not(.date)').count()) === 0);
  await page.click('#task-19 button:has-text("Take it")');
  check('take: toast says took #19', (await toast(page)).includes('took #19'));
  check('take: #19 left the free list', (await page.locator('#task-19').count()) === 0);
  await page.click('.toast button:has-text("Undo")');
  await page.waitForTimeout(200);
  check('undo: #19 back in free list', (await page.locator('#task-19').count()) === 1);

  await page.click('a[href="#tasks"]');
  await page.waitForTimeout(300);
  // Handing your own task only sends a request; it stays yours.
  await page.click('#task-14 .editors .field-btn:not(.date) >> nth=0');
  check('handoff: option says it asks first', (await page.locator('.listbox li:has-text("Priya")').textContent()).includes('Sends a request'));
  await page.click('.listbox li:has-text("Priya")');
  check('handoff: no confirm, just a request', (await page.locator('.confirm').count()) === 0);
  check('handoff: toast says asked Priya', (await toast(page)).includes('asked Priya to take #14'), await toast(page));
  check('handoff: still under Amira', (await section(page, 'Amira (you)').locator('#task-14').count()) === 1);
  check('handoff: shows the request in place of the Who menu', (await page.locator('#task-14 .offer-wait').textContent()).includes('Asked Priya') && (await page.locator('#task-14 .editors [aria-label^="Who has"]').count()) === 0);
  check('handoff: owner can cancel the request', await page.locator('#task-14 .offer-wait button:has-text("Cancel request")').isVisible());
  // Open #14 so we can check it stays open when it moves to Priya's group.
  await page.click('#task-14 .task-toggle');
  // Priya accepts.
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Priya")');
  await page.waitForTimeout(300);
  await page.click('a[href="#mine"]');
  await page.waitForTimeout(300);
  check('request: shows in Priya’s My tasks', (await page.locator('section.panel:has(h2 .fold-btn:has-text("Asked to take")) #task-14').count()) === 1);
  await page.click('#task-14 .offer-ask button:has-text("Accept")');
  check('accept: toast', (await toast(page)).includes('took over #14 from Amira'), await toast(page));
  await page.click('a[href="#tasks"]');
  await page.waitForTimeout(300);
  check('accept: #14 now Priya’s and paused', (await section(page, 'Priya (you)').locator('#task-14').count()) === 1 && (await page.locator('#task-14 .task-line').textContent()).includes('Paused'));
  check('accept: the opened task is still open in its new group', await page.locator('#task-14 .task-detail').isVisible());
  // Back to Amira: she has a request from Priya for #22.
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Amira")');
  await page.waitForTimeout(300);
  await page.click('a[href="#mine"]');
  await page.waitForTimeout(300);
  check('request: Amira asked to take #22', (await page.locator('#task-22 .offer-ask').count()) === 1);
  check('request: the row shows only the request, not owner, date or Ask', (await page.locator('#task-22 .editors .locked, #task-22 .editors .due-chip, #task-22 .editors button:has-text("Ask")').count()) === 0);
  await page.click('#task-22 .offer-ask button:has-text("Decline")');
  check('decline: asks why first, optional', (await page.locator('#task-22 .decline-box input').count()) === 1);
  await page.fill('#task-22 .decline-box input', 'busy with #14');
  await page.click('#task-22 .decline-box button:has-text("Say no")');
  check('decline: toast', (await toast(page)).includes('said no') && (await toast(page)).includes('busy with #14'), await toast(page));
  await page.click('a[href="#tasks"]');
  await page.waitForTimeout(300);
  check('decline: #22 stays Priya’s', (await section(page, 'Priya').locator('#task-22').count()) === 1);

  // Cancel a confirm: nothing changes.
  await page.click('#task-21 .editors .field-btn:not(.date) >> nth=0');
  await page.click('.listbox li:has-text("Nobody")');
  check('give up a not-started task: no confirm needed', (await toast(page)).includes('unassigned #21'), await toast(page));
  await page.click('.toast button:has-text("Undo")');
  await page.waitForTimeout(200);

  // Date picker by keyboard: focus starts on the current date (19 Dec), ArrowRight + Enter = 20 Dec.
  await page.click('#task-21 .field-btn.date');
  check('date: calendar opens', await page.locator('.datepop').isVisible());
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  check('date: keyboard picks 20 Dec, no warning (before the 23 Dec deadline)', (await toast(page)).includes('2026-12-20') && !(await toast(page)).includes('after'), await toast(page));
  await page.click('#task-21 .field-btn.date');
  for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  check('date: 24 Dec warns it is after the phase deadline', (await toast(page)).includes('2026-12-24') && (await toast(page)).includes('after'), await toast(page));
  await page.click('#task-21 .field-btn.date');
  await page.keyboard.press('PageUp');
  await page.keyboard.press('Enter');
  check('date: PageUp goes back a month (24 Nov), warns past', (await toast(page)).includes('2026-11-24') && (await toast(page)).includes('past'), await toast(page));
  // Date by mouse + quick pick + clear.
  await page.click('#task-21 .field-btn.date');
  await page.click('.cal-quick button:has-text("Tomorrow")');
  check('date: quick pick tomorrow', (await toast(page)).includes('2026-12-06'));
  await page.click('#task-21 .field-btn.date');
  await page.click('.cal-quick .clear');
  check('date: clear', (await toast(page)).includes('cleared the date'));
  // Escape closes without changing.
  await page.click('#task-21 .field-btn.date');
  await page.keyboard.press('Escape');
  check('date: Esc closes', (await page.locator('.datepop').count()) === 0);

  // Select by keyboard: open, move, Esc leaves value alone.
  await page.focus('#task-21 .editors .field-btn:not(.date) >> nth=0');
  await page.keyboard.press('Enter');
  check('select: opens by keyboard', await page.locator('.listbox').isVisible());
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  check('select: Esc closes', (await page.locator('.listbox').count()) === 0);
  check('select: focus returns to button', await page.evaluate(() => document.activeElement?.classList.contains('field-btn')));
  // Tab carries on from the field, and the calendar keeps it inside.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  check('select: Tab goes to the next field', (await page.locator('.listbox').count()) === 0 && await page.evaluate(() => Boolean(document.activeElement?.closest('#task-21 .editors'))));
  await page.focus('#task-21 .field-btn.date');
  await page.keyboard.press('Enter');
  for (let k = 0; k < 7; k++) await page.keyboard.press('Tab');
  check('date: Tab stays in the calendar', await page.evaluate(() => Boolean(document.activeElement?.closest('.datepop'))));
  await page.focus('.cal-nav >> nth=1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  check('date: › by keyboard turns months, it never picks a day', await page.locator('.datepop').isVisible() && await page.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'Next month');
  await page.keyboard.press('Escape');
  check('date: Esc after the arrows closes', (await page.locator('.datepop').count()) === 0);

  // New task: empty title errors; member can only pick Nobody / themselves.
  await page.click('button:has-text("New task")');
  await page.click('form.task-card button:has-text("Add task")');
  check('new task: empty title error', (await page.locator('.form-error').textContent()).includes('title'));
  check('new task: the error shows once (no error toast too)', (await page.locator('.toast.error').count()) === 0);
  check('new task: a card in the middle, page behind blurred', (await page.locator('.modal-scrim.blur').count()) === 1 && (await page.locator('form.task-card[role="dialog"]').count()) === 1);
  check('new task: title and phase marked required, the rest optional', (await page.locator('form.task-card .req').count()) === 3 && (await page.locator('form.task-card .opt').count()) === 5);
  check('new task: helpers wait for an owner', (await page.locator('form.task-card').textContent()).includes('Pick an owner first'));
  check('new task: title stops at 120 characters', (await page.getAttribute('form.task-card input', 'maxlength')) === '120');
  await page.click('form.task-card .labelled:has-text("Owner") .field-btn');
  const opts = await page.locator('.listbox li').allTextContents();
  check('new task: member sees only Nobody + self', opts.length === 2 && opts.join().includes('Amira'), opts.join('|'));
  await page.keyboard.press('Escape');
  await page.fill('form.task-card input', '   Fix the footer   ');
  await page.fill('form.task-card textarea >> nth=1', 'Links work\nLooks right on phones');
  await page.click('form.task-card button:has-text("Add task")');
  check('new task: added with clean title', (await toast(page)).includes('added #23 Fix the footer'), await toast(page));
  check('new task: card closed after adding', (await page.locator('form.task-card').count()) === 0);

  // Expand a task.
  await page.click('#task-21 .task-toggle');
  check('expand: detail shows', await page.locator('#task-21 .task-detail').isVisible());
  check('expand: history shows', (await page.locator('#task-21 .history li').count()) > 0);
  check('expand: headed blocks', (await page.locator('#task-21 .detail-block h4').count()) >= 4);

  // Ask Priya opens the note box, addressed to her, about #9.
  await page.click('#task-9 button:has-text("Ask Priya")');
  await page.waitForTimeout(400);
  check('ask: opens the note card', (await page.locator('form.note-box h2').textContent()) === 'Ask Priya about #9');
  check('ask: addressed to Priya', (await page.locator('.note-controls .labelled:has-text("To") .field-value').textContent()) === 'Priya');
  check('ask: about #9', (await page.locator('.note-controls .labelled:has-text("About") .field-value').textContent()).startsWith('#9'));
  check('notes: empty post disabled', await page.locator('.note-box button[type=submit]').isDisabled());
  check('ask: the button says Send', (await page.locator('.note-box button[type=submit]').textContent()) === 'Send');
  await page.fill('.note-box textarea', 'Can you move the date?\nI need the picker for the results page.');
  await page.click('.note-box button[type=submit]');
  check('notes: posted', (await toast(page)).includes('Note posted'));
  check('notes: the card closes after posting', (await page.locator('form.note-box').count()) === 0);
  await page.click('.sidebar a[href="#notes"]');
  await page.waitForTimeout(250);
  await page.click('.page-head button:has-text("Write a note")');
  await page.fill('.note-box textarea', 'Three lines\nsecond line\nthird line');
  await page.click('button:has-text("Post note")');
  await page.click('a[href="#notes/all"]');
  await page.waitForTimeout(250);
  check('notes: line breaks are kept', (await page.locator('.note-card:has(h3:text-is("Three lines")) p').evaluate((el) => el.getClientRects().length && el.offsetHeight > parseFloat(getComputedStyle(el).lineHeight) * 1.5)));
  check('notes: shows in Everything', await (async () => { await page.click('a[href="#notes/all"]'); await page.waitForTimeout(250); return (await page.locator('.note-card h3:text-is("Can you move the date?")').count()) === 1; })());
  check('no page errors (member run)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- lead (Jon) ---
{
  const { page, ctx, errors } = await fresh('#tasks');
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Jon")');
  await page.waitForTimeout(300);
  check('lead: Priya’s task has assign dropdown', (await page.locator('#task-9 .editors .field-btn:not(.date)').count()) >= 1);
  check('lead: phase dropdown shown', (await page.locator('#task-9 .phase-field').count()) === 1);
  await page.click('#task-9 .editors .field-btn:not(.date) >> nth=0');
  await page.click('.listbox li:has-text("Amira")');
  check('lead: paused work asks first', await page.locator('.confirm').isVisible());
  check('danger: taking someone’s work is red', (await page.locator('.confirm.danger').count()) === 1);
  await page.click('.confirm button:has-text("Yes, change it")');
  check('lead: assigned #9 to Amira', (await toast(page)).includes('#9'), await toast(page));
  await page.click('#task-9 .phase-field .field-btn');
  await page.click('.listbox li:has-text("Launch beta")');
  check('lead: moved phase', (await toast(page)).includes('moved #9 to Launch beta'), await toast(page));
  check('no page errors (lead run)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- popovers always on screen ---
for (const w of [1440, 390, 700]) {
  const { page, ctx } = await fresh('#tasks', '', w);
  const inView = async (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }, sel);
  for (const n of [14, 21]) {
    await page.locator(`#task-${n} .field-btn.date`).scrollIntoViewIfNeeded();
    await page.click(`#task-${n} .field-btn.date`);
    await page.waitForTimeout(150);
    check(`calendar #${n} fully on screen at ${w}px`, await inView('.datepop'));
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(150);
  const last = page.locator('.task .field-btn.date').last();
  await last.click();
  await page.waitForTimeout(150);
  check(`calendar at page bottom on screen at ${w}px`, await inView('.datepop'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#plan'; });
  await page.waitForTimeout(400);
  await page.click('.mini-card:has-text("#21")');
  await page.waitForTimeout(300);
  await page.click('.task-sheet .field-btn.date');
  await page.waitForTimeout(150);
  check(`calendar inside the task sheet on screen at ${w}px`, await inView('.datepop'));
  await ctx.close();
}

// --- history ---
{
  const { page, ctx, errors } = await fresh('#history');
  check('history: has entries', (await page.locator('.log li').count()) > 5);
  await page.click('.history-bar .field-btn');
  await page.click('.listbox li:has-text("Jon")');
  const names = await page.locator('.log-words b').allTextContents();
  check('history: filter by Jon', names.length > 0 && names.every((n) => n === 'Jon'), names.join(','));
  await page.click('a[href="#history/notes"]');
  await page.waitForTimeout(200);
  check('history: notes filter', (await page.locator('.log-task').count()) === 0);
  check('history: says nothing is lost, and undo keeps its line', (await page.locator('.page-head p').textContent()).includes('Undo adds a line'));
  check('no page errors (history)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- phases (lead): rename with undo, remove with a confirm; members get neither ---
{
  const { page, ctx, errors } = await fresh('#plan');
  check('phases: a member sees no Edit', (await page.locator('.phase-edit-btn').count()) === 0);
  await page.click('.view-as');
  await page.click('.listbox li:has-text("Jon")');
  await page.waitForTimeout(300);
  await page.click('button[aria-label="Change Search works"]');
  check('phases: edit opens the card', (await page.locator('form.task-card h2').textContent()).startsWith('Change'));
  await page.locator('form.task-card input').first().fill('Search is live');
  await page.click('form.task-card button:has-text("Save")');
  check('phases: rename toast', (await toast(page)).includes('renamed the phase Search works to Search is live'));
  check('phases: renamed', (await page.locator('#ph-1').textContent()) === 'Search is live');
  await page.click('.toast button:has-text("Undo")');
  await page.waitForTimeout(200);
  check('phases: undo puts the name back', (await page.locator('#ph-1').textContent()) === 'Search works');
  await page.click('button[aria-label="Change Launch beta"]');
  await page.click('form.task-card button:has-text("Remove phase")');
  check('phases: remove asks first', (await page.locator('.confirm').textContent()).includes('tasks stay, with no phase'));
  check('danger: removing a phase is red', (await page.locator('.confirm.danger .btn.danger').count()) === 1);
  await page.click('.confirm button:has-text("Remove phase")');
  await page.waitForTimeout(300);
  check('phases: removed, its tasks wait under No phase', (await page.locator('h2:text-is("Launch beta")').count()) === 0 && (await page.locator('h2:has-text("Not in a phase yet")').count()) === 1);
  check('phases: the no-phase list sits under the phases, open tasks only', (await page.locator('.phase-cols .unphased').count()) === 0 && (await page.locator('.unphased .mini-card').count()) === 4);
  check('roadmap: one step per phase, one marked You are here', (await page.locator('.step').count()) === 2 && (await page.locator('.step.here').count()) === 1);
  await page.evaluate(() => { location.hash = "prs/history"; }); await page.waitForTimeout(300);
  check('prs: history tab lists merged and closed', (await page.locator('#pr-history').count()) === 1 && (await page.locator('.rows li').count()) === 4);
  await page.evaluate(() => { location.hash = "mine"; }); await page.waitForTimeout(300);
  // Edit task: same card, saves title and checklist.
  await page.locator('#task-12 .task-toggle').click();
  await page.click('#task-12 button:has-text("Edit task")');
  check('edit: opens the card filled in', (await page.locator('form.task-card input').first().inputValue()) === 'Flight price API');
  await page.locator('form.task-card input').first().fill('Flight price API v2');
  await page.click('form.task-card button:has-text("+ Add a step")');
  await page.locator('.check-edit li:last-child .text-field').fill('Log slow calls');
  await page.click('.check-edit li:last-child .add-note');
  await page.locator('.check-edit li:last-child .check-note-field').fill('Anything over 2 seconds');
  await page.click('form.task-card button:has-text("Save")');
  check('edit: a step\'s description shows under it', ((await page.locator('#task-12 .checklist .check-note').last().textContent()) || '') === 'Anything over 2 seconds');
  check('edit: renamed', ((await page.locator('#task-12 .row-main b').textContent()) || '').includes('v2'));
  check('edit: new step in the checklist', (await page.locator('#task-12 ul.checklist:not(.people-list) li').count()) === 5);
  // Talk inside the task: lands in the task and counts as a note.
  await page.fill('#talk-12', 'Can you check the cache?');
  await page.click('#task-12 .talk-box button');
  await page.waitForTimeout(200);
  check('talk: message shows in the task', ((await page.locator('#task-12 .talk li').last().textContent()) || '').includes('Can you check the cache?'));
  await page.evaluate(() => { location.hash = 'tasks'; }); await page.waitForTimeout(300);
  await page.locator('#task-9 .task-toggle').click();
  await page.waitForTimeout(200);
  const gh9 = page.locator('#task-9 .talk li', { hasText: 'cache it for a day' });
  check('talk: a comment left on the GitHub issue shows in the task', (await gh9.count()) === 1);
  check('talk: it links to the comment on GitHub', ((await gh9.locator('a.talk-gh').getAttribute('href')) || '').endsWith('/issues/9#issuecomment-9001'));
  await page.evaluate(() => { location.hash = 'mine'; }); await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  check('helpers: Jon sees who helps on his task', ((await page.locator('#task-12 .row-main > span').textContent()) || '').startsWith('with Amira'));
  await page.evaluate(() => { location.hash = 'plan'; }); await page.waitForTimeout(300);
  // Drag a task into the other phase (leads).
  // The browser's own drag events with one shared DataTransfer: steady on slow CI machines, unlike a mouse drag.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    const from = [...document.querySelectorAll('.mini-card')].find((el) => el.textContent.includes('#9 Airport picker'));
    const to = document.querySelectorAll('.phase-col')[1];
    from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.locator('.phase-col').nth(1).locator('.mini-card:has-text("#9 Airport picker")').waitFor({ timeout: 3000 }).catch(() => {});
  check('drag: the task moved phase', (await page.locator('.phase-col').nth(1).locator('.mini-card:has-text("#9 Airport picker")').count()) === 1);
  await page.click('.toast button:has-text("Undo")'); await page.waitForTimeout(200);
  // N opens New task anywhere.
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('n');
  check('keys: N opens New task', (await page.locator('form.task-card h2').textContent()) === 'New task');
  await page.keyboard.press('Escape');
  await page.click('.plan-doc button:has-text("Edit")');
  await page.fill('#plan-text', '# Changed');
  await page.click('button:has-text("Save plan")');
  await page.click('.toast button:has-text("Undo")');
  await page.waitForTimeout(200);
  check('plan: undo after saving brings the old plan back', (await page.locator('.plan-doc').textContent()).includes('Flight finder'));
  // Shortcuts
  await page.keyboard.press('3');
  await page.waitForTimeout(400);
  check('keys: 3 opens Tasks', page.url().endsWith('#tasks'));
  await page.keyboard.press('/');
  await page.waitForTimeout(100);
  check('keys: / focuses search', (await page.evaluate(() => document.activeElement?.id)) === 'task-search');
  await page.keyboard.type('5');
  check('keys: typing in a field is just typing', page.url().endsWith('#tasks'));
  await page.locator('#task-search').fill('');
  await page.locator('#task-search').blur();
  await page.keyboard.press('?');
  check('keys: ? lists the shortcuts', await page.locator('.confirm.keys').isVisible());
  await page.keyboard.press('Escape');
  check('keys: Esc closes the list', (await page.locator('.confirm.keys').count()) === 0);
  await page.keyboard.press('0');
  await page.waitForTimeout(300);
  check('keys: 0 opens Settings, the tenth page', page.url().endsWith('#settings'));
  check('no page errors (phases)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- Sidebar: Settings is always visible, and a cue shows when the link list scrolls ---
{
  for (const h of [900, 520]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: h } });
    const page = await ctx.newPage();
    await page.goto(`${URL}#overview`);
    await page.waitForTimeout(600);
    const st = page.locator('.sidebar .side-foot a[href="#settings"]');
    const box = await st.boundingBox();
    check(`sidebar ${h}px: Settings is pinned in view without scrolling`, !!box && box.y >= 0 && box.y + box.height <= h, JSON.stringify(box));
    const more = page.locator('.sidebar .nav-more');
    const overflow = await page.evaluate(() => { const n = document.querySelector('.sidebar nav'); return n.scrollHeight > n.clientHeight + 6; });
    check(`sidebar ${h}px: the More cue shows exactly when the list overflows`, (await more.count()) === (overflow ? 1 : 0), String(overflow));
    if (overflow) {
      await more.click();
      await page.evaluate(() => { const n = document.querySelector('.sidebar nav'); n.scrollTop = n.scrollHeight; });
      await page.waitForTimeout(400);
      check(`sidebar ${h}px: the cue goes away at the end of the list`, (await more.count()) === 0);
    }
    await st.click();
    await page.waitForTimeout(300);
    check(`sidebar ${h}px: Settings opens`, page.url().endsWith('#settings'));
    await ctx.close();
  }
}

// --- Overview: one fixed layout with the Today band; Get set up drops finished steps ---
{
  const { page, ctx, errors } = await fresh('#overview');
  check('overview: no Customise', (await page.locator('text=Customise').count()) === 0);
  check('overview: greeting', /^(Morning|Afternoon|Evening), Amira$/.test((await page.locator('.ov-hello h1').textContent()) || ''));
  check('overview: away line in the sample team', ((await page.locator('.ov-hello p').textContent()) || '').startsWith('Since '));
  check('overview: 3 number cards', (await page.locator('.ov-stats .ov-box').count()) === 3);
  check('overview: one group of bars per task due this week', (await page.locator('.ov-stats .ov-box').first().locator('.ov-bars span').count()) === Number(await page.locator('.ov-num').first().textContent()));
  check('overview: the gap between two tasks is clearly wider than between two bars', await page.locator('.ov-stats .ov-box').first().locator('.ov-bars').evaluate((el) => {
    const [a, b] = [...el.children].map((g) => [...g.children].map((i) => i.getBoundingClientRect()));
    return b[0].left - a[a.length - 1].right >= 1.8 * (a[1].left - a[0].right);
  }));
  // On a slow machine the cards are still easing in here. Playwright then retries the hover and scrolls the card, and a scroll hides the tip.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect.getComputedTiming().endTime !== Infinity).map((x) => x.finished.catch(() => {}))));
  await page.locator('.ov-bars span').first().hover();
  check('overview: hovering a bar names its task', /^#\d+ /.test((await page.locator('.ov-tip b').textContent()) || ''));
  const squares = () => page.locator('.ov-squares i').evaluateAll((l) => l.map((x) => `${x.className}`).join());
  const sizes = () => page.locator('.ov-squares i').first().evaluate((x) => `${x.offsetWidth}x${x.offsetHeight}`);
  const [team, size] = [await squares(), await sizes()];
  await page.click('.ov-activity button:text-is("You")');
  check('calendar: You shows less than Team', (await squares()) !== team);
  await page.click('.ov-activity button:text-is("Year")');
  check('calendar: Year keeps the same square size', (await sizes()) === size && size === '26x26', size);
  await page.click('.ov-activity button:text-is("30 days")');
  await page.click('.ov-activity button:text-is("Team")');
  await page.locator('.ov-squares [tabindex="0"]').focus();
  await page.keyboard.press('ArrowLeft');
  check('calendar: arrow keys move a week back', (await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '')).startsWith('Sat 28 Nov'));
  check('needs you: 4 first, the rest on request', (await page.locator('.ov-needs li').count()) === 4);
  await page.click('.ov-more');
  check('needs you: all of them', (await page.locator('.ov-needs li').count()) === Number(await page.locator('.ov-needs h2 em').textContent()));
  // The look menu: mode and background apply at once, stay after a reload, and an outside click closes it.
  await page.click('.me .swatch');
  await page.click('.picker button:text-is("Light")');
  check('look: light mode, and the fence light holds still', await page.evaluate(() => document.documentElement.dataset.mode === 'light' && getComputedStyle(document.querySelector('.fence-glint')).display === 'none'));
  await page.click('.picker button:text-is("Calm")');
  check('look: Calm takes the fence away', (await page.locator('.fence').count()) === 0);
  check('look: 8 pairs', (await page.locator('.pairs .pair').count()) === 8);
  await page.mouse.click(900, 850);
  check('look: an outside click closes the menu', (await page.locator('.picker').count()) === 0);
  await page.reload(); await page.waitForTimeout(500);
  check('look: kept after a reload', await page.evaluate(() => document.documentElement.dataset.mode === 'light' && !document.querySelector('.fence')));
  await page.evaluate(() => { location.hash = '#tasks'; });
  await page.locator('.task-toggle').first().hover(); await page.waitForTimeout(300);
  check('look: a hovered task title stays dark in light mode', await page.locator('.task-toggle .row-main b').first().evaluate((el) => getComputedStyle(el).color.match(/\d+/g).slice(0, 3).every((n) => Number(n) < 60)));
  await page.evaluate(() => { location.hash = '#overview'; });
  await page.locator('.ov-hello button:text-is("New task")').click();
  check('look: the button strip in a form is light in light mode', await page.locator('.task-card .form-actions').evaluate((el) => !getComputedStyle(el).backgroundImage.includes('20, 20, 24')));
  await page.keyboard.press('Escape');
  await page.evaluate(() => localStorage.removeItem('crew:look')); await page.reload(); await page.waitForTimeout(500);
  const steps = async () => page.locator('.setup-list li').count();
  const before = await steps();
  check('setup: shows for a member with steps left', before >= 1, String(before));
  await page.click('.me .swatch');
  await page.locator('.pairs .pair').first().click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('setup: picking colours (even the default pair) ticks that step, greyed at the bottom', (await page.locator('.setup').count()) === 0 || (await page.locator('.setup-list li.done:has-text("Pick your colours")').count()) === 1);
  await page.evaluate(() => { localStorage.removeItem('crew:colours-picked'); localStorage.removeItem('crew:colours'); });
  await page.reload();
  await page.waitForTimeout(600);
  check('setup: finished steps stay, greyed', (await page.locator('.setup-list li.done').count()) >= 1);
  await page.click('.setup-hide');
  check('setup: hiding it keeps the keyboard on the page', await page.evaluate(() => document.activeElement?.id === 'main'));
  check('setup: Hide hides it', (await page.locator('.setup').count()) === 0);
  check('setup: the toast says where to get it back', (await toast(page)).includes('shortcuts list'));
  await page.click('.toast button:has-text("Undo")');
  await page.waitForTimeout(300);
  check('setup: Undo brings it back', (await page.locator('.setup').count()) === 1);
  await page.click('.setup-hide');
  await page.waitForTimeout(200);
  await page.keyboard.press('?');
  await page.waitForTimeout(300);
  await page.click('.keys-hidden button:has-text("Show it again")');
  await page.waitForTimeout(400);
  check('setup: the shortcuts list brings it back', (await page.locator('.setup').count()) === 1);
  await page.click('.setup-hide');
  await page.waitForTimeout(200);
  await page.click('.how-link');
  await page.waitForTimeout(400);
  await page.click('button:has-text("Show Get set up again")');
  await page.waitForTimeout(500);
  check('setup: How crew works brings it back', (await page.locator('.setup').count()) === 1);
  check('no page errors (overview)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- Notes: Team tab, Decisions only, search, several people, 👍 ---
{
  const { page, ctx, errors } = await fresh('#notes/team');
  const titles = async () => (await page.locator('.note-card h3').allTextContents()).join(' | ');
  check('team: notes to everyone, read or not', (await titles()).includes('Away until Monday') && !(await titles()).includes('Demo on Friday'));
  await page.check('text=Decisions only');
  check('team: Decisions only', (await page.locator('.note-card').count()) === 2 && (await page.locator('.note-card.decision').count()) === 2);
  await page.uncheck('text=Decisions only');
  await page.fill('.note-search input', 'cache');
  check('search: finds by words', (await titles()).includes('Plain Map') && !(await titles()).includes('Away until Monday'));
  check('search: kept in the address', page.url().includes('q=cache'));
  await page.fill('.note-search input', 'zzzz');
  check('search: says when nothing matches', ((await page.locator('.empty').textContent()) || '').includes('match'));
  await page.fill('.note-search input', '');
  const card = page.locator('.note-card', { has: page.locator('h3:text-is("The price API allows 50 calls a minute")') });
  await card.locator('.like').click();
  check('like: count goes up and it is yours', (await card.locator('.like').textContent()) === '👍1' && (await card.locator('.like').getAttribute('aria-pressed')) === 'true');
  await card.locator('.like').click();
  check('like: tap again takes it back', (await card.locator('.like').textContent()) === '👍');
  await page.click('.page-head button:has-text("Write a note")');
  await page.fill('textarea[aria-label="Note"]', 'Standup moved to 10');
  await page.click('[aria-label^="To:"]');
  await page.click('.listbox li:has-text("Jon")');
  await page.click('.listbox li:has-text("Priya")');
  await page.keyboard.press('Escape');
  check('to: several people', (await page.locator('[aria-label^="To:"] .field-value').textContent()) === 'Jon, Priya');
  await page.click('button:has-text("Post note")');
  await page.click('a[href="#notes/sent"]');
  await page.waitForTimeout(300);
  check('to: the note says who it went to', ((await page.locator('.note-card .note-who span').first().textContent()) || '').startsWith('Note to Jon and Priya'));
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Priya")');
  await page.waitForTimeout(300);
  await page.click('a[href="#notes"]');
  await page.waitForTimeout(300);
  check('to: each person gets it in For you', (await titles()).includes('Standup moved to 10') && (await titles()).includes('Demo on Friday at 4?'));
  check('no page errors (notes)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- tour ---
{
  const { page, ctx } = await fresh('', '?tour=1');
  await page.waitForTimeout(600);
  check('tour: shows on first visit', await page.locator('.tour-tip').isVisible());
  await page.click('.tour-skip');
  check('tour: skip closes it', (await page.locator('.tour').count()) === 0);
  check('tour: remembered', (await page.evaluate(() => localStorage.getItem('crew:tour'))) === 'done');
  check('tour: ?tour removed from address', !page.url().includes('tour'));
  await page.reload();
  await page.waitForTimeout(900);
  check('tour: does not replay on reload', (await page.locator('.tour').count()) === 0);
  await page.click('.how-link');
  await page.waitForTimeout(400);
  await page.click('button:has-text("Show me around the dashboard")');
  await page.waitForTimeout(300);
  let steps = 0;
  while (steps < 15 && (await page.locator('.tour-tip').count())) {
    const label = await page.locator('.tour-tip .btn').textContent();
    await page.click('.tour-tip .btn');
    await page.waitForTimeout(650);
    steps++;
    if (label === 'Start using crew') break;
  }
  check('tour: restart + all steps finish', steps === 10 && (await page.locator('.tour').count()) === 0, `steps=${steps}`);
  check('tour: leaves the Back button history alone', (await page.evaluate(() => history.length)) <= 4, String(await page.evaluate(() => history.length)));
  await page.click('.how-link');
  await page.waitForTimeout(400);
  await page.click('button:has-text("Show me around the dashboard")');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  check('tour: Esc skips', (await page.locator('.tour').count()) === 0);
  await ctx.close();
}
// The note must leave most of what it points at in view (it used to cover three quarters of My tasks on a phone).
for (const [w, h, step] of [[390, 700, 3], [1280, 800, 1]]) {
  const { page, ctx } = await fresh('', '?tour=1', w);
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(600);
  for (let k = 0; k < step; k++) await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1300);
  const covered = await page.evaluate(() => {
    const a = document.querySelector('.tour-tip').getBoundingClientRect(), l = document.querySelector('.tour-hole').getBoundingClientRect();
    return Math.max(0, Math.min(a.right, l.right) - Math.max(a.left, l.left)) * Math.max(0, Math.min(a.bottom, l.bottom) - Math.max(a.top, l.top)) / (l.width * l.height);
  });
  check(`tour: the note leaves its subject in view at ${w}`, covered < 0.35, String(covered));
  await ctx.close();
}


// --- modals hold focus, then give it back ---
{
  const { page, ctx, errors } = await fresh('#plan');
  const opener = page.locator('.mini-card:has-text("#21")');
  await opener.click();
  await page.waitForTimeout(250);
  for (let k = 0; k < 25; k++) await page.keyboard.press('Tab');
  check('modal: Tab stays inside the task panel', await page.evaluate(() => Boolean(document.activeElement?.closest('.task-sheet'))));
  check('modal: the page behind is inert', await page.evaluate(() => document.querySelector('.shell')?.hasAttribute('inert')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('modal: focus returns to the card that opened it', await page.evaluate(() => document.activeElement?.textContent?.includes('#21')));
  check('plan: the document shows no raw Markdown', !(await page.locator('.doc').textContent()).includes('##'));
  check('no page errors (modal)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- pull requests: every PR in exactly one group ---
{
  const { page, ctx } = await fresh('#prs');
  const rows = await page.locator('main .rows > li').count();
  check('prs: each PR shows once', rows === 4, String(rows));
  await ctx.close();
}

// --- task search, saved in the address ---
{
  const { page, ctx } = await fresh('#tasks');
  await page.fill('.filter-row input[type=search]', 'airport');
  await page.waitForTimeout(150);
  check('filter: search narrows the list', (await page.locator('main .task').count()) === 1);
  check('filter: kept in the address', page.url().includes('q=airport'));
  await page.reload();
  await page.waitForTimeout(500);
  check('filter: survives a reload', (await page.inputValue('.filter-row input[type=search]')) === 'airport');
  await ctx.close();
}

// --- copy that fails says so ---
{
  const { page, ctx } = await fresh('#tasks/unassigned');
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) } }); });
  await page.click('#task-19 .cmd-chip');
  await page.waitForTimeout(150);
  check('copy: a blocked clipboard says how to copy by hand', (await page.locator('#task-19 .cmd-chip').textContent()).includes('C to copy'));
  await ctx.close();
}

// --- round B: status, checklist ticks, replies, read marks, delete, Sent ---
{
  const { page, ctx, errors } = await fresh('#mine?open=14');
  await page.locator('#task-14 .task-detail').waitFor();
  // Tick the last checklist item on her own task.
  const box = page.locator('#task-14 .checklist .tick').nth(2);
  await box.click();
  check('tick: the item is ticked', await page.locator('#task-14 .checklist input').nth(2).isChecked());
  check('tick: row count says 3/3', (await page.locator('#task-14 .row-main').textContent()).includes('3/3'));
  // Status: owner sets Paused from the row.
  await page.click('#task-14 [aria-label^="Status of #14"]');
  await page.click('.listbox li:has-text("Paused")');
  await page.waitForTimeout(200);
  check('status: owner pauses her task', (await page.locator('#task-14 [aria-label^="Status of #14"]').textContent()).includes('Paused'));
  // Done with everything ticked: no confirm, and it closes.
  await page.click('#task-14 [aria-label^="Status of #14"]');
  await page.click('.listbox li:has-text("Done")');
  await page.waitForTimeout(250);
  check('status: done needs no confirm when all ticked', (await page.locator('.confirm').count()) === 0);
  check('status: a member can’t reopen', (await page.locator('#task-14 [aria-label^="Status of #14"]').count()) === 0);
  // Done with items left asks first.
  await page.click('.sidebar a[href="#tasks"]');
  await page.waitForTimeout(250);
  await page.click('.tabs a[href="#tasks/unassigned"]');
  await page.waitForTimeout(250);
  await page.click('#task-19 .take');
  await page.waitForTimeout(200);
  await page.click('.sidebar a[href="#mine"]');
  await page.waitForTimeout(250);
  await page.click('#task-19 [aria-label^="Status of #19"]');
  await page.click('.listbox li:has-text("Done")');
  await page.waitForTimeout(200);
  check('status: done with items left asks first', (await page.locator('.confirm').textContent()).includes('1 checklist item is not ticked'));
  check('danger: a safe confirm stays calm (not red)', (await page.locator('.confirm.danger').count()) === 0);
  await page.click('.confirm button:has-text("Cancel")');

  // Notes: reply, threads, auto-read, delete.
  await page.click('.sidebar a[href="#notes"]');
  await page.waitForTimeout(300);
  const title = 'h3:text-is("Pull main before you touch the rows")';
  const jonNote = page.locator('.note-card', { has: page.locator(title) });
  check('for you: Jon’s unread note is here', (await jonNote.count()) === 1);
  await jonNote.locator('.note-actions button:has-text("Reply")').click();
  await page.waitForTimeout(300);
  check('thread: Reply opens the whole conversation', (await page.locator('.thread-panel .msg').count()) === 4);
  check('thread: unread messages are tagged New', (await page.locator('.thread-panel .msg-new').count()) >= 1);
  check('thread: the reply box has focus', await page.evaluate(() => document.activeElement?.closest('.thread-reply') !== null));
  await page.fill('.thread-reply textarea', 'Pulled, thanks');
  await page.click('.thread-reply button:has-text("Send")');
  await page.waitForTimeout(250);
  check('thread: the reply lands at the bottom', (await page.locator('.thread-panel .msg').last().textContent()).includes('Pulled, thanks'));
  await page.fill('.thread-reply textarea', 'One more thing');
  await page.click('.thread-reply button:has-text("Send")');
  await page.waitForTimeout(250);
  const texts = await page.locator('.thread-panel .msg').allTextContents();
  check('thread: same-minute replies stay in order', texts.at(-2).includes('Pulled, thanks') && texts.at(-1).includes('One more thing'), texts.slice(-2).join(' | '));
  await page.locator('.thread-panel .msg').last().locator('button:has-text("Delete")').click();
  await page.waitForTimeout(200);
  check('delete: the confirm opens over the thread', await page.locator('.confirm button:has-text("Delete")').isVisible());
  await page.click('.confirm button:has-text("Delete")');
  await page.waitForTimeout(250);
  check('delete: the reply says Message deleted', (await page.locator('.thread-panel .msg').last().textContent()).includes('Message deleted'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('thread: Escape closes it', (await page.locator('.thread-panel').count()) === 0);
  check('read: opening the thread read it, so it left For you', (await jonNote.count()) === 0);
  await page.click('a[href="#notes/all"]');
  await page.waitForTimeout(250);
  check('read: still in Everything, marked Read', (await jonNote.locator('[aria-pressed="true"]').count()) === 1);
  check('reply: the card shows the newest reply', (await jonNote.locator('.last-reply').textContent()).includes('Message deleted'));
  await page.click('a[href="#notes/threads"]');
  await page.waitForTimeout(250);
  check('threads: the conversation is a row, newest first', (await page.locator('.thread-row').first().textContent()).includes('Pull main before you touch the rows'));
  // Jon sees the deleted reply too, and his reply lands at the bottom.
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Jon")');
  await page.waitForTimeout(300);
  await page.click('.sidebar a[href="#notes"]');
  await page.click('a[href="#notes/threads"]');
  await page.waitForTimeout(250);
  await page.click('.thread-row >> nth=0');
  await page.waitForTimeout(250);
  check('threads: a row opens the panel', (await page.locator('.thread-panel .msg').count()) === 6);
  check('delete: the other person sees Message deleted', (await page.locator('.thread-panel .msg').last().textContent()).includes('Message deleted'));
  await page.fill('.thread-reply textarea', 'Jon here');
  await page.click('.thread-reply button:has-text("Send")');
  await page.waitForTimeout(250);
  check('thread: another person’s reply lands at the bottom', (await page.locator('.thread-panel .msg').last().textContent()).includes('Jon here'));
  await page.click('.thread-panel .close');
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Amira")');
  await page.waitForTimeout(300);
  await page.click('.sidebar a[href="#notes"]');
  await page.waitForTimeout(250);
  check('for you: Jon’s new reply brings the thread back', (await jonNote.count()) === 1);
  await jonNote.locator('button:has-text("Mark as read")').click();
  await page.waitForTimeout(200);
  check('read: Mark as read clears the thread without opening it', (await jonNote.count()) === 0);
  await page.click('.page-head button:has-text("Write a note")');
  await page.fill('.note-box textarea', 'Rows are ready for review');
  await page.click('.note-box button[type=submit]');
  await page.waitForTimeout(200);
  await page.click('a[href="#notes/sent"]');
  await page.waitForTimeout(250);
  const mine = page.locator('.note-card', { has: page.locator('h3:text-is("Rows are ready for review")') });
  check('sent: my note with its read state', (await mine.locator('.read-state').textContent()) === 'Not read yet');
  await mine.locator('button:has-text("Delete")').click();
  check('delete: asks first', (await page.locator('.confirm').textContent()).includes('Delete this note?'));
  check('danger: deleting a note is red', (await page.locator('.confirm.danger').count()) === 1);
  await page.click('.confirm button:has-text("Delete")');
  await page.waitForTimeout(200);
  check('delete: gone from Sent', (await page.locator('.note-card h3:text-is("Rows are ready for review")').count()) === 0);
  check('delete: a member can’t delete Jon’s note', (await page.locator('.note-card', { has: page.locator('h3:text-is("The price API allows 50 calls a minute")') }).locator('button:has-text("Delete")').count()) === 0);
  check('no page errors (round B)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- sign-in goes to the hosted Worker; the sample team stays one click away ---
{
  const { page, ctx } = await fresh('', '');
  await page.goto(URL.replace('/demo', '/'));
  await page.waitForTimeout(300);
  check('sign-in: the main button signs in with GitHub', (await page.getAttribute('.hero .btn', 'href')) === '/auth/login');
  check('sign-in: the sample team is the second button', (await page.getAttribute('.hero .btn-quiet', 'href')) === '/demo');
  check('sign-in: no "comes soon" line', !(await page.locator('.soon').count()));
  await ctx.close();
}

// --- several people on one task: what each role sees and can do ---
{
  const as = async (page, name) => { await page.click('.view-as'); await page.click(`.listbox li:has-text("${name}")`); await page.waitForTimeout(250); };
  const { page, ctx, errors } = await fresh('#tasks');
  const open12 = async () => { if (!(await page.locator('#task-12 .task-detail').count())) await page.locator('#task-12 .task-toggle').click(); await page.waitForTimeout(150); };
  // Amira: a plain helper on Jon's #12.
  await open12();
  const people = page.locator('#task-12 .detail-block:has(h4:has-text("Working on it"))');
  check('people: the owner is listed first, as Owner', ((await people.locator('li').first().textContent()) || '').includes('Owner') && ((await people.locator('li').first().textContent()) || '').includes('Jon'));
  check('people: you are marked (you)', ((await people.locator('li').nth(1).textContent()) || '').includes('(you)'));
  check('helper: can leave, can’t edit others or the task', (await people.locator('button:has-text("Leave this task")').count()) === 1 && (await people.locator('.icon-btn').count()) === 0 && (await page.locator('#task-12 button:has-text("Edit task")').count()) === 0);
  await people.locator('button:has-text("Leave this task")').click();
  check('helper: leaving asks first', ((await page.locator('.confirm h2').textContent()) || '') === 'Leave #12?');
  await page.click('.confirm button:has-text("Cancel")');
  await page.waitForTimeout(150);
  check('helper: Cancel keeps them on it', (await people.locator('li').count()) === 2);
  // Priya: not on the task at all.
  await as(page, 'Priya'); await open12();
  check('outsider: sees who works on it, can’t change it', (await people.locator('li').count()) === 2 && (await people.locator('button').count()) === 0 && (await people.locator('input').count()) === 0);
  // Jon: the owner (and a lead). Nobody hands it to the helper, after a confirm.
  await as(page, 'Jon'); await open12();
  check('owner: can edit people and the task', (await people.locator('.people-eq input').count()) === 1 && (await page.locator('#task-12 button:has-text("Edit task")').count()) === 1);
  check('people: your own name, not just "You"', ((await people.locator('li').first().textContent()) || '').includes('Jon (you)'));
  await people.locator('.add-helper .field-btn').click();
  check('people: Add a helper lists only people not on the task', (await page.locator('.listbox li').allTextContents()).join('|') === 'Priya');
  await page.click('.listbox li:has-text("Priya")');
  await page.waitForTimeout(200);
  check('people: helper added', (await people.locator('li').count()) === 3);
  await people.locator('button[aria-label^="Take Priya"]').click();
  check('people: taking someone off asks first', ((await page.locator('.confirm h2').textContent()) || '') === 'Take Priya off #12?' && (await people.locator('li').count()) === 3);
  await page.click('.confirm button:has-text("Take off")');
  await page.waitForTimeout(200);
  check('people: helper taken off', (await people.locator('li').count()) === 2);
  await page.click('#task-12 .editors .field-btn >> nth=0');
  check('owner: Nobody says who takes over', ((await page.locator('.listbox li').first().textContent()) || '').includes('Hands it to Amira'));
  await page.click('.listbox li >> nth=0');
  check('owner: Nobody asks first, naming the helper', ((await page.locator('.confirm h2').textContent()) || '') === 'Hand #12 to Amira?');
  await page.click('.confirm button:has-text("Amira takes it")');
  await page.waitForTimeout(250);
  check('owner: the helper now owns it, and Jon is off it', (await page.locator('#task-12 .detail-block:has(h4:has-text("Working on it")) li').count()) === 1 && ((await page.locator('#task-12 .detail-block:has(h4:has-text("Working on it")) li').first().textContent()) || '').includes('Amira'));
  check('owner: handing on with helpers offers no Undo', (await page.locator('.toast button:has-text("Undo")').count()) === 0);
  // Threads: the heading says what the thread is about.
  await page.evaluate(() => { location.hash = 'notes/threads'; }); await page.waitForTimeout(300);
  const heads = await page.locator('.thread-row .thread-words b').allTextContents();
  check('threads: a thread about a task is headed by the task', heads.some((h) => /^#\d+ /.test(h)), heads.join(' | '));
  check('threads: each row says who started it and who is in it', ((await page.locator('.thread-context').first().textContent()) || '').includes('started it'));
  check('no page errors (people)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- a card with typed text asks before a stray click or Escape throws it away ---
{
  const { page, ctx, errors } = await fresh('#tasks');
  await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('n'); await page.waitForTimeout(150);
  check('card: N opens it', (await page.locator('.task-card').count()) === 1);
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  check('card: empty closes on Escape straight away', (await page.locator('.task-card').count()) === 0);
  await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('n'); await page.waitForTimeout(150);
  await page.locator('.task-card input').first().fill('Half-typed task');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  check('card: typed text asks before closing', (await page.locator('.task-card .discard').count()) === 1);
  check('danger: throwing away typed text is red', (await page.locator('.task-card .discard.danger .btn.danger').count()) === 1);
  await page.click('.task-card button:has-text("Keep editing")');
  check('card: Keep editing keeps the text', (await page.locator('.task-card input').first().inputValue()) === 'Half-typed task');
  await page.mouse.click(5, 5); await page.waitForTimeout(150);
  await page.click('.task-card button:has-text("Discard")'); await page.waitForTimeout(150);
  check('card: Discard closes it', (await page.locator('.task-card').count()) === 0);
  check('no page errors (discard)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- phone: a long link and a long title never widen the page ---
{
  const { page, ctx } = await fresh('#notes', '', 390);
  await page.click('.page-head button:has-text("Write a note")');
  await page.fill('.note-box textarea', `A very long title that keeps going and going so it would push a narrow phone screen wider\nhttps://example.com/${'a'.repeat(140)}`);
  await page.click('button:has-text("Post note")');
  await page.click('a[href="#notes/all"]');
  await page.waitForTimeout(250);
  check('phone: long note keeps the page 390 wide', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), String(await page.evaluate(() => document.documentElement.scrollWidth)));
  await ctx.close();
}

// --- an empty written plan says what a good one covers ---
{
  const { page, ctx, errors } = await fresh('#plan');
  await page.click('.view-as'); await page.click('.listbox li:has-text("Jon")'); await page.waitForTimeout(300);
  await page.click('.plan-doc-links button:has-text("Edit")');
  await page.fill('#plan-text', '');
  check('plan: the editor outline names who does what', ((await page.locator('#plan-text').getAttribute('placeholder')) || '').includes('## Who does what'));
  await page.click('form.task-card button:has-text("Save plan")');
  await page.waitForTimeout(300);
  const hint = (await page.locator('.plan-hint').textContent().catch(() => '')) || '';
  check('plan: empty plan suggests goals, who does what, deadlines', hint.includes('The goal') && hint.includes('Who does what') && hint.includes('Phases and deadlines'), hint);
  check('plan: the hint is in italics', (await page.locator('.plan-hint').evaluate((e) => getComputedStyle(e).fontStyle)) === 'italic');
  check('no page errors (empty plan)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- Go live is crew's own: a sample team (or any team) never sees it, not even its lead ---
{
  const { page, ctx } = await fresh('#overview');
  await page.click('.view-as'); await page.click('.listbox li:has-text("Jon")'); await page.waitForTimeout(300);
  check('go live: no band for other teams, even a lead', (await page.locator('.golive-band').count()) === 0);
  await ctx.close();
}

// --- members: which crew each person runs, and who is behind ---
{
  const { page, ctx, errors } = await fresh('#members');
  const v = await page.locator('.team .crew-version').allTextContents();
  check('members: up to date, behind and not known are each said', v.length === 3 && v[0] === 'crew version not known yet' && v[1] === 'crew 1.8.1, up to date' && v[2].startsWith('crew 1.7.2, behind 1.8.1.'), JSON.stringify(v));
  check('members: only the person behind is flagged', (await page.locator('.crew-version.behind').count()) === 1);
  check('members: no errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- settings: members see them locked; a lead saves, and turning a check off asks first ---
{
  const { page, ctx, errors } = await fresh('#settings');
  check('settings: a member sees the lock', (await page.locator('.settings-lock').textContent())?.includes('Only a lead can change these'));
  check('settings: a member can’t switch anything', await page.locator('.setting input[role="switch"]').first().isDisabled());
  check('settings: branch clean-up shows its GitHub state', (await page.locator('.setting-state').first().textContent()) === 'On');
  check('settings: links to the GitHub setting', ((await page.locator('a:has-text("Change on GitHub")').getAttribute('href')) || '').includes('/settings#merge-button-settings'));
  check('settings: a member can’t change who reviews', (await page.locator('[aria-label^="Who has to approve"]').count()) === 0 && (await section(page, 'Review before merging').locator('.setting-state').textContent()) === 'A teammate');
  await page.click('.view-as');
  await page.click('.listbox li:has-text("Jon")');
  await page.waitForTimeout(300);
  check('settings: a lead has no lock', (await page.locator('.settings-lock').count()) === 0);
  await page.fill('.days input', '5');
  check('settings: a change offers Save', await page.locator('.settings-save').isVisible());
  await page.click('.settings-save button:has-text("Save settings")');
  check('settings: saved', (await toast(page)).includes('Settings saved'), await toast(page));
  check('settings: Save goes once saved', (await page.locator('.settings-save').count()) === 0);
  const review = page.locator('button[aria-label^="Who has to approve a pull request before it merges"]');
  const pickReview = async (word) => { await review.click(); await page.click(`.listbox li:has-text("${word}")`); };
  check('settings: review starts on a teammate', (await review.textContent()).includes('A teammate'));
  await pickReview('Off');
  await page.click('.settings-save button:has-text("Save settings")');
  check('settings: turning reviews off asks first, in red', (await page.locator('.confirm.danger').isVisible()) && ((await page.locator('.confirm').textContent()) || '').includes('without a review'));
  await page.click('.confirm button:has-text("Cancel")');
  await pickReview('A lead');
  await page.click('.settings-save button:has-text("Save settings")');
  check('settings: asking for more review saves without a question', (await toast(page)).includes('Settings saved'), await toast(page));
  const secrets = section(page, 'crew check on pull requests').locator('.setting', { hasText: 'No secrets' }).locator('input');
  await secrets.uncheck();
  await page.click('.settings-save button:has-text("Save settings")');
  check('settings: turning a check off asks first', await page.locator('.confirm').isVisible());
  check('settings: the confirm says what stops', ((await page.locator('.confirm').textContent()) || '').includes('no secrets'));
  check('danger: turning a check off is red', (await page.locator('.confirm.danger').count()) === 1);
  await page.click('.confirm button:has-text("Cancel")');
  check('settings: cancel keeps the draft', await page.locator('.settings-save').isVisible() && !(await secrets.isChecked()));
  await page.click('.settings-save button:has-text("Save settings")');
  await page.click('.confirm button:has-text("Turn off")');
  check('settings: check turned off after yes', (await toast(page)).includes('Settings saved'));
  check('no page errors (settings)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- a newer crew goes live: the open page moves to it by itself, never while typing ---
{
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install();
  let build = null;
  await page.route('**/version.json*', async (r) => { if (build) await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ build }) }); else await r.continue(); });
  await page.goto(`${URL}#tasks`);
  await page.waitForTimeout(500);
  let loads = 0;
  page.on('load', () => { loads++; });
  // Same build: looking changes nothing.
  await page.clock.fastForward(61000);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.waitForTimeout(300);
  check('update: same version, no reload', loads === 0);
  // A newer build while typing a note: it waits.
  build = 'index-newer.js';
  await page.click('button:has-text("New task")').catch(() => {});
  await page.waitForTimeout(200);
  const typing = await page.locator('.task-card input').count() > 0;
  if (typing) await page.locator('.task-card input').first().fill('Half-typed');
  await page.clock.fastForward(61000);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.clock.fastForward(6000);
  await page.waitForTimeout(300);
  check('update: waits while a card is open', typing && loads === 0 && (await page.locator('.task-card input').first().inputValue()) === 'Half-typed');
  // Done typing (the card closed): it reloads by itself and says so once.
  await page.keyboard.press('Escape');
  await page.click('.task-card button:has-text("Discard")').catch(() => {});
  await page.clock.fastForward(6000);
  await page.waitForLoadState('load');
  await page.waitForTimeout(600);
  check('update: reloads once free', loads === 1, String(loads));
  check('update: says crew updated', (await toast(page)).includes('crew updated'), await toast(page));
  check('no page errors (update)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- ideas: their own list; anyone adds and backs one, a lead makes it a task ---
{
  const { page, ctx, errors } = await fresh('#ideas');
  check('ideas: most backed first', (await page.locator('li.idea b').first().textContent()).includes('Dark map style'));
  check('ideas: a member can’t make one a task', (await page.locator('button:has-text("Make it a task")').count()) === 0);
  check('ideas: a member can close only their own', (await page.locator('button:has-text("Not doing")').count()) === 1 && (await page.locator('#idea-32 button:has-text("Not doing")').count()) === 1);
  await page.locator('#idea-33 .like').click();
  check('ideas: a 👍 backs it and the row stays put', (await page.locator('#idea-33 .like').getAttribute('aria-pressed')) === 'true' && (await page.locator('li.idea').nth(2).getAttribute('id')) === 'idea-33');
  await page.click('button:has-text("New idea")');
  await page.click('.task-card button[type=submit]');
  check('ideas: a title is needed', (await page.locator('.task-card .form-error').textContent()).includes('title'));
  await page.fill('.task-card input', 'Price history chart');
  await page.click('.task-card button[type=submit]');
  check('ideas: a new idea shows at the top', (await page.locator('li.idea b').first().textContent()).includes('Price history chart'));
  await page.goto(`${URL}#tasks`); await page.waitForTimeout(300);
  check('ideas: never on Tasks', (await page.locator('#task-31, #task-32, #task-33').count()) === 0);
  await ctx.close();
  check('no page errors (ideas, member)', errors.length === 0, errors.join(' | '));
}
{
  const { page, ctx, errors } = await fresh('#ideas');
  await page.evaluate(() => localStorage.setItem('crew:viewAs', 'jon')); await page.reload(); await page.waitForTimeout(500);
  check('ideas: a lead sees Make it a task on each', (await page.locator('button:has-text("Make it a task")').count()) === 3);
  await page.locator('#idea-31 button:has-text("Make it a task")').click();
  check('ideas: the task form opens filled in', (await page.locator('.task-card h2').textContent()) === 'Make it a task' && (await page.locator('.task-card input').first().inputValue()).includes('Dark map style'));
  await page.locator('.task-card button[type=submit]').click(); await page.waitForTimeout(300);
  check('ideas: it leaves Ideas', (await page.locator('#idea-31').count()) === 0);
  await page.evaluate(() => { location.hash = '#tasks/unassigned'; }); await page.waitForTimeout(300);
  check('ideas: and is a task, the same number', (await page.locator('#task-31').count()) === 1);
  await page.evaluate(() => { location.hash = '#ideas'; }); await page.waitForTimeout(300);
  await page.locator('#idea-32 button:has-text("Not doing")').click();
  await page.locator('#idea-32 button:has-text("Close idea")').click();
  check('ideas: closing someone else’s asks why', (await page.locator('#idea-32 .field-error').textContent()).includes('Say why'));
  await page.fill('#idea-32 input', 'Out of scope');
  await page.locator('#idea-32 button:has-text("Close idea")').click(); await page.waitForTimeout(200);
  check('ideas: then it is closed', (await page.locator('#idea-32').count()) === 0);
  check('no page errors (ideas, lead)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- groups fold with a tap on their header, and stay folded after a reload ---
{
  const { page, ctx, errors } = await fresh('#tasks');
  const head = page.locator('#t-jon .fold-btn');
  check('fold: a person group starts open', (await head.getAttribute('aria-expanded')) === 'true');
  await head.click();
  check('fold: a tap folds it and hides its tasks', (await head.getAttribute('aria-expanded')) === 'false' && await page.locator('#t-jon-body').isHidden());
  check('fold: other groups stay open', await page.locator('#t-amira-body').isVisible());
  await page.reload(); await page.waitForTimeout(500);
  check('fold: still folded after a reload', (await page.locator('#t-jon .fold-btn').getAttribute('aria-expanded')) === 'false');
  await page.keyboard.press('Tab');
  await page.locator('#t-jon .fold-btn').focus(); await page.keyboard.press('Enter');
  check('fold: Enter opens it again', await page.locator('#t-jon-body').isVisible());
  await page.goto(`${URL}#tasks/unassigned`); await page.waitForTimeout(400);
  const ph = page.locator('.phase-group .fold-btn').first();
  await ph.click();
  check('fold: a free-tasks phase folds', await page.locator(`#${await ph.getAttribute('aria-controls')}`).isHidden());
  await page.goto(`${URL}#tasks/done`); await page.waitForTimeout(400);
  await page.locator('#t-done .fold-btn').click();
  check('fold: Done folds', await page.locator('#t-done-body').isHidden());
  await page.goto(`${URL}#prs`); await page.waitForTimeout(400);
  check('fold: pull request groups fold too', await page.locator('.panel-head .fold-btn').count() >= 4);
  await page.goto(`${URL}#mine`); await page.waitForTimeout(400);
  const mineDone = page.locator('section.panel', { has: page.locator('.fold-btn:has-text("Done")') }).locator('.fold-btn');
  await mineDone.click();
  check('fold: Done on My tasks folds', (await mineDone.getAttribute('aria-expanded')) === 'false');
  check('fold: every My tasks group folds', (await page.locator('section.panel .panel-head .fold-btn').count()) === (await page.locator('section.panel .panel-head').count()));
  await page.goto(`${URL}#history`); await page.waitForTimeout(400);
  check('fold: History days fold', (await page.locator('.panel-head .fold-btn').count()) >= 1);
  await page.goto(`${URL}#prs/history`); await page.waitForTimeout(400);
  check('fold: PR history folds', (await page.locator('#pr-history .fold-btn').count()) === 1);
  await page.goto(`${URL}#plan`); await page.waitForTimeout(400);
  await page.locator('#road-title .fold-btn').click();
  check('fold: Roadmap folds', await page.locator('#road-title-body').isHidden());
  await page.goto(`${URL}#members`); await page.waitForTimeout(400);
  await page.locator('#people-title .fold-btn').click();
  check('fold: People folds', await page.locator('#people-title-body').isHidden());
  check('fold: team map folds', (await page.locator('#map-title .fold-btn').count()) === 1);
  check('no page errors (fold)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- a phase always has a deadline: no "No deadline", and a missing one is marked red at the field ---
{
  const { page, ctx, errors } = await fresh('#plan');
  await page.click('.view-as');
  await page.click('.listbox li:has-text("Jon")');
  await page.waitForTimeout(300);
  await page.click('button:has-text("Add a phase")');
  await page.locator('form.task-card input').first().fill('Polish');
  await page.click('form.task-card button:has-text("Add phase")');
  check('phase deadline: missing one is marked at the field', (await page.locator('form.task-card .field-btn.date[aria-invalid="true"]').count()) === 1);
  check('phase deadline: says why, in red', (await page.locator('form.task-card .field-error').textContent())?.includes('needs a deadline'));
  await page.click('form.task-card .field-btn.date');
  check('phase deadline: no "No deadline" button', (await page.locator('.cal button.clear, [role="dialog"] button:has-text("No deadline")').count()) === 0);
  check('no page errors (phase deadline)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{
  const { page, ctx } = await fresh('#tasks');
  await page.click('#task-14 .field-btn.date');
  check('task due date: still has "No deadline"', (await page.locator('button:has-text("No deadline")').count()) === 1);
  await ctx.close();
}

// --- phone ---
{
  const { page, ctx, errors } = await fresh('#tasks', '', 390);
  check('phone: tab bar visible', await page.locator('.tabbar').isVisible());
  await page.click('#task-12 .task-toggle');
  check('phone: expand works', await page.locator('#task-12 .task-detail').isVisible());
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check('phone: no sideways scroll', !overflow);
  check('no page errors (phone)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// --- long titles ---
for (const w of [1440, 390]) {
  const { page, ctx } = await fresh('#tasks', '', w);
  const b = page.locator('#task-12 .row-main b i');
  await b.evaluate((el) => { el.firstChild.textContent = `#12 ${'A very long task name that keeps going '.repeat(5)}${'unbroken'.repeat(20)}`; });
  const cut = () => b.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  check(`long title ${w}: one line when closed`, await cut());
  await page.click('#task-12 .task-toggle');
  check(`long title ${w}: whole title when open`, !(await cut()));
  check(`long title ${w}: no sideways scroll`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await ctx.close();
}

// Sign-in page: its three blocks once shared a class name with the Plan's roadmap, which squashed them.
for (const w of [1440, 390]) {
  const { page, ctx, errors } = await fresh('', '', w);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForTimeout(500);
  const bad = await page.locator('.signin .how article').evaluateAll((all) => all.filter((a) => {
    const h = a.querySelector('h3').getBoundingClientRect(), p = a.querySelector('p').getBoundingClientRect(), box = a.getBoundingClientRect();
    return h.bottom > p.top + 1 || h.left < box.left + 12 || p.bottom > box.bottom - 12;
  }).length);
  check(`sign-in ${w}: How it works words sit inside their cards, heading above text`, bad === 0 && (await page.locator('.signin .how article').count()) === 3, String(bad));
  check(`sign-in ${w}: no errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// Tasks: the due date lines up with the chips beside it (the sign-in page's "soon" style once pushed it down).
{
  const { page, ctx } = await fresh('#tasks');
  const off = await page.locator('.editors:has(.locked):has(.due-chip.soon)').evaluateAll((all) => all.map((e) => Math.abs(e.querySelector('.locked').getBoundingClientRect().top - e.querySelector('.due-chip').getBoundingClientRect().top)));
  check('tasks: due date level with the chips beside it', off.length > 0 && off.every((n) => n <= 1), off.join(','));
  await ctx.close();
}

// History on a phone: a long task name stays inside the panel.
{
  const { page, ctx } = await fresh('#history', '', 390);
  await page.locator('.log-task').first().evaluate((b) => { b.textContent = `#12 ${'Long'.repeat(40)}`; });
  check('history 390: long task name stays inside its row', await page.locator('.log-task').first().evaluate((b) => b.getBoundingClientRect().right <= b.closest('li').getBoundingClientRect().right + 1));
  check('history 390: no sideways scroll', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await ctx.close();
}

// --- long phase names, the phone menu, Back, skipped transitions ---
for (const w of [901, 961, 1016, 1101, 1280]) {
  const { page, ctx } = await fresh('#tasks', '', w);
  await page.click('.sidebar .view-as .field-btn');
  await page.click('.listbox li:has-text("Jon")'); // a lead: every control on every row
  await page.waitForTimeout(300);
  await page.locator('.phase-field .field-value').evaluateAll((all) => all.forEach((el) => { el.textContent = 'Everything the first paying customers need before we can launch properly'; }));
  check(`long phase names ${w}: no sideways scroll`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  check(`long phase names ${w}: the title keeps its room`, (await page.locator('#task-12 .row-main').evaluate((el) => el.clientWidth)) > 180);
  await ctx.close();
}
{
  const { page, ctx } = await fresh('#tasks', '', 390);
  await page.evaluate(() => scrollTo(0, 600));
  await page.click('.tabbar button');
  check('phone menu: has every page the tab bar lacks', (await page.locator('.sheet .nav-item').evaluateAll((l) => l.map((a) => a.getAttribute('href')).join())) === '#plan,#ideas,#members,#notes,#history,#settings,#how');
  await page.click('.sheet a[href="#notes"]');
  await page.waitForTimeout(600);
  check('phone menu: the new page opens at its top', (await page.evaluate(() => scrollY)) === 0);
  await page.click('.tabbar button');
  await page.goBack();
  await page.waitForTimeout(500);
  check('phone menu: Back closes it', (await page.locator('.sheet').count()) === 0 && page.url().endsWith('#tasks'));
  await ctx.close();
}
{
  const { page, ctx, errors } = await fresh('#overview');
  await page.evaluate(() => { const real = document.startViewTransition.bind(document); document.startViewTransition = (f) => { const t = real(f); t.skipTransition(); return t; }; });
  await page.click('.sidebar a[href="#tasks"]');
  await page.waitForTimeout(500);
  check('a skipped page transition is not an error', errors.length === 0 && (await page.locator('h1').first().textContent()) === 'Tasks', errors.join(' | '));
  await ctx.close();
}
{
  const { page, ctx } = await fresh('#tasks', '?repo=sample-team/flight-finder');
  await page.fill('#task-search', 'api');
  const at = await page.evaluate(() => location.search);
  check('task search keeps the repo in the address', at.includes('repo=sample-team') && at.includes('q=api'), at);
  await ctx.close();
}

{
  const { page, ctx } = await fresh('#notes', '', 390);
  await page.locator('input[type=search], input[placeholder*="earch" i]').first().fill('https://example.com/' + 'x'.repeat(200));
  await page.waitForTimeout(300);
  check('notes search: a long link does not stretch the page', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await ctx.close();
}

// --- the real dashboard with a made-up GitHub: when a save fails, nothing typed is lost ---
{
  const person = (login, name, role) => ({ login, name, role, colour: '#9fd0b4', state: 'idle', lastPush: '', issue: null, area: '', files: [], pr: null, lastCommit: null });
  const note = { id: 'n1', kind: 'note', who: 'jon', to: 'all', title: 'Hello team', text: '', ago: 60, readBy: [], likes: [] };
  const task = { number: 7, title: 'Old title', body: '', assignee: 'amira', state: 'todo', due: null, phase: 1, area: '', files: [], checklist: [], updatedAt: '2026-12-01T00:00:00Z' };
  const snapshot = { repo: { owner: 'test-owner', name: 'test-repo' }, me: 'amira', today: '2026-12-08', team: [person('amira', 'Amira', 'lead'), person('jon', 'Jon', 'member')], tasks: [task], ideas: [], notes: [note], phases: [{ number: 1, title: 'First', due: '2026-12-20', goal: '' }], prs: [], donePrs: [], oldTasks: [], clashes: [], detail: {}, activity: [], planDoc: 'The plan', branches: [], board: null, problems: [], settings: { staleDays: 2, review: 'teammate', checks: { issue: true, area: false, shared: true, secrets: true, tests: true } } };
  const open = async (hash, answer, snap = snapshot) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(() => { localStorage.setItem('crew:how', 'seen'); sessionStorage.setItem('crew:intro', '1'); });
    const page = await ctx.newPage();
    const sent = [];
    const state = { answer, snap };
    await page.routeWebSocket(/\/api\/live/, () => {});
    await page.route(/\/(api|auth)\//, (r) => {
      const p = new globalThis.URL(r.request().url()).pathname;
      const j = (o, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(o) });
      if (p === '/api/snapshot') return state.gone ? r.abort() : j(state.snap);
      if (p === '/api/changed') return j({ changed: false, etag: 'e1' });
      if (p === '/auth/login') return r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>GitHub sign-in</h1>' });
      if (p === '/api/action') { sent.push(JSON.parse(r.request().postData()).action); return state.answer === 'offline' ? r.abort() : state.answer === 'html' ? r.fulfill({ status: 504, contentType: 'text/html', body: '<h1>Gateway timeout</h1>' }) : j(...state.answer); }
      return j({ error: 'not here' }, 404);
    });
    const at = `http://127.0.0.1:${PORT}/app?repo=test-owner/test-repo${hash}`;
    await page.goto(at);
    await page.waitForTimeout(400);
    return { ctx, page, sent, state, at };
  };
  const down = [{ error: 'GitHub is having trouble.' }, 502];
  const card = (page) => page.locator('.task-card');
  const kept = async (page) => (await card(page).locator('.form-error').first().textContent({ timeout: 3000 }).catch(() => '')) || '';

  { // a note: the card opens again with the text, the reason, and sends on the second try
    const { ctx, page, sent, state } = await open('#notes', down);
    await page.click('button:has-text("Write a note")');
    await page.fill('.note-box textarea', 'My long careful note');
    await page.click('.note-box button[type=submit]');
    check('failed note: the card says why', (await kept(page)).includes('GitHub is having trouble.'), await kept(page));
    check('failed note: the text is still there', (await page.locator('.note-box textarea').inputValue()) === 'My long careful note');
    state.answer = [{ ok: true, snapshot }];
    await page.click('.note-box button[type=submit]');
    await page.waitForTimeout(900);
    check('failed note: sending again works once', sent.length === 2 && sent[1].text === 'My long careful note' && (await card(page).count()) === 0);
    await ctx.close();
  }
  { // a new task, offline
    const { ctx, page } = await open('#tasks', 'offline');
    await page.click('button:has-text("New task")');
    await page.fill('.task-card input.text-field', 'My new task');
    await page.fill('.task-card textarea >> nth=0', 'Long description');
    await page.fill('.task-card textarea >> nth=1', 'one\ntwo');
    await page.click('.task-card button[type=submit]');
    check('offline task: the card says why', (await kept(page)).includes('Check your connection'), await kept(page));
    check('offline task: title, description and steps are still there', (await page.locator('.task-card input.text-field').first().inputValue()) === 'My new task' && (await page.locator('.task-card textarea').nth(0).inputValue()) === 'Long description' && (await page.locator('.task-card textarea').nth(1).inputValue()) === 'one\ntwo');
    check('offline task: it does not stay on the list as if saved', !(await page.locator('.main').textContent()).includes('My new task'));
    await ctx.close();
  }
  { // a teammate saved the same task first: the card that opens again never sends the old text over theirs
    const { ctx, page, sent, state } = await open('#tasks', down);
    await page.click('#task-7 .task-toggle');
    await page.click('#task-7 button:has-text("Edit task")');
    await page.fill('.task-card textarea', 'my words');
    state.snap = { ...snapshot, tasks: [{ ...task, body: 'their words', updatedAt: '2026-12-02T00:00:00Z' }] };
    state.answer = [{ ok: false, error: '#7 changed on GitHub since you opened it. Showing the latest now.', snapshot: state.snap }];
    await page.click('.task-card button[type=submit]');
    check('same task saved first by someone else: the card says so', (await kept(page)).includes('changed on GitHub since'), await kept(page));
    state.answer = [{ ok: true, snapshot: state.snap }];
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    check('same task: a second Save is not sent over their words', sent.length === 1, JSON.stringify(sent[1]));
    check('same task: it says why, and my words are still there', ((await card(page).locator('.form-error').last().textContent({ timeout: 3000 }).catch(() => '')) || '').includes('Someone changed this task') && (await page.locator('.task-card textarea').inputValue()) === 'my words');
    await page.reload(); // kept across a reload too
    await kept(page);
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    check('same task: nor after a reload', sent.length === 1, JSON.stringify(sent[1]));
    await ctx.close();
  }
  { // nobody else changed it: the second Save goes through
    const { ctx, page, sent, state } = await open('#tasks', down);
    await page.click('#task-7 .task-toggle');
    await page.click('#task-7 button:has-text("Edit task")');
    await page.fill('.task-card textarea', 'my words');
    await page.click('.task-card button[type=submit]');
    await kept(page);
    state.answer = [{ ok: true, snapshot }];
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    check('failed edit: saving again works', sent.length === 2 && sent[1].body === 'my words' && (await card(page).count()) === 0);
    await ctx.close();
  }
  { // text and phase changed together while offline: both come off the board, and the second Save is not called someone else's
    const two = { ...snapshot, phases: [...snapshot.phases, { number: 2, title: 'Second', due: '2026-12-28', goal: '' }] };
    const { ctx, page, sent, state } = await open('#tasks', 'offline', two);
    await page.click('#task-7 .task-toggle');
    await page.click('#task-7 button:has-text("Edit task")');
    await page.fill('.task-card input.text-field', 'Newer title');
    state.gone = true;
    await page.click('.task-card [aria-label^="Phase"]');
    await page.click('.listbox li:has-text("Second")');
    await page.click('.task-card button[type=submit]');
    await kept(page);
    await page.waitForTimeout(500);
    check('offline edit with a phase: the old title is back on the board', (await page.locator('#task-7').textContent()).includes('Old title'));
    state.answer = [{ ok: true }]; state.gone = false;
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    check('offline edit with a phase: the second Save is sent', sent.filter((a) => a.name === 'editTask').length === 2 && (await card(page).count()) === 0, JSON.stringify(sent));
    await ctx.close();
  }
  { // the answer was lost but the save had landed: saving again closes the card instead of blaming someone
    const { ctx, page, sent, state } = await open('#tasks', 'offline');
    await page.click('#task-7 .task-toggle');
    await page.click('#task-7 button:has-text("Edit task")');
    await page.fill('.task-card textarea', 'my words');
    state.snap = { ...snapshot, tasks: [{ ...task, body: 'my words', updatedAt: '2026-12-02T00:00:00Z' }] };
    await page.click('.task-card button[type=submit]');
    await kept(page);
    await page.waitForTimeout(600);
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    check('save that landed without an answer: saving again just closes', sent.length === 1 && (await card(page).count()) === 0, JSON.stringify(sent));
    await ctx.close();
  }
  { // the same for a phase
    const { ctx, page, sent, state } = await open('#plan', down);
    await page.click('button[aria-label="Change First"]');
    await page.fill('.task-card textarea', 'my goal');
    state.snap = { ...snapshot, phases: [{ ...snapshot.phases[0], goal: 'their goal' }] };
    state.answer = [{ ok: false, error: 'Someone changed this phase.', snapshot: state.snap }];
    await page.click('.task-card button[type=submit]');
    await kept(page);
    state.answer = [{ ok: true, snapshot: state.snap }];
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    check('same phase: a second Save is never based on their goal', sent.every((a) => a.base.goal === ''), JSON.stringify(sent[1]));
    check('same phase: my goal is still there', (await page.locator('.task-card textarea').inputValue().catch(() => '')) === 'my goal');
    await ctx.close();
  }
  { // the connection dropped: it may have been saved, so the card never claims it wasn't
    const { ctx, page, state } = await open('#notes', 'offline');
    await page.click('button:has-text("Write a note")');
    await page.fill('.note-box textarea', 'Did this go?');
    await page.click('.note-box button[type=submit]');
    const why = await kept(page);
    check('dropped connection: the card says it may have saved', why.includes('may have saved') && !why.includes('Not saved'), why);
    await page.click('.note-box button:has-text("Cancel")');
    state.answer = 'html';
    await page.click('button:has-text("Write a note")');
    await page.fill('.note-box textarea', 'And this?');
    await page.click('.note-box button[type=submit]');
    const late = await kept(page);
    check('no real answer from the server: the same', late.includes('may have saved') && !late.includes('Not saved'), late);
    await ctx.close();
  }
  { // a reply goes back into the box it came from
    const { ctx, page } = await open('#notes/all', down);
    await page.locator('button:has-text("Reply")').first().click();
    await page.fill('.thread-reply textarea', 'My reply');
    await page.click('.thread-reply button[type=submit]');
    await page.waitForTimeout(600);
    check('failed reply: back in its box with the reason', (await page.locator('.thread-reply textarea').inputValue()) === 'My reply' && (await page.locator('.thread-reply .form-error').textContent()).includes('Not sent.'));
    await ctx.close();
  }
  { // an idea and the written plan
    const { ctx, page } = await open('#ideas', down);
    await page.click('button:has-text("New idea")');
    await page.fill('.task-card input.text-field', 'My idea');
    await page.click('.task-card button[type=submit]');
    await kept(page);
    check('failed idea: still there', (await page.locator('.task-card input.text-field').inputValue()) === 'My idea');
    await page.click('.task-card button:has-text("Cancel")');
    await page.click('.sidebar a[href="#plan"]');
    await page.waitForTimeout(500);
    await page.click('.plan-doc-links button:has-text("Edit")');
    await page.fill('#plan-text', 'A much better plan');
    await page.click('.task-card button[type=submit]');
    await page.waitForTimeout(600);
    await page.click('.plan-doc-links button:has-text("Edit")');
    check('failed plan: the draft is back on Edit', (await page.locator('#plan-text').inputValue()) === 'A much better plan');
    await ctx.close();
  }
  { // signed out while writing: the text survives the trip to GitHub's sign-in
    const { ctx, page, at } = await open('#notes', [{ error: 'Sign in first.' }, 401]);
    await page.click('button:has-text("Write a note")');
    await page.fill('.note-box textarea', 'Half typed note');
    await page.click('.note-box button[type=submit]');
    await page.waitForURL(/auth\/login/);
    await page.goto(at);
    check('signed out: the note is back after signing in', (await kept(page)).includes('signed out') && (await page.locator('.note-box textarea').inputValue()) === 'Half typed note');
    await page.click('.note-box button:has-text("Cancel")');
    await page.reload();
    await page.waitForTimeout(900);
    check('signed out: closing the card forgets it', (await card(page).count()) === 0);
    await ctx.close();
  }
  { // closing a card puts the keyboard back on the button that opened it, and a phone keeps its zoom
    const { ctx, page } = await open('#notes', down);
    await page.locator('button:has-text("Write a note")').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    check('keyboard: closing a card goes back to its button', (await page.evaluate(() => document.activeElement.textContent)).includes('Write a note'));
    await ctx.close();
    const phone = await browser.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });
    const p2 = await phone.newPage();
    await p2.goto(`http://127.0.0.1:${PORT}/demo#notes`);
    await p2.waitForTimeout(500);
    check('phone: fields are 16px, so iPhone does not zoom in', await p2.evaluate(() => { const i = document.createElement('input'); i.className = 'text-field'; document.body.append(i); const ok = getComputedStyle(i).fontSize === '16px'; i.remove(); return ok; }));
    await phone.close();
    const small = await open('#overview', down);
    await small.page.setViewportSize({ width: 1280, height: 720 });
    await small.page.click('.me-open');
    await small.page.click('.profile .swatch');
    await small.page.waitForTimeout(300);
    check('profile: the whole look picker is on a small screen', await small.page.locator('.profile .picker').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    await small.ctx.close();
  }
  { // pictures: all of them, a big photo, and a file that misses the box
    const { ctx, page } = await open('#notes', down);
    let n = 0;
    await page.route(/\/api\/image/, (r) => r.request().method() === 'GET'
      ? r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' })
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: String(n++).padStart(32, '0') }) }));
    await page.click('button:has-text("Write a note")');
    const fire = (type, sel, files, strings = {}) => page.evaluate(async ({ type, sel, files, strings }) => {
      const dt = new DataTransfer();
      for (const k in strings) dt.setData(k, strings[k]);
      const c = document.createElement('canvas'); c.width = c.height = 20;
      const pic = await new Promise((ok) => c.toBlob(ok, 'image/png'));
      for (const f of files) dt.items.add(new File([pic, new Uint8Array(f.pad || 0)], 'a', { type: f.type }));
      const e = type === 'paste' ? new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: dt }) : new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
      document.querySelector(sel).dispatchEvent(e);
      return e.defaultPrevented;
    }, { type, sel, files, strings });
    const png = { type: 'image/png' }, box = '.note-box textarea';
    const pictures = async (want) => { await page.waitForFunction((w) => document.querySelectorAll('.attached-one img').length === w, want, { timeout: 3000 }).catch(() => {}); return (await page.locator('.attached-one img').count()) === want; };
    await fire('paste', box, [png, png, png]);
    check('pictures: pasting three adds three', await pictures(3));
    await fire('drop', box, [{ ...png, pad: 6e6 }]);
    check('pictures: a photo over 5 MB is made smaller, not refused', await pictures(4));
    check('pictures: words copied from Word paste as words', !(await fire('paste', box, [png], { 'text/plain': 'Words', 'text/html': '<p>Words</p>' })) && await pictures(4));
    check('pictures: a file dropped beside the box does not open over the page', await fire('drop', '.note-box', [png]) && await pictures(4));
    await fire('drop', box, [{ type: 'application/pdf' }]);
    check('pictures: another kind of file says so', ((await page.locator('.note-box .form-error').textContent({ timeout: 2000 }).catch(() => '')) || '').startsWith('Only PNG'));
    await ctx.close();
  }
}

// --- sheets on a phone ---
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => { localStorage.setItem('crew:how', 'seen'); sessionStorage.setItem('crew:intro', '1'); });
  const page = await ctx.newPage();
  await page.goto(`${new globalThis.URL(URL).origin}/demo#plan`);
  await page.click('.plan-doc-links button:has-text("History")');
  check('phone: Plan history fills the width', await page.locator('.plan-history').evaluate((e) => { const r = e.getBoundingClientRect(); return r.left === 0 && Math.round(r.right) === innerWidth; }));
  await page.keyboard.press('Escape');
  await page.goto(`${new globalThis.URL(URL).origin}/demo#members`);
  check('phone: the team map says tap, not click', /^Tap/.test(await page.locator('.map-caption').textContent()));
  await ctx.close();
}

// --- the repo list on a phone ---
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  const repos = [['an-organisation-with-a-really-long-name1', 'first'], ['me', 'second'], ['me', 'third']].map(([owner, name]) => ({ owner, name, private: false }));
  await page.route(/\/api\/repos/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ login: 'amira', repos, install: '#' }) }));
  await page.goto(`${new globalThis.URL(URL).origin}/app`);
  await page.waitForSelector('.repo-list li');
  check('repo list: a long owner never hides the repo name', await page.evaluate(() => { const li = document.querySelector('.repo-list li'), b = li.querySelector('b').getBoundingClientRect(), o = li.querySelector('.repo-owner').getBoundingClientRect(), x = li.querySelector('.repo-actions').getBoundingClientRect().left; return b.width > 20 && b.right <= x && o.right <= x; }));
  await page.focus('.repo-actions button');
  await page.keyboard.press('Enter');
  check('repo list: hiding a repo goes on to the next one', (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Hide me/second');
  await ctx.close();
}

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
