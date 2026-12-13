'use strict';
// Disposable rehearsal only. Do not substitute these diagnostics for proof.
const fs=require('node:fs'),path=require('node:path');
function geometry() {
  const box = el => {
    if (!el) return null;
    const {left,right,top,bottom} = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const hit = document.elementFromPoint(Math.max(left+2, 0), Math.max(top+2, 0));
    return {left,right,top,bottom,cssLeft:style.left,transform:style.transform,
      width:el.clientWidth,total:el.scrollWidth,x:el.scrollLeft,y:el.scrollTop,overRail:!!hit?.closest('.op-cart-rail')};
  };
  const rail=document.querySelector('.op-cart-rail');
  const selected=['.op-cart-shell','.op-cart-hdr','.op-cart-hdr .op-cart-pill','.op-cart-surface','main','main h1'];
  const main=document.querySelector('main');
  const ancestors=[];
  for(let n=main;n;n=n.parentElement)ancestors.push([n.tagName, n.scrollLeft, n.scrollTop, n.scrollWidth,n.clientWidth]);
  return {size:[innerWidth,innerHeight],scroll:[scrollX,scrollY],visual:[visualViewport.offsetLeft,visualViewport.offsetTop,visualViewport.scale],
    root:[document.documentElement.clientWidth,document.documentElement.scrollWidth],
    map:['mapFillsSurface','surfaceBesideMap','pageFlush'].map(k=>document.body.dataset[k]==='true'),
    rail:box(rail),hover:!!rail?.matches(':hover'),focus:!!rail?.matches(':focus-within'),
    ...Object.fromEntries(selected.map(sel=>[sel,box(document.querySelector(sel))])),ancestors,
    adjusted:[...(window.__openplanUnrollRestore?.keys()??[])].map(el=>[el.tagName,el.classList[0],el.scrollHeight,el.clientHeight])};
}
function clear(view) {
  const fields = ['.op-cart-hdr','.op-cart-hdr .op-cart-pill','.op-cart-surface','main','main h1'];
  return view.size[0]===1440 && view.rail?.right>0 && view.rail.right<=view.size[0]/4 &&
    fields.every(k=>view[k] && view[k].width>0 && view[k].left>=view.rail.right-1 && !view[k].overRail);
}
function placeCounts(items, query, kind) {
  const body=items.findLast(row=>row.query===query)?.body;
  return {seen:!!body,searchUnavailable:body?.searchUnavailable===true,
    kindUnavailable:body?.unavailableKinds?.includes(kind)===true,
    matches:body?.items?.filter(item=>item.label===query && item.kind===kind).length??null};
}
function attach(B, out) {
  const resolve=B.resolvePlaceResult;
  B.resolvePlaceResult=async function(context) {
    try { return await resolve(context); }
    finally {
      const {observedPlaces,placeQuery,placeKind}=context;
      const rec=placeCounts(observedPlaces,placeQuery,placeKind);
      fs.mkdirSync(path.join(out,'pages'),{recursive:true});
      fs.writeFileSync(path.join(out,'pages','workspace-search.json'),JSON.stringify(rec),{flag:'wx'});
    }
  };
  const original=B.readWholeScreen;
  B.readWholeScreen=async function(page,options){
    const name=path.basename(options.screenshotPath,'.png');
    if(!/^(invoices-register|grants-awards)-1440-(light|dark)$/.test(name))return original(page,options);
    const folder=path.dirname(options.screenshotPath);
    const log=path.join(folder,'../pages',name+'-rail.json');
    const file=stage=>path.join(folder,name+'-'+stage+'.png');
    const data={name,stages:[],clear:false};
    const probe=async(stage,shot=false)=>{
      const view=await page.evaluate(geometry);
      data.stages.push({stage,view});
      fs.writeFileSync(log,JSON.stringify(data));
      if(shot)await page.screenshot({path:file(stage),fullPage:false});
      return view;
    };
    const before=await probe('ordinary',true);
    let captured,round=0,after;
    const measured={
      viewport:()=>page.viewport(),
      setViewport:async v=>{await page.setViewport(v);await probe('adjusted-'+(++round))},
      evaluate:async(...args)=>{
        if(typeof args[0]==='string')await probe('unrolled',true);
        return page.evaluate(...args);
      },
      screenshot:async opts=>{
        captured=await probe('after-axe',true);
        await page.screenshot(opts);
        after=await probe('after-image');
      }
    };
    const result=await original(measured,options);
    await B.sleep(350);
    const restored=await probe('restored',true);
    const vp=page.viewport();
    try{
      for(const [stage,height] of [['standard',1000],['tall',captured.size[1]]]){
        await page.setViewport({...vp,height});
        await B.sleep(550);
        await probe(stage,true);
      }
    }finally{await page.setViewport(vp);await B.sleep(400)}
    await probe('final');
    data.clear=[before,captured,after,restored].every(clear) &&
      data.stages.filter(s=>['unrolled','standard','tall','final'].includes(s.stage)).every(s=>clear(s.view)) &&
      data.stages.some(s=>s.stage==='unrolled') && before.size[1]===restored.size[1];
    fs.writeFileSync(log,JSON.stringify(data));
    return result;
  };
}
if(process.env.CHECK_RAIL==='1'){
  if(!process.argv.includes('rehearsal')||!process.argv.includes('http://localhost:3590')||!process.argv.includes('tribal-area'))throw Error('rail scope');
  const out=process.argv[process.argv.indexOf('--out')+1];
  if(!process.argv.includes('--out') || !out.startsWith(path.join(__dirname,'rehearsals')+path.sep) ||
     path.resolve(out)!==out || path.basename(out)!=='tribal-area')throw Error('rail output scope');
  attach(require(path.join(process.cwd(),'journey-browser-lib.js')),out);
}
module.exports={geometry,clear,attach,placeCounts};
