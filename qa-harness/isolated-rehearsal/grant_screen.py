"""Compare the register with each synthetic browser journey and its saved identifiers."""
from pathlib import Path
import copy
import hashlib
import json
import math
import itertools

SOURCE = {
    "award-job-journey.js": "7cf1701db3c72ffdf7ce879c90ae804c0183f5fed6d107541e74f01fe38af8e1",
    "award-job-navigation.js": "73f31641a801c1961d5777cd307d1a27024098128f68bee5169d3351c4c5138f",
    "journey-browser-lib.js": "aa5462d5aa3e5049f4c7337361908eb8e16e1174fb6a6a3ac4aa8e2d6ad7067a",
    "../openplan/src/components/grants/grants-page-intro-header.tsx": "896840ed4f0987521cb0b44de80676981be6d6e47c4f7cae7d66ac2582123c91",
    "../openplan/src/components/grants/grants-awards-reimbursement-section.tsx": "3c4f896fe135e8fbe8edd5da468a08f511c210ae05be2c7bcd565c56984e10f0",
    "../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx": "33147a8fc60d98ada4c14a9add33826c0df7aa391b0e0e707d70aa9369b85d27"
}
MODULE = 'caeb9b722d8983b60deea2c48a8e1e81ce8f168c0ecec5368f6c585f981a39f0'
FILE = 'pages/grant-screen-guard.json'
VIEWS = ('grants-awards','invoices-register')
FRAMES = set(itertools.product(VIEWS,(390,1440),('light','dark'),('ordinary','expanded')))
LABEL = 'Opportunities with award status or notice'
NUMBERS = ('INV-1','INV-2','INV-2A')
STATES = ('Paid','Rejected','Paid')


def sha(b):
    return hashlib.sha256(b).hexdigest()


def controls(grants):
    cases = [('harmless-whitespace','pass'), ('harmless-outline','pass')]
    if grants:
        cases.extend([('wrong-label','opportunity-label'), ('wrong-opportunities','opportunity-count'),
                      ('wrong-recorded','recorded-count'), ('wrong-projects','project-count'),
                      ('wrong-records','award-record-count'), ('wrong-project-reference','project-reference')])
    else:
        for i in range(3):
            cases.extend([(f'wrong-{name}-{i}',f'request-{field}-{i}') for name,field in [
                ('request','reference'),('status','status'),('documents','documents'),
                ('document-state','documents'),('basis','basis')]])
    if grants:
        cases.extend([('harmless-digit-decoration','pass'), ('clipped-opportunities','layout-clipped'),
                      ('clipped-records','layout-clipped')])
    cases.extend([('clipped-label','layout-clipped'), ('overlapping-label','layout-overlap')])
    return [dict(name=n,expected=c,observed=c,restored=True) for n,c in cases]


def same(a,b):
    return json.dumps(a, sort_keys=True, allow_nan=False)==json.dumps(b, sort_keys=True, allow_nan=False)


def assess(report,role,journey,pin,require):
    require(report['schema']=='openplan.grant_screen_guard.v1' and report['scope']=='awards462'
            and report['acceptanceClaim'] is False and report['complete'] is True
            and report['app']==pin and report['role']==role,'guard identity')
    require(report['moduleSha256']==MODULE and report['sourceSha256']==SOURCE,'guard sources')
    award=journey['award']
    refs=journey['requests']
    require(report['projectIdSha256']==sha(award['projectId'].encode())
            and report['awardIdSha256']==sha(award['awardId'].encode()),'guard project')
    require(len(refs)==3 and len({r['invoiceId'] for r in refs})==3 and
            [(r['number'],r['history'][-1]['status']) for r in refs]==list(zip(NUMBERS,[s.lower() for s in STATES]))
            and report['requestReferences']==[dict(number=r['number'],status=STATES[i],invoiceIdSha256=sha(r['invoiceId'].encode()))
                for i,r in enumerate(refs)],'guard invoices')
    seen=report['observations']
    require(len(seen)==16 and {(f['screen'],f['width'],f['theme'],f['phase']) for f in seen}==FRAMES,'guard frames')
    total=0
    for frame in seen:
        grants=frame['screen']==VIEWS[0]
        base=frame['baseline']
        require(frame['restored'] is True and 'code' not in frame and base['ok'] is True and 'code' not in base,'guard state')
        expected=(dict(opportunityLabel=LABEL,opportunitiesWithStatusOrNotice=0,recordedAwardNote='1 recorded award',
                       projectLabel='1 project',awardRecords=1,projectReferenceMatched=True,awardReferenceMatched=True)
                  if grants else dict(requests=[dict(number=n,invoiceStatus=s,supportingDocuments='Supporting documents: pending',
                       billingBasis='Time and materials',requestReferenceMatched=True) for n,s in zip(NUMBERS,STATES)]))
        require(same(base['facts'],expected),'guard figures' if grants else 'guard badges')
        targets=(['label','opportunities','recorded','projects','records'] if grants else
                 [f'{name}{i}' for i in range(3) for name in ('status','basis','documents','number')])
        require([g['target'] for g in base['geometry']]==targets,'guard targets')
        for g in base['geometry']:
            rect=g['rect']
            require(type(g['lines']) is int and 1<=g['lines']<=48 and len(rect)==4
                    and all(type(n) in (float,int) and math.isfinite(n) for n in rect)
                    and rect[2]>0 and rect[3]>0 and rect[0]+rect[2]>0 and rect[0]<frame['width']
                    and (frame['phase']=='ordinary' or rect[1]+rect[3]>0),'guard geometry')
            if g['target'] in ('opportunities','records'):
                m=g['glyph']
                ink=m['ink']
                line=m['range']
                require(all(type(n) in (int,float) and math.isfinite(n) for n in
                        [*ink,*line,m['up'],m['down'],m['asc'],m['desc'],m['font']])
                        and len(ink)==len(line)==4 and ink[0]==line[0] and ink[2]==line[2] and ink[2]>0
                        and m['up']>0 and m['down']>=0 and m['font']>0 and m['asc']+m['desc']>=m['font']*.4
                        and abs(line[3]-m['up']-m['down'])<=1.01
                        and abs(ink[1]-line[1]-m['up']+m['asc'])<.03
                        and abs(ink[1]+ink[3]-line[1]-line[3]+m['down']-m['desc'])<.04
                        and ink[1]>=rect[1]-.01 and ink[3]>0 and ink[1]+ink[3]<=rect[1]+rect[3]+.02,'guard digit ink')
        require(same(frame['controls'],controls(grants)),'guard controls')
        total+=len(frame['controls'])
    require(total==256,'guard total')
    return total


