/* The eight-link menu. Every page a person may open is placed under one link,
 * as a tab. This file only arranges pages: what a role or plan may see is
 * decided before the pages reach buildMenu(). */
export type MenuPage = { id: string; label: string; icon: string; href: string };
type TabDef = { label: string; pages: string[] };
type AreaDef = { id: string; label: string; icon: string; about?: string; tabs: TabDef[] };
export type MenuTab = { label: string; href: string; pages: MenuPage[] };
export type MenuArea = { id: string; label: string; icon: string; about?: string; href: string; tabs: MenuTab[] };

const tab = (label: string, ...pages: string[]): TabDef => ({ label, pages });

/** The everyday links, in menu order. */
export const MENU_AREAS: AreaDef[] = [
  { id: 'home', label: 'Home', icon: 'Home', tabs: [tab('Home', 'dashboard')] },
  { id: 'my-work', label: 'My work', icon: 'Inbox', tabs: [tab('My work', 'my-work')] },
  { id: 'clients', label: 'Clients & quotes', icon: 'Handshake', about: 'Who you work for and what you have priced', tabs: [
    tab('Clients & contacts', 'clients', 'contacts'), tab('Quotations', 'estimates'), tab('Enquiries', 'leads'),
    tab('Tenders', 'bids'), tab('Stands & unit sales', 'units'),
  ] },
  { id: 'jobs', label: 'Jobs', icon: 'HardHat', about: 'The work, from start to handover', tabs: [
    tab('All jobs', 'projects'), tab('Tasks', 'tasks'), tab('Work reports', 'dailyLogs'), tab('Files', 'library', 'papers'),
    tab('Contracts & variations', 'contracts', 'changeOrders'), tab('Queries & drawings', 'rfis', 'submittals'),
    tab('Meetings', 'meetings'), tab('Safety & permits', 'toolboxTalks', 'incidents', 'permits'),
    tab('Quality', 'inspections', 'ncrs', 'itps'), tab('Snags & handover', 'punchLists', 'commissioning'),
  ] },
  { id: 'buying', label: 'Buying', icon: 'ShoppingCart', about: 'What you order, who from, and what you have in store', tabs: [
    tab('Orders', 'purchaseOrders'), tab('Suppliers', 'vendors'), tab('Material requests', 'requisitions'),
    tab('Deliveries', 'goodsReceipts'), tab('Bill checking', 'three-way-match'), tab('Subcontractors', 'subcontractors'),
    tab('Stock & stores', 'inventory', 'warehouses'), tab('Plant & repairs', 'equipment', 'workOrders'),
  ] },
  { id: 'people', label: 'People', icon: 'Users', about: 'Your team, their time and their pay', tabs: [
    tab('Staff', 'employees'), tab('Time sheets', 'timesheets'), tab('Teams & crews', 'departments', 'crews'),
    tab('Leave', 'leaveRequests'), tab('Wages', 'payRuns'), tab('Certificates & training', 'certifications', 'training'),
  ] },
  { id: 'money', label: 'Finances', icon: 'Wallet', about: 'What clients owe you and what you owe', tabs: [
    tab('Client invoices', 'arInvoices'), tab('Supplier bills', 'apBills'), tab('Payments', 'payments'),
    tab('Job costs', 'profitability', 'budgets'), tab('Expenses', 'expenses'), tab('Client wallets', 'wallets'),
    tab('Payment certificates', 'paymentApps'), tab('Leases & hire', 'rentalContracts'), tab('Accounts', 'accounts', 'journals'),
  ] },
  { id: 'reports', label: 'Reports', icon: 'BarChart3', about: 'Ready-made lists and downloads', tabs: [tab('Reports', 'reports')] },
];
/** Kept apart, at the foot of the menu. */
export const FOOT_AREAS: AreaDef[] = [
  { id: 'assistant', label: 'Myla Assistant', icon: 'Sparkles', tabs: [tab('Myla Assistant', 'ai-assistant')] },
  { id: 'users', label: 'Users & roles', icon: 'UserCog', about: 'Your team, invitations and access', tabs: [tab('Users & roles', 'users')] },
  { id: 'settings', label: 'Settings', icon: 'Settings', tabs: [tab('Company', 'settings'), tab('Billing', 'billing')] },
  { id: 'help', label: 'Help', icon: 'HelpCircle', tabs: [tab('Help', 'support')] },
];

function arrange(defs: AreaDef[], pages: Map<string, MenuPage>): MenuArea[] {
  return defs.flatMap(area => {
    const tabs = area.tabs.flatMap(t => {
      const found = t.pages.flatMap(id => pages.get(id) || []);
      if (!found.length) return [];
      // With only one of a tab's pages switched on, the tab takes that page's name.
      return [{ label: t.pages.length > 1 && found.length === 1 ? found[0].label : t.label, href: found[0].href, pages: found }];
    });
    return tabs.length ? [{ id: area.id, label: area.label, icon: area.icon, about: area.about, href: tabs[0].href, tabs }] : [];
  });
}
/** `pages` must already be filtered to what this person may open. */
export function buildMenu(pages: MenuPage[]): { main: MenuArea[]; foot: MenuArea[] } {
  const byId = new Map(pages.map(p => [p.id, p]));
  return { main: arrange(MENU_AREAS, byId), foot: arrange(FOOT_AREAS, byId) };
}

/** Which page a path belongs to. `detail` means a screen below it, such as one job. */
export function pageForPath(pathname: string): { id: string; detail: boolean } {
  const [, first = '', second = '', third] = pathname.split('/').filter(Boolean);
  if (first === 'm') return { id: second === 'documents' ? 'library' : second, detail: third !== undefined };
  if (first === 'projects') return { id: 'projects', detail: true };
  if (first === 'quotes') return { id: 'estimates', detail: true };
  if (first === 'documentation') return { id: 'support', detail: true };
  return { id: first || 'dashboard', detail: second !== '' };
}
export function findPlace(menu: { main: MenuArea[]; foot: MenuArea[] }, pageId: string) {
  for (const area of [...menu.main, ...menu.foot]) for (const t of area.tabs) {
    if (t.pages.some(p => p.id === pageId)) return { area, tab: t };
  }
  return null;
}

/** The phone's bottom bar: up to four links, the rest go under More. */
const BAR_ORDER = ['home', 'my-work', 'jobs', 'money', 'people', 'buying', 'clients', 'reports'];
export function phoneBar(main: MenuArea[]): { bar: MenuArea[]; more: MenuArea[] } {
  const ids = BAR_ORDER.filter(id => main.some(a => a.id === id)).slice(0, 4);
  return { bar: ids.map(id => main.find(a => a.id === id)!), more: main.filter(a => !ids.includes(a.id)) };
}
