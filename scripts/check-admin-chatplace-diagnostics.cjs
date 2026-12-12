/* eslint-disable @typescript-eslint/no-require-imports -- Actual handler/read SQL; auth and RPC wire are substituted. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const {PGlite}=require('@electric-sql/pglite')
const {prepareLinkDatabase}=require('../supabase/tests/telegram_handoff_fixture.cjs')
class AuthError extends Error{constructor(){super('Требуется вход');this.status=401;this.code='UNAUTHORIZED'}}
class ForbiddenError extends Error{constructor(){super('Доступ только для владельца');this.status=403;this.code='FORBIDDEN'}}
async function main(){
 const db=new PGlite();await prepareLinkDatabase(db)
 let mode='ok',authCalls=0,rateCalls=0,clientCalls=0;const calls=[],logs=[]
 const privateText='never-expose-secret-or-private-row'
 const client={rpc(name,args){calls.push({name,args});return {async abortSignal(signal){
  assert(signal instanceof AbortSignal)
  if(mode==='throw-rpc')throw Error(privateText)
  if(mode==='rpc-error')return {data:null,error:{message:privateText}}
  if(mode==='nonempty')return {data:[{private:privateText}],error:null}
  if(mode==='malformed')return {data:{private:privateText},error:null}
  const sql={
   get_telegram_current_result:['SELECT * FROM public.get_telegram_current_result($1,$2)',[args.p_client_id,args.p_telegram_id]],
   select_lead_test_result:['SELECT * FROM public.select_lead_test_result($1)',[args.p_lead_id]],
   read_telegram_link_registration_work:['SELECT * FROM public.read_telegram_link_registration_work($1)',[args.p_attempt_id]],
  }[name]
  assert(sql,'Only the three read RPCs are allowed')
  return {data:(await db.query(...sql)).rows,error:null}
 }}}}
 const exports={}
 const source=ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'../src/app/api/admin/integrations/chatplace/diagnostics/route.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 vm.runInNewContext(source,{exports,AbortSignal,require(name){
  if(name==='@/lib/auth/admin')return {requireAdmin:async()=>{authCalls++;if(mode==='unauthorized')throw new AuthError();if(mode==='forbidden')throw new ForbiddenError();if(mode==='auth-error')throw Error(privateText)}}
  if(name==='@/lib/errors')return {AuthError,ForbiddenError}
  if(name==='@/lib/api-response')return {ERROR_CODES:{INTERNAL_ERROR:'INTERNAL_ERROR'},apiSuccess:(data,status=200)=>Response.json({data},{status}),apiError:(status,code,message)=>Response.json({error:{code,message}},{status})}
  if(name==='@/lib/rate-limit')return {RATE_LIMITS:{admin:120},enforceRateLimit:()=>{rateCalls++;return mode==='rate'?Response.json({error:{code:'RATE_LIMITED'}},{status:429}):null}}
  if(name==='@/lib/supabase/service')return {createServiceClient:()=>{clientCalls++;if(mode==='setup-error')throw Error(privateText);return client}}
  if(name==='@/lib/logger')return {logError:(...args)=>logs.push(args)}
  throw Error('Unexpected runtime dependency '+name)
 }})
 async function check(nextMode,status){
  mode=nextMode;calls.length=0;authCalls=rateCalls=clientCalls=0;logs.length=0
  const response=await exports.GET(new Request('https://test.enneagramma.one/api/admin/integrations/chatplace/diagnostics?client_id=untrusted'))
  assert.equal(response.status,status)
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow')
  const payload=await response.json();assert(!JSON.stringify({payload,logs}).includes(privateText));assert.equal(authCalls,1)
  return payload
 }
 await check('unauthorized',401);assert.equal(rateCalls,0);assert.equal(clientCalls,0);assert.equal(calls.length,0)
 await check('forbidden',403);assert.equal(rateCalls,0);assert.equal(clientCalls,0)
 await check('auth-error',500);assert.equal(rateCalls,0);assert.equal(clientCalls,0)
 await check('rate',429);assert.equal(clientCalls,0)
 const before=await db.query('SELECT count(*)::int AS n FROM public.test_sessions')
 const success=await check('ok',200);assert.equal(success.data.ok,true);assert.equal(success.data.checks.length,3)
 assert.deepEqual(calls.map(c=>c.name).sort(),['get_telegram_current_result','read_telegram_link_registration_work','select_lead_test_result'])
 assert(calls.every(c=>!JSON.stringify(c.args).includes('untrusted')))
 assert.deepEqual((await db.query('SELECT count(*)::int AS n FROM public.test_sessions')).rows,before.rows)
 for(const scenario of ['rpc-error','throw-rpc','nonempty','malformed']){
  const failed=await check(scenario,503);assert.equal(failed.data.ok,false);assert(failed.data.checks.every(c=>c.ok===false))
 }
 await check('setup-error',500)
 await db.close()
 const proxyExports={};let isAdmin=false
 const proxySource=ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'../src/proxy.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 vm.runInNewContext(proxySource,{exports:proxyExports,require(name){
  if(name==='next/server')return {NextResponse:{json:(data,init)=>Response.json(data,init)}}
  if(name==='@/lib/supabase/middleware')return {updateSession:async()=>({response:new Response(null),isAdmin}),withSessionCookies:(_source,target)=>target}
  throw Error('Unexpected proxy dependency '+name)
 }})
 for(const allowed of [false,true]){
  isAdmin=allowed
  const response=await proxyExports.proxy({nextUrl:{pathname:'/api/admin/integrations/chatplace/diagnostics'}})
  assert.equal(response.status,allowed?200:403)
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow')
 }
 console.log('PASS: existing admin auth before limits/DB; actual three read RPCs; fixed control inputs; no data writes/provider calls; no-store on every response; sanitized errors/nonempty replies')
}
main().catch(error=>{console.error(error);process.exitCode=1})
