/* eslint-disable @typescript-eslint/no-require-imports -- Optional isolated native PostgreSQL test runner. */
const fs=require('node:fs'),path=require('node:path'),net=require('node:net')
const {randomUUID,randomBytes}=require('node:crypto'),{spawnSync}=require('node:child_process')
const {createRequire}=require('node:module')

async function main(){
  if(process.argv.slice(2).some(arg=>arg!=='--full-schema'))throw new Error('Only --full-schema is supported')
  const fullSchema=process.argv.includes('--full-schema')
  const tools=path.resolve(__dirname,'../../postgres-concurrency')
  const binaries=createRequire(path.join(tools,'package.json'))('@embedded-postgres/windows-x64')
  const runtime=path.join(tools,'runtime-'+randomUUID()),dataDir=path.join(runtime,'data')
  fs.mkdirSync(runtime,{recursive:true})
  const password=randomBytes(32).toString('hex'),pwfile=path.join(runtime,'init-password')
  fs.writeFileSync(pwfile,password+'\n',{mode:0o600})
  const listener=net.createServer()
  await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve)})
  const port=listener.address().port
  await new Promise(resolve=>listener.close(resolve))
  function run(binary,args,timeout=30000){
    // Background postgres can inherit pipe handles on Windows. Use a file so
    // spawnSync waits for pg_ctl itself, not EOF from its server descendants.
    const log=path.join(runtime,'bootstrap.log'),fd=fs.openSync(log,'a')
    let result
    try { result=spawnSync(binary,args,{windowsHide:true,timeout,stdio:['ignore',fd,fd]}) }
    finally { fs.closeSync(fd) }
    if(result.error) throw new Error(result.error.message)
    if(result.status!==0) throw new Error(fs.readFileSync(log,'utf8').trim().slice(-2000)||'Local test process failed')
    return result
  }
  console.log('Initializing isolated PostgreSQL cluster (up to 60 seconds)')
  run(binaries.initdb,['-D',dataDir,'-U','audit_local','--pwfile='+pwfile,'--auth=scram-sha-256','--encoding=UTF8','--locale=C'],60000)
  const marker=randomUUID();fs.writeFileSync(path.join(dataDir,'codex-test-marker'),marker)
  const configFile=path.join(runtime,'test-config.json')
  fs.writeFileSync(configFile,JSON.stringify({host:'127.0.0.1',port,user:'audit_local',password,dataDir,marker}),{mode:0o600})
  let startAttempted=false
  try{
    startAttempted=true
    run(binaries.pg_ctl,['-D',dataDir,'-l',path.join(runtime,'server.log'),'-o','-h 127.0.0.1 -p '+port,'-w','-t','10','start'])
    console.log('Started isolated loopback PostgreSQL; no Windows service installed')
    const test=path.resolve(__dirname,'../supabase/tests/telegram_concurrency.cjs')
    const result=spawnSync(process.execPath,[test],{encoding:'utf8',windowsHide:true,timeout:120000,
      env:{...process.env,NODE_PATH:path.join(tools,'node_modules'),ENNEA_TEST_PG_CONFIG:configFile,ENNEA_TEST_FULL_SCHEMA:fullSchema?'1':'0'}})
    if(result.stdout) process.stdout.write(result.stdout)
    if(result.stderr) process.stderr.write(result.stderr)
    if(result.status!==0) process.exitCode=1
  }finally{
    if(startAttempted){
      const status=spawnSync(binaries.pg_ctl,['-D',dataDir,'status'],{encoding:'utf8',windowsHide:true,timeout:5000})
      if(status.status===0){run(binaries.pg_ctl,['-D',dataDir,'-w','-t','10','-m','fast','stop']);console.log('Stopped isolated PostgreSQL')}
      else if(status.status!==3) throw new Error('Could not verify shutdown state of isolated PostgreSQL')
    }
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
