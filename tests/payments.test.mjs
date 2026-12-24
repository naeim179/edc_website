import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createHmac, webcrypto } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import jwt from 'jsonwebtoken';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(file, mocks = {}, env = {}, globals = {}) {
  const loadedModule = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(new URL('../' + file, import.meta.url),'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  vm.runInNewContext(code, { module: loadedModule, exports: loadedModule.exports,
    require: name => mocks[name] ?? require(name), process: {env}, URL, URLSearchParams,
    TextEncoder, TextDecoder, Uint8Array, Response, crypto: webcrypto, AbortSignal, console, ...globals });
  return loadedModule.exports;
}
const env = {PAYTABS_SERVER_KEY:'sandbox-unit-secret',PAYTABS_PROFILE_ID:'123',SITE_URL:'https://academy.example'};
const cart = 'a0000000-0000-4000-8000-000000000001';
const order = {id:'order',user_id:'student',course_id:'course'};
const approved = {tran_ref:'T1',cart_id:cart,cart_amount:'25.00',cart_currency:'usd',payment_result:{response_status:'A'}};
function payment(result = approved, options = {}) {
  const calls=[];
  const admin = {from: table => ({select(){return this;},eq(){return this;},
    async maybeSingle(){return {data:table==='orders'?order:{id:cart,order_id:order.id}};},
    async upsert(value){calls.push(['review',value]);return {};}}),
    async rpc(name,args){calls.push([name,args]);if(options.rpcError)return {error:{message:'offline'}};
      return {data:[{result_state:options.review?'review':'paid',subscription_expires_at:'2027-01-01',subscription_auto_renew:false}]};}};
  const {fulfillPaymentByTranRef:fulfill} = load('lib/payments.ts',{
    '@/lib/supabase/admin':{createAdminClient:()=>admin},
    '@/lib/paytabs':{queryTransaction:async()=>result}
  });
  return {fulfill,calls};
}
test('Approval uses verified amount, currency and immutable attempt',async()=>{
  const {fulfill,calls}=payment(); assert.equal((await fulfill('T1',null,'student')).paid,true);
  assert.equal(calls[0][1].p_amount,25);assert.equal(calls[0][1].p_currency,'USD');assert.equal(calls[0][1].p_attempt_id,cart);
});
for (const status of ['D','C','P','H','E',undefined]) test(`Status ${status} never grants access`,async()=>{
  const {fulfill,calls}=payment({...approved,payment_result:{response_status:status}});
  assert.equal((await fulfill('T1')).paid,false);assert.equal(calls.length,0);
});
for (const ref of [undefined,'OTHER']) test(`Query reference ${ref} fails closed`,async()=>{
  const {fulfill,calls}=payment({...approved,tran_ref:ref});
  await assert.rejects(fulfill('T1'),/reference mismatch/);assert.equal(calls.length,0);
});
test('A student cannot process another student payment',async()=>{
  const {fulfill,calls}=payment();assert.equal((await fulfill('T1',null,'outsider')).paid,false);assert.equal(calls.length,0);
});
for(const amount of [0,-1,'invalid',null]) test(`Invalid approved amount ${amount} is reviewed`,async()=>{
  const {fulfill,calls}=payment({...approved,cart_amount:amount});assert.equal((await fulfill('T1')).paid,false);assert.equal(calls[0][0],'review');
});
test('Malformed cart is recorded for review without enrollment',async()=>{
  const {fulfill,calls}=payment({...approved,cart_id:'invalid'});assert.equal((await fulfill('T1')).paid,false);assert.equal(calls[0][0],'review');
});
test('Database review does not report success',async()=>{assert.equal((await payment(approved,{review:true}).fulfill('T1')).paid,false);});
test('Database outages propagate so callbacks can retry',async()=>{await assert.rejects(payment(approved,{rpcError:true}).fulfill('T1'),/offline/);});

