/* eslint-disable @typescript-eslint/no-require-imports -- Optional native PostgreSQL acceptance; never a production URI. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), { randomBytes } = require('node:crypto')
const { Client } = require('pg')
const { prepareLinkDatabase } = require('./telegram_handoff_fixture.cjs')

async function main() {
  const configPath = process.env.ENNEA_TEST_PG_CONFIG
  assert.ok(configPath, 'Use the isolated local PostgreSQL runner; no DATABASE_URL is accepted')
  const config = JSON.parse(fs.readFileSync(configPath,'utf8'))
  const testRoot = path.resolve(__dirname,'../../../postgres-concurrency')
  const dataDir = fs.realpathSync(config.dataDir)
  assert.ok(dataDir.startsWith(fs.realpathSync(testRoot)+path.sep), 'Data directory must be in the isolated test tools folder')
  assert.equal(fs.readFileSync(path.join(dataDir,'codex-test-marker'),'utf8'),config.marker)
  assert.equal(config.host,'127.0.0.1'); assert.equal(config.user,'audit_local')
  const database = 'audit_concurrency_'+randomBytes(6).toString('hex')
  const admin = new Client({host:config.host,port:config.port,user:config.user,password:config.password,database:'postgres',connectionTimeoutMillis:5000})
  const workers = [], checks = []
  let monitor, databaseCreated=false
  try {
    await admin.connect()
    assert.equal(fs.realpathSync((await admin.query('SHOW data_directory')).rows[0].data_directory),dataDir)
    assert.equal((await admin.query('SHOW listen_addresses')).rows[0].listen_addresses,'127.0.0.1')
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
    END $$`)
    await admin.query(`CREATE DATABASE ${database}`); databaseCreated=true
    monitor=new Client({host:config.host,port:config.port,user:config.user,password:config.password,database,connectionTimeoutMillis:5000})
    await monitor.connect()
    const adapter={exec:sql=>monitor.query(sql),query:(...args)=>monitor.query(...args)}
    if(process.env.ENNEA_TEST_FULL_SCHEMA==='1'){
      await require('./telegram_full_schema_fixture.cjs').prepareFullLinkDatabase(adapter)
      const metadata=(await monitor.query(`SELECT
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r') AS tables,
        (SELECT extversion FROM pg_extension WHERE extname='moddatetime') AS moddatetime,
        (SELECT count(*)::int FROM pg_trigger WHERE tgrelid IN ('public.leads'::regclass,'public.test_sessions'::regclass) AND tgname IN ('leads_updated_at','test_sessions_updated_at') AND NOT tgisinternal) AS legacy_triggers,
        (SELECT completed_at IS NULL FROM public.test_sessions WHERE id='00000000-0000-4000-8000-000000000099') AS historical_date_unknown`)).rows[0]
      assert.equal(metadata.tables,13);assert.equal(metadata.moddatetime,'1.0');assert.equal(metadata.legacy_triggers,2)
      assert.equal(metadata.historical_date_unknown,true)
      console.log('PASS: full legacy schema, real moddatetime extension/triggers and all eight handoff migrations')
    }else await prepareLinkDatabase(adapter,{createRoles:false})
    for (let i=0;i<2;i++) {
      const client=new Client({host:config.host,port:config.port,user:config.user,password:config.password,database,connectionTimeoutMillis:5000})
      await client.connect(); await client.query("SET ROLE service_role; SET statement_timeout='8s'; SET lock_timeout='6s'")
      client.pid=(await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid; workers.push(client)
    }
    const [a,b]=workers
    assert.notEqual(a.pid,b.pid); assert.notEqual(a.pid,(await monitor.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
    const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
    const hash=n=>n.toString(16).padStart(64,'0')
    async function waitForLock() {
      const deadline=Date.now()+4000
      while(Date.now()<deadline) {
        const row=(await monitor.query('SELECT wait_event_type,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid=$1',[b.pid])).rows[0]
        if(row?.wait_event_type==='Lock' && row.blockers.includes(a.pid)) return
        await new Promise(resolve=>setTimeout(resolve,20))
      }
      throw new Error('Second independent backend did not demonstrably block on the first')
    }
    async function race(first,second,{rollback=false,error,afterLock}={}) {
      await a.query('BEGIN'); await b.query('BEGIN')
      const resultA=await first(a)
      // Attach rejection handler immediately: expected SQL errors are asserted after release.
      const pending=second(b).then(value=>({value}),failure=>({failure}))
      await waitForLock()
      if(afterLock) await afterLock(resultA)
      await a.query(rollback?'ROLLBACK':'COMMIT')
      const resultB=await pending
      if(error) { assert.ok(resultB.failure); assert.equal(resultB.failure.code,error); assert.match(resultB.failure.message,/handoff_unavailable/); await b.query('ROLLBACK') }
      else { if(resultB.failure) throw resultB.failure; await b.query('COMMIT') }
      return [resultA,resultB.value]
    }
    const note=name=>{checks.push(name); console.log('PASS: '+name)}
    const resetBudget=()=>monitor.query("UPDATE public.chatplace_request_budget SET request_starts='{}',effective_limit=60,blocked_until='-infinity'")
    const slot=client=>client.query('SELECT public.acquire_chatplace_request_slot(1) AS allowed')
    await resetBudget()
    let result=await race(slot,slot)
    assert.equal(result[0].rows[0].allowed,true); assert.equal(result[1].rows[0].allowed,false)
    note('budget last slot: second backend waits and is denied after first commit')
    await resetBudget(); result=await race(slot,slot,{rollback:true})
    assert.equal(result[0].rows[0].allowed,true); assert.equal(result[1].rows[0].allowed,true)
    note('budget rollback releases the uncommitted reservation')
    await resetBudget()
    await a.query('BEGIN'); await b.query('BEGIN')
    const deadline=(await a.query("UPDATE public.chatplace_request_budget SET request_starts=ARRAY[clock_timestamp()-interval '59 seconds'] RETURNING request_starts[1]+interval '60 seconds' AS expires")).rows[0].expires
    const delayed=slot(b).then(value=>({value}),failure=>({failure}))
    await waitForLock()
    const started=(await monitor.query('SELECT query_start FROM pg_stat_activity WHERE pid=$1',[b.pid])).rows[0].query_start
    assert.ok(started<deadline,'Waiter started before expiry; otherwise this is not a clock-after-lock test')
    await monitor.query('SELECT pg_sleep(1.2)'); await a.query('COMMIT')
    const delayedResult=await delayed; if(delayedResult.failure) throw delayedResult.failure
    assert.equal(delayedResult.value.rows[0].allowed,true); await b.query('COMMIT')
    note('budget clock sampled after row-lock wait, not before expiry')
    await resetBudget(); await a.query('BEGIN'); await b.query('BEGIN')
    await a.query('SELECT singleton FROM public.chatplace_request_budget FOR UPDATE')
    const paused=b.query('SELECT public.defer_chatplace_requests(60)').then(value=>({value}),failure=>({failure}))
    await waitForLock(); await monitor.query('SELECT pg_sleep(0.05)')
    const released=(await a.query('SELECT clock_timestamp() AS released')).rows[0].released
    await a.query('COMMIT'); const pausedResult=await paused
    if(pausedResult.failure) throw pausedResult.failure
    await b.query('COMMIT')
    assert.equal((await monitor.query("SELECT blocked_until >= $1::timestamptz+interval '60 seconds' AS full_pause FROM public.chatplace_request_budget",[released])).rows[0].full_pause,true)
    note('cooldown starts after acquiring the contested row lock')
    async function issue(session,token,type=3) {
      await monitor.query("INSERT INTO public.test_sessions(id,status,result) VALUES($1,'completed',$2)",[uuid(session),JSON.stringify({type})])
      await monitor.query('SELECT public.issue_telegram_result_handoff($1,$2,$3::smallint,$4)',[hash(token),uuid(session),type,'synthetic-policy'])
    }
    const claim=(client,token,identity)=>client.query('SELECT * FROM public.link_telegram_result_handoff($1,$2,$3)',[hash(token),uuid(10000+identity),identity])
    await issue(1,1)
    await race(client=>claim(client,1,1001),client=>claim(client,1,1002),{error:'P0001'})
    assert.equal((await monitor.query('SELECT count(*)::int AS n FROM public.leads WHERE telegram_id=1002')).rows[0].n,0)
    note('competing identities: one atomic claim, no losing lead')
    await issue(2,2)
    result=await race(client=>claim(client,2,1003),client=>claim(client,2,1003))
    assert.deepEqual(result[0].rows,result[1].rows)
    assert.equal((await monitor.query('SELECT count(*)::int AS n FROM public.leads WHERE telegram_id=1003')).rows[0].n,1)
    note('same identity: concurrent retry returns the same result and one lead')
    await issue(3,3)
    await race(client=>claim(client,3,1004),client=>claim(client,3,1005),{rollback:true})
    assert.equal((await monitor.query('SELECT count(*)::int AS n FROM public.leads WHERE telegram_id=1004')).rows[0].n,0)
    note('claim rollback lets the waiting identity claim without partial writes')
    await issue(6,6)
    await race(client=>client.query(`UPDATE public.telegram_result_handoffs SET
      issued_at=statement_timestamp()-interval '14 minutes 59 seconds',
      consent_at=statement_timestamp()-interval '14 minutes 59 seconds',
      expires_at=statement_timestamp()+interval '1 second' WHERE session_id=$1 RETURNING expires_at`,[uuid(6)]),
      client=>claim(client,6,1006),{error:'P0001',afterLock:async first=>{
        assert.ok((await monitor.query('SELECT query_start FROM pg_stat_activity WHERE pid=$1',[b.pid])).rows[0].query_start<first.rows[0].expires_at)
        await monitor.query('SELECT pg_sleep(1.2)')
      }})
    note('claim waiting on a lock cannot outlive the code expiry')
    await issue(7,7)
    await race(client=>claim(client,7,1007),client=>client.query('SELECT public.issue_telegram_result_handoff($1,$2,3::smallint,$3)',[hash(77),uuid(7),'synthetic-policy']),{error:'P0001'})
    assert.equal((await monitor.query('SELECT code_hash FROM public.telegram_result_handoffs WHERE session_id=$1',[uuid(7)])).rows[0].code_hash,hash(7))
    note('claim commit prevents waiting reissue of the claimed session')
    const begin=(client,token,attempt)=>client.query('SELECT public.begin_telegram_link_registration($1,$2,1) AS acquired',[hash(token),uuid(attempt)])
    await issue(4,4); await issue(5,5)
    result=await race(client=>begin(client,4,400),client=>begin(client,4,401))
    assert.equal(result[0].rows[0].acquired,true); assert.equal(result[1].rows[0].acquired,false)
    note('registration intent: one authorization across independent backends')
    await monitor.query('TRUNCATE public.telegram_link_registrations')
    result=await race(client=>begin(client,4,402),client=>begin(client,5,403))
    assert.equal(result[1].rows[0].acquired,false)
    note('registration capacity: different sessions share the same last slot')
    await monitor.query('TRUNCATE public.telegram_link_registrations')
    const rotate=client=>client.query('SELECT public.issue_telegram_result_handoff($1,$2,3::smallint,$3)',[hash(44),uuid(4),'synthetic-policy'])
    await race(client=>begin(client,4,404),rotate,{error:'P0001'})
    note('registration first: waiting code rotation is rejected after commit')
    await monitor.query('TRUNCATE public.telegram_link_registrations')
    result=await race(rotate,client=>begin(client,4,405))
    assert.equal(result[1].rows[0].acquired,false)
    note('rotation first: stale code cannot acquire a registration intent')
    for(const newerFirst of [false,true]) {
      const base=newerFirst?20:10, identity=2000+base
      await issue(base,base,3); await issue(base+1,base+1,8)
      const first=newerFirst?base+1:base, second=newerFirst?base:base+1
      result=await race(client=>claim(client,first,identity),client=>claim(client,second,identity))
      assert.equal(result[1].rows[0].selected_type,8)
      assert.equal((await monitor.query('SELECT enneagram_type FROM public.leads WHERE telegram_id=$1',[identity])).rows[0].enneagram_type,8)
      note('latest result preserved with '+(newerFirst?'newer':'older')+' callback holding the lead first')
    }
    const summary={server_version:(await monitor.query('SHOW server_version')).rows[0].server_version,
      independentBackendCount:3,checks,scope:'Native local PostgreSQL only; no Supabase/ChatPlace HTTP acceptance'}
    console.log(JSON.stringify(summary))
  } finally {
    for(const worker of workers) { await worker.query('ROLLBACK').catch(()=>{}); await worker.end().catch(()=>{}) }
    if(monitor) await monitor.end().catch(()=>{})
    try {
      if(databaseCreated) { assert.match(database,/^audit_concurrency_[a-f0-9]{12}$/); await admin.query(`DROP DATABASE ${database}`) }
    } finally { await admin.end().catch(()=>{}) }
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
