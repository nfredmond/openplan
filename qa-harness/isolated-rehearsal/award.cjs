const path=require('node:path'),fs=require('node:fs'),{spawn,execFileSync}=require('node:child_process'),crypto=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises');
const root=process.cwd();
const inputs=path.join(__dirname,'fixtures');
const byRole={county:path.join(root,'qa-harness/fixtures/award-job-rehearsal-inputs.json'),city:path.join(inputs,'klamath-falls-or.rehearsal-inputs.json'),'tribal-area':path.join(inputs,'pine-ridge-reservation-ne-sd.rehearsal-inputs.json')};
const args=process.argv.slice(2), label=args.shift();
if(!/^[a-z0-9]+$/.test(label)||!args.length||args.some(a=>!(a in byRole)))throw Error('expected round and roles');
const home=path.join(__dirname,'rehearsals',label);fs.mkdirSync(home,{recursive:true});
const origin='http://localhost:3590', mail='http://127.0.0.1:58594', commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
if(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim())throw Error('unexpected changes');
async function relay(address,file,done){
  const until=Date.now()+45*60*1000;
  while(!done.ended && Date.now()<until){
    const list=await(await fetch(mail+'/api/v1/search?query='+encodeURIComponent('to:'+address),{redirect:'error'})).json();
    const m=list.messages?.find(x=>x.To.some(y=>y.Address===address));
    if(m) {
      const msg=await(await fetch(mail+'/api/v1/message/'+encodeURIComponent(m.ID),{redirect:'error'})).json();
      if(msg.To?.length!==1||msg.To[0].Address!==address) throw Error('wrong confirmation recipient');
      const match=msg.HTML?.match(/href="([^"]*verify[^"]*)"/)??msg.Text?.match(/(http\S*verify\S*)/);
      if(!match) throw Error('missing link');
      const link=new URL(match[1].replaceAll('&amp;','&'));
      if(!['http://127.0.0.1:58591','http://localhost:58591'].includes(link.origin)||link.pathname!=='/auth/v1/verify'||link.username||link.password||link.searchParams.get('type')!=='signup'||new URL(link.searchParams.get('redirect_to')).origin!==origin)throw Error('local URL mismatch');
      fs.writeFileSync(file,link.href,{flag:'wx'});return;
    }
    await delay(1300);
  }
}
async function run(role){
 const file=byRole[role],cfg=JSON.parse(fs.readFileSync(file,'utf8'));
 const out=path.join(home,role);fs.mkdirSync(out);
 const health=await(await fetch(origin+'/api/health')).json();
 const calendar = commit === require('./award_follow_review.cjs').APP;
 const updated = commit === '374216c698dfae0e0caae86ac26a9b3aa3aef6a6';
 if(health.deployment.commit!==commit.slice(0,12)||health.deployment.migrations.expected!==(calendar?462:updated?461:459)||health.deployment.migrations.latest!==(calendar?'20261215000300':updated?'20261215000200':'20261212022752'))throw Error('unidentified build');
 const log=fs.openSync(path.join(out,'run.log'),'wx');
 const done={ended:false},files=[],mailJobs=[];
 const cli=['award-job-journey.js','--mode','rehearsal','--base-url',origin,'--role',role,'--place-kind',cfg.placeKind,'--place-query',cfg.placeQuery,'--inputs',file,'--expected-commit',commit,'--executor-agent','GitHub Actions Puppeteer','--executor-model','no-model-scripted-rehearsal','--out',out,'--confirm-timeout-minutes','8'];
 for(const prefix of ['','member-','second-']){
   const address='award-'+crypto.randomBytes(10).toString('hex')+'@openplan.test', file=path.join(out,prefix+'mail.link');
   files.push(file);
   cli.push('--'+prefix+'email',address,'--'+prefix+'confirm-link-file',file);
   mailJobs.push(relay(address,file,done).catch(()=>{console.error('Failed local relay for',role,prefix||'owner')}));
 }
 if (process.env.CHECK_RAIL === '1' && role === 'tribal-area') cli.unshift('--require',path.join(__dirname,'rail.cjs'));
 if (process.env.CHECK_FOLLOW === '1' && role === 'county') cli[0]=path.join(__dirname,'follow.cjs');
 if (process.env.CHECK_GRANT_SCREEN === 'awards462') cli[0]=path.join(__dirname,process.env.CHECK_PROJECT_SUGGESTION==='1' ? 'project-run.cjs' : 'grant-screen-guard.cjs');
 const proc=spawn(process.execPath,cli,{cwd:path.join(root,'qa-harness'),env:{...process.env,OPENPLAN_JOURNEY_IDLE_TIMEOUT_MS:'60000'},stdio:['ignore',log,log]});
 console.log(role,commit,new Date().toISOString(),'started',proc.pid);
 const code=await new Promise(resolve=>proc.on('exit',resolve));
 done.ended=true;await Promise.all(mailJobs);fs.closeSync(log);
 for(const file of files)if(fs.existsSync(file))fs.unlinkSync(file);
 const runFile=path.join(out,'journey-'+role+'.json');
 if(!fs.existsSync(runFile))throw Error('missing run file '+role);
 const r=JSON.parse(fs.readFileSync(runFile,'utf8'));console.log(role,code,r.furthestStep,r.findings?.map(x=>x.id),r.consoleErrorsDuringJourney,new Date().toISOString());
 if(code!==0||r.furthestStep!=='health-end')throw Error('incomplete '+role);
}
(async()=>{for(const role of args)await run(role)})().catch(e=>{console.error(e.name,e.message.split('\n')[0].slice(0,95));process.exitCode=1});
