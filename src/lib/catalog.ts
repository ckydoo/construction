/* Declarative module catalogue + onboarding derivation engine.
   Single source of truth for sidebar, route guards, seed generation and Settings > Sections. */
import type { PaySettings } from './pay-settings';
import type { CompanyProfile } from './company';

export const COMPANY_TYPES = [
  { id: 'GENERAL_CONTRACTOR', label: 'Building contractor', desc: 'Houses, shops, offices and general building work', icon: 'Building2' },
  { id: 'CIVIL_INFRASTRUCTURE', label: 'Roads & civil works', desc: 'Roads, bridges, water, sewer and utilities', icon: 'Route' },
  { id: 'INDUSTRIAL_EPC', label: 'Industrial & plant works', desc: 'Factories, mines, energy, workshops and plant maintenance', icon: 'Factory' },
  { id: 'SPECIALTY_TRADE', label: 'Specialist trade', desc: 'Electrical, plumbing, welding, fabrication, air-conditioning', icon: 'Wrench' },
  { id: 'RESIDENTIAL_DEVELOPER', label: 'Housing & stands', desc: 'Homes, stands, estates and small developments', icon: 'Home' },
  { id: 'CONSTRUCTION_MANAGEMENT', label: 'Managing & measuring work', desc: 'Project management, quantity surveying, consultancy', icon: 'ClipboardCheck' },
  { id: 'EQUIPMENT_RENTAL', label: 'Plant & equipment hire', desc: 'Hiring out machines, tools and vehicles', icon: 'Truck' },
  { id: 'MIXED_GROUP', label: 'Group of companies', desc: 'Several teams or registered companies', icon: 'Network' },
] as const;

export const COMPANY_SIZES = [
  { id: 'MICRO', label: 'Very small', range: '1–10 people', users: 3, desc: 'Owner-run, a few jobs on the go' },
  { id: 'SMALL', label: 'Small', range: '11–50 people', users: 15, desc: 'Small office, growing team' },
  { id: 'MID', label: 'Growing', range: '51–200 people', users: 60, desc: 'Several jobs and separate teams' },
  { id: 'LARGE', label: 'Large', range: '201–1,000 people', users: 300, desc: 'Several regions, formal checks' },
  { id: 'ENTERPRISE', label: 'Very large group', range: '1,000+ people', users: 9999, desc: 'Several companies in one group' },
] as const;

export const QUALIFIERS = [
  { id: 'subcontractHeavy', label: 'We use a lot of subcontractors', flags: ['subcontractorPrequal'] },
  { id: 'designBuild', label: 'Design-and-build contracts', flags: ['bimIntegration'] },
  { id: 'publicClients', label: 'Government or parastatal clients', flags: ['certifiedPayroll'] },
  { id: 'fieldCrews', label: 'Teams working away from the office', flags: ['offlineFieldApp'] },
  { id: 'ownedPlant', label: 'We own our plant & equipment', flags: ['barcodeAssets'] },
  { id: 'materialsWarehouse', label: 'We keep a stores / yard', flags: [] },
  { id: 'multiEntity', label: 'More than one registered company', flags: ['consolidation', 'multiCurrency'] },
  { id: 'multiCurrency', label: 'We use both USD and ZWG', flags: ['multiCurrency'] },
  { id: 'regulatedHse', label: 'Formal safety rules (NSSA / ISO)', flags: ['hseAdvanced'] },
  { id: 'clientPortal', label: 'Clients can log in to see their jobs', flags: ['clientPortal'] },
  { id: 'eSignature', label: 'Approvals by email / e-signature', flags: ['esignature'] },
] as const;

/** Answers that switch on something a company can use today. The others stay
 *  above so saved answers still load, but MYLA does not ask about them. */
const WORKING_QUALIFIERS = ['ownedPlant', 'materialsWarehouse', 'regulatedHse', 'clientPortal'];
export const OFFERED_QUALIFIERS = QUALIFIERS.filter(q => WORKING_QUALIFIERS.includes(q.id));

export type ModuleId = string;
export type ModuleTier = 'CORE' | 'STANDARD' | 'ADVANCED' | 'ENTERPRISE';

export type ModuleDef = {
  id: ModuleId; label: string; group: string; icon: string; tier: ModuleTier;
  description: string; resources: string[];
  defaultTypes?: string[] | '*'; minSize?: number; requiresQualifier?: string;
};