def verify_screens(role,result,folder,pin,require):
    module=Path(__file__).with_name('grant-screen-guard.cjs')
    require(sha(module.read_bytes())==MODULE,'observer source')
    raw=(folder/FILE).read_bytes()
    manifest=json.loads((folder/'manifest.json').read_bytes())
    filename='journey-'+role+'.json'
    journey_raw=(folder/filename).read_bytes()
    def files(data, index):
        require(0<len(data)<=98304 and index.get(FILE)==sha(data)
                and index.get(filename)==sha(journey_raw) and json.loads(journey_raw)==result,'guard manifest')
    files(raw,manifest)
    files(raw,dict(manifest,extra='unrelated'))
    report=json.loads(raw)
    j=result['journey']
    total=assess(report,role,j,pin,require)
    assess(dict(report,comment='harmless'),role,j,pin,require)

    def refuses(action,reason):
        try:
            action()
        except RuntimeError as ex:
            require(str(ex)==reason,'wrong guard refusal')
        else:
            raise RuntimeError('missed '+reason)
    refuses(lambda: files(raw+b' ',manifest),'guard manifest')
    refuses(lambda: files(raw,{**manifest,filename:'0'*64}),'guard manifest')
    g,i=[next(k for k,f in enumerate(report['observations']) if f['screen']==name) for name in VIEWS]
    fg=['observations',g]
    fi=['observations',i]
    bad=[
        (['complete'],False,'guard identity'), (['acceptanceClaim'],True,'guard identity'),
        (['app'],'wrong','guard identity'), (['role'],'other','guard identity'),
        (['moduleSha256'],'','guard sources'), (['sourceSha256','award-job-journey.js'],'','guard sources'),
        (['projectIdSha256'],'','guard project'), (['awardIdSha256'],'','guard project'),
        (['requestReferences',1,'invoiceIdSha256'],'','guard invoices'),
        (['observations'],report['observations'][:-1],'guard frames'), (fg+['phase'],'other','guard frames'),
        (fg+['baseline','ok'],False,'guard state'), (fi+['restored'],False,'guard state'),
        (fg+['baseline','facts','opportunitiesWithStatusOrNotice'],1,'guard figures'),
        (fg+['baseline','facts','awardRecords'],0,'guard figures'),
        (fg+['baseline','facts','awardReferenceMatched'],False,'guard figures'),
        (fi+['baseline','facts','requests',0,'supportingDocuments'],'Pending','guard badges'),
        (fi+['baseline','facts','requests',1,'invoiceStatus'],'Paid','guard badges'),
        (fi+['baseline','geometry',0,'target'],'none','guard targets'),
        (fg+['baseline','geometry',0,'rect',2],0,'guard geometry'),
        (fi+['baseline','geometry',0,'lines'],0,'guard geometry'),
        (fg+['baseline','geometry',1,'glyph','ink',1],-10000,'guard digit ink'),
        (fg+['baseline','geometry',4,'glyph','asc'],0,'guard digit ink'),
        (fg+['baseline','geometry',1,'glyph','up'],0,'guard digit ink'),
        (fi+['controls',0,'observed'],'fault','guard controls'),
        (fg+['controls',2,'expected'],'pass','guard controls'),
        (fg+['controls',2,'observed'],'pass','guard controls'),
        (fi+['controls',3,'restored'],False,'guard controls'),
        (fg+['controls',0,'name'],'wrong','guard controls'),
        (fi+['controls'],[],'guard controls'),
    ]
    for path,value,reason in bad:
        other=copy.deepcopy(report)
        node=other
        for key in path[:-1]:
            node=node[key]
        node[path[-1]]=value
        refuses(lambda: assess(other,role,j,pin,require),reason)
    return dict(frames=16,controls=total,harmless=40,readerFaults=len(bad)+2,
                reportSha256=sha(raw),acceptedHosted=False)
