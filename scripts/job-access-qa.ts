/* Pure checks for "give a teammate a job". No network or database. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { jobLinks, withStaffSection } from '../src/lib/job-access';
import { SOLO_MODULE_IDS, SOLO_RESOURCE_IDS } from '../src/lib/catalog';

const row = (id: string, resource: string, project_id: string | null, data: any) => ({ id, resource, project_id, data });
assert.deepEqual(jobLinks([
  row('p1', 'projects', null, { manager: 'e1' }), row('p2', 'projects', null, {}),
  row('c1', 'crews', 'p1', { crewLeader: 'e2' }), row('c2', 'crews', null, { crewLeader: 'e2' }),
  row('t1', 'tasks', 'p2', { assignedTo: 'e1' }), row('s1', 'timesheets', 'p2', { employeeId: 'e2' }),
]).map(l => `${l.projectId}:${l.employeeId}:${l.via}`), ['p1:e1:manager', 'p1:e2:crews', 'p2:e1:tasks', 'p2:e2:timesheets']);

// Same four links as the database rule, so the Users page never disagrees with it.
const sql = readFileSync('supabase/migrations/20261110130000_staff_scope.sql', 'utf8');
for (const field of ['manager', 'assignedTo', 'employeeId', 'crewLeader']) assert.ok(sql.includes(`data->>'${field}'`), field);

// Only the Staff lists are added to a small workspace.
const small = { modules: SOLO_MODULE_IDS, resources: SOLO_RESOURCE_IDS } as any;
const next = withStaffSection(small);
assert.deepEqual(next.modules.filter(m => !small.modules.includes(m)), ['hr']);
assert.deepEqual(next.resources.filter(r => !small.resources.includes(r)).sort(), ['crews', 'departments', 'employees']);
assert.deepEqual(withStaffSection(next), next);

const route = readFileSync('src/app/api/[org]/settings/route.ts', 'utf8');
assert.ok(route.indexOf('if (!adminOnly(a.role))') < route.indexOf("b.action === 'giveJob'"));
console.log('PASS: job access links match the database rule, Staff section added narrowly, owner/admin gate first');