export const MODULES: ModuleDef[] = [
  { id:'dashboard', label:'Home dashboard', group:'Overview', icon:'LayoutDashboard', tier:'CORE', description:'Jobs, money and things that need your attention', resources:[], defaultTypes:'*' },
  { id:'company', label:'Company details', group:'Company setup', icon:'Building', tier:'CORE', description:'Company details, numbering, currencies, users and roles', resources:[], defaultTypes:'*' },
  { id:'crm', label:'Clients & contacts', group:'Clients & quotes', icon:'Handshake', tier:'CORE', description:'Client companies, contacts and relationship history', resources:['clients','contacts'], defaultTypes:'*' },
  { id:'pipeline', label:'Enquiries & leads', group:'Clients & quotes', icon:'Target', tier:'STANDARD', description:'Enquiries, chance of winning and expected value', resources:['leads'], defaultTypes:'*', minSize:1 },
  { id:'estimating', label:'Quotations & tenders', group:'Clients & quotes', icon:'Calculator', tier:'CORE', description:'Measure, price, add markup, revise and win tenders', resources:['estimates','bids'], defaultTypes:'*' },
  { id:'projects', label:'Jobs & projects', group:'Jobs & sites', icon:'HardHat', tier:'CORE', description:'Jobs, tasks, budgets, teams and progress', resources:['projects','tasks'], defaultTypes:'*' },
  { id:'scheduling', label:'Advanced programme (reserved)', group:'Jobs & sites', icon:'CalendarRange', tier:'STANDARD', description:'No separate feature is available yet. Basic tasks, dates and progress are included with Jobs & projects.', resources:[], defaultTypes:'*', minSize:2 },
  { id:'contracts', label:'Contracts & variations', group:'Jobs & sites', icon:'FileSignature', tier:'CORE', description:'Main contracts, subcontracts, variations and retention', resources:['contracts','changeOrders'], defaultTypes:'*' },
  { id:'projectComms', label:'Site queries & approvals', group:'Jobs & sites', icon:'MessagesSquare', tier:'STANDARD', description:'Numbered lists with who must answer and due dates', resources:['rfis','submittals'], defaultTypes:['GENERAL_CONTRACTOR','CIVIL_INFRASTRUCTURE','INDUSTRIAL_EPC','CONSTRUCTION_MANAGEMENT','MIXED_GROUP'] },
  { id:'documents', label:'Document library', group:'Jobs & sites', icon:'FolderOpen', tier:'CORE', description:'One place for files, folders and revisions', resources:['documents'], defaultTypes:'*' },
  { id:'fieldOps', label:'Work reports & meetings', group:'Jobs & sites', icon:'Camera', tier:'CORE', description:'Work reports for sites and workshops, photos, meetings and instructions', resources:['dailyLogs','meetings'], defaultTypes:['GENERAL_CONTRACTOR','CIVIL_INFRASTRUCTURE','INDUSTRIAL_EPC','SPECIALTY_TRADE','CONSTRUCTION_MANAGEMENT'] },
  { id:'closeout', label:'Snag lists & handover', group:'Jobs & sites', icon:'ListChecks', tier:'STANDARD', description:'Snagging, inspections, permits and handover', resources:['punchLists','permits'], defaultTypes:'*', minSize:1 },
  { id:'procurement', label:'Ordering & deliveries', group:'Materials & suppliers', icon:'ShoppingCart', tier:'CORE', description:'Material request → quote → order → delivery note → bill', resources:['requisitions','purchaseOrders','goodsReceipts'], defaultTypes:'*' },
  { id:'vendors', label:'Suppliers & subcontractors', group:'Materials & suppliers', icon:'Store', tier:'CORE', description:'Supplier details and ratings', resources:['vendors','subcontractors'], defaultTypes:'*' },
  { id:'inventory', label:'Stock & stores', group:'Materials & suppliers', icon:'Package', tier:'STANDARD', description:'Stock on hand, issues, transfers and reorder levels', resources:['inventory','warehouses'], defaultTypes:['GENERAL_CONTRACTOR','CIVIL_INFRASTRUCTURE','INDUSTRIAL_EPC','SPECIALTY_TRADE','EQUIPMENT_RENTAL','MIXED_GROUP'] },
  { id:'equipment', label:'Plant & equipment', group:'Materials & suppliers', icon:'Truck', tier:'STANDARD', description:'Plant register, hours used, fuel and servicing', resources:['equipment','workOrders'], defaultTypes:['GENERAL_CONTRACTOR','CIVIL_INFRASTRUCTURE','INDUSTRIAL_EPC','EQUIPMENT_RENTAL','MIXED_GROUP'] },
  { id:'hr', label:'Staff & teams', group:'Staff & wages', icon:'UsersRound', tier:'CORE', description:'Staff, teams, site crews and documents', resources:['employees','departments','crews'], defaultTypes:'*' },
  { id:'time', label:'Time sheets', group:'Staff & wages', icon:'Clock', tier:'CORE', description:'Time sheets, approval and job cost allocation', resources:['timesheets'], defaultTypes:'*' },
  { id:'leave', label:'Leave', group:'Staff & wages', icon:'Palmtree', tier:'STANDARD', description:'Leave types, balances, requests and calendar', resources:['leaveRequests'], defaultTypes:'*', minSize:1 },
  { id:'payroll', label:'Wages & expenses', group:'Staff & wages', icon:'Wallet', tier:'STANDARD', description:'Wage runs, payslips, expense claims and refunds', resources:['payRuns','expenses'], defaultTypes:'*', minSize:1 },
  { id:'competency', label:'Trade certificates & training', group:'Staff & wages', icon:'GraduationCap', tier:'STANDARD', description:'Trade tickets, inductions and expiry alerts', resources:['certifications','training'], defaultTypes:'*' },
  { id:'safety', label:'Safety on site', group:'Safety & quality', icon:'ShieldCheck', tier:'CORE', description:'Toolbox talks, safe-work checks, permits, incidents and follow-up', resources:['toolboxTalks','incidents'], defaultTypes:'*' },
  { id:'quality', label:'Quality checks', group:'Safety & quality', icon:'BadgeCheck', tier:'STANDARD', description:'Inspections, faults, checklists and test results', resources:['inspections','ncrs','itps'], defaultTypes:'*', minSize:2 },
  { id:'finance', label:'Money & accounts', group:'Money & invoices', icon:'Landmark', tier:'CORE', description:'Account codes, draft journals, money in and out — posting not yet supported', resources:['accounts','journals','arInvoices','apBills','payments'], defaultTypes:'*' },
  { id:'wallets', label:'Client wallets', group:'Money & invoices', icon:'CreditCard', tier:'CORE', description:'Client money paid in advance, allocated to jobs and reconciled', resources:[], defaultTypes:'*' },
  { id:'billing', label:'Payment certificates & retention', group:'Money & invoices', icon:'Receipt', tier:'STANDARD', description:'Payment certificates, retention and client receipts', resources:['paymentApps'], defaultTypes:'*', minSize:2 },
  { id:'jobCosting', label:'Job budgets & costs', group:'Money & invoices', icon:'PieChart', tier:'STANDARD', description:'Budget against committed and actual costs', resources:['budgets'], defaultTypes:'*', minSize:2 },
  { id:'reports', label:'Reports', group:'Reports & extras', icon:'BarChart3', tier:'CORE', description:'Ready-made reports and CSV exports', resources:[], defaultTypes:'*' },
  { id:'audit', label:'Activity & alerts', group:'Reports & extras', icon:'Bell', tier:'STANDARD', description:'A record of what changed and who did it', resources:[], defaultTypes:'*', minSize:2 },
  { id:'portal', label:'Client portal', group:'Specialist modules', icon:'Globe', tier:'ADVANCED', description:'External client and subcontractor access', resources:[], defaultTypes:['RESIDENTIAL_DEVELOPER','CONSTRUCTION_MANAGEMENT','MIXED_GROUP'], requiresQualifier:'clientPortal' },
  { id:'unitSales', label:'Stands & unit sales', group:'Specialist modules', icon:'KeyRound', tier:'ADVANCED', description:'Stands, unit sales, reservations and handover', resources:['units'], defaultTypes:['RESIDENTIAL_DEVELOPER'] },
  { id:'rental', label:'Leases & rentals', group:'Specialist modules', icon:'Truck', tier:'ADVANCED', description:'Lease and plant-hire agreements, rates and utilisation billing', resources:['rentalContracts'], defaultTypes:['EQUIPMENT_RENTAL'] },
  { id:'commissioning', label:'Handover packs', group:'Specialist modules', icon:'Gauge', tier:'ADVANCED', description:'Systems, test packs and handover manuals', resources:['commissioning'], defaultTypes:['INDUSTRIAL_EPC'] },
  { id:'integrations', label:'Connections & add-ons', group:'Specialist modules', icon:'Plug', tier:'ENTERPRISE', description:'Connections and add-ons for other tools', resources:[], defaultTypes:'*', minSize:4 },
];

