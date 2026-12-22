/* The eight-link menu: every page has exactly one place, and the menu never adds
 * a page that was not handed to it. Run: npx tsx scripts/workspace-menu-qa.ts */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RESOURCES } from '../src/lib/resources';
import { MENU_AREAS, FOOT_AREAS, buildMenu, findPlace, pageForPath, phoneBar } from '../src/lib/workspace-menu';

const placed = [...MENU_AREAS, ...FOOT_AREAS].flatMap(a => a.tabs.flatMap(t => t.pages));
assert.equal(new Set(placed).size, placed.length, 'a page is placed twice');
assert.ok(MENU_AREAS.length <= 8, 'the menu has more than eight links');

const shell = fs.readFileSync(new URL('../src/components/AppShell.tsx', import.meta.url), 'utf8');
const special = [...shell.slice(shell.indexOf('const SPECIAL'), shell.indexOf('export const QUICK_CREATE')).matchAll(/\{ id:'([^']+)'/g)].map(m => m[1]);
// The document register opens from the document library, so it has no tab.
const pages = [...special, ...RESOURCES.map((r: any) => r.id).filter((id: string) => id !== 'documents')];
assert.deepEqual(pages.filter(id => !placed.includes(id)), [], 'pages with no place in the menu');
assert.deepEqual(placed.filter(id => !pages.includes(id)), [], 'menu names pages that do not exist');

const page = (id: string) => ({ id, label: id, icon: 'X', href: `/m/${id}` });
const all = buildMenu(pages.map(page));
for (const id of pages) assert.ok(findPlace(all, id), `${id} cannot be found from the menu`);
const few = buildMenu(['dashboard', 'projects', 'incidents'].map(page));
assert.deepEqual(few.main.map(a => a.id), ['home', 'jobs'], 'links with no pages must disappear');
assert.deepEqual(few.main[1].tabs.map(t => t.label), ['All jobs', 'incidents'], 'a tab with one page takes that page name');
assert.equal(findPlace(few, 'permits'), null, 'a page that was not handed in must not appear');

const phone = phoneBar(all.main);
assert.deepEqual(phone.bar.map(a => a.id), ['home', 'my-work', 'jobs', 'money']);
assert.equal(phone.bar.length + phone.more.length, all.main.length, 'the phone menu lost a link');
assert.deepEqual(pageForPath('/acme/projects/1'), { id: 'projects', detail: true });
assert.deepEqual(pageForPath('/acme/m/documents'), { id: 'library', detail: false });
assert.deepEqual(pageForPath('/acme/dashboard'), { id: 'dashboard', detail: false });
console.log(`PASS: ${pages.length} pages, each with one place under ${MENU_AREAS.length} links; hidden pages stay hidden; phone menu keeps every link.`);
