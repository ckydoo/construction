/* Declarative resource registry: one definition drives the API, list table, form,
   validation, filtering, CSV export, seed generation and command palette. */
import { MODULES, type WorkspaceConfig } from './catalog';

export type FieldType = 'text'|'textarea'|'number'|'currency'|'percent'|'date'|'datetime'|'select'|'ref'|'boolean'|'email'|'phone'|'tags'|'items';
export type Field = {
  key: string; label: string; type: FieldType; required?: boolean; options?: string[];
  ref?: string; placeholder?: string; defaultValue?: unknown; hint?: string; wide?: boolean;
  /** Numeric bounds enforced on the client, in the server validator and in record invariants. */ min?: number; max?: number; integer?: boolean;
  /** Derived from another module — never editable through the generic form. */ readOnly?: boolean;
  /** Stored in data but never shown in forms, detail panels, PDFs or CSV. */ hidden?: boolean;
};
export type ResourceDef = {
  id: string; label: string; singular: string; module: string; group: string; icon: string;
  prefix: string; titleKey: string; description: string; fields: Field[]; columns: string[];
  statusOptions?: string[]; projectScoped?: boolean; amountKey?: string; dateKey?: string;
};

const T=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'text',...o});
const A=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'textarea',wide:true,...o});
const N=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'number',...o});
const C=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'currency',...o});
const P=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'percent',...o});
const D=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'date',...o});
const S=(k:string,l:string,options:string[],o:Partial<Field>={}):Field=>({key:k,label:l,type:'select',options,...o});
const R=(k:string,l:string,ref:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'ref',ref,...o});
const B=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'boolean',...o});
const E=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'email',...o});
const PH=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'phone',...o});
const TG=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'tags',...o});
const IT=(k:string,l:string,o:Partial<Field>={}):Field=>({key:k,label:l,type:'items',wide:true,...o});
/* Hidden provenance written by the Convert to… flow. Declared as fields so
   createRecord()/updateRecord() preserve them across later edits. */
const CONV=():Field[]=>[
  T('sourceResource','Converted from resource',{hidden:true}),
  T('sourceId','Converted from record id',{hidden:true}),
  T('sourceNumber','Converted from number',{hidden:true}),
  T('sourceLabel','Converted from label',{hidden:true}),
];
const STS=(o:string[],d?:string)=>S('status','Status',o,{defaultValue:d||o[0]});
const PRJ=(req=false)=>R('projectId','Job','projects',{required:req});

export const CURRENCIES = ['USD','ZWG','ZAR','EUR','GBP'];
export const CLIENT_TYPES = ['Private developer','Parastatal / Government','Industrial','Mining','Commercial','Residential','NGO','Other'];
export const PROJECT_TYPES = ['Commercial building','Industrial plant','Civil / roads','Infrastructure','Residential estate','Fit-out / refurb','Mining','Energy','Water & utilities','Maintenance','Repairs','Installation','Fabrication'];
export const PROJECT_STATUSES = ['BID','PLANNING','ACTIVE','ON_HOLD','COMPLETED','CLOSED'];
export const PRIORITIES = ['LOW','MEDIUM','HIGH','CRITICAL'];
export const APPROVAL = ['DRAFT','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','CLOSED'];
export const PO_STATUSES = ['DRAFT','PENDING_APPROVAL','APPROVED','PARTIALLY_RECEIVED','RECEIVED','CANCELLED'];
export const INVOICE_STATUSES = ['DRAFT','ISSUED','PARTIALLY_PAID','PAID','OVERDUE','VOID'];
export const EMPLOYEE_STATUS = ['ACTIVE','ON_LEAVE','SUSPENDED','TERMINATED'];
export const DEPARTMENTS = ['Projects','Engineering','Commercial / QS','Finance','HR & Admin','Procurement','HSE','Plant & Equipment','Site Operations','Estimating'];
export const TRADES = ['General labour','Carpentry','Masonry','Steel fixing','Electrical','Mechanical','Plumbing','HVAC','Welding','Plant operation','Surveying','Concrete','Painting','Roofing'];
export const CONTRACT_FLAVOURS = ['FIDIC Red Book','FIDIC Silver Book (EPC)','NEC4 ECC','JBCC','AIA A201','Bespoke / client standard'];

const d = (
  id:string,label:string,singular:string,module:string,group:string,icon:string,prefix:string,titleKey:string,
  description:string,fields:Field[],columns:string[],extra:Partial<ResourceDef>={}
):ResourceDef=>({id,label,singular,module,group,icon,prefix,titleKey,description,fields,columns,...extra});