/** Sections with nothing behind them yet. Saved settings may still name them,
 *  so they stay in MODULES, but no screen offers or counts them. */
const EMPTY_MODULE_IDS = ['scheduling', 'integrations'];
export const isOfferedModule = (id: string) => !EMPTY_MODULE_IDS.includes(id);
export const OFFERED_MODULES = MODULES.filter(m => isOfferedModule(m.id));

export const CORE_MODULE_IDS = MODULES.filter(m => m.tier === 'CORE').map(m => m.id);

/* The essentials: one connected commercial chain — win work → deliver → invoice →
   get paid — plus the people and reporting needed to run it. New workspaces start
   here. Everything else is an explicit add-on (onboarding step 5) or can be
   switched on later in Settings → Sections. This keeps the first-run surface small
   and lets each module be verified before the next one is introduced. */
export const STARTER_MODULE_IDS: string[] = [
  'dashboard','company','crm','pipeline','estimating','projects','contracts',
  'documents','finance','wallets','hr','time','reports',
];
export const STARTER_MODULE_SET = new Set(STARTER_MODULE_IDS);
// The smallest useful workspace: exactly the job-to-cash loop — clients, a
// priced quote, the job and its contract, invoices, money in, documents.
// Everything else is one click away in Settings → Sections.
export const SOLO_MODULE_IDS: string[] = ['dashboard','company','crm','estimating','projects','contracts','finance','documents','reports'];
export const SOLO_RESOURCE_IDS: string[] = ['clients','contacts','estimates','projects','tasks','contracts','changeOrders','arInvoices','payments','documents'];
// A company's defining modules (unit sales, rental, commissioning) unlock as soon
// as that company type is chosen; everything else follows a size/tier ramp.
const TYPE_DEFINING_MODULES = new Set(['unitSales','rental','commissioning']);
const TIER_MIN_SIZE: Record<ModuleTier, number> = { CORE:2, STANDARD:3, ADVANCED:4, ENTERPRISE:4 };
const SIZE_INDEX: Record<string, number> = { MICRO:0, SMALL:1, MID:2, LARGE:3, ENTERPRISE:4 };

