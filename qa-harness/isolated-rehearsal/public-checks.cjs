'use strict';
// Disposable anonymous checks on the identified Linux build. No account or mutation endpoint.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const here=process.cwd(), app=path.join(here,'openplan'), root=path.resolve(__dirname,'../evidence/public');
const B=require(path.join(here,'qa-harness/journey-browser-lib.js'));
const {visibleLink,readDisclosure,sourceNavigation}=require('./report/report-steps.cjs');
const C=require('./report/contrast-check.cjs');
const origin='http://localhost:3590';
const pin='830e20f9cbe5298858538a954d80a633b3d81dec';
const getSha=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const routes=['/','/legal','/terms','/privacy','/examples','/contact'];
const receipts={app:pin,mode:'isolated anonymous',acceptedHosted:false,complete:false,errors:0,blocked:0,badRequests:0,rows:[]};
const write=(name,value)=>fs.writeFileSync(path.join(root,name),JSON.stringify(value,null,2),{mode:0o600});
function headingInView(){
 const h=document.querySelector('main#main-content h1');
 if(!h||!h.checkVisibility({visibilityProperty:true,opacityProperty:true}))return {ok:false};
 const range=document.createRange();range.selectNodeContents(h);
 const lines=Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0);
 const rect=h.getBoundingClientRect();
 const ok=lines.length>0&&lines.every(r=>r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth+1&&
  [0.1,0.5,0.9].every(f=>[0.12,0.5,0.88].every(v=>h.contains(document.elementFromPoint(r.left+r.width*f,r.top+r.height*v)))));
 return {ok,lines:lines.length,y:Math.round(scrollY),top:Math.round(rect.top),bottom:Math.round(rect.bottom)};
}
function inspect(route){
  function read(){
    const main=document.querySelector('main#main-content');
    if(!main||document.querySelectorAll('main,[role="main"]').length!==1||
      document.querySelectorAll('#main-content').length!==1||main.tabIndex!==-1)return 'landmark';
    const skip=document.querySelector('a.skip-link');
    if(!skip||skip.getAttribute('href')!=='#main-content'||skip.textContent.trim()!=='Skip to main content')return 'skip';
    const heading=main.querySelector('h1');
    if(!heading||!heading.checkVisibility()||main.querySelectorAll('h1').length!==1)return 'heading';
    if(document.documentElement.scrollWidth>innerWidth+1)return 'width';
    if(route==='/'){
      const link=main.querySelector('a[href="/sign-up?source=landing&intent=modeling"]');
      const text=link?.innerText.replace(/\s+/g,' ');
      if(!text?.includes('Gaps in coverage may rule out a screening score.')||!text.includes('check which data cover it.')||
        /anywhere in the United States|get a scored corridor|score (it|any corridor)/i.test(main.innerText))return 'coverage';
    }
    return 'pass';
  }
  const main=document.querySelector('main#main-content'),tests=[];
  const change=(prop,want,apply,undo)=>{
    try {apply();tests.push({prop,want,got:read()});} finally {undo();}
    if(read()!=='pass')throw Error('restore');
  };
  const result=read();
  if(result!=='pass')return {result,tests};
  const extra=document.createElement('div');
  change('inert metadata','pass',()=>main.append(extra),()=>extra.remove());
  extra.setAttribute('role','main');
  change('duplicate main','landmark',()=>main.append(extra),()=>extra.remove());
  const skip=document.querySelector('a.skip-link'),original=skip.getAttribute('href');
  change('missing target','skip',()=>skip.setAttribute('href','#wrong'),()=>skip.setAttribute('href',original));
  if(route==='/'){
    const a=main.querySelector('a[href="/sign-up?source=landing&intent=modeling"]');
    const t=document.createTextNode(' Get a scored corridor anywhere in the United States.');
    change('guarantee','coverage',()=>a.append(t),()=>t.remove());
  }
  return {result,tests};
}
async function run(){
 assert.equal(process.platform,'linux');
 assert.equal(getSha(),pin);assert.equal(process.env.PUBLIC_PIN,pin);
 assert.equal(process.cwd(),path.resolve(__dirname,'../application'));
 fs.mkdirSync(root);fs.mkdirSync(path.join(root,'screens'));
 const P=require(require.resolve('puppeteer-core',{paths:[app]}));
 const axeSource=fs.readFileSync(path.join(app,'node_modules/axe-core/axe.min.js'),'utf8');
 const browser=await P.launch({executablePath:B.chromePath(),headless:true,args:['--no-first-run','--no-default-browser-check'],protocolTimeout:90000});
 const controlWidths=new Set();
 try{
  for(const width of [1440,390])for(const theme of ['light','dark']){
   const context=await browser.createBrowserContext();
   const page=await context.newPage();
   await page.setViewport({width,height:900});
   await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme}]);
   await page.setRequestInterception(true);
   page.on('request',r=>{
    const u=new URL(r.url());
    if(['GET','HEAD'].includes(r.method())&&(u.origin===origin&&!u.username&&!u.password||u.protocol==='data:'||u.href==='about:blank'))void r.continue();
    else{receipts.blocked++;void r.abort();}
   });
   page.on('pageerror',()=>receipts.errors++);
   page.on('console',m=>{if(m.type()==='error')receipts.errors++;});
   page.on('response',r=>{if(r.status()>=400)receipts.badRequests++;});
   for(const route of routes){
    const surface=route==='/'?'landing':route.slice(1);
    const slug='disclosure-'+surface;
    const name=slug+'-'+width+'-'+theme;
    const row={surface,width,theme,via:route==='/'?'entry':'visible-link'};
    receipts.rows.push(row);
    if(route==='/'){
     assert.equal((await page.goto(origin+'/',{waitUntil:'domcontentloaded'})).status(),200);
    }else{
     assert.ok(await visibleLink(page,u=>u.href===origin+route));
     await page.waitForFunction(wanted=>location.href===wanted,{timeout:25000},origin+route);
     await B.settle(page,350);
     row.arrival=await page.evaluate(headingInView);
     await page.screenshot({path:path.join(root,'screens',name+'-arrival.png')});
     assert.ok(row.arrival.ok);
     assert.equal((await page.reload({waitUntil:'domcontentloaded'})).status(),200);
    }
    await page.waitForSelector('#main-content h1',{visible:true});
    await B.settle(page,250);
    assert.equal(page.url(),origin+route);
    row.actualTheme=await page.evaluate(()=>document.documentElement.classList.contains('dark')?'dark':'light');
    assert.equal(row.actualTheme,theme);
    row.test=await page.evaluate(inspect,route);
    assert.equal(row.test.result,'pass');assert.ok(row.test.tests.length>=3&&row.test.tests.every(t=>t.want===t.got));
    if(surface==='landing'||surface==='legal'){
     row.phrases=readDisclosure(surface,await page.$eval('#main-content',el=>el.innerText));
     if(surface==='landing')row.links=await page.evaluate(sourceNavigation);
    }
    await page.screenshot({path:path.join(root,'screens',name+'-normal.png')});
    row.onLoad=await page.evaluate(headingInView);
    assert.ok(row.onLoad.ok);
    const cover=await page.evaluateHandle(()=>{
     const box=document.querySelector('#main-content h1').getBoundingClientRect();
     const el=document.createElement('div');
     el.style.cssText='position:fixed;left:0;top:0;width:100vw;z-index:2147483647;background:white;pointer-events:auto';
     el.style.height=Math.ceil(box.bottom)+'px'; document.body.append(el);return el;
    });
    try {row.blockedHeading=await page.evaluate(headingInView);}
    finally {await cover.evaluate(el=>el.remove());await cover.dispose();}
    assert.equal(row.blockedHeading.ok,false);
    assert.deepEqual(await page.evaluate(headingInView),row.onLoad);
    await page.keyboard.press('Tab');
    row.skip=await page.evaluate(()=>{
     const a=document.activeElement,b=a.getBoundingClientRect();
     return a.matches('a.skip-link')&&b.width>0&&b.height>0&&b.left>=0&&b.right<=innerWidth+1&&b.top>=0&&b.bottom<=innerHeight&&a.contains(document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2));
    });
    assert.ok(row.skip);
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.activeElement===document.querySelector('main#main-content'),{timeout:5000});
    row.focus=true;
    await B.settle(page,200);
    row.afterSkip=await page.evaluate(headingInView);
    await page.screenshot({path:path.join(root,'screens',name+'-skip.png')});
    assert.ok(row.afterSkip.ok);
    await page.evaluate(()=>{document.activeElement.blur();window.scrollTo(0,0);});
    await B.settle(page,100);
    const {results,horizontalScroll}=await B.readWholeScreen(page,{width,height:900,axeSource,tags:['wcag2a','wcag2aa','wcag21a','wcag21aa'],
     screenshotPath:path.join(root,'screens',name+'-unrolled.png'),captureViewport:true,restoreLayout:true});
    row.horizontalScroll=horizontalScroll;
    row.violations=results.violations.map(({id,impact,nodes})=>({id,impact,targets:nodes.map(n=>n.target)}));
    row.incomplete=results.incomplete.map(({id,nodes})=>({id,targets:nodes.map(n=>n.target)}));
    row.contrast=await C.collect({page,results,screen:slug,width,controlWidths});
    assert.equal(page.viewport().width,width);assert.equal(page.viewport().height,900);
    row.complete=true;write('checks.json',receipts);
   }
   await context.close();
  }
  assert.equal(getSha(),pin);
  assert.equal(receipts.rows.length,24);
  assert.equal(receipts.errors+receipts.blocked+receipts.badRequests,0);
  assert.ok(receipts.rows.every(r=>r.complete&&r.focus&&!r.horizontalScroll&&!r.violations.length&&(!r.contrast||r.contrast.status==='pass')));
  receipts.complete=true;
 } finally {await browser.close();write('checks.json',receipts);}
}
run().catch(e=>{
 receipts.stopped={kind:e.name,line:Number((e.stack||'').match(/public-checks\.cjs:(\d+):/)?.[1]||0)};
 if(fs.existsSync(root))write('checks.json',receipts);
 process.exitCode=1;
});