export const RESOURCES: ResourceDef[] = [
  // ---------------- WIN WORK ----------------
  d('clients','Clients','Client','crm','Clients & quotes','Handshake','CLI','name',
    'Your clients, their contact details and payment arrangements.',
    [T('name','Company name',{required:true,placeholder:'e.g. Westgate Properties (Pvt) Ltd'}),S('type','Client type',CLIENT_TYPES),T('registrationNo','Company reg. / CR14 no.'),T('industry','Industry'),E('email','Billing email'),PH('phone','Phone / mobile'),T('city','City / town'),T('address','Physical address',{wide:true}),R('accountManager','Account manager','employees'),C('creditLimit','Credit limit',{min:0}),N('paymentTerms','Days allowed to pay',{defaultValue:30,min:0,integer:true}),C('walletBalance','Wallet balance',{readOnly:true,hint:'Derived from the client wallet ledger'}),TG('tags','Tags'),STS(['ACTIVE','PROSPECT','INACTIVE','BLACKLISTED'],'ACTIVE')],
    ['number','name','type','city','creditLimit','walletBalance','status'],{statusOptions:['ACTIVE','PROSPECT','INACTIVE','BLACKLISTED'],amountKey:'creditLimit'}),

  d('contacts','Contacts','Contact','crm','Clients & quotes','Contact','CON','name',
    'People at client, consultant and authority organisations.',
    [T('name','Full name',{required:true}),R('clientId','Client','clients'),T('jobTitle','Job title'),E('email','Email'),PH('phone','Phone / mobile'),PH('mobile','Mobile'),S('category','Category',['Client','Consultant','Authority','Contractor','Other']),A('notes','Notes')],
    ['number','name','clientId','jobTitle','email','phone','category']),

  d('leads','Enquiries & leads','Enquiry','pipeline','Clients & quotes','Target','OPP','name',
    'Track new enquiries, their value and whether you win the work.',
    [T('name','Enquiry',{required:true}),R('clientId','Client','clients'),S('stage','Stage',['IDENTIFIED','QUALIFIED','BID_PREP','SUBMITTED','NEGOTIATION','WON','LOST']),C('value','Estimated value'),P('probability','Chance of winning (%)'),S('workType','Work type',PROJECT_TYPES),D('dueDate','Tender / decision date'),R('owner','Person responsible','employees'),S('source','Source',['Tender portal','Referral','Repeat client','Direct approach','Public advert']),A('notes','Notes'),STS(['OPEN','ON_HOLD','WON','LOST'],'OPEN'),...CONV()],
    ['number','name','clientId','stage','value','probability','dueDate','status'],{statusOptions:['OPEN','ON_HOLD','WON','LOST'],amountKey:'value',dateKey:'dueDate'}),

  d('estimates','Quotations','Quotation','estimating','Clients & quotes','Calculator','EST','name',
    'Cost estimates with labour, material, plant, markup and revision history.',
    [T('name','Quotation title',{required:true}),R('clientId','Client','clients'),R('leadId','Enquiry','leads'),S('workType','Work type',PROJECT_TYPES),C('labourCost','Labour cost'),C('materialCost','Material cost'),C('plantCost','Plant & equipment'),C('subcontractCost','Subcontract cost'),C('overheads','Overheads'),P('markup','Markup — added to cost (%)',{hint:'Markup: the percentage added to your costs to set the selling price. This is not your profit margin.'}),C('total','Quotation total'),P('contingencyPct','Contingency (%)',{min:0,max:100}),P('depositPct','Deposit (%)',{min:0,max:100}),P('retentionPct','Retention (%)',{min:0,max:100}),S('clientPrices','Prices on the client copy',['SECTION','LINES','TOTAL'],{hidden:true}),T('boqSource','Imported BOQ file',{hidden:true}),N('revision','Revision',{defaultValue:0}),D('submittedDate','Quotation date'),D('validUntil','Valid until'),B('noExpiry','No expiry — explicitly agreed'),B('submissionReviewed','I have reviewed the scope and quotation amount'),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),A('scope','Work included & not included'),IT('items','Work & materials'),STS(['DRAFT','INTERNAL_REVIEW','SUBMITTED','AWARDED','LOST','ARCHIVED'],'DRAFT'),...CONV()],
    ['number','name','clientId','submittedDate','total','status'],{statusOptions:['DRAFT','INTERNAL_REVIEW','SUBMITTED','AWARDED','LOST','ARCHIVED'],amountKey:'total',dateKey:'submittedDate'}),

  d('bids','Tenders & bids','Tender','estimating','Clients & quotes','FileText','BID','name',
    'Tender submissions, addenda, bond requirements and outcomes.',
    [T('name','Tender name',{required:true}),R('clientId','Client','clients'),T('tenderNo','Tender number'),C('bidValue','Bid value'),D('closingDate','Closing date'),S('contractFlavour','Contract form',CONTRACT_FLAVOURS),C('bidBond','Bid bond / security'),P('depositPct','Deposit or advance (%)',{min:0,max:100}),P('retentionPct','Retention (%)',{min:0,max:100}),N('defectsPeriod','Defects period (months)',{min:0,integer:true}),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),S('outcome','Outcome',['PENDING','AWARDED','LOST','WITHDRAWN','DISQUALIFIED']),R('estimator','Estimator','employees'),A('notes','Notes'),IT('items','Work & materials'),...CONV()],
    ['number','name','clientId','bidValue','closingDate','outcome'],{amountKey:'bidValue',dateKey:'closingDate'}),

  // ---------------- PROJECT DELIVERY ----------------
  d('projects','Jobs & projects','Job','projects','Jobs & sites','HardHat','PRJ','name',
    'Project portfolio: contract value, programme, budget, team and health.',
    [T('name','Job name',{required:true,placeholder:'e.g. Workshop upgrade or office renovation'}),T('code','Job reference'),R('clientId','Client','clients'),S('type','Type of job',PROJECT_TYPES),S('contractFlavour','Contract form',CONTRACT_FLAVOURS),T('location','Work location'),C('contractValue','Contract value',{min:0}),C('proposedEstimateCost','Proposed estimate cost',{min:0,hint:'Copied from the quote as a proposal; this is not an approved budget.'}),C('budget','Approved budget',{min:0}),C('costToDate','Cost to date',{min:0}),C('fundedAmount','Funded from client wallet',{readOnly:true,hint:'Sum of active wallet allocations'}),C('remainingToFund','Remaining to fund',{readOnly:true}),P('progress','Work completed (%)',{min:0,max:100}),D('startDate','Start date'),D('endDate','Planned completion'),T('extraTime','Extra time added',{hidden:true,readOnly:true}),A('council','Council inspections',{hidden:true,readOnly:true}),D('actualCompletion','Actual completion'),R('manager','Job manager','employees'),S('health','Health',['ON_TRACK','AT_RISK','DELAYED','ON_HOLD']),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),A('scope','Scope of works'),T('closureType','Closure type',{hidden:true}),A('closureNote','Closure note',{hidden:true}),D('closedOn','Closed on',{hidden:true}),STS(PROJECT_STATUSES,'ACTIVE'),...CONV()],
    ['number','name','clientId','contractValue','progress','health','status'],{statusOptions:PROJECT_STATUSES,amountKey:'contractValue',dateKey:'startDate'}),

  d('tasks','Job tasks','Task','projects','Jobs & sites','ListTodo','TSK','name',
    'Work breakdown schedule items, milestones, dependencies and progress.',
    [T('name','Task / work item',{required:true}),PRJ(true),S('wbsLevel','Level',['Phase','Work package','Activity','Milestone']),T('wbsCode','Work item code'),R('parentId','Parent task','tasks'),D('plannedStart','Planned start'),D('plannedEnd','Planned finish',{hint:'On or after planned start. Duration is derived automatically (inclusive days) when both dates are set.'}),D('actualStart','Actual start'),D('actualEnd','Actual finish',{hint:'On or after actual start.'}),N('duration','Duration (days)',{min:1,integer:true,hint:'Auto-calculated from planned dates. Enter a whole number of days only when the dates are not set.'}),P('progress','Progress (%)',{min:0,max:100,hint:'Marking the task COMPLETE sets this to 100% automatically.'}),R('assignedTo','Assigned to','employees'),T('predecessor','Predecessor'),S('priority','Priority',PRIORITIES),STS(['NOT_STARTED','IN_PROGRESS','ON_HOLD','COMPLETE','CANCELLED'],'NOT_STARTED')],
    ['number','name','projectId','wbsCode','plannedEnd','progress','priority','status'],{projectScoped:true,statusOptions:['NOT_STARTED','IN_PROGRESS','ON_HOLD','COMPLETE','CANCELLED'],dateKey:'plannedEnd'}),

  d('contracts','Contracts','Contract','contracts','Jobs & sites','FileSignature','CTR','name',
    'Prime contracts, subcontracts and employer agreements.',
    [T('name','Contract title',{required:true}),PRJ(true),R('clientId','Client','clients'),R('counterparty','Counterparty','subcontractors'),S('kind','Contract kind',['Prime contract','Subcontract','Consultancy','Supply agreement','Framework / call-off']),S('contractFlavour','Contract form',CONTRACT_FLAVOURS),C('value','Contract sum'),D('signedDate','Signed date'),D('completionDate','Completion date'),P('depositPct','Deposit (%)',{min:0,max:100}),P('retentionPct','Retention (%)',{min:0,max:100}),N('defectsPeriod','Defects period (months)'),T('insuranceRef','Insurance / bond ref'),IT('items','Work & materials'),STS(['DRAFT','ACTIVE','VARIED','COMPLETED','TERMINATED'],'ACTIVE'),...CONV()],
    ['number','name','projectId','kind','value','signedDate','status'],{projectScoped:true,statusOptions:['DRAFT','ACTIVE','VARIED','COMPLETED','TERMINATED'],amountKey:'value',dateKey:'signedDate'}),

  d('changeOrders','Variations & extras','Variation','contracts','Jobs & sites','GitPullRequestArrow','CO','name',
    'Variations, extensions of time and their approval chain.',
    [T('name','Variation description',{required:true}),PRJ(true),T('reference','Instruction / variation ref'),S('reason','Reason',['Client change','Design change','Site condition','Statutory requirement','Scope gap','Force majeure']),C('amount','Value'),N('timeExtension','Extra time (days)'),D('submittedDate','Submitted'),D('decisionDate','Decision date'),R('requestedBy','Requested by','contacts'),R('approvedBy','Approval contact (optional)','employees'),T('approvalActorId','Approved by user ID',{readOnly:true}),{key:'approvedAt',label:'Approved at',type:'datetime',readOnly:true},A('justification','Justification'),R('clientId','Client','clients',{hidden:true}),S('currency','Currency',CURRENCIES,{hidden:true}),T('clientDecision','Client’s answer',{hidden:true}),T('clientDecisionBy','Answered by',{hidden:true}),T('clientDecisionAt','Answered on',{hidden:true}),A('clientNote','Client’s note',{hidden:true}),IT('items','Work & materials'),STS(['DRAFT','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','INCLUDED_IN_CERT'],'DRAFT')],
    ['number','name','projectId','reference','amount','submittedDate','status'],{projectScoped:true,statusOptions:['DRAFT','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','INCLUDED_IN_CERT'],amountKey:'amount',dateKey:'submittedDate'}),

  d('rfis','Site queries','Site query','projectComms','Jobs & sites','MessageCircleQuestion','RFI','subject',
    'Questions from site, who must answer, due dates and the replies.',
    [T('subject','Subject',{required:true}),PRJ(true),T('specRef','Spec / drawing ref'),S('discipline','Discipline',['Architectural','Structural','Civil','Mechanical','Electrical','Plumbing','HVAC','Other']),S('priority','Priority',PRIORITIES),R('raisedBy','Raised by','employees'),R('addressedTo','Addressed to','contacts'),D('dueDate','Due date'),D('answeredDate','Answered date'),A('question','Question'),A('response','Response'),STS(['OPEN','ANSWERED','CLOSED','OVERDUE'],'OPEN')],
    ['number','subject','projectId','discipline','priority','dueDate','status'],{projectScoped:true,statusOptions:['OPEN','ANSWERED','CLOSED','OVERDUE'],dateKey:'dueDate'}),

  d('submittals','Drawing approvals','Approval package','projectComms','Jobs & sites','Send','SUB','name',
    'Shop drawings and material samples sent for a decision.',
    [T('name','Approval title',{required:true}),PRJ(true),T('package','Package'),S('type','Type',['Shop drawing','Material sample','Technical data','Method statement','Mock-up','Certificate']),R('submittedBy','Submitted by','subcontractors'),D('submittedDate','Submitted'),D('requiredDate','Required by'),D('returnedDate','Returned'),A('reviewNotes','Review notes'),STS(['PENDING','UNDER_REVIEW','APPROVED','APPROVE_AS_NOTED','REJECTED','RESUBMIT'],'PENDING')],
    ['number','name','projectId','type','submittedDate','status'],{projectScoped:true,statusOptions:['PENDING','UNDER_REVIEW','APPROVED','APPROVE_AS_NOTED','REJECTED','RESUBMIT'],dateKey:'submittedDate'}),

  d('documents','Document register','Drawing / document','documents','Jobs & sites','FolderOpen','DOC','name',
    'Drawing numbers, revisions and issue status. Files live in the Document library.',
    [T('name','Document / drawing title',{required:true}),PRJ(),T('drawingNo','Drawing / doc no.'),T('revision','Revision'),S('type','Type',['Drawing','Specification','Method statement','Report','Contract','Correspondence','Photo set','O&M manual','BoQ','Council approval','Permit','Company paper','Other']),S('discipline','Discipline',['Architectural','Structural','Civil','Mechanical','Electrical','HSE','Commercial','Other']),T('fileName','File name'),D('issuedDate','Issue date'),D('expiryDate','Expiry date',{hint:'Myla warns you before this date.'}),R('issuedBy','Issued by','employees'),A('notes','Notes'),STS(['DRAFT','FOR_REVIEW','CURRENT','SUPERSEDED','VOID'],'CURRENT')],
    ['number','name','drawingNo','revision','type','projectId','issuedDate','status'],{projectScoped:true,statusOptions:['DRAFT','FOR_REVIEW','CURRENT','SUPERSEDED','VOID'],dateKey:'issuedDate'}),

  d('dailyLogs','Work reports','Work report','fieldOps','Jobs & sites','NotebookPen','DL','name',
    'Daily work reports for sites, workshops and service jobs: progress, people, equipment and delays.',
    [T('name','Report title',{required:true}),PRJ(true),D('date','Date',{required:true}),S('weather','Weather',['Sunny','Cloudy','Rain','Heavy rain','Windy','Hot']),N('temperature','Temp (°C)'),N('manpower','People working'),N('plantCount','Equipment in use'),A('workDone','Work carried out'),A('delays','Delays / constraints'),A('visitors','Visitors & inspections'),R('preparedBy','Prepared by','employees'),STS(['DRAFT','SUBMITTED','APPROVED'],'SUBMITTED')],
    ['number','name','projectId','date','weather','manpower','status'],{projectScoped:true,statusOptions:['DRAFT','SUBMITTED','APPROVED'],dateKey:'date'}),

  d('meetings','Work meetings','Meeting','fieldOps','Jobs & sites','Users','MTG','name',
    'Job, site and workshop meetings with action items.',
    [T('name','Meeting title',{required:true}),PRJ(),D('date','Date'),T('location','Location'),S('type','Type',['Site progress','Technical','Safety','Commercial','Client','Internal']),A('attendees','Attendees'),A('agenda','Agenda'),A('minutes','Minutes'),A('actions','Action items'),R('chairedBy','Chaired by','employees'),STS(['SCHEDULED','HELD','MINUTES_ISSUED','CLOSED'],'MINUTES_ISSUED')],
    ['number','name','projectId','date','type','status'],{projectScoped:true,statusOptions:['SCHEDULED','HELD','MINUTES_ISSUED','CLOSED'],dateKey:'date'}),

  d('punchLists','Snag lists','Snag item','closeout','Jobs & sites','ListChecks','PNC','name',
    'Snagging / defects items through to re-inspection and sign-off.',
    [T('name','Defect / item',{required:true}),PRJ(true),T('location','Location / unit'),S('trade','Trade',TRADES),R('assignedTo','Assigned to','subcontractors'),S('severity','Severity',['MINOR','MAJOR','CRITICAL']),D('dueDate','Due date'),D('closedDate','Closed date'),A('description','Description'),STS(['OPEN','IN_PROGRESS','REWORK','REINSPECTION','CLOSED'],'OPEN')],
    ['number','name','projectId','trade','severity','dueDate','status'],{projectScoped:true,statusOptions:['OPEN','IN_PROGRESS','REWORK','REINSPECTION','CLOSED'],dateKey:'dueDate'}),

  d('permits','Permits & inspections','Permit','closeout','Jobs & sites','Stamp','PMT','name',
    'Authority permits, statutory inspections and expiry tracking.',
    [T('name','Permit / inspection',{required:true}),PRJ(),T('authority','Authority'),S('type','Type',['Building permit','Plan approval','Stage inspection','Completion approval','Environmental','Occupational','Road authority','Fire','Electrical','Lift','Work permit','Other']),T('referenceNo','Authority reference no.'),S('authorityDecision','Authority decision',['NOT_SUBMITTED','SUBMITTED','APPROVED','CONDITIONAL','REJECTED']),D('submittedDate','Submitted to authority'),D('issuedDate','Issued'),D('expiryDate','Expiry'),D('inspectionDate','Inspection date'),S('result','Result',['PENDING','PASSED','CONDITIONAL','FAILED']),A('conditions','Conditions / evidence notes'),STS(['PENDING','ACTIVE','EXPIRED','CLOSED'],'PENDING')],
    ['number','name','projectId','authority','authorityDecision','expiryDate','result','status'],{projectScoped:true,statusOptions:['PENDING','ACTIVE','EXPIRED','CLOSED'],dateKey:'expiryDate'}),

  // ---------------- SUPPLY CHAIN ----------------
  d('vendors','Suppliers','Supplier','vendors','Materials & suppliers','Store','VEN','name',
    'Approved suppliers with compliance documents and performance ratings.',
    [T('name','Supplier name',{required:true}),S('category','Category',['Building materials','Cement & aggregates','Steel & rebar','Electrical','Mechanical','Plant hire','Fuel','Transport','IT & office','Services','Other']),T('registrationNo','Company reg. / CR14 no.'),E('email','Email'),PH('phone','Phone / mobile'),T('city','City / town'),T('contactPerson','Contact person'),N('paymentTerms','Days allowed to pay',{defaultValue:30,min:0,integer:true}),D('complianceExpiry','Compliance expiry'),N('rating','Supplier rating (1–5)',{min:1,max:5,integer:true}),TG('tags','Tags'),STS(['PREFERRED','ACTIVE','UNDER_REVIEW','SUSPENDED','BLACKLISTED'],'ACTIVE')],
    ['number','name','category','city','phone','rating','status'],{statusOptions:['PREFERRED','ACTIVE','UNDER_REVIEW','SUSPENDED','BLACKLISTED'],dateKey:'complianceExpiry'}),

  d('subcontractors','Subcontractors','Subcontractor','vendors','Materials & suppliers','HardHat','SC','name',
    'Trade subcontractors, prequalification and compliance tracking.',
    [T('name','Company name',{required:true}),TG('trades','Trades'),T('registrationNo','Company reg. / CR14 no.'),T('contactPerson','Contact person'),E('email','Email'),PH('phone','Phone / mobile'),D('insuranceExpiry','Insurance expiry'),D('taxClearanceExpiry','Tax clearance expiry'),N('rating','Supplier rating (1–5)',{min:1,max:5,integer:true}),C('creditLimit','Jobs in hand limit',{min:0}),A('notes','Notes'),STS(['PREQUALIFIED','ACTIVE','SUSPENDED','BLACKLISTED'],'ACTIVE')],
    ['number','name','trades','phone','rating','insuranceExpiry','status'],{statusOptions:['PREQUALIFIED','ACTIVE','SUSPENDED','BLACKLISTED'],dateKey:'insuranceExpiry'}),

  d('requisitions','Material requests','Material request','procurement','Materials & suppliers','ClipboardList','MR','name',
    'Internal material and service requests from site.',
    [T('name','Requisition title',{required:true}),PRJ(true),R('requestedBy','Requested by','employees'),D('requiredDate','Required by date'),S('priority','Priority',PRIORITIES),C('estimatedValue','Estimated value'),IT('items','Work & materials'),A('justification','Justification'),STS(['DRAFT','SUBMITTED','APPROVED','ORDERED','REJECTED','CANCELLED'],'DRAFT')],
    ['number','name','projectId','requiredDate','estimatedValue','status'],{projectScoped:true,statusOptions:['DRAFT','SUBMITTED','APPROVED','ORDERED','REJECTED','CANCELLED'],amountKey:'estimatedValue',dateKey:'requiredDate'}),

  d('purchaseOrders','Orders to suppliers','Order','procurement','Materials & suppliers','ShoppingCart','PO','name',
    'Purchase orders with approvals, commitments and receipt status.',
    [T('name','Order description',{required:true}),PRJ(true),T('section','Part of the job',{hint:'Shows this cost against the right part of the job.'}),R('vendorId','Supplier','vendors'),R('requisitionId','Material request','requisitions'),D('orderDate','Order date'),D('deliveryDate','Required delivery'),C('amount','Order value'),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),N('vatPct','VAT (%)',{defaultValue:0}),IT('items','Work & materials'),R('approvedBy','Approved by','employees'),STS(PO_STATUSES,'DRAFT')],
    ['number','name','projectId','vendorId','amount','deliveryDate','status'],{projectScoped:true,statusOptions:PO_STATUSES,amountKey:'amount',dateKey:'orderDate'}),

  d('goodsReceipts','Delivery notes','Delivery note','procurement','Materials & suppliers','PackageCheck','GRN','name',
    'What arrived, and proof for checking the supplier’s bill.',
    [T('name','Delivery description',{required:true}),PRJ(),R('purchaseOrderId','Order to supplier','purchaseOrders'),R('vendorId','Supplier','vendors'),D('receivedDate','Received date'),T('deliveryNote','Delivery note no.'),IT('items','Work & materials'),A('discrepancies','Discrepancies'),R('receivedBy','Received by','employees'),STS(['DRAFT','RECEIVED','PARTIAL','DISPUTED','ACCEPTED'],'RECEIVED')],
    ['number','name','purchaseOrderId','vendorId','receivedDate','status'],{projectScoped:true,statusOptions:['DRAFT','RECEIVED','PARTIAL','DISPUTED','ACCEPTED'],dateKey:'receivedDate'}),

  d('inventory','Stock & materials','Stock item','inventory','Materials & suppliers','Package','STK','name',
    'Stores stock on hand, reorder levels and valuation.',
    [T('name','Item / material',{required:true}),T('sku','Item code'),R('warehouseId','Warehouse','warehouses'),S('unit','Unit',['each','m','m²','m³','kg','t','litre','bag','roll','box','length']),N('quantityOnHand','Qty on hand'),N('reorderLevel','Reorder level'),C('unitCost','Unit cost'),C('stockValue','Stock value'),D('lastCountDate','Last stock count'),R('vendorId','Preferred supplier','vendors'),STS(['IN_STOCK','LOW','OUT_OF_STOCK','DISCONTINUED'],'IN_STOCK')],
    ['number','name','sku','warehouseId','quantityOnHand','reorderLevel','stockValue','status'],{statusOptions:['IN_STOCK','LOW','OUT_OF_STOCK','DISCONTINUED'],amountKey:'stockValue'}),

  d('warehouses','Stores & yards','Store / yard','inventory','Materials & suppliers','Warehouse','WH','name',
    'Storage locations and storekeepers.',
    [T('name','Warehouse / store',{required:true}),T('code','Code'),T('location','Location'),R('storekeeper','Storekeeper','employees'),PH('phone','Phone / mobile'),A('notes','Notes'),STS(['ACTIVE','CLOSED'],'ACTIVE')],
    ['number','name','code','location','storekeeper','status'],{statusOptions:['ACTIVE','CLOSED']}),

  d('equipment','Plant & equipment','Plant item','equipment','Materials & suppliers','Truck','EQ','name',
    'Plant register, utilisation, hour meters and compliance.',
    [T('name','Asset description',{required:true}),T('assetTag','Asset / QR tag'),S('category','Category',['Excavator','Loader','Tipper truck','Crane','Grader','Roller','Concrete mixer','Generator','Compressor','Pickup','Forklift','Scaffolding','Other']),T('makeModel','Make & model'),T('serialNo','Serial / registration'),PRJ(),S('ownership','Ownership',['OWNED','LEASED','RENTED_IN']),D('purchaseDate','Acquired'),C('purchaseCost','Acquisition cost'),N('hourMeter','Hour meter'),N('utilisation','Utilisation (%)'),D('serviceDue','Next service due'),D('insuranceExpiry','Insurance / licence expiry'),R('operator','Assigned operator','employees'),STS(['AVAILABLE','ON_SITE','IN_WORKSHOP','RENTED_OUT','DISPOSED'],'AVAILABLE')],
    ['number','name','assetTag','category','projectId','hourMeter','utilisation','status'],{projectScoped:true,statusOptions:['AVAILABLE','ON_SITE','IN_WORKSHOP','RENTED_OUT','DISPOSED'],amountKey:'purchaseCost',dateKey:'serviceDue'}),

  d('workOrders','Repairs & servicing','Repair job','equipment','Materials & suppliers','Wrench','WO','name',
    'Preventive and corrective maintenance jobs.',
    [T('name','Work order title',{required:true}),R('equipmentId','Asset','equipment'),PRJ(),S('type','Type',['PREVENTIVE','CORRECTIVE','BREAKDOWN','INSPECTION','CALIBRATION']),S('priority','Priority',PRIORITIES),D('openedDate','Opened'),D('dueDate','Due date'),D('closedDate','Closed'),C('cost','Cost',{hint:'Added to the job’s cost once the repair is complete.'}),A('workDescription','Work description'),R('assignedTo','Technician','employees'),STS(['OPEN','IN_PROGRESS','PARTS_PENDING','COMPLETE','CANCELLED'],'OPEN')],
    ['number','name','equipmentId','type','priority','dueDate','cost','status'],{statusOptions:['OPEN','IN_PROGRESS','PARTS_PENDING','COMPLETE','CANCELLED'],amountKey:'cost',dateKey:'dueDate'}),

  // ---------------- PEOPLE ----------------
  d('employees','Staff & workers','Staff member','hr','Staff & wages','UsersRound','EMP','name',
    'Employee master data, contracts, reporting lines and status.',
    [T('name','Full name',{required:true}),T('employeeNo','Employee number'),E('email','Work email'),PH('phone','Phone / mobile'),T('jobTitle','Job title'),S('department','Department',DEPARTMENTS),S('trade','Trade / skill',TRADES),R('reportsTo','Reports to','employees'),S('employmentType','Employment type',['PERMANENT','FIXED_TERM','CASUAL','CONTRACT','INTERN']),D('startDate','Start date'),D('contractExpiry','Contract expiry'),S('payBasis','Paid',['MONTHLY','WEEKLY','HOURLY']),C('basicSalary','Pay',{hint:'Before deductions, for one month, week or hour as chosen.'}),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),S('grade','Grade',['A','B','C','D','E']),T('emergencyContact','Emergency contact'),T('nationalId','National ID / passport'),STS(EMPLOYEE_STATUS,'ACTIVE')],
    ['number','name','employeeNo','jobTitle','department','employmentType','startDate','status'],{statusOptions:EMPLOYEE_STATUS,amountKey:'basicSalary',dateKey:'startDate'}),

  d('departments','Teams','Team','hr','Staff & wages','Network','DEP','name',
    'Organisational units and cost centres.',
    [T('name','Department',{required:true}),T('code','Team cost code'),R('head','Head of department','employees'),N('headcount','Headcount'),C('annualBudget','Annual budget'),A('description','Description'),STS(['ACTIVE','INACTIVE'],'ACTIVE')],
    ['number','name','code','head','headcount','annualBudget','status'],{statusOptions:['ACTIVE','INACTIVE'],amountKey:'annualBudget'}),

  d('crews','Site crews','Site crew','hr','Staff & wages','Users','CRW','name',
    'Site crews, gang composition and project assignment.',
    [T('name','Crew name',{required:true}),PRJ(),S('trade','Primary trade',TRADES),R('crewLeader','Crew leader','employees'),N('size','Crew size'),T('shift','Shift pattern'),A('members','Crew members'),STS(['ACTIVE','STANDBY','DISBANDED'],'ACTIVE')],
    ['number','name','projectId','trade','crewLeader','size','status'],{projectScoped:true,statusOptions:['ACTIVE','STANDBY','DISBANDED']}),

  d('timesheets','Time sheets','Time sheet','time','Staff & wages','Clock','TS','name',
    'Weekly timesheets feeding payroll and job costing.',
    [T('name','Timesheet reference',{required:true}),R('employeeId','Employee','employees'),PRJ(true),T('section','Part of the job',{hint:'Shows this cost against the right part of the job.'}),D('weekStart','Week starting'),D('weekEnd','Week ending'),N('regularHours','Normal hours'),N('overtimeHours','Overtime hours'),N('totalHours','Total hours',{readOnly:true,hint:'Calculated from normal and overtime hours.'}),C('labourCost','Allocated labour cost',{hint:'Added to the job’s cost once the time sheet is approved. Leave it empty and Myla works it out from the pay on the staff record, using the normal hours and overtime rate in Settings.'}),R('approvedBy','Approval contact (optional)','employees'),T('approvalActorId','Approved by user ID',{readOnly:true}),{key:'approvedAt',label:'Approved at',type:'datetime',readOnly:true},A('notes','Notes'),STS(['DRAFT','SUBMITTED','APPROVED','REJECTED','POSTED'],'DRAFT')],
    ['number','name','employeeId','projectId','weekStart','totalHours','status'],{projectScoped:true,statusOptions:['DRAFT','SUBMITTED','APPROVED','REJECTED','POSTED'],amountKey:'labourCost',dateKey:'weekStart'}),

  d('leaveRequests','Leave requests','Leave request','leave','Staff & wages','Palmtree','LV','name',
    'Leave applications, balances and approvals.',
    [T('name','Request reference',{required:true}),R('employeeId','Employee','employees'),S('leaveType','Leave type',['ANNUAL','SICK','MATERNITY','PATERNITY','UNPAID','COMPASSIONATE','STUDY']),D('startDate','From'),D('endDate','To'),N('days','Days'),A('reason','Reason'),R('approvedBy','Approved by','employees'),STS(['PENDING','APPROVED','REJECTED','CANCELLED'],'PENDING')],
    ['number','name','employeeId','leaveType','startDate','days','status'],{statusOptions:['PENDING','APPROVED','REJECTED','CANCELLED'],dateKey:'startDate'}),

  d('payRuns','Payroll & payslips','Payroll period','payroll','Staff & wages','Wallet','PAY','name',
    'What each person is paid, their deductions and take-home pay.',
    [T('name','Payroll period',{required:true}),D('periodStart','Period start'),D('periodEnd','Period end'),N('headcount','People paid'),C('grossPay','Gross pay'),C('deductions','Deductions (PAYE/NSSA)',{hint:'Myla does not work these out. Type in the figures from your own tables.'}),C('netPay','Take-home pay'),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),D('paymentDate','Payment date'),R('preparedBy','Prepared by','employees'),IT('items','Pay for each person'),STS(['DRAFT','PROCESSING','APPROVED','PAID','CLOSED'],'DRAFT')],
    ['number','name','periodStart','headcount','grossPay','netPay','status'],{statusOptions:['DRAFT','PROCESSING','APPROVED','PAID','CLOSED'],amountKey:'grossPay',dateKey:'periodStart'}),

  d('expenses','Expense claims','Expense claim','payroll','Staff & wages','Receipt','EXP','name',
    'Employee reimbursements, per diem and project expenses.',
    [T('name','Claim reference',{required:true}),R('employeeId','Employee','employees'),PRJ(),T('section','Part of the job',{hint:'Shows this cost against the right part of the job.'}),S('category','Category',['Travel','Fuel','Accommodation','Meals','Materials','Petty cash','Tools','Other']),D('expenseDate','Date'),C('amount','Amount'),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),A('description','Description'),R('approvedBy','Approved by','employees'),R('workOrderId','Repair job','workOrders',{hint:'Only for a repair. The claim then replaces the repair’s own cost on the job.'}),IT('items','Work & materials'),STS(['DRAFT','SUBMITTED','APPROVED','REIMBURSED','REJECTED'],'DRAFT')],
    ['number','name','employeeId','category','expenseDate','amount','status'],{statusOptions:['DRAFT','SUBMITTED','APPROVED','REIMBURSED','REJECTED'],amountKey:'amount',dateKey:'expenseDate'}),

  d('certifications','Trade certificates','Trade certificate','competency','Staff & wages','GraduationCap','CERT','name',
    'Competency tickets, licences, inductions and expiry alerts.',
    [T('name','Certification',{required:true}),R('employeeId','Employee','employees'),S('type','Type',['Trade test','Safety induction','First aid','Working at height','Confined space','Crane / rigging','Driver licence','Plant operator','Professional registration','Other']),T('issuingBody','Issuing body'),T('referenceNo','Certificate no.'),D('issuedDate','Issued'),D('expiryDate','Expiry'),A('notes','Notes'),STS(['VALID','EXPIRING','EXPIRED','SUSPENDED'],'VALID')],
    ['number','name','employeeId','type','expiryDate','status'],{statusOptions:['VALID','EXPIRING','EXPIRED','SUSPENDED'],dateKey:'expiryDate'}),

  d('training','Training & inductions','Training record','competency','Staff & wages','BookOpen','TRN','name',
    'Training plans, attendance and competency outcomes.',
    [T('name','Training / course',{required:true}),S('type','Type',['Induction','HSE','Technical','Supervisory','Compliance','Software','Other']),D('date','Date'),T('provider','Provider'),A('attendees','Attendees'),N('attendeeCount','Attendees count'),C('cost','Cost'),S('outcome','Outcome',['COMPLETED','PASSED','FAILED','CANCELLED']),STS(['PLANNED','IN_PROGRESS','COMPLETED','CANCELLED'],'PLANNED')],
    ['number','name','type','date','attendeeCount','outcome','status'],{statusOptions:['PLANNED','IN_PROGRESS','COMPLETED','CANCELLED'],amountKey:'cost',dateKey:'date'}),

  // ---------------- SAFETY & QUALITY ----------------
  d('toolboxTalks','Toolbox talks','Toolbox talk','safety','Safety & quality','ShieldCheck','TBT','name',
    'Toolbox talks, job safety analysis and permits-to-work.',
    [T('name','Topic',{required:true}),PRJ(true),D('date','Date'),S('type','Type',['Toolbox talk','JSA / JHA','Permit to work','LOTO','Hot work','Confined space','Work at height']),T('location','Location / area'),R('presentedBy','Presented by','employees'),N('attendance','Attendance'),A('hazards','Hazards identified'),A('controls','Control measures'),STS(['SCHEDULED','HELD','SIGNED_OFF','CLOSED'],'HELD')],
    ['number','name','projectId','date','type','attendance','status'],{projectScoped:true,statusOptions:['SCHEDULED','HELD','SIGNED_OFF','CLOSED'],dateKey:'date'}),

  d('incidents','Incidents & near misses','Incident','safety','Safety & quality','TriangleAlert','INC','name',
    'Accidents, near misses, investigations and follow-up actions.',
    [T('name','Incident title',{required:true}),PRJ(true),D('dateTime','Date'),S('type','Type',['NEAR_MISS','FIRST_AID','MEDICAL_TREATMENT','LOST_TIME','FATALITY','ENVIRONMENTAL','PROPERTY_DAMAGE']),S('severity','Severity',['LOW','MEDIUM','HIGH','CRITICAL']),T('location','Location'),A('description','What happened'),A('rootCause','Root cause'),A('correctiveAction','Corrective / preventive action'),N('lostDays','Lost time (days)'),R('reportedBy','Reported by','employees'),R('investigator','Investigator','employees'),STS(['REPORTED','UNDER_INVESTIGATION','ACTION_OPEN','CLOSED'],'REPORTED')],
    ['number','name','projectId','type','severity','dateTime','status'],{projectScoped:true,statusOptions:['REPORTED','UNDER_INVESTIGATION','ACTION_OPEN','CLOSED'],dateKey:'dateTime'}),

  d('inspections','Inspections','Inspection','quality','Safety & quality','ClipboardCheck','INS','name',
    'Checklist inspections, audits and findings.',
    [T('name','Inspection title',{required:true}),PRJ(),D('date','Date'),S('type','Type',['Site safety','Housekeeping','Scaffolding','Electrical','Fire','Environmental','Quality','ISO audit']),R('inspector','Inspector','employees'),N('findings','Findings raised'),N('score','Score (%)'),A('observations','Observations'),A('actions','Required actions'),STS(['SCHEDULED','COMPLETED','ACTION_REQUIRED','CLOSED'],'COMPLETED')],
    ['number','name','projectId','date','type','score','findings','status'],{projectScoped:true,statusOptions:['SCHEDULED','COMPLETED','ACTION_REQUIRED','CLOSED'],dateKey:'date'}),

  d('ncrs','Faults & rework','Fault','quality','Safety & quality','CircleSlash','NCR','name',
    'Quality non-conformances and the CAPA loop.',
    [T('name','Fault / defect',{required:true}),PRJ(true),D('raisedDate','Raised'),S('category','Category',['Workmanship','Material','Design','Documentation','Testing','Supplier']),S('severity','Severity',['MINOR','MAJOR','CRITICAL']),R('raisedBy','Raised by','employees'),R('assignedTo','Responsible','subcontractors'),A('description','Description'),A('correctiveAction','Corrective action'),D('closeDate','Closed date'),STS(['OPEN','INVESTIGATING','REWORK','CLOSED'],'OPEN')],
    ['number','name','projectId','category','severity','raisedDate','status'],{projectScoped:true,statusOptions:['OPEN','INVESTIGATING','REWORK','CLOSED'],dateKey:'raisedDate'}),

  d('itps','Checklists & test plans','Checklist','quality','Safety & quality','BadgeCheck','ITP','name',
    'Hold/witness points, test registers and sign-offs.',
    [T('name','Checklist / test pack',{required:true}),PRJ(true),T('discipline','Discipline'),S('type','Type',['Concrete pour','Steel / weld','NDT','Pressure test','Electrical test','Commissioning','Material approval']),D('plannedDate','Planned'),D('testDate','Tested'),S('result','Result',['PENDING','PASS','FAIL','CONDITIONAL']),R('witnessedBy','Witnessed by','contacts'),A('testResults','Test results'),STS(['DRAFT','AWAITING','IN_PROGRESS','ACCEPTED','REJECTED'],'DRAFT')],
    ['number','name','projectId','type','plannedDate','result','status'],{projectScoped:true,statusOptions:['DRAFT','AWAITING','IN_PROGRESS','ACCEPTED','REJECTED'],dateKey:'plannedDate'}),

  // ---------------- FINANCE ----------------
  d('accounts','Account codes','Account code','finance','Money & invoices','Landmark','ACC','name',
    'General ledger accounts and cost-code structure.',
    [T('name','Account name',{required:true}),T('code','Account / job cost code'),S('type','Account type',['ASSET','LIABILITY','EQUITY','REVENUE','DIRECT_COST','INDIRECT_COST','EXPENSE']),S('category','Category',['Labour','Materials','Plant','Subcontract','Overhead','Sales','Debtors','Creditors','Bank','Tax','Other']),C('openingBalance','Opening balance'),C('balance','Current balance'),R('parent','Parent account','accounts'),B('isCostCode','Cost code'),IT('items','Work & materials'),STS(['ACTIVE','DORMANT','CLOSED'],'ACTIVE')],
    ['number','name','code','type','category','balance','status'],{statusOptions:['ACTIVE','DORMANT','CLOSED'],amountKey:'balance'}),

  d('journals','Journals & adjustments','Journal','finance','Money & invoices','BookOpen','JNL','name',
    'Draft journal adjustments only. Posting, balancing and period control are not supported yet — a posted journal cannot be created.',
    [T('name','Journal description',{required:true}),D('date','Posting date'),T('period','Month / period'),R('accountId','Account','accounts'),PRJ(),C('debit','Debit'),C('credit','Credit'),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),A('narration','Narration'),R('preparedBy','Prepared by','employees'),IT('items','Work & materials'),STS(['DRAFT','POSTED','REVERSED'],'DRAFT')],
    ['number','name','date','period','accountId','debit','credit','status'],{statusOptions:['DRAFT','POSTED','REVERSED'],amountKey:'debit',dateKey:'date'}),

  d('budgets','Job budgets & costs','Budget line','jobCosting','Money & invoices','PieChart','BUD','name',
    'Approved budget against committed and actual cost, by job.',
    [T('name','Budget line',{required:true}),PRJ(true),T('costCode','Cost code'),T('changeOrderId','Variation',{hidden:true}),P('markup','Markup (%)',{hidden:true}),S('category','Cost category',['Labour','Materials','Plant','Subcontract','Preliminaries','Overhead','Contingency']),C('originalBudget','Original budget'),C('approvedVariations','Approved variations'),C('committed','Committed'),C('actualToDate','Actual to date'),C('forecastToComplete','Forecast to complete'),P('variancePct','Variance (%)'),IT('items','Work & materials'),STS(['DRAFT','APPROVED','REVISED','CLOSED'],'APPROVED')],
    ['number','name','projectId','costCode','originalBudget','actualToDate','variancePct','status'],{projectScoped:true,statusOptions:['DRAFT','APPROVED','REVISED','CLOSED'],amountKey:'originalBudget'}),

  d('arInvoices','Client invoices','Invoice','finance','Money & invoices','FileText','INV','name',
    'Invoices sent to clients, what they owe and when payment is due.',
    [T('name','Invoice description',{required:true}),PRJ(true),R('clientId','Client','clients'),D('invoiceDate','Invoice date'),D('dueDate','Due date'),C('amount','Net amount'),N('vatPct','VAT (%)',{defaultValue:0}),C('vatAmount','VAT'),C('total','Total incl. VAT'),C('amountPaid','Paid to date',{readOnly:true,hint:'Recorded from reconciled payments when available'}),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),S('kind','Invoice kind',['DEPOSIT','CLAIM','RETENTION'],{hidden:true}),N('claimNo','Claim no.',{hidden:true}),D('periodEnd','Work done up to',{hidden:true}),A('notes','Notes'),T('taxInvoiceNo','Tax invoice no.'),IT('items','Work & materials'),STS(INVOICE_STATUSES,'DRAFT'),...CONV()],
    ['number','name','clientId','projectId','dueDate','total','status'],{projectScoped:true,statusOptions:INVOICE_STATUSES,amountKey:'total',dateKey:'invoiceDate'}),

  d('paymentApps','Payment certificates','Payment certificate','billing','Money & invoices','Receipt','PC','name',
    'Request approval for completed work before invoicing. Track approved amounts, deductions and money held back.',
    [T('name','Certificate reference',{required:true}),PRJ(true),R('clientId','Client','clients'),N('certificateNo','Certificate no.'),D('periodEnd','Period ending'),C('workValue','Gross work value'),C('variationsValue','Approved variations'),C('previousCertified','Previously approved amount'),C('claimedAmount','Amount claimed',{hidden:true}),C('grossCertified','Gross certified amount',{hint:'Approved value before retention and other deductions.'}),C('retentionHeld','Amount held back (retention)'),C('advanceRecoupment','Advance payment recovered',{hint:'Advance recoupment: the part of an earlier advance deducted from this payment certificate.'}),C('netCertified','Net certified amount',{hint:'Approved amount after retention and other deductions.'}),C('vatAmount','VAT'),S('currency','Currency',CURRENCIES,{hidden:true}),A('notes','Notes'),R('certifiedBy','Certified by','contacts'),IT('items','Work & materials'),STS(['DRAFT','SUBMITTED','CERTIFIED','PARTIALLY_PAID','PAID'],'DRAFT'),...CONV()],
    ['number','name','projectId','certificateNo','periodEnd','grossCertified','netCertified','status'],{projectScoped:true,statusOptions:['DRAFT','SUBMITTED','CERTIFIED','PARTIALLY_PAID','PAID'],amountKey:'netCertified',dateKey:'periodEnd'}),

  d('apBills','Supplier bills','Supplier bill','finance','Money & invoices','FileInput','BILL','name',
    'Supplier bills and their outstanding balances. Drafts are not amounts owed. Order and delivery links are optional when enabled.',
    [T('name','Bill description',{required:true}),PRJ(),T('section','Part of the job',{hint:'Shows this cost against the right part of the job.'}),R('vendorId','Supplier','vendors'),T('supplierName','Supplier name (standalone)',{hint:'Required if no supplier record is selected. Use the supplier’s trading or legal name.'}),R('purchaseOrderId','Order to supplier','purchaseOrders'),R('goodsReceiptId','Delivery note','goodsReceipts'),R('workOrderId','Repair job','workOrders',{hint:'Only for a repair bill. The bill then replaces the repair’s own cost on the job.'}),R('contractId','Subcontract','contracts',{hint:'Only for a subcontractor’s bill. Record their claims from the job’s Finances to hold back retention.'}),T('vendorInvoiceNo','Supplier invoice no.'),D('billDate','Bill date'),D('dueDate','Due date'),C('amount','Net amount'),C('vatAmount','VAT'),C('total','Total'),C('amountPaid','Paid',{hint:'Updates by itself when a linked supplier payment clears.'}),C('outstanding','Outstanding payable',{readOnly:true}),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),IT('items','Work & materials'),STS(INVOICE_STATUSES,'DRAFT')],
    ['number','name','vendorId','dueDate','total','outstanding','status'],{projectScoped:true,statusOptions:INVOICE_STATUSES,amountKey:'total',dateKey:'billDate'}),

  d('payments','Payments & receipts','Payment / receipt','finance','Money & invoices','Banknote','PYM','name',
    'Cash in and out against invoices and bills.',
    [T('name','Payment reference',{required:true}),S('direction','Direction',['RECEIPT','PAYMENT']),R('clientId','Client','clients'),R('vendorId','Supplier','vendors'),R('apBillId','Supplier bill','apBills',{hint:'The bill is updated once this payment is cleared.'}),PRJ(),D('paymentDate','Date'),C('amount','Amount'),S('method','Method',['Bank transfer','RTGS','Mobile money','Cash','Cheque','Card','Offset']),T('bankAccount','Bank account'),T('reference','Bank reference'),S('currency','Currency',CURRENCIES,{defaultValue:'USD'}),IT('items','Work & materials'),STS(['PENDING','CLEARED','RECONCILED','REVERSED'],'CLEARED'),...CONV()],
    ['number','name','direction','paymentDate','amount','method','status'],{statusOptions:['PENDING','CLEARED','RECONCILED','REVERSED'],amountKey:'amount',dateKey:'paymentDate'}),

  // ---------------- SPECIALISED ----------------
  d('units','Stands & unit sales','Stand / unit','unitSales','Specialist modules','KeyRound','UN','name',
    'Saleable units, reservations, buyers, handover and warranty.',
    [T('name','Stand / unit',{required:true}),PRJ(),T('block','Block / phase'),S('type','Type',['Apartment','Townhouse','Stand / plot','Office suite','Warehouse unit','Retail unit']),N('area','Area (m²)'),C('askingPrice','Asking price'),C('salePrice','Sale price'),T('buyer','Buyer'),D('reservationDate','Reserved'),D('handoverDate','Handover'),D('warrantyExpiry','Warranty expiry'),STS(['AVAILABLE','RESERVED','SOLD','HANDED_OVER','UNDER_WARRANTY'],'AVAILABLE')],
    ['number','name','projectId','type','area','salePrice','status'],{projectScoped:true,statusOptions:['AVAILABLE','RESERVED','SOLD','HANDED_OVER','UNDER_WARRANTY'],amountKey:'salePrice'}),

  d('rentalContracts','Leases & rentals','Lease','rental','Specialist modules','Truck','RNT','name',
    'Plant hire agreements, rates and utilisation billing.',
    [T('name','Rental reference',{required:true}),R('clientId','Client','clients'),R('equipmentId','Asset','equipment'),PRJ(),D('startDate','Out date'),D('endDate','Return date'),S('rateBasis','Rate basis',['PER_HOUR','PER_DAY','PER_WEEK','PER_MONTH']),C('rate','Rate'),N('hoursUsed','Hours used'),C('totalBilled','Total billed'),STS(['DRAFT','ACTIVE','RETURNED','INVOICED','CLOSED'],'ACTIVE')],
    ['number','name','clientId','equipmentId','startDate','rate','totalBilled','status'],{statusOptions:['DRAFT','ACTIVE','RETURNED','INVOICED','CLOSED'],amountKey:'totalBilled',dateKey:'startDate'}),

  d('commissioning','Handover packs','Handover pack','commissioning','Specialist modules','Gauge','COM','name',
    'Handover packs, test results and operating manuals for industrial jobs.',
    [T('name','System / package',{required:true}),PRJ(true),T('systemCode','System code'),S('discipline','Discipline',['Mechanical','Electrical','Instrumentation','Process','Civil','HVAC']),D('plannedDate','Planned'),D('achievedDate','Mechanical completion'),S('status2','Test status',['NOT_STARTED','PRE_COMMISSIONING','TESTING','READY_FOR_STARTUP','HANDED_OVER']),R('leadEngineer','Lead engineer','employees'),A('testPacks','Test packs / dossiers'),STS(['PLANNED','IN_PROGRESS','COMPLETE','HANDED_OVER'],'PLANNED')],
    ['number','name','projectId','systemCode','discipline','plannedDate','status'],{projectScoped:true,statusOptions:['PLANNED','IN_PROGRESS','COMPLETE','HANDED_OVER'],dateKey:'plannedDate'}),
];