export const WORKSPACE_SETUPS = [
  { id: 'essentials', label: 'Essentials', description: 'Clients, quotations, jobs, invoices and payments. Add more when you need it.' },
  { id: 'team', label: 'Team operations', description: 'Coordinate staff, suppliers, purchasing and job costs alongside your everyday work.' },
  { id: 'full', label: 'Full operations', description: 'Start with the full section catalogue, subject to your plan. Configure access for each role.' },
] as const;
export type WorkspaceSetup = typeof WORKSPACE_SETUPS[number]['id'];
export function isWorkspaceSetup(value: unknown): value is WorkspaceSetup {
  return WORKSPACE_SETUPS.some(s => s.id === value);
}
const ESSENTIAL_MODULES = ['dashboard','company','crm','estimating','projects','finance'];
const ESSENTIAL_RESOURCES = ['clients','contacts','estimates','projects','tasks','arInvoices','payments'];
const TEAM_MODULES = [...STARTER_MODULE_IDS, 'vendors','procurement','jobCosting','fieldOps','payroll'];

export type OnboardingInput = {
  companyType: string;
  size: string;
  headcount?: number;
  revenueBand?: string;
  qualifiers?: string[];
  addons?: string[];
  /** New micro workspaces start with the smallest useful section set. Existing
   * workspaces reconfiguring in Settings keep the essentials so nothing they
   * use disappears — this flag is only passed at onboarding. */
  minimal?: boolean;
  setup?: WorkspaceSetup;
};

export type WorkspaceConfig = {
  modules: string[];
  resources: string[];
  flags: Record<string, boolean>;
  limits: { users: number; projects: number; storageMb: number };
  localePack: string;
  plan: string;
  currency?: {
    base: string;
    enabled: string[];
    rates: Record<string, number>;
    updatedAt?: string | null;
    updatedBy?: string | null;
  };
  company?: CompanyProfile;
  tax?: { enabled: boolean; rate: number };
  pay?: PaySettings;
};

