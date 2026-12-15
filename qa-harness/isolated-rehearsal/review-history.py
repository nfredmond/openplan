"""Independent checks on private synthetic observations only. No production mode."""
from pathlib import Path
import hashlib, json, re, copy, collections

def require(check, reason):
    if not check: raise ValueError('review '+reason)

def hash_file(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()

def check(folder,result,app,operator,build,label,read,hist,nav):
    uid=r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
    p,w=(result['synthetic'][k] for k in ('projectId','workspaceId'))
    require(p!=w and all(re.fullmatch(uid,k) for k in (p,w)) and re.fullmatch('ci[1-9][0-9]+a1',label),'scope')
    pins=dict(app=app,operator=operator,projectId=p,workspaceId=w,buildId=build)
    require(nav['pins']==pins and all(hist['pins'][k]==v for k,v in pins.items()),'source')
    require(hist['complete'] and hist['stage']=='checked' and not hist['acceptanceClaim'] and not nav['acceptanceClaim'],'claim')
    steps=collections.Counter(x['step'] for x in result['steps'] if x['status']=='passed')
    require(all(steps[s]==1 for s in ['review-save-and-seed','review-follow-hold','review-nav','review-print-hold','health-end']),'steps')
    d=hist['db']
    ca=('G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS','G01_INITIATION_AUTHORIZATION','ca_stage_gates_v0_1',7,'Agreements, Procurement, and Civil Rights Setup')
    us=('agreement-pe-authorization','programming-eligibility','us_federal_aid_stage_gates_v0_1',6,'Agreement executed, PE authorized')
    hold,passed,template,left,name=ca if d['gate']==ca[0] else us
    require((d['gate'],d['priorGate'])==(hold,passed) and d['savedStatus']==201 and d['verifiedOwner'] is True,'gate')
    require((d['count'],d['spanMicroseconds'],d['distinctTimes'],d['passRows'],d['holdOrdinal'])==(201,200,201,200,201),'history')
    require([x['status'] for x in result['responses'] if x.get('route')=='/api/stage-gates/decisions' and x.get('method')=='POST']==[201],'single manual write')
    visits=hist['visits']
    require([x['width'] for x in visits]==[1440,390] and all(v['selected'] and v['first'] and v['second'] and
            v['visible'] and not v['overflow'] and v['dates']==['1','1',str(left)] and v['visibleReasons']==1 for v in visits),'visits')
    records=[n for row in result['contrast'] if row['width']==390 and row['screen'] in ('project-source-now-unresolved','changed-project') for n in row['nodes'] if n['target']=='record']
    require(len(records)==2 and all(n['disclosureOpen'] and n['disclosureRestored'] and n['status']=='pass' and
        n['geometry']['glyphCount']>0 and n['minContrast']>=n['requiredContrast'] for n in records),'reference visibility')
    require(nav['restored'] and not nav['failures'] and nav['status']=='observations-recorded','navigation')
    combos=set((w,m) for w in (390,1440) for m in ('light','dark'))
    require(len(nav['combinations'])==4 and {(v['width'],v['mode']) for v in nav['combinations']}==combos,'modes')
    for v in nav['combinations']:
        require([s['id'] for s in v['sections']]==['project-governance','project-reporting','project-spine-crosslinks','project-spine-readiness','project-identity']
            and all(not s['errors'] and s['focused'] and s['topClear'] for s in v['sections']),'sections')
        s=v['spacing']
        require(s['count']==len(s['rows'])==6 and all(s[k] is True for k in
            ('valid','longLabel','harmless','clip','overlap','restored')) and
            all(all(row[k] is True for k in ('name','readable','contained','aligned')) and
                min(row['before'],row['after'])>=5 for row in s['rows']), 'status layout')
        require(len(v['disclosures'])==2 and len(v['axe'])==3 and all(not x['violations'] and x['passes']>0 for x in v['axe']),'accessibility')
    wanted={(a,b,c,d) for a,b in combos for c,d in [('section','harmless'),('section','focus'),('section','hidden'),
        ('section','obscured'),('hold','harmless'),('hold','missing-hold')]}
    require(len(nav['controls'])==24 and {(r['width'],r['mode'],r['kind'],r['type']) for r in nav['controls']}==wanted
        and all(r['detected'] and r['restored'] and r['after']==dict.fromkeys(('connected','sameMarkup','headingAttrs','sameFocus','clearOverlay','scroll','window'),True)
                and r['observedRejections']==([] if not r['expectedRejection'] else [r['expectedRejection']]) for r in nav['controls']),'controls')
    images=nav['screens']+hist['images']
    require(len(hist['images'])==6 and len(images)==len(set(r['file'] for r in images))==50,'image count')
    for row in images:
        require(re.fullmatch(r'screens/review-(?:nav|history)-[a-z0-9-]+\.png',row['file']),'path')
        png=folder/row['file']
        require(png.is_file() and hash_file(png)==row['sha256'],'image custody')
        header=png.read_bytes()[:24]
        require(header[:8]==b'\x89PNG\r\n\x1a\n' and int.from_bytes(header[16:20],'big')==row['width'] and
            int.from_bytes(header[20:24],'big')==row['height'] and row['width'] in (390,1440),'viewport')
    note='Traffic count source needs review.'
    require(len(hist['artifacts'])==1,'export count')
    item=hist['artifacts'][0]
    require(item['phase']=='held-review' and item['rendered'] and item['offlineScan'] and item['file']=='downloads/held-review.html'
            and hash_file(folder/item['file'])==item['sha256'] and all(item['artifactId']!=a['artifactId'] and
            item['sha256']!=a['sha256'] for a in result['artifacts']),'export bytes')
    text=' '.join((folder/'pages/held-review-artifact-text.txt').read_text().split())
    require(note in text and name in text and f'1 pass • 1 hold • {left} not started' in text and 'No formal HOLD decision' not in text,'printed decision')
    require(all(note not in (folder/a['file']).read_text() for a in result['artifacts']),'prior reports')
    proof=f"""with ranked as (
        select d.*, row_number() over(order by d.decided_at desc,d.id desc) as pos,
            u.email_confirmed_at is not null and m.role='owner' as confirmed
        from public.stage_gate_decisions d join public.workspace_members m on d.decided_by=m.user_id and d.workspace_id=m.workspace_id
        join auth.users u on u.id=d.decided_by where d.workspace_id='{w}' and d.project_id='{p}')
        select count(*),count(distinct decided_at),count(distinct decided_by),bool_and(confirmed),bool_and(template_id='{template}'),
            count(*) filter(where decision='PASS' and gate_id='{passed}' and pos<=200 and metadata->>'syntheticReview'='{label}'),
            count(*) filter(where decision='HOLD' and gate_id='{hold}' and pos=201 and rationale='{note}'),
            encode(sha256(convert_to(max(id::text) filter(where pos=201),'UTF8')),'hex'),
            encode(sha256(convert_to(min(decided_by::text),'UTF8')),'hex') from ranked"""
    sample=read(proof)
    require(sample=='201|201|1|t|t|200|1|'+d['holdSha256']+'|'+d['actorSha256'],'database proof')
    require(read(proof+' where true')==sample and read(proof.replace('pos=201','pos=200'))!=sample,'database controls')
    return dict(decisions=201,holdOrdinal=201,images=len(images),controls=24,spacingRows=24,spacingControls=12,printedSha256=item['sha256'],acceptedHosted=False)

def verify(folder,result,app,operator,build,label,read):
    hist=json.loads((folder/'pages/review-history.json').read_bytes())
    nav=json.loads((folder/'pages/review-nav.json').read_bytes())
    args=(folder,result,app,operator,build,label,read)
    proof=check(*args,hist,nav)
    controls=[('history',lambda a,b:a['db'].update(count=200)),
              ('source',lambda a,b:b['pins'].update(projectId=b['pins']['workspaceId'])),
              ('visits',lambda a,b:a['visits'][1].update(selected=False)),
              ('sections',lambda a,b:b['combinations'][0]['sections'][0].update(focused=False)),
              ('status layout',lambda a,b:b['combinations'][0]['spacing']['rows'][0].update(after=-2)),
              ('status layout',lambda a,b:b['combinations'][1]['spacing']['rows'][1].update(before=0)),
              ('status layout',lambda a,b:b['combinations'][2]['spacing']['rows'][2].update(readable=False)),
              ('status layout',lambda a,b:b['combinations'][3]['spacing'].update(restored=False)),
              ('status layout',lambda a,b:b['combinations'][0]['spacing'].update(harmless=False)),
              ('controls',lambda a,b:b['controls'][0].update(detected=False)),
              ('controls',lambda a,b:b['controls'][2]['after'].update(sameMarkup=False)),
              ('export bytes',lambda a,b:a['artifacts'][0].update(sha256='0'*64))]
    for name,mutate in controls:
        a,b=copy.deepcopy(hist),copy.deepcopy(nav)
        mutate(a,b)
        try: check(*args,a,b)
        except ValueError as exc:
            require(str(exc)=='review '+name,'targeted failure')
        else: raise ValueError('review guard missed '+name)
    for key in ['disclosureOpen','disclosureRestored','minContrast']:
        altered=copy.deepcopy(result)
        record=next(n for row in altered['contrast'] if row['screen']=='changed-project' and row['width']==390 for n in row['nodes'] if n['target']=='record')
        record[key]=0
        try: check(folder,altered,app,operator,build,label,read,hist,nav)
        except ValueError as exc:require(str(exc)=='review reference visibility','contrast test reason')
        else:raise ValueError('missed missing contrast')
    hist['harmless']='unrelated label'
    require(check(*args,hist,nav)==proof,'harmless')
    return dict(proof,independentControls=len(controls)+4)
