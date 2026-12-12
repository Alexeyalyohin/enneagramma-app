/* eslint-disable @typescript-eslint/no-require-imports -- Prepares a local review artifact; never connects to a database. */
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto')
const migrations=[
 '20261208190000_telegram_result_handoffs.sql','20261208200000_link_telegram_result_handoffs.sql',
 '20261209090000_order_lead_result_writers.sql','20261209100000_read_telegram_current_result.sql',
 '20261209110000_bind_browser_handoff_owner.sql','20261212120000_track_telegram_link_registration.sql',
 '20261212130000_read_telegram_registration_work.sql','20261212140000_budget_chatplace_requests.sql',
]
function prepareBundle(){
 const parts=[],manifest=[]
 for(const name of migrations){
  const source=fs.readFileSync(path.resolve(__dirname,'../supabase/migrations',name),'utf8')
  if((source.match(/^BEGIN;\r?$/gm)||[]).length!==1||(source.match(/^COMMIT;\r?$/gm)||[]).length!==1)throw Error('Unexpected migration transaction wrapper: '+name)
  const hash=createHash('sha256').update(source).digest('hex')
  manifest.push({name,sha256:hash})
  parts.push('-- '+name+' sha256:'+hash+'\n'+source.replace(/^BEGIN;\r?$/gm,'').replace(/^COMMIT;\r?$/gm,''))
 }
 const sql=`-- MANUAL REVIEW: only project ziukaapuxykwybjpljjg.
-- Eight pending Telegram deltas only. No initial schema or already-applied hardening.
-- One transaction: an error must roll back the entire package. Do not select a fragment.
-- Does not configure keys, enable integration, backfill history or publish the app.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $preflight$
BEGIN
 IF to_regclass('public.leads') IS NULL OR to_regclass('public.test_sessions') IS NULL
  OR to_regclass('public.telegram_result_handoffs') IS NOT NULL
  OR to_regclass('public.telegram_link_registrations') IS NOT NULL
  OR to_regclass('public.chatplace_request_budget') IS NOT NULL
  OR EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
    AND ((table_name='test_sessions' AND column_name IN ('completed_at','browser_owner_hash','browser_owner_expires_at'))
      OR (table_name='leads' AND column_name IN ('chatplace_client_id','test_result_session_id','test_result_completed_at')))) THEN
  RAISE EXCEPTION 'handoff_bundle_preflight_failed';
 END IF;
END
$preflight$;
${parts.join('\n\n')}
COMMIT;
`
 return {sql,manifest,sha256:createHash('sha256').update(sql).digest('hex')}
}
module.exports={prepareBundle,migrations}
if(require.main===module){
 const result=prepareBundle(),folder=path.resolve(__dirname,'../../../outputs')
 fs.mkdirSync(folder,{recursive:true})
 fs.writeFileSync(path.join(folder,'telegram-handoff-upgrade.sql'),result.sql)
 fs.writeFileSync(path.join(folder,'telegram-handoff-upgrade-manifest.json'),JSON.stringify({project:'ziukaapuxykwybjpljjg',bundleSha256:result.sha256,migrations:result.manifest},null,2))
 console.log(JSON.stringify({prepared:true,migrations:result.manifest.length,sha256:result.sha256,databaseConnection:false}))
}