export function resolveWorkspace(input: OnboardingInput): WorkspaceConfig {
  const type = input.companyType || 'GENERAL_CONTRACTOR';
  const size = input.size || 'SMALL';
  const si = SIZE_INDEX[size] ?? 1;
  const qualifiers = input.qualifiers || [];
  const addons = input.addons || [];
  // Start small: only the essentials. Type, size, qualifiers and explicit
  // add-ons then layer on modules — nothing is enabled "just because it exists".
  // A brand-new micro workspace starts even smaller — just the job-to-cash
  // loop — so the first screen is never overwhelming.
  const setup = isWorkspaceSetup(input.setup) ? input.setup : undefined;
  const soloStart = !setup && !!input.minimal && si === 0;
  const enabled = new Set<string>(setup === 'essentials' ? ESSENTIAL_MODULES : setup === 'team' ? TEAM_MODULES : setup === 'full' ? MODULES.map(m=>m.id) : soloStart ? SOLO_MODULE_IDS : STARTER_MODULE_IDS);

  for (const m of MODULES) {
    if (setup) continue; // Explicit setup, not company size, chooses the starting sections.
    if (enabled.has(m.id)) continue;
    const typeMatch = m.defaultTypes === '*' || (m.defaultTypes || []).includes(type) || type === 'MIXED_GROUP';
    if (!typeMatch) continue;
    const minSize = TYPE_DEFINING_MODULES.has(m.id) ? 0 : Math.max(m.minSize ?? 0, TIER_MIN_SIZE[m.tier]);
    const sizeMatch = si >= minSize;
    const qualMatch = !m.requiresQualifier || qualifiers.includes(m.requiresQualifier) || addons.includes(m.id);
    if (sizeMatch && qualMatch) enabled.add(m.id);
  }
  // Qualifiers are explicit choices in onboarding — they unlock their modules.
  if (qualifiers.includes('clientPortal')) enabled.add('portal');
  if (qualifiers.includes('ownedPlant')) enabled.add('equipment');
  if (qualifiers.includes('regulatedHse')) enabled.add('safety');
  if (qualifiers.includes('materialsWarehouse')) enabled.add('inventory');
  if (qualifiers.includes('multiEntity') || type === 'MIXED_GROUP') enabled.add('integrations');
  for (const a of addons) if (MODULES.some(m => m.id === a)) enabled.add(a);

  const flags: Record<string, boolean> = {
    approvalChains: si >= 2,
    budgetVersions: si >= 2,
    wipReporting: si >= 2,
    earnedValue: si >= 2,
    customRoles: si >= 2,
    consolidation: si >= 3 || qualifiers.includes('multiEntity'),
    apiKeys: si >= 3,
    sso: si >= 4,
    auditExport: si >= 2,
    multiCurrency: qualifiers.includes('multiCurrency') || qualifiers.includes('multiEntity') || si >= 3,
    certifiedPayroll: qualifiers.includes('publicClients'),
    offlineFieldApp: qualifiers.includes('fieldCrews'),
    barcodeAssets: qualifiers.includes('ownedPlant'),
    subcontractorPrequal: qualifiers.includes('subcontractHeavy'),
    esignature: qualifiers.includes('eSignature'),
    bimIntegration: qualifiers.includes('designBuild'),
    hseAdvanced: qualifiers.includes('regulatedHse') || type === 'INDUSTRIAL_EPC',
    clientPortal: enabled.has('portal'),
  };

  let resources: string[];
  if (setup === 'essentials') {
    const essentials = new Set(ESSENTIAL_RESOURCES);
    resources = Array.from(new Set(MODULES.filter(m=>enabled.has(m.id)).flatMap(m =>
      !ESSENTIAL_MODULES.includes(m.id) || addons.includes(m.id) ? m.resources : m.resources.filter(r=>essentials.has(r))
    )));
  } else if (soloStart) {
    // Trim the money/accounts module down to just invoices, receipts and the
    // quote→job→bill chain; full ledger stays one click away in Settings.
    const soloBase = new Set(SOLO_RESOURCE_IDS);
    const fromSoloModules = MODULES.filter(m => enabled.has(m.id) && SOLO_MODULE_IDS.includes(m.id)).flatMap(m => m.resources).filter(r => soloBase.has(r));
    const fromOtherModules = MODULES.filter(m => enabled.has(m.id) && !SOLO_MODULE_IDS.includes(m.id)).flatMap(m => m.resources);
    resources = Array.from(new Set([...fromSoloModules, ...fromOtherModules]));
  } else {
    resources = Array.from(new Set(MODULES.filter(m => enabled.has(m.id)).flatMap(m => m.resources)));
  }
  const sizeDef = COMPANY_SIZES.find(s => s.id === size) || COMPANY_SIZES[1];
  return {
    modules: Array.from(enabled),
    resources,
    flags,
    limits: { users: sizeDef.users, projects: si === 0 ? 5 : si === 1 ? 25 : si === 2 ? 100 : 500, storageMb: [500, 5000, 25000, 100000, 1000000][si] },
    localePack: 'ZW',
    plan: ['Starter', 'Growth', 'Professional', 'Business', 'Enterprise'][si],
  };
}

export const ROLES = [
  { id:'OWNER', label:'Owner / Managing Director', desc:'Full access, billing and workspace settings' },
  { id:'ADMIN', label:'Administrator', desc:'Full access to all enabled modules' },
  { id:'PROJECT_MANAGER', label:'Contracts / job manager', desc:'Jobs, site work and order approvals' },
  { id:'SITE_ENGINEER', label:'Site supervisor / foreman', desc:'Site diaries, queries, time sheets and safety' },
  { id:'FINANCE_MANAGER', label:'Finance Manager', desc:'Finance, billing, costing and reports' },
  { id:'ACCOUNTANT', label:'Accounts clerk / bookkeeper', desc:'Supplier bills, client invoices and expenses' },
  { id:'HR_MANAGER', label:'HR / admin officer', desc:'Staff, leave, wages and training' },
  { id:'PROCUREMENT', label:'Buyer / stores officer', desc:'Suppliers, requests, orders and stock' },
  { id:'SAFETY_OFFICER', label:'Safety officer', desc:'Safety, incidents and site checks' },
  { id:'PLANT_MANAGER', label:'Plant & fleet officer', desc:'Plant, vehicles and servicing' },
  { id:'ESTIMATOR', label:'Estimator / quantity surveyor', desc:'Enquiries, quotes, tenders and contracts' },
  { id:'VIEWER', label:'Viewer', desc:'Read-only across the workspace' },
  { id:'CLIENT_EXTERNAL', label:'Client (portal)', desc:'External read-only project access' },
  { id:'SUBCONTRACTOR_EXTERNAL', label:'Subcontractor (portal)', desc:'External limited access' },
] as const;

