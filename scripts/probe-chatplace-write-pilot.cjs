/* eslint-disable @typescript-eslint/no-require-imports -- Explicit operator pilot, never a public application route. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {randomBytes,randomUUID,createHash}=require('node:crypto')
const ts=require('typescript')
const endpoint='https://mcp.chatplace.io/mcp'
const automationId='01a25681-ca32-70c7-84c5-65a7e8ac519a',variableId='01a15ae1-e387-71c8-9177-624bab16a342'

async function runWritePilot(key,{claimAttempt,saveCheckpoint,fetcher=globalThis.fetch}={}){
 const report={ok:false,calls:0,inactiveVerified:false,checkpointSaved:true}
 if(typeof key!=='string'||!/^cpk_[!-~]{16,512}$/.test(key)||key.includes('...'))return {...report,reason:'credential_invalid'}
 if(typeof claimAttempt!=='function'||typeof saveCheckpoint!=='function')return {...report,reason:'checkpoint_unavailable'}
 const code=randomBytes(32).toString('base64url'),codeHash=createHash('sha256').update(code).digest('hex')
 const state={version:1,attemptId:randomUUID(),codeHash,stage:'attempt_started'}
 try{if(!claimAttempt({...state}))return {...report,reason:'checkpoint_exists'}}
 catch{return {...report,reason:'checkpoint_unavailable'}}
 function save(stage,linkId){
  state.stage=stage;if(linkId)state.linkId=linkId
  try{saveCheckpoint({...state})}catch{report.checkpointSaved=false}
 }
 let paused=false
 const order=['ref_links_create','ref_links_get','ref_links_change_status','ref_links_get']
 const cache=new Map()
 const context={Response,Headers,AbortSignal,TextDecoder,URL,Buffer,
  fetch:async(url,options)=>{
   const rpc=JSON.parse(options.body),name=rpc.params?.name
   if(url!==endpoint||options.method!=='POST'||options.redirect!=='error'||paused
    ||report.calls>=order.length||name!==order[report.calls])throw Error('pilot_dispatch_refused')
   report.calls++
   return fetcher(url,options)
  }}
 function load(file){
  if(cache.has(file))return cache.get(file)
  const exports={};cache.set(file,exports)
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{
   compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText
  vm.runInNewContext(source,{...context,exports,require(name){
   // This explicit four-call operator pilot does not use a production DB/budget.
   // Never substitute this limiter in an application route or background worker.
   if(name==='@/lib/leads/chatplace-request-budget')return {
    acquireChatplaceRequestSlot:async()=>paused||report.calls>=4?'blocked':'granted',
    deferChatplaceRequests:async()=>{paused=true;return true},
   }
   if(name.startsWith('@/'))return load(path.resolve(__dirname,'../src',name.slice(2)+'.ts'))
   return require(name)
  }},{filename:file})
  return exports
 }
 try{
  const register=load(path.resolve(__dirname,'../src/lib/leads/register-chatplace-link.ts')).registerChatplaceLink
  const deactivate=load(path.resolve(__dirname,'../src/lib/leads/chatplace-link-lifecycle.ts')).deactivateChatplaceHandoffLink
  const config={apiKey:key,automationId,variableId}
  const created=await register(config,code)
  if(!created.ok){
   save(created.mayHaveCreated?'creation_uncertain':'creation_rejected')
   return {...report,stage:'create',reason:created.reason,
    ...(created.failureClass?{failureClass:created.failureClass}:{}),manualReconciliationRequired:created.mayHaveCreated}
  }
  save('created',created.id)
  const inactive=await deactivate(config,created.id,codeHash)
  if(!inactive){save('cleanup_unconfirmed');return {...report,stage:'deactivate',manualCleanupRequired:true}}
  report.inactiveVerified=true
  save('inactive_verified')
  return {...report,ok:report.checkpointSaved,stage:'complete'}
 }catch{
  save('unexpected_failure')
  return {...report,reason:'pilot_failed',manualReconciliationRequired:true}
 }
}
module.exports={runWritePilot}

if(require.main===module){
 ;(async()=>{
  if(process.argv.length!==3||process.argv[2]!=='--execute-one-link-pilot'){
   console.log(JSON.stringify({ok:false,calls:0,reason:'explicit_execution_required'}));process.exitCode=1;return
  }
  const folder=path.resolve(__dirname,'../../chatplace-live-check')
  let key
  try{key=fs.readFileSync(path.join(folder,'write-pilot-api-key.txt'),'utf8').trim()}
  catch{console.log(JSON.stringify({ok:false,calls:0,reason:'credential_unavailable'}));process.exitCode=1;return}
  const checkpoint=path.join(folder,'write-pilot-state.json')
  const result=await runWritePilot(key,{
   claimAttempt(state){
    let fd
    try{fd=fs.openSync(checkpoint,'wx',0o600)}catch(error){if(error.code==='EEXIST')return false;throw error}
    try{fs.writeFileSync(fd,JSON.stringify(state));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    return true
   },
   saveCheckpoint(state){
    const temporary=checkpoint+'.tmp'
    const fd=fs.openSync(temporary,'wx',0o600)
    try{fs.writeFileSync(fd,JSON.stringify(state));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    fs.renameSync(temporary,checkpoint)
   },
  })
  console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1
 })().catch(()=>{console.log(JSON.stringify({ok:false,reason:'pilot_failed'}));process.exitCode=1})
}
