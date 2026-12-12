/* eslint-disable @typescript-eslint/no-require-imports -- Operator diagnostic with synthetic transport only. */
const assert=require('node:assert/strict')
const {runWritePilot}=require('./probe-chatplace-write-pilot.cjs')
const key='cpk_synthetic_pilot_credential_1234567890'
async function scenario(mode='ok'){
 let checkpoint=null,active=true;const methods=[]
 const hooks={
  claimAttempt: state=>{if(checkpoint)return false;checkpoint=state;return true},
  saveCheckpoint: state=>{if(mode==='disk-failure')throw Error(key);checkpoint=state},
  fetcher:async(url,options)=>{
   assert.equal(url,'https://mcp.chatplace.io/mcp');assert.equal(options.redirect,'error')
   assert.ok(options.signal instanceof AbortSignal)
   assert.equal(options.headers.Authorization,'Bearer '+key)
   const rpc=JSON.parse(options.body),name=rpc.params.name;methods.push(name)
   if(mode==='lost-create'&&name==='ref_links_create')throw Error(key)
   if(mode==='unauthorized')return new Response(key,{status:401})
   if(name==='ref_links_create'){
    assert.equal(rpc.params.arguments.automationId,'01a25681-ca32-70c7-84c5-65a7e8ac519a')
    assert.equal(rpc.params.arguments.variableId,'01a15ae1-e387-71c8-9177-624bab16a342')
    assert.equal(rpc.params.arguments.slug,'eh_'+rpc.params.arguments.utm)
    assert.deepEqual(rpc.params.arguments.tagIds,[])
    checkpoint.code=rpc.params.arguments.utm // Synthetic wire receipt only, not operator persistence.
   }
   if(name==='ref_links_change_status'){
    assert.equal(rpc.params.arguments.status,'inactive')
    if(mode!=='cleanup-failure')active=false
   }
   const code=checkpoint.wireCode||checkpoint.code
   checkpoint.wireCode=code
   const receipt={id:'00000000-0000-4000-8000-000000000003',
    automationId:'01a25681-ca32-70c7-84c5-65a7e8ac519a',variableId:'01a15ae1-e387-71c8-9177-624bab16a342',
    utm:code,slug:'eh_'+code,link:'https://t.me/Enneagramma_one_bot?start=eh_'+code,
    status:active?'active':'inactive',keepPriority:true,clientId:null,tags:[]}
   if(mode==='wrong-receipt')receipt.automationId=receipt.id
   return Response.json({jsonrpc:'2.0',id:rpc.id,result:{content:[{type:'text',text:JSON.stringify(receipt)}]}})
  }
 }
 // Keep wire data separate when the operator replaces its persisted checkpoint.
 const save=hooks.saveCheckpoint
 hooks.saveCheckpoint=state=>{const code=checkpoint?.wireCode||checkpoint?.code;save(state);if(checkpoint)checkpoint.wireCode=code}
 const report=await runWritePilot(key,hooks)
 assert(!JSON.stringify(report).includes(key))
 assert(!JSON.stringify(report).includes(checkpoint?.wireCode||'never-a-code'))
 assert(methods.length<=4)
 return {report,methods,hooks,getCheckpoint:()=>checkpoint}
}
async function main(){
 const ok=await scenario()
 assert.equal(ok.report.ok,true);assert.equal(ok.report.inactiveVerified,true)
 assert.deepEqual(ok.methods,['ref_links_create','ref_links_get','ref_links_change_status','ref_links_get'])
 assert.match(ok.getCheckpoint().codeHash,/^[a-f0-9]{64}$/)
 assert.equal(ok.getCheckpoint().stage,'inactive_verified')
 const again=await runWritePilot(key,ok.hooks)
 assert.equal(again.reason,'checkpoint_exists');assert.equal(ok.methods.length,4)
 for(const invalid of ['',key+'\r\nX: yes','cpk_masked...value',null]){
  let touched=false
  const report=await runWritePilot(invalid,{claimAttempt:()=>{touched=true},fetcher:()=>{touched=true}})
  assert.equal(report.reason,'credential_invalid');assert.equal(touched,false)
 }
 for(const mode of ['lost-create','unauthorized','wrong-receipt']){
  const result=await scenario(mode);assert.equal(result.report.ok,false);assert.equal(result.methods.length,1)
  assert.equal(result.report.manualReconciliationRequired,mode!=='unauthorized')
  if(mode==='lost-create')assert.equal(result.report.failureClass,'network')
  assert.equal((await runWritePilot(key,result.hooks)).reason,'checkpoint_exists')
  assert.equal(result.methods.length,1)
 }
 const failedCleanup=await scenario('cleanup-failure')
 assert.equal(failedCleanup.report.ok,false);assert.equal(failedCleanup.report.manualCleanupRequired,true)
 assert.equal(failedCleanup.methods.length,4)
 const disk=await scenario('disk-failure')
 assert.equal(disk.report.inactiveVerified,true);assert.equal(disk.report.checkpointSaved,false)
 const badDisk=await runWritePilot(key,{claimAttempt:()=>{throw Error(key)}})
 assert.equal(badDisk.calls,0);assert.equal(badDisk.reason,'checkpoint_unavailable')
 console.log('PASS: actual referral adapters; single durable attempt; max four allowlisted requests; no create retry; verified deactivation; invalid credentials/no checkpoint fail closed; sanitized reports; lost create/cleanup/disk failures')
}
main().catch(error=>{console.error(error);process.exitCode=1})