/* ─────────────────────────────────────────────────────────────────────────
   ROLE-LEVEL ACCESS CONTROL
   One matrix drives every API route, the sidebar, the form actions and the
   audit suite. `read`/`write` are resource-id allow/deny lists; `scoped`
   roles are additionally row-limited to their own client/subcontractor.
   Capabilities gate actions that are not ordinary record writes.
   ───────────────────────────────────────────────────────────────────────── */
export type Capability =
  | 'records.create' | 'records.update' | 'records.delete'
  | 'files.upload' | 'files.delete' | 'comments.create' | 'exports'
  | 'settings.view' | 'settings.manage' | 'users.manage'
  | 'project360' | 'integrity'
  | 'wallet.read' | 'wallet.topup' | 'wallet.allocate' | 'wallet.refund';

const FINANCE_REGISTERS = ['accounts','journals','arInvoices','apBills','payments','paymentApps','budgets','payRuns','expenses'];
const HR_REGISTERS = ['employees','departments','crews','payRuns','leaveRequests','certifications','training'];
const HSE_REGISTERS = ['incidents','inspections','toolboxTalks','ncrs','itps'];
export const CLIENT_PORTAL_READ = [
  'clients','contacts','projects','tasks','contracts','changeOrders','documents','rfis','submittals',
  'dailyLogs','meetings','punchLists','permits','arInvoices','paymentApps','payments',
  'units','commissioning','inspections',
];
export const SUB_PORTAL_READ = [
  'projects','tasks','contracts','documents','rfis','submittals','purchaseOrders','timesheets',
  'dailyLogs','meetings','punchLists','toolboxTalks','incidents',
];


export const RESOURCE_GROUPS: Record<string, string[]> = {
  'Clients & quotes': ['clients','contacts','leads','estimates','bids'],
  'Jobs & sites': ['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits'],
  'Materials & suppliers': ['vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders'],
  'Money & invoices': ['accounts','journals','budgets','arInvoices','paymentApps','apBills','payments'],
  'Overview': [],
  'Reports & extras': [],
  'Safety & quality': ['toolboxTalks','incidents','inspections','ncrs','itps'],
  'Settings': [],
  'Specialist modules': ['units','rentalContracts','commissioning'],
  'Staff & wages': ['employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training'],
};

export const NAV_GROUPS: Record<string, string[]> = {
  OWNER: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Safety & quality','Money & invoices','Reports & extras','Settings','Specialist modules'],
  ADMIN: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Safety & quality','Money & invoices','Reports & extras','Settings','Specialist modules'],
  PROJECT_MANAGER: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Safety & quality','Reports & extras','Settings'],
  SITE_ENGINEER: ['Overview','Jobs & sites','Materials & suppliers','Staff & wages','Safety & quality','Reports & extras','Settings'],
  FINANCE_MANAGER: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Money & invoices','Reports & extras','Settings'],
  ACCOUNTANT: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Money & invoices','Reports & extras','Settings'],
  HR_MANAGER: ['Overview','Staff & wages','Safety & quality','Reports & extras','Settings'],
  PROCUREMENT: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Money & invoices','Reports & extras','Settings'],
  SAFETY_OFFICER: ['Overview','Jobs & sites','Staff & wages','Safety & quality','Reports & extras','Settings'],
  PLANT_MANAGER: ['Overview','Jobs & sites','Materials & suppliers','Reports & extras','Settings'],
  ESTIMATOR: ['Overview','Clients & quotes','Jobs & sites','Reports & extras','Settings'],
  VIEWER: ['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Safety & quality','Money & invoices','Reports & extras','Settings','Specialist modules'],
  CLIENT_EXTERNAL: ['Overview','Clients & quotes','Jobs & sites','Money & invoices','Safety & quality','Specialist modules'],
  SUBCONTRACTOR_EXTERNAL: ['Overview','Jobs & sites','Materials & suppliers','Safety & quality','Staff & wages'],
};

const WORKFLOW_READ_OVERRIDES: Record<string, string[]> = {
  OWNER: ['timesheets','changeOrders','requisitions','purchaseOrders','expenses','leaveRequests','submittals','paymentApps','rfis','punchLists','incidents','ncrs'],
  ADMIN: ['timesheets','changeOrders','requisitions','purchaseOrders','expenses','leaveRequests','submittals','paymentApps','rfis','punchLists','incidents','ncrs'],
  PROJECT_MANAGER: ['timesheets','changeOrders','requisitions','purchaseOrders','leaveRequests','submittals','rfis','punchLists','incidents','ncrs'],
  SITE_ENGINEER: ['timesheets','submittals','rfis','punchLists','incidents','ncrs'],
  FINANCE_MANAGER: ['changeOrders','requisitions','purchaseOrders','expenses','paymentApps'],
  ACCOUNTANT: ['expenses','paymentApps'],
  HR_MANAGER: ['leaveRequests'],
  PROCUREMENT: ['requisitions','purchaseOrders'],
  SAFETY_OFFICER: ['punchLists','incidents','ncrs'],
  ESTIMATOR: ['timesheets','changeOrders','submittals','rfis'],
};