test('Callback HMAC accepts exact raw body and rejects tampering or missing secret',async()=>{
 const raw='{"tran_ref":"T1"}';const sig=createHmac('sha256',env.PAYTABS_SERVER_KEY).update(raw).digest('hex');
 const {verifyPayTabsCallbackSignature:verify}=load('lib/paytabs.ts',{},env);
 assert.equal(await verify(raw,sig),true);assert.equal(await verify(raw+' ',sig),false);assert.equal(await verify(raw,null),false);
 assert.equal(await load('lib/paytabs.ts').verifyPayTabsCallbackSignature(raw,sig),false);
});
for (const operation of ['createPaymentPage','queryTransaction','createRecurringPayment']) test(`${operation} uses bounded provider requests`,async()=>{
 let request;
 const gateway=load('lib/paytabs.ts',{},env,{fetch:async(url,options)=>{request={url,...options};return {ok:true,json:async()=>({redirect_url:'https://secure-jordan.paytabs.com/pay',tran_ref:'T1'})};}});
 await gateway[operation](operation==='queryTransaction'?'T1':{orderId:'order',amount:25,currency:'USD',siteUrl:env.SITE_URL});
 assert.ok(request.signal instanceof AbortSignal);assert.equal(request.method,'POST');
 const body=JSON.parse(request.body);assert.equal(body.profile_id,123);
 if(operation==='createPaymentPage'){assert.equal(body.paypage_ttl,5);assert.equal(body.callback,env.SITE_URL+'/api/payments/webhook');}
});
const nextServer={NextResponse:{json:(body,init)=>Response.json(body,init),redirect:(url,status)=>Response.redirect(url,status)}};
const paymentBody=load('lib/paytabs-request-body.ts');
function webhook(valid=true,fail=false){const calls=[];const route=load('app/api/payments/webhook/route.ts',{
 'next/server':nextServer,'@/lib/paytabs-request-body':paymentBody,'@/lib/paytabs':{verifyPayTabsCallbackSignature:async()=>valid},
 '@/lib/payments':{fulfillPaymentByTranRef:async(...args)=>{calls.push(args);if(fail)throw Error('offline');}}
 });return {route,post:body=>route.POST(new Request('https://academy.example/api/payments/webhook',{method:'POST',headers:{'content-type':'application/json',signature:'a'.repeat(64)},body:JSON.stringify(body)})),calls};}
test('Unsigned callback is rejected before fulfillment',async()=>{const {post,calls}=webhook(false);assert.equal((await post({tran_ref:'T1'})).status,401);assert.equal(calls.length,0);});
test('Webhook rejects missing signatures without reading the request body',async()=>{
 const {route,calls}=webhook();
 const response=await route.POST({headers:new Headers(),get body(){assert.fail('Request body was read');}});
 assert.equal(response.status,401);assert.equal(calls.length,0);
});
function oversizedPayTabsRequest(path, headers) {
 const body=new ReadableStream({start(controller){
  controller.enqueue(new Uint8Array(paymentBody.PAYTABS_BODY_LIMIT));
  controller.enqueue(new Uint8Array(1));
  controller.close();
 }});
 return new Request(env.SITE_URL+path,{method:'POST',headers,body,duplex:'half'});
}
test('Webhook caps streamed bodies even without Content-Length',async()=>{
 const {route,calls}=webhook();
 const response=await route.POST(oversizedPayTabsRequest('/api/payments/webhook',{signature:'a'.repeat(64)}));
 assert.equal(response.status,413);assert.equal(calls.length,0);
});
test('Oversized browser return falls back to checkout without processing fields',async()=>{
 const route=load('app/api/payments/return/route.ts',{'next/server':nextServer,'@/lib/paytabs-request-body':paymentBody,'@/lib/supabase/admin':{createAdminClient(){assert.fail('No database call expected');}}},env);
 const response=await route.POST(oversizedPayTabsRequest('/api/payments/return',{'content-type':'application/x-www-form-urlencoded'}));
 assert.equal(response.status,303);assert.equal(response.headers.get('location'),env.SITE_URL+'/checkout/success');
});
test('Normal multipart browser return preserves the transaction reference',async()=>{
 const route=load('app/api/payments/return/route.ts',{'next/server':nextServer,'@/lib/paytabs-request-body':paymentBody,'@/lib/supabase/admin':{}},env);
 const body=new FormData();body.set('tranRef','T1');
 const response=await route.POST(new Request(env.SITE_URL+'/api/payments/return',{method:'POST',body}));
 assert.equal(response.status,303);assert.equal(response.headers.get('location'),env.SITE_URL+'/checkout/success?tranRef=T1');
});
for(const ref of [null,{},[],22,' ', 'x'.repeat(257)])test(`Malformed callback reference ${typeof ref} returns 400`,async()=>{const {post,calls}=webhook();assert.equal((await post({tran_ref:ref})).status,400);assert.equal(calls.length,0);});
test('Verified callback is acknowledged; database failure asks provider to retry',async()=>{assert.equal((await webhook().post({tran_ref:'T1'})).status,200);assert.equal((await webhook(true,true).post({tran_ref:'T1'})).status,500);});
test('Unsigned return query never changes payment state',async()=>{
 const route=load('app/api/payments/return/route.ts',{'next/server':nextServer,'@/lib/paytabs-request-body':paymentBody,'@/lib/supabase/admin':{createAdminClient(){throw Error('Must not write');}}},env);
 const res=await route.GET({nextUrl:new URL('https://academy.example/api/payments/return?tran_ref=T1&respStatus=A&cancelled=1')});
 assert.equal(res.status,303);assert.equal(res.headers.get('location'),env.SITE_URL+'/checkout/success?tranRef=T1');
});
for(const file of ['app/api/payments/reconcile/route.ts','app/api/subscriptions/renew/route.ts'])test(`${file} rejects unauthorized scheduling calls`,async()=>{
 const mocks={'@/lib/paytabs-reconciliation':{},'next/server':nextServer,'@/lib/supabase/admin':{createAdminClient(){throw Error('Must not access database');}},'@/lib/paytabs':{},'@/lib/payments':{}};
 assert.equal((await load(file,mocks,{CRON_SECRET:'test'}).GET(new Request('https://academy.example'))).status,401);
 assert.equal((await load(file,mocks).GET(new Request('https://academy.example'))).status,503);
});

