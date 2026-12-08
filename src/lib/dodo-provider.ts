/* Server-side, read-only Dodo API transport. No checkout or mutations are
 * exposed until durable idempotency and billing lifecycle integration exist. */
type Environment = 'test' | 'live';
type Fetcher = typeof fetch;

export function createDodoReader(config: { environment: Environment; apiKey: string; fetcher?: Fetcher }) {
  if (!['test', 'live'].includes(config.environment) || !config.apiKey || /\s/.test(config.apiKey)) {
    throw new Error('Dodo provider configuration is invalid');
  }
  if ((config.environment === 'test' && config.apiKey.startsWith('dodo_live_')) ||
      (config.environment === 'live' && config.apiKey.startsWith('dodo_test_'))) {
    throw new Error('Dodo key does not match the selected environment');
  }
  const base = config.environment === 'test' ? 'https://test.dodopayments.com' : 'https://live.dodopayments.com';
  const fetcher = config.fetcher || fetch;
  async function get(kind: 'payments' | 'subscriptions', id: string): Promise<unknown> {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw new Error('Invalid Dodo resource ID');
    let response: Response;
    try {
      response = await fetcher(`${base}/${kind}/${id}`, {
        method: 'GET', headers: { Authorization: `Bearer ${config.apiKey}`, Accept: 'application/json' },
        cache: 'no-store', signal: AbortSignal.timeout(10000), redirect: 'error',
      });
    } catch {
      throw new Error('Dodo verification request failed');
    }
    if (!response.ok) throw new Error('Dodo verification request failed');
    try { return await response.json(); } catch { throw new Error('Dodo verification response was invalid'); }
  }
  return {
    payment: (id: string) => get('payments', id),
    subscription: (id: string) => get('subscriptions', id),
    // Exhaust the provider's bounded offset pages; never silently truncate a
    // reconciliation result or treat a malformed page as an empty one.
    listSubscriptionPayments: async (subscriptionId: string): Promise<unknown[]> => {
      if (!/^sub_[A-Za-z0-9_-]{1,190}$/.test(subscriptionId)) throw new Error('Invalid Dodo subscription ID');
      const all:unknown[]=[];
      for (let page=0;page<50;page++) {
        const query=new URLSearchParams({subscription_id:subscriptionId,page_size:'100',page_number:String(page)});
        let response:Response;
        try { response=await fetcher(`${base}/payments?${query}`,{method:'GET',headers:{Authorization:`Bearer ${config.apiKey}`,Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(10000),redirect:'error'}); }
        catch { throw new Error('Dodo payment list request failed'); }
        if (!response.ok) throw new Error('Dodo payment list request failed');
        let payload:any;try {payload=await response.json();}catch {throw new Error('Dodo payment list response was invalid');}
        if (!Array.isArray(payload?.items) || payload.items.length>100) throw new Error('Dodo payment list response was invalid');
        all.push(...payload.items);
        if (payload.items.length<100) return all;
      }
      throw new Error('Dodo payment list exceeds reconciliation limit');
    },
  };
}

/** Live mutation transport. Never automatically retry a cancellation: its
 * outcome may be unknown. The caller must fetch and verify provider state. */
export function createDodoLiveClient(apiKey:string,fetcher:Fetcher=fetch) {
  if (!/^dodo_live_[^\s]+$/.test(apiKey)) throw new Error('A Dodo live-mode API key is required');
  const reader=createDodoReader({environment:'live',apiKey,fetcher});
  return {...reader,cancelAtPeriodEnd:async(subscriptionId:string):Promise<void>=>{
    if (!/^sub_[A-Za-z0-9_-]{1,190}$/.test(subscriptionId)) throw new Error('Invalid Dodo subscription ID');
    let res:Response;
    try {res=await fetcher(`https://live.dodopayments.com/subscriptions/${subscriptionId}`,{
      method:'PATCH',headers:{Authorization:`Bearer ${apiKey}`,Accept:'application/json','Content-Type':'application/json'},
      body:JSON.stringify({cancel_at_next_billing_date:true}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000),
    });}catch {throw new Error('Dodo cancellation outcome is unknown');}
    if(!res.ok)throw new Error('Dodo cancellation outcome is unknown');
  }};
}