const resourcesInGroups = (wanted: string[]) =>
  Array.from(new Set(wanted.flatMap(g => RESOURCE_GROUPS[g] || [])));
const readFor = (role: string) =>
  Array.from(new Set([...resourcesInGroups(NAV_GROUPS[role] || []), ...(WORKFLOW_READ_OVERRIDES[role] || [])]));
export function navGroupsFor(role: string): string[] { return NAV_GROUPS[role] || NAV_GROUPS.VIEWER; }
export function resourceNavGroup(resource: string): string | undefined {
  return Object.keys(RESOURCE_GROUPS).find(g => RESOURCE_GROUPS[g].includes(resource));
}

export type RoleRule = {
  read: '*' | string[]; readDeny?: string[];
  write: '*' | string[]; writeDeny?: string[];
  delete: boolean; scoped: boolean; capabilities: Capability[];
};

const ALL_CAPS: Capability[] = [
  'records.create','records.update','records.delete','files.upload','files.delete','comments.create',
  'exports','settings.view','settings.manage','users.manage','project360','integrity',
  'wallet.read','wallet.topup','wallet.allocate','wallet.refund',
];
const READ_CAPS: Capability[] = ['comments.create','exports','project360','wallet.read','settings.view'];
const caps = (extra: Capability[], remove: Capability[] = []) =>
  Array.from(new Set([...READ_CAPS, ...extra].filter(c => !remove.includes(c))));

export const ROLE_RULES: Record<string, RoleRule> = {
  OWNER:            { read:'*', write:'*', delete:true, scoped:false, capabilities:[...ALL_CAPS] },
  ADMIN:            { read:'*', write:'*', delete:true, scoped:false, capabilities:[...ALL_CAPS] },
  PROJECT_MANAGER:  { read:readFor('PROJECT_MANAGER'), readDeny:['accounts','journals','payRuns'], write:'*',
                      writeDeny:FINANCE_REGISTERS, delete:true, scoped:false,
                      capabilities:caps(['records.create','records.update','records.delete','files.upload','files.delete','wallet.allocate']) },
  SITE_ENGINEER:    { read:readFor('SITE_ENGINEER'), readDeny:[...FINANCE_REGISTERS,'employees'], write:'*',
                      writeDeny:[...FINANCE_REGISTERS,...HR_REGISTERS], delete:false, scoped:false,
                      capabilities:caps(['records.create','records.update','files.upload']) },
  FINANCE_MANAGER:  { read:readFor('FINANCE_MANAGER'), write:'*', writeDeny:[...HSE_REGISTERS,'dailyLogs','toolboxTalks'],
                      delete:true, scoped:false,
                      capabilities:caps(['records.create','records.update','records.delete','files.upload','files.delete','integrity','wallet.topup','wallet.allocate','wallet.refund']) },
  ACCOUNTANT:       { read:readFor('ACCOUNTANT'), write:'*', writeDeny:[...HSE_REGISTERS,'employees','dailyLogs','projects','contracts'],
                      delete:false, scoped:false,
                      capabilities:caps(['records.create','records.update','files.upload','integrity']) },
  // HR runs the wages, but not the rest of the company's money.
  HR_MANAGER:       { read:readFor('HR_MANAGER'), readDeny:FINANCE_REGISTERS.filter(r=>r!=='payRuns'), write:'*',
                      writeDeny:[...FINANCE_REGISTERS.filter(r=>r!=='payRuns'),'projects','contracts','purchaseOrders'], delete:true, scoped:false,
                      capabilities:caps(['records.create','records.update','records.delete','files.upload','files.delete']) },
  PROCUREMENT:      { read:readFor('PROCUREMENT'), write:'*', writeDeny:[...FINANCE_REGISTERS,'employees'], delete:true, scoped:false,
                      capabilities:caps(['records.create','records.update','records.delete','files.upload','files.delete']) },
  SAFETY_OFFICER:   { read:readFor('SAFETY_OFFICER'), readDeny:[...FINANCE_REGISTERS,'employees'], write:'*',
                      writeDeny:[...FINANCE_REGISTERS,...HR_REGISTERS], delete:false, scoped:false,
                      capabilities:caps(['records.create','records.update','files.upload']) },
  PLANT_MANAGER:    { read:readFor('PLANT_MANAGER'), readDeny:[...FINANCE_REGISTERS,'employees'], write:'*',
                      writeDeny:[...FINANCE_REGISTERS,...HR_REGISTERS], delete:false, scoped:false,
                      capabilities:caps(['records.create','records.update','files.upload']) },
  ESTIMATOR:        { read:readFor('ESTIMATOR'), write:'*', writeDeny:[...FINANCE_REGISTERS,'payRuns'], delete:false, scoped:false,
                      capabilities:caps(['records.create','records.update','files.upload']) },
  VIEWER:           { read:readFor('VIEWER'), write:[], delete:false, scoped:false,
                      capabilities:['exports','wallet.read','project360','settings.view'] },
  CLIENT_EXTERNAL:  { read:CLIENT_PORTAL_READ, write:[], delete:false, scoped:true,
                      capabilities:['comments.create','exports','project360','wallet.read','wallet.allocate'] },
  SUBCONTRACTOR_EXTERNAL: { read:SUB_PORTAL_READ, write:[], delete:false, scoped:true,
                      capabilities:['comments.create','exports','project360'] },
};