function renewal({status='D',mismatch=false,throws=false,cancelled=false}={}) {
 const calls=[];const claim={subscription_id:'sub',student_id:'student',course_id:'course',duration_months:1,amount:25,currency:'USD',token:'test-token',token_tran_ref:'ORIGINAL'};
 const admin={async rpc(name){calls.push(name);return {data:name==='claim_subscription_renewals_v2'?[{subscription_id:'sub',claim_id:'nonce'}]:name==='begin_subscription_renewal'&&!cancelled?{...claim,order_id:'renewal-order'}:null};},
  from(){return {insert(){return this;},select(){return this;},eq(){return this;},
   async single(){return {data:{id:'renewal-order'}};},update(){calls.push('mark-failed');return this;},async maybeSingle(){return {data:{id:'renewal-order'}};},
   async upsert(value){calls.push(value.reason);return {};}};}};
 const route=load('app/api/subscriptions/renew/route.ts',{'next/server':nextServer,
 '@/lib/supabase/admin':{createAdminClient:()=>admin},'@/lib/payments':{fulfillPaymentByTranRef:async()=>({paid:false})},
 '@/lib/paytabs':{createRecurringPayment:async()=>{calls.push('gateway-request');if(throws)throw Error('timeout');return {tran_ref:'R1'};},queryTransaction:async()=>({tran_ref:'R1',cart_id:mismatch?'foreign-order':'renewal-order',cart_amount:25,cart_currency:'USD',payment_result:{response_status:status}})}
 },{CRON_SECRET:'test'});
 return {calls,run:()=>route.GET(new Request('https://academy.example',{headers:{authorization:'Bearer test'}}))};
}
test('Verified recurring decline closes only its matching order and records a failure',async()=>{const {calls,run}=renewal();assert.equal((await run()).status,200);assert.ok(calls.includes('mark-failed'));assert.ok(calls.includes('record_subscription_renewal_failure'));});
for(const options of [{status:'P'},{status:'H'},{status:'A'},{mismatch:true},{throws:true}])test(`Ambiguous recurring result is preserved for review ${JSON.stringify(options)}`,async()=>{
 const {calls,run}=renewal(options);assert.equal((await run()).status,200);assert.ok(calls.includes('RENEWAL_RESULT_UNCERTAIN'));assert.ok(!calls.includes('mark-failed'));assert.ok(!calls.includes('record_subscription_renewal_failure'));
});

