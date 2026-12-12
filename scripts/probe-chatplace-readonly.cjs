/* eslint-disable @typescript-eslint/no-require-imports -- Explicit operator diagnostic, never part of a public route. */
const {randomUUID}=require('node:crypto')
const fs=require('node:fs'),path=require('node:path')

const endpoint='https://mcp.chatplace.io/mcp'
const qaId='01a2569d-3d5e-7059-8733-ed9b38ad2af7'
const qaSlug='qa_handoff_20261208_A7k9'

async function runReadOnlyProbe(key,fetcher=globalThis.fetch){
  const report={ok:false,readOnly:true,calls:0}
  if(typeof key!=='string'||!/^cpk_[!-~]{16,512}$/.test(key)||key.includes('...')) return {...report,reason:'credential_invalid'}
  async function request(method,args,limit){
    const id=randomUUID()
    const body=method==='tools/list'?{jsonrpc:'2.0',id,method}:{jsonrpc:'2.0',id,method:'tools/call',params:{name:method,arguments:args}}
    report.calls++
    try{
      const response=await fetcher(endpoint,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)})
      if(!response.ok){await response.body?.cancel();return {ok:false,reason:'http_'+response.status}}
      if(response.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||!response.body){
        await response.body?.cancel();return {ok:false,reason:'unsupported_transport'}
      }
      const reader=response.body.getReader(),chunks=[];let size=0
      try{
        while(true){
          const {done,value}=await reader.read();if(done)break
          size+=value.byteLength
          if(size>limit)return {ok:false,reason:'response_too_large'}
          chunks.push(value)
        }
      }finally{await reader.cancel();reader.releaseLock()}
      let payload
      try{payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}
      catch{return {ok:false,reason:'invalid_response'}}
      if(!payload||payload.jsonrpc!=='2.0'||payload.id!==id||!Object.hasOwn(payload,'result')||payload.error!==undefined) return {ok:false,reason:'invalid_rpc_response'}
      return {ok:true,value:payload.result}
    }catch{return {ok:false,reason:'network_error'}}
  }
  const methods=await request('tools/list',null,524288)
  if(!methods.ok)return {...report,stage:'tools/list',reason:methods.reason}
  const tools=methods.value?.tools
  if(!Array.isArray(tools)||tools.length>500||!tools.every(t=>t&&typeof t.name==='string'&&t.name.length<=128)) return {...report,reason:'invalid_tool_schema'}
  if(methods.value.nextCursor)return {...report,reason:'tool_list_incomplete'}
  const names=new Set(tools.map(t=>t.name))
  report.readMethodsAdvertised=names.has('ref_links_list')&&names.has('ref_links_get')
  report.writeMethodsAdvertised=['ref_links_create','ref_links_update','ref_links_delete','ref_links_change_status'].some(name=>names.has(name))
  report.capabilityListingNotScopeProof=true
  if(!report.readMethodsAdvertised)return {...report,reason:'read_methods_missing'}
  function content(result){
    if(!result||result.isError||!Array.isArray(result.content)||result.content.length!==1||result.content[0]?.type!=='text')return null
    try{return JSON.parse(result.content[0].text)}catch{return null}
  }
  const listed=await request('ref_links_list',{},131072)
  if(!listed.ok)return {...report,stage:'ref_links_list',reason:listed.reason}
  const links=content(listed.value)
  if(!Array.isArray(links)||links.length>200)return {...report,reason:'invalid_link_list'}
  report.listReadable=true
  report.qaListed=links.some(link=>link?.id===qaId)
  if(!report.qaListed)return {...report,reason:'qa_reference_not_listed'}
  const detail=await request('ref_links_get',{refLinkId:qaId},16384)
  if(!detail.ok)return {...report,stage:'ref_links_get',reason:detail.reason}
  const qa=content(detail.value)
  report.qaIdentityVerified=Boolean(qa&&qa.id===qaId&&qa.automationId==='01a25681-ca32-70c7-84c5-65a7e8ac519a'
    &&qa.variableId==='01a15ae1-e387-71c8-9177-624bab16a342'&&qa.slug===qaSlug&&qa.utm===qaSlug
    &&qa.link==='https://t.me/Enneagramma_one_bot?start='+qaSlug)
  report.qaInactive=qa?.status==='inactive'
  if(!report.qaIdentityVerified)return {...report,reason:'qa_reference_mismatch'}
  if(!report.qaInactive)return {...report,reason:'qa_reference_active'}
  return {...report,ok:true}
}

module.exports={runReadOnlyProbe}
if(require.main===module){
  ;(async()=>{
    let key
    try{key=fs.readFileSync(path.resolve(__dirname,'../../chatplace-live-check/readonly-api-key.txt'),'utf8').trim()}
    catch{console.log(JSON.stringify({ok:false,readOnly:true,calls:0,reason:'credential_unavailable'}));process.exitCode=1;return}
    const result=await runReadOnlyProbe(key)
    console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1
  })().catch(()=>{console.log(JSON.stringify({ok:false,readOnly:true,reason:'probe_failed'}));process.exitCode=1})
}
