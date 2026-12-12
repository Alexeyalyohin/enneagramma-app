/* eslint-disable @typescript-eslint/no-require-imports -- Read-only diagnostic safety tests; synthetic credentials and fetch only. */
const assert=require('node:assert/strict')
const {runReadOnlyProbe}=require('./probe-chatplace-readonly.cjs')

async function main(){
  const secret='cpk_synthetic_offline_credential_only',calls=[]
  let mode='ok',cancelled=false
  const fetcher=async(url,options)=>{
    assert.equal(url,'https://mcp.chatplace.io/mcp');assert.equal(options.redirect,'error')
    assert.equal(options.headers.Authorization,'Bearer '+secret)
    assert.ok(options.signal instanceof AbortSignal)
    const request=JSON.parse(options.body),name=request.params?.name??request.method
    calls.push(name)
    assert.ok(['tools/list','ref_links_list','ref_links_get'].includes(name),'No mutation tool can be invoked')
    if(mode==='throw') throw new Error(secret)
    if(mode==='401') return new Response(secret,{status:401,headers:{'Content-Type':'text/plain'}})
    if(mode==='sse') return new Response(secret,{headers:{'Content-Type':'text/event-stream'}})
    if(mode==='oversize') return new Response(new ReadableStream({
      start(controller){controller.enqueue(new Uint8Array(524289))},cancel(){cancelled=true},
    }),{headers:{'Content-Type':'application/json'}})
    let result
    if(name==='tools/list'){
      result={tools:[{name:'ref_links_list'},{name:'ref_links_get'}]}
      if(mode==='missing-method') result.tools=[]
      if(mode==='cursor') result.nextCursor='not-followed'
    }else{
      const id='01a2569d-3d5e-7059-8733-ed9b38ad2af7'
      const value=name==='ref_links_list'?(mode==='qa-absent'?[]:[{id}]):{
        id,automationId:'01a25681-ca32-70c7-84c5-65a7e8ac519a',variableId:'01a15ae1-e387-71c8-9177-624bab16a342',
        status:'inactive',slug:'qa_handoff_20261208_A7k9',utm:'qa_handoff_20261208_A7k9',
        link:'https://t.me/Enneagramma_one_bot?start=qa_handoff_20261208_A7k9',
      }
      if(mode==='wrong-qa' && name==='ref_links_get') value.automationId=id
      if(mode==='active-qa' && name==='ref_links_get') value.status='active'
      result={content:[{type:'text',text:JSON.stringify(value)}],isError:false}
      if(mode==='tool-error') result.isError=true
    }
    return Response.json({jsonrpc:'2.0',id:mode==='wrong-id'?'wrong':request.id,result})
  }
  for(const key of ['', 'cpk_masked...', 'not-a-chatplace-key', secret+'\nX: value']){
    assert.equal((await runReadOnlyProbe(key,fetcher)).ok,false)
  }
  assert.equal(calls.length,0)
  let report=await runReadOnlyProbe(secret,fetcher)
  assert.equal(report.ok,true);assert.equal(report.qaInactive,true)
  assert.deepEqual(calls,['tools/list','ref_links_list','ref_links_get'])
  for(const scenario of ['throw','401','sse','oversize','missing-method','cursor','qa-absent','wrong-qa','active-qa','tool-error','wrong-id']){
    mode=scenario;calls.length=0
    report=await runReadOnlyProbe(secret,fetcher)
    assert.equal(report.ok,false,scenario)
    assert.ok(calls.length<=3)
    assert.ok(!JSON.stringify(report).includes(secret),'No secret in reports: '+scenario)
    assert.ok(!JSON.stringify(report).includes('qa_handoff_20261208_A7k9'),'No raw referral URL/code in reports')
    if(['throw','401','sse','oversize','missing-method','cursor','wrong-id'].includes(scenario)) assert.equal(calls.length,1)
  }
  assert.equal(cancelled,true)
  console.log('PASS: fixed read-only method allowlist; max three calls; secret/redirect/body limits; no pagination or mutations; masked/error/SSE refusal; QA identity/inactive verification; sanitized reports')
}
main().catch(error=>{console.error(error);process.exitCode=1})