const checkoutTranslations = {
 ar: load('lib/i18n/ar.ts').ar,
 en: load('lib/i18n/en.ts').en,
};
const persistedOrderId = 'b0000000-0000-4000-8000-000000000001';
function checkoutResult({closed=false,owner=true,signedIn=true,language,status,byCookie=false}={}) {
 const filters={};const client={auth:{getUser:async()=>({data:{user:signedIn?{id:'student'}:null}})},from:table=>({
  select(){return this;},eq(key,value){if(table==='orders')filters[key]=value;return this;},async maybeSingle(){
    if(table==='courses')return {data:{course_type:'group'}};
    return {data:owner&&(closed||status)?{
      id:persistedOrderId,course_id:'c0000000-0000-4000-8000-000000000001',status:status??'failed',
      payment_method:'paytabs',paytabs_closed_cancelled_at:closed?'2026-11-07':null,
    }:null};
  }
 })};
 const page=load('app/checkout/success/page.tsx',{
  '@/lib/supabase/server': {createClient:async()=>client},
  '@/lib/checkout-recovery-cookie': {checkoutCookieName:course=>'checkout-return-'+course},
  '@/lib/i18n': {translations:checkoutTranslations},
  '@/components/CliqPaymentUpload': {__esModule:true,default:()=>null},
  '@/components/CheckoutStatusRefresh': {__esModule:true,default:()=>null},
  'next/headers': {cookies:async()=>({
    get:()=>language?{value:language}:undefined,
    getAll:()=>byCookie?[{name:'checkout-return-c0000000-0000-4000-8000-000000000001',value:persistedOrderId}]:[],
  })},
  'next/link': {__esModule:true,default:()=>null},
 }).default;
 return {filters,render:()=>page({searchParams:Promise.resolve(byCookie?{}:{cancelled:'1',order:persistedOrderId,course:'course'})})};
}
function jsxText(node){if(node==null||typeof node==='boolean')return '';if(typeof node==='string'||typeof node==='number')return String(node);if(Array.isArray(node))return node.map(jsxText).join(' ');return jsxText(node.props?.children);}
for(const options of [{},{closed:true,owner:false},{closed:true,signedIn:false}])test(`Edited cancellation URL does not claim verified cancellation ${JSON.stringify(options)}`,async()=>{
 assert.ok(!jsxText(await checkoutResult(options).render()).includes('تم تأكيد الإلغاء'));
});
test('Confirmed cancellation is shown only after owner and closed-state lookup',async()=>{
 const {render,filters}=checkoutResult({closed:true});assert.ok(jsxText(await render()).includes('تم تأكيد الإلغاء'));assert.equal(filters.user_id,'student');assert.equal(filters.id,persistedOrderId);
});
test('Checkout results honor the selected English locale and direction',async()=>{
 const verified=await checkoutResult({closed:true,language:'en'}).render();
 const unconfirmed=await checkoutResult({language:'en'}).render();
 assert.equal(verified.props.dir,'ltr');
 assert.match(jsxText(verified),/Payment cancelled/);
 assert.equal(unconfirmed.props.dir,'ltr');
 assert.match(jsxText(unconfirmed),/Payment not confirmed/);
});

test('Checkout renders pending from the owner-scoped recovery cookie without querying PayTabs', async () => {
  const { render, filters } = checkoutResult({ language: 'en', status: 'pending', byCookie: true });
  assert.match(jsxText(await render()), /Payment is processing/);
  assert.equal(filters.id, persistedOrderId);
  assert.equal(filters.user_id, 'student');
  assert.equal(filters.payment_method, 'paytabs');
});

function reversal({ type = 'Refund', status = 'A', parent, cartRows, rpcError } = {}) {
  const calls = [];
  const sale = { ...approved, tran_ref: 'SALE-1', tran_type: 'Sale' };
  const event = { ...approved, tran_ref: 'REV-1', tran_type: type, cart_amount: '10.00',
    payment_result: { response_status: status }, original_tran_ref: parent };
  const { fulfillPaymentByTranRef } = load('lib/payments.ts', {
    '@/lib/paytabs': {
      queryTransaction: async ref => ref === 'SALE-1' ? sale : event,
      queryTransactionsByCart: async id => {
        assert.equal(id, cart);
        return cartRows ? cartRows(sale, event) : [sale, event];
      },
    },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      async rpc(name, args) { calls.push([name, args]); return { error: rpcError }; },
      from(table) {
        assert.equal(table, 'paytabs_fulfillment_reviews');
        return { async upsert(row) { calls.push(['review', row]); return {}; } };
      },
    }) },
  });
  return { calls, process: (signed = true) => fulfillPaymentByTranRef('REV-1', null, null, signed) };
}

test('A verified refund without a parent reference uses the unique authorized sale on the cart', async () => {
  const { calls, process } = reversal();
  assert.equal((await process()).paid, false);
  assert.equal(calls[0][0], 'record_verified_paytabs_reversal');
  assert.equal(calls[0][1].p_original_ref, 'SALE-1');
  assert.equal(calls[0][1].p_event_id, 'REV-1');
  assert.equal(calls[0][1].p_amount, '10.00');
  assert.equal(calls[0][1].p_currency, 'USD');
});