/* ─────────────────────────────────────────────────────────────────────────
   ROW-LEVEL ACCESS FOR INTERNAL STAFF
   Only owners and administrators see the whole workspace. Other internal
   accounts see: (1) shared master data, (2) their own department's registers,
   (3) records on jobs assigned to them, and (4) their own staff record.
   External client/subcontractor rules above are unchanged and take priority.
   Postgres mirrors these arrays in 20261110130000_staff_scope.sql — regenerate
   that migration with `npm run rbac:staff` after editing them.
   ───────────────────────────────────────────────────────────────────────── */
export const FULL_ACCESS_ROLES = ['OWNER', 'ADMIN'] as const;
export function isFullAccess(role: string): boolean {
  return (FULL_ACCESS_ROLES as readonly string[]).includes(role);
}

/** Master reference data every internal account needs to do its job. */
export const STAFF_SHARED_RESOURCES = [
  'clients','contacts','vendors','subcontractors','departments','crews','warehouses','accounts',
] as const;

/** Registers owned by a department, visible in full to that department only. */
export const STAFF_DEPARTMENTS: Record<string, string[]> = {
  PROJECT_MANAGER:  ['leads','estimates','bids'],
  SITE_ENGINEER:    [],
  FINANCE_MANAGER:  ['accounts','journals','payRuns','expenses','leaveRequests','arInvoices','apBills','payments','paymentApps','budgets'],
  ACCOUNTANT:       ['accounts','journals','payRuns','expenses','arInvoices','apBills','payments','paymentApps','budgets'],
  HR_MANAGER:       ['employees','departments','crews','leaveRequests','payRuns','certifications','training','timesheets'],
  PROCUREMENT:      ['vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses'],
  SAFETY_OFFICER:   ['toolboxTalks','incidents','inspections','ncrs','itps','permits','certifications','training'],
  PLANT_MANAGER:    ['equipment','workOrders','inventory','warehouses'],
  ESTIMATOR:        ['leads','estimates','bids','clients','contacts'],
  VIEWER:           [],
};

export function staffDepartments(role: string): string[] { return STAFF_DEPARTMENTS[role] || []; }

export function ruleFor(role: string): RoleRule { return ROLE_RULES[role] || ROLE_RULES.VIEWER; }
export function capabilitiesFor(role: string): Capability[] { return ruleFor(role).capabilities; }
export function canCapability(role: string, cap: Capability): boolean { return ruleFor(role).capabilities.includes(cap); }

export function canRead(role: string, resource: string): boolean {
  const r = ruleFor(role);
  if (r.readDeny?.includes(resource)) return false;
  return r.read === '*' || r.read.includes(resource);
}
export function canWrite(role: string, resource: string): boolean {
  const r = ruleFor(role);
  if (!canRead(role, resource)) return false;
  if (r.writeDeny?.includes(resource)) return false;
  return r.write === '*' || r.write.includes(resource);
}
/** People who run jobs may start one. Finance, buying, safety and other office
 * roles can work on jobs they are given, but the access rules only let someone
 * add a job that they will manage. */
const JOB_CREATORS = [...FULL_ACCESS_ROLES, 'PROJECT_MANAGER', 'SITE_ENGINEER', 'ESTIMATOR'] as readonly string[];
export function canCreate(role: string, resource: string): boolean {
  return canWrite(role, resource) && (resource !== 'projects' || JOB_CREATORS.includes(role));
}
export function canDelete(role: string, resource?: string): boolean {
  const r = ruleFor(role);
  if (!r.delete) return false;
  return resource ? canWrite(role, resource) : true;
}
export function isExternal(role: string): boolean { return ruleFor(role).scoped; }
/** Margin and profit on a job. Safety officers and buyers work on jobs without needing to know what they earn. */
export function seesProfit(role: string): boolean { return !isExternal(role) && canRead(role, 'apBills') && canRead(role, 'expenses'); }

/** Snapshot of what the current role may do — sent to the UI by /meta. */
export function permissionsFor(role: string, resources: string[]) {
  const r = ruleFor(role);
  return {
    role,
    read: resources.filter(x => canRead(role, x)),
    write: resources.filter(x => canWrite(role, x)),
    delete: r.delete,
    scoped: r.scoped,
    capabilities: r.capabilities,
  };
}