export const RESOURCE_MAP: Record<string, ResourceDef> = Object.fromEntries(RESOURCES.map(r => [r.id, r]));
export function getResource(id: string): ResourceDef | undefined { return RESOURCE_MAP[id]; }
export function resourcesForConfig(cfg: WorkspaceConfig): ResourceDef[] {
  const allowed = new Set(cfg.resources);
  return RESOURCES.filter(r => allowed.has(r.id));
}
export function resourcesForModules(moduleIds: string[], all: boolean = false): ResourceDef[] {
  if (all) return RESOURCES;
  const allowed = new Set(moduleIds.flatMap(id => MODULES.find(m => m.id === id)?.resources || []));
  return RESOURCES.filter(r => allowed.has(r.id));
}
export const STATUS_TONES: Record<string,string> = {
  ACTIVE:'green', APPROVED:'green', PAID:'green', COMPLETE:'green', COMPLETED:'green', CLOSED:'green', WON:'green', CURRENT:'green', VALID:'green', PASS:'green', ACCEPTED:'green', AVAILABLE:'green', IN_STOCK:'green', RECEIVED:'green', CERTIFIED:'green', HANDED_OVER:'green', PREFERRED:'green', PREQUALIFIED:'green', POSTED:'green', CLEARED:'green', RECONCILED:'green', SIGNED_OFF:'green', APPROVED_AS_NOTED:'green',
  DRAFT:'slate', PENDING:'amber', SUBMITTED:'amber', UNDER_REVIEW:'amber', IN_PROGRESS:'amber', AT_RISK:'amber', ON_HOLD:'amber', PARTIALLY_PAID:'amber', EXPIRING:'amber', LOW:'amber', OPEN:'amber', INVESTIGATING:'amber', PROCESSING:'amber', PENDING_APPROVAL:'amber', PARTIALLY_RECEIVED:'amber', RESUBMIT:'amber', REWORK:'amber', UNDER_WARRANTY:'amber', RESERVED:'amber', ON_SITE:'amber', IN_WORKSHOP:'amber', RENTED_OUT:'amber',
  OVERDUE:'red', REJECTED:'red', LOST:'red', DELAYED:'red', CRITICAL:'red', HIGH:'red', FATALITY:'red', EXPIRED:'red', BLACKLISTED:'red', SUSPENDED:'red', VOID:'red', FAILED:'red', DISPUTED:'red', OUT_OF_STOCK:'red', TERMINATED:'red', CANCELLED:'red', ACTION_REQUIRED:'red', BREACH:'red',
  PLANNING:'blue', BID:'blue', ISSUED:'blue', FOR_REVIEW:'blue', SCHEDULED:'blue', AWARDED:'blue', SOLD:'blue', INVOICED:'blue', NOT_STARTED:'slate', PROSPECT:'blue', MINOR:'blue', MAJOR:'amber',
};
export function toneFor(status?: string): string { return STATUS_TONES[status || ''] || 'slate'; }