test('A queried chargeback with a verified original transaction reaches the reversal RPC', async () => {
  const { calls, process } = reversal({ type: 'Chargeback', parent: 'SALE-1' });
  await process();
  assert.equal(calls[0][1].p_kind, 'dispute');
});

test('A return URL or non-approved refund never records a reversal', async () => {
  const approvedRefund = reversal();
  await approvedRefund.process(false);
  assert.equal(approvedRefund.calls.length, 0);
  const pendingRefund = reversal({ status: 'P' });
  await pendingRefund.process();
  assert.equal(pendingRefund.calls.length, 0);
});

test('An ambiguous approved cart is flagged for review without changing course access', async () => {
  const { calls, process } = reversal({ cartRows: (sale, event) => [sale, { ...sale, tran_ref: 'EXTRA' }, event] });
  await process();
  assert.equal(calls[0][0], 'review');
  assert.equal(calls[0][1].reason, 'PAYTABS_REVERSAL_ORIGINAL_AMBIGUOUS');
});

test('A signed webhook passes the reference to the provider-verified event path', async () => {
  const { post, calls } = webhook();
  assert.equal((await post({ tran_ref: 'REV-1', tran_type: 'refund', cart_amount: 3 })).status, 200);
  assert.deepEqual(calls, [['REV-1', null, null, true]]);
});

test('Signed cancellation requires provider verification and returns the closed order identity',async()=>{
 const fields={tranRef:'C1',cartId:cart,respStatus:'C'};
 const canonical=new URLSearchParams(Object.entries(fields).sort(([a],[b])=>a.localeCompare(b))).toString();
 fields.signature=createHmac('sha256',env.PAYTABS_SERVER_KEY).update(canonical).digest('hex');
 let closed=0;const route=load('app/api/payments/return/route.ts',{'next/server':nextServer,'@/lib/paytabs-request-body':paymentBody,
 '@/lib/supabase/admin':{createAdminClient:()=>({from:table=>({select(){return this;},eq(){return this;},async maybeSingle(){return {data:table==='orders'?{id:persistedOrderId,course_id:'course'}:{id:cart,order_id:persistedOrderId}};}}),async rpc(){closed++;return {data:true};}})}
 },env,{fetch:async()=>({ok:true,json:async()=>[{tran_ref:'C1',cart_id:cart,payment_result:{response_status:'C'}}]})});
 const response=await route.POST(new Request('https://academy.example/api/payments/return',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)}));
 assert.equal(closed,1);const location=new URL(response.headers.get('location'));assert.equal(location.searchParams.get('cancelled'),'1');assert.equal(location.searchParams.get('order'),persistedOrderId);
});

for(const method of ['paytabs','cliq'])test(`An existing manual CliQ order reopens its cancellable page when selecting ${method}`,async()=>{
 const admin={rpc:async()=>({data:'open',error:null}),from:table=>({select(){return this;},eq(){return this;},async maybeSingle(){return {data:table==='courses'?{id:'course',title:'cys',price:70,is_published:true,registration_open:true,course_type:'group'}:table==='orders'?{id:'pending-cliq',payment_method:'cliq',source:'manual'}:null};}})};
 const action=load('app/actions/orders.ts',{'@/lib/checkout-recovery-cookie':{},'@/lib/paytabs-reconciliation':{},'next/navigation':{redirect:url=>{throw Error('REDIRECT:'+url);}},'next/cache':{revalidatePath(){}},'@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'student'}}})}})},'@/lib/supabase/admin':{createAdminClient:()=>admin},'@/lib/paytabs':{},'@/lib/free-enrollment':{calculateFinalPrice:p=>p}});
 await assert.rejects(action.createOrder('course',1,false,method),/REDIRECT:\/checkout\/success\?order=pending-cliq&method=cliq/);
});

// Run against disposable, migrated PostgREST with a seeded Auth student.
// Set TEST_CHECKOUT_POSTGREST_URL, TEST_CHECKOUT_JWT_SECRET and TEST_CHECKOUT_STUDENT_ID.
const checkoutPostgrest = process.env.TEST_CHECKOUT_POSTGREST_URL;
test('Student SDK insert is denied while the checkout action creates a readable order', {
  skip: !checkoutPostgrest && 'Requires a disposable PostgREST instance',
}, async context => {
  const endpoint = new URL(checkoutPostgrest);
  assert.equal(endpoint.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname));
  const secret = process.env.TEST_CHECKOUT_JWT_SECRET;
  const studentId = process.env.TEST_CHECKOUT_STUDENT_ID;
  assert.ok(secret && studentId, 'Set the disposable PostgREST signing secret and Auth student ID');

  function client(role, sub) {
    const token = jwt.sign({ role, sub, aal: 'aal1' }, secret, { expiresIn: '5m' });
    return createClient(endpoint.origin, token, {
      accessToken: async () => token,
      global: { fetch(url, options) {
        const request = new URL(url);
        assert.equal(request.origin, endpoint.origin);
        assert.ok(request.pathname.startsWith('/rest/v1/'));
        request.pathname = request.pathname.replace('/rest/v1/', '/');
        return fetch(request, options);
      } },
    });
  }

  const student = client('authenticated', studentId);
  const admin = client('service_role', studentId);
  const { data: course, error: createError } = await admin.from('courses').insert({
    title: 'SDK checkout regression', course_type: 'group', is_published: true,
    registration_open: true, is_free: false, price: 25,
  }).select('id').single();
  assert.equal(createError, null);
  context.after(async () => {
    const { error } = await admin.from('courses').delete().eq('id', course.id);
    assert.equal(error, null);
  });

  const direct = await student.from('orders').insert({
    user_id: studentId, course_id: course.id, amount: 25, currency: 'USD',
    status: 'pending', subscription_months: 1, payment_method: 'cliq', source: 'manual',
  });
  assert.equal(direct.status, 403);
  assert.equal(direct.error?.code, '42501');

  const service = { createAdminClient: () => admin };
  const { createOrder } = load('app/actions/orders.ts', {
    '@/lib/checkout-recovery-cookie': {}, '@/lib/paytabs-reconciliation': {}, '@/lib/paytabs': {},
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect(path) { throw Object.assign(new Error('redirect'), { path }); } },
    '@/lib/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: studentId } } }) },
    }) },
    '@/lib/supabase/admin': service,
    '@/lib/free-enrollment': load('lib/free-enrollment.ts', { '@/lib/supabase/admin': service }),
  });
  let checkoutPath;
  await assert.rejects(createOrder(course.id, 1, false, 'cliq'), error => {
    checkoutPath = error.path;
    return typeof checkoutPath === 'string';
  });
  const { data: order, error } = await student.from('orders')
    .select('id, amount, currency, status, payment_method').eq('course_id', course.id).single();
  assert.equal(error, null);
  assert.deepEqual(order, { id: order.id, amount: 25, currency: 'USD', status: 'pending', payment_method: 'cliq' });
  assert.equal(checkoutPath, `/checkout/success?order=${order.id}&method=cliq`);
});

test('CliQ cancellation uses the authenticated RPC and never a caller-supplied user ID',async()=>{
 let args;const action=load('app/actions/payment-proof.ts',{'@/lib/supabase/admin':{},'@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'student'}}})},rpc:async(name,input)=>{args={name,input};return {data:'course'};}})}});
 assert.equal((await action.cancelCliqPayment('order')).courseId,'course');assert.equal(args.name,'cancel_unsubmitted_cliq_order');assert.deepEqual(Object.keys(args.input),['p_order_id']);
});

for(const status of ['C','D','P','A'])test(`On-demand verification preserves payment safety for status ${status}`,async()=>{
 const calls=[];const filters={};const admin={from:table=>({select(){return this;},eq(k,v){filters[table+':'+k]=v;return this;},update(){return this;},async maybeSingle(){return {data:table==='orders'?{id:'order',created_at:new Date(Date.now()-20*60000).toISOString()}:{id:cart,status:'initiated',created_at:new Date(Date.now()-20*60000).toISOString(),tran_ref:null}};},then(resolve){resolve({});}}),rpc:async(name)=>{calls.push(name);return {data:true};}};
 const helper=load('lib/paytabs-reconciliation.ts',{'@/lib/supabase/admin':{createAdminClient:()=>admin},'@/lib/payments':{fulfillPaymentByTranRef:async()=>({paid:true})}},env,{fetch:async()=>({ok:true,status:200,json:async()=>[{cart_id:cart,tran_ref:'R1',payment_result:{response_status:status}}]})});
 const result=await helper.reconcileOwnedPaytabsOrder('order','student');
 assert.equal(filters['orders:user_id'],'student');assert.equal(filters['orders:payment_method'],'paytabs');
 if(status==='C'||status==='D'){assert.ok(['closed','expired'].includes(result));assert.deepEqual(calls,['close_expired_unpaid_paytabs_order']);}else{assert.equal(calls.length,0);assert.equal(result,status==='A'?'paid':'skipped');}
});
for(const method of [undefined,'cliq'])test(`Checkout requires explicit selection and preserves return method ${method}`,()=>{
 const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');
 const component=load('components/SubscriptionCheckout.tsx',{'next/link':{__esModule:true,default:({children,href})=>React.createElement('a',{href},children)},'@/components/CheckoutPolicyLinks':{__esModule:true,default:()=>null},'@/app/actions/coupons':{},'@/components/LanguageProvider':{useLanguage:()=>({language:'ar'})},'@/components/BuyCourseButton':{__esModule:true,default:props=>React.createElement('button',{'data-method':props.paymentMethod,disabled:props.disabled},props.label)}}).default;
 const html=renderToStaticMarkup(React.createElement(component,{courseId:'course',title:'cys',monthlyPriceUsd:70,courseType:'group',isRenewal:false,registrationOpen:true,initialPaymentMethod:method}));
 if(method){assert.match(html,/data-method="cliq"/);assert.doesNotMatch(html,/اختر طريقة الدفع أولًا/);}else{assert.match(html,/اختر طريقة الدفع أولًا/);assert.match(html,/disabled=""/);}
});

test('A cancelled renewal claim never contacts the gateway',async()=>{const {calls,run}=renewal({cancelled:true});const response=await run();assert.equal((await response.json()).skipped,1);assert.ok(!calls.includes('gateway-request'));});

test('Resuming the current PayTabs checkout reuses its hosted URL without initializing a second payment',async()=>{
 let remembered=0;
 const admin={rpc:async()=>({data:'open',error:null}),from:table=>({select(){return this;},eq(){return this;},async maybeSingle(){return {data:table==='courses'?{id:'course',title:'cys',price:70,is_published:true,registration_open:true,course_type:'group'}:table==='orders'?{id:'own-pending',payment_method:'paytabs',source:'manual'}:table==='paytabs_payment_attempts'?{status:'initiated',created_at:new Date().toISOString(),payment_url:'https://provider.example/existing'}:null};}})};
 const action=load('app/actions/orders.ts',{'@/lib/checkout-recovery-cookie':{rememberHostedCheckout:async()=>remembered++},'@/lib/paytabs-reconciliation':{reconcileOwnedPaytabsOrder:async()=> 'skipped'},'next/navigation':{redirect:url=>{throw Error('REDIRECT:'+url);}},'next/cache':{revalidatePath(){}},'@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'student'}}})}})},'@/lib/supabase/admin':{createAdminClient:()=>admin},'@/lib/paytabs':{createPaymentPage:async()=>{throw Error('Unexpected new gateway request');}},'@/lib/free-enrollment':{calculateFinalPrice:p=>p}});
 await assert.rejects(action.createOrder('course',1,false,'paytabs'),/REDIRECT:https:\/\/provider.example\/existing/);assert.equal(remembered,1);
});

test('A course-wide zero price activates the selected term without creating an order',async()=>{
 const calls=[];
 const admin={rpc:async()=>({data:'open',error:null}),from:table=>({
  select(){return this;},eq(){return this;},
  async maybeSingle(){return {data:table==='courses'
   ? {id:'course',title:'Promotion',price:70,is_free:false,is_published:true,registration_open:true,course_type:'group',discount_type:'percentage',discount_value:100}
   : null};},
  insert(){assert.fail('Zero price created a payment order');},
 })};
 const action=load('app/actions/orders.ts',{
  '@/lib/checkout-recovery-cookie':{},'@/lib/paytabs-reconciliation':{},'next/cache':{revalidatePath(){}},
  'next/navigation':{redirect:url=>{throw Error('REDIRECT:'+url);}},
  '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'student'}}})}})},
  '@/lib/supabase/admin':{createAdminClient:()=>admin},
  '@/lib/paytabs':{createPaymentPage:async()=>assert.fail('Zero price contacted payment provider')},
  '@/lib/free-enrollment':{calculateFinalPrice:()=>0,activateZeroPriceCourse:async(...args)=>calls.push(args)},
 });
 await assert.rejects(action.createOrder('course',3,true,'paytabs'),/REDIRECT:\/courses\/course/);
 assert.deepEqual(calls,[['student','course',3,null]]);
});

test('PayPal sandbox approval checks the monthly price before creating a subscription', async () => {
  const calls = [];
  const validPlan = {
    status: "ACTIVE",
    billing_cycles: [{
      tenure_type: "REGULAR", total_cycles: 0,
      frequency: { interval_unit: "MONTH", interval_count: 1 },
      pricing_scheme: { fixed_price: { value: "5.00", currency_code: "USD" } },
    }],
  };
  const paypal = load('lib/paypal-sandbox.ts', { 'server-only': {} }, {
    PAYPAL_SANDBOX_CLIENT_ID: 'sandbox-id', PAYPAL_SANDBOX_CLIENT_SECRET: 'sandbox-secret',
  }, {
    Buffer,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/token')) return Response.json({ access_token: 'test-token' });
      if (url.includes('/plans/')) return Response.json(validPlan);
      return Response.json({ links: [{ rel: 'approve', href: 'https://www.sandbox.paypal.com/checkoutnow' }] });
    },
  });

  const callback = new URL('https://academy.example/checkout/course/paypal-sandbox');
  await assert.rejects(paypal.createSandboxApproval('P-TEST', 7000, 'checkout:course:student', callback), /monthly price/);
  assert.equal(calls.filter(({ url }) => url.endsWith('/subscriptions')).length, 0);
  assert.equal(
    await paypal.createSandboxApproval('P-TEST', 500, 'checkout:course:student', callback),
    'https://www.sandbox.paypal.com/checkoutnow'
  );
  assert.ok(calls.every(({ url }) => url.startsWith('https://api-m.sandbox.paypal.com/')));
  const request = JSON.parse(calls.at(-1).init.body);
  assert.equal(request.plan_id, 'P-TEST');
  assert.equal(request.custom_id, 'checkout:course:student');
  assert.equal(request.application_context.return_url, callback.href);
});

test('PayPal sandbox subscriptions are scoped to the course, buyer and plan', async () => {
  const paypal = load('lib/paypal-sandbox.ts', { 'server-only': {} }, {}, {
    fetch: async () => Response.json({ plan_id: 'P-TEST', custom_id: 'checkout:course:student' }),
  });
  assert.equal(await paypal.readOwnedSandboxSubscription('token', 'I-TEST', 'P-TEST', 'checkout:course:other'), null);
  assert.equal(await paypal.readOwnedSandboxSubscription('token', 'I-TEST', 'P-OTHER', 'checkout:course:student'), null);
  assert.ok(await paypal.readOwnedSandboxSubscription('token', 'I-TEST', 'P-TEST', 'checkout:course:student'));
});

test('PayPal webhook verification uses the configured webhook and rejects failed verification', async () => {
  const paypal = load('lib/paypal-billing.ts', { 'server-only': {} }, {}, { Headers });
  const headers = new Headers({
    'paypal-transmission-id': 'event', 'paypal-transmission-time': '2026-12-01T12:00:00Z',
    'paypal-transmission-sig': 'test-signature', 'paypal-cert-url': 'https://api-m.sandbox.paypal.com/cert',
    'paypal-auth-algo': 'SHA256withRSA',
  });
  const event = { event_type: 'PAYMENT.SALE.COMPLETED' };
  let requestCount = 0;
  const client = {
    webhookId: 'sandbox-webhook',
    request: async (route, body) => {
      requestCount++;
      assert.equal(route, '/v1/notifications/verify-webhook-signature');
      assert.equal(body.webhook_id, 'sandbox-webhook');
      assert.equal(body.webhook_event, event);
      return { verification_status: 'FAILURE' };
    },
  };
  assert.equal(await paypal.verifyPayPalWebhook(client, new Headers(), event), false);
  assert.equal(await paypal.verifyPayPalWebhook(client, headers, event), false);
  assert.equal(requestCount, 1);
});

test('PayPal renewal settlement accepts only the matching completed USD transaction', async () => {
  const paypal = load('lib/paypal-billing.ts', { 'server-only': {} });
  const paidAt = new Date().toISOString();
  const client = {
    request: async (path) => {
      assert.match(path, /^\/v1\/billing\/subscriptions\/I-TEST\/transactions\?/);
      return { transactions: [
        { id: 'SALE-PENDING', status: 'PENDING', time: paidAt },
        { id: 'SALE-OK', status: 'COMPLETED', time: paidAt,
          amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '5.00' } } },
      ] };
    },
  };
  assert.equal(await paypal.getCompletedPayPalTransaction(client, 'I-TEST', 'SALE-PENDING', paidAt), null);
  const tx = await paypal.getCompletedPayPalTransaction(client, 'I-TEST', 'SALE-OK', paidAt);
  assert.equal(tx.cents, 500);
  assert.equal(tx.paidAt, paidAt);
});
