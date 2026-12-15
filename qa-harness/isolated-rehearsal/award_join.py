"""Check what the three synthetic browser records mean against their disposable database."""
import copy
import datetime as dt
import hashlib
import re
from zoneinfo import ZoneInfo

ZONES = {'county':'America/Los_Angeles', 'city':'America/Los_Angeles', 'tribal-area':'America/Denver'}
SCREENS = {(view,width,mode) for view in ['dashboard','grants-awards','funding-tab','invoices-register']
           for width in [390,1440] for mode in ['light','dark']}
REFUSALS = [('member','log-request',403),('member','approve-request',403),
            ('owner','paid-before-approval',422),('owner','over-ceiling-claim-without-note',422),
            ('member','mark-paid',403),('member','close-out',403)]
PAID = ['draft','internal_review','submitted','approved_for_payment','paid']


def instant(value):
    moment=dt.datetime.fromisoformat(value)
    if moment.tzinfo is None:
        raise ValueError('Missing decision offset')
    return moment


def check(role, result, folder, pin, require, *, zone=ZoneInfo):
    require(result['mode']=='rehearsal' and result['expectedCommit']==pin and result['baseUrl']=='http://localhost:3590',
            'local grant build')
    j=result['journey']
    require(j['role']==role and j['confirmationMethod']=='email_link' and result['stoppedAt'] is None
            and len(result['steps'])==32 and [e['step'] for e in result['steps']]==result['stepsDefined']
            and all(e['status']=='passed' for e in result['steps']) and result['furthestStep']=='health-end','complete grant journey')
    require([s['point'] for s in j['health']]==['start','end'] and
            all((s['commit'],s['migrationsExpected'],s['migrationsLatest'],s['status'])==(pin[:12],462,'20261215000300','ok')
                for s in j['health']),'grant health')
    require(len(j['screens'])==len(SCREENS) and
            {(s['screen'],s['width'],s['mode']) for s in j['screens']}==SCREENS and
            all(s['consoleErrors']==s['axe']['serious']==s['axe']['critical']==0 and
                s['horizontalScroll'] is False and s['paneUnrolled'] is True for s in j['screens'])
            and result['unexpectedConsoleErrors']==0 and not result['findings'],'grant screen set')
    require(sorted((r['account'],r['action'],r['status']) for r in j['refusals'])==sorted(REFUSALS)
            and next(r for r in j['refusals'] if r['action']=='over-ceiling-claim-without-note')['code']=='over_award_ceiling',
            'grant refusal set')
    cross=result['crossWorkspace']
    require(sorted((r['kind'],r['status']) for r in cross['checks'])==[('data',404),('data',404),('page',404)]
            and [r['status'] for r in cross['ownerChecks']]==[200,200] and len(cross['secondAccounts'])==1,'grant separation')
    place=result['workspacePlace']
    require(place['timeZone']==ZONES[role]==j['workspaceTimeZone'] and place['timeZoneStatus']==place['status']==200 and
            place['geoid']==j['place']['geoid'] and place['kind']==j['place']['kind'],'saved grant geography and zone')
    calendar=zone(ZONES[role])
    local=lambda at: instant(at).astimezone(calendar).date().isoformat()
    award=j['award']
    closure=j['closeOut']
    require(award['awardId']==result['ids']['awardId'] and (award['ceiling'],award['match'],award['matchPosture'])==
            ('200000.00','50000.00','partial') and closure['releasedAmount']=='95000.00' and
            closure['basis']=='reconciled_with_balance' and closure['responseStatus']==200,'grant amounts and basis')
    require(closure['closedOn']==local(closure['closedAt'])==local(result['clock']['closedAt']) and
            instant(closure['closedAt'])==instant(result['clock']['closedAt']).replace(microsecond=0),'grant closeout day')
    requests=j['requests']
    require([(r['number'],r['gross'],r['retention']) for r in requests]==[
        ('INV-1','60000.00','0.00'), ('INV-2','45000.00','0.00'), ('INV-2A','45000.00','0.00')], 'three grant requests')
    require(requests[1]['paidDate'] is None and requests[2]['resubmitsInvoiceId']==requests[1]['invoiceId']
            and requests[2]['history'][0]['control']=='Resubmit','grant replacement')
    for i,r in enumerate(requests):
        h=r['history']
        require([e['status'] for e in h]==(PAID if i!=1 else PAID[:3]+['rejected']) and
                [e['responseStatus'] for e in h]==[201]+[200]*(len(h)-1),'grant chronology')
        if i==2:
            require(r['invoiceDate']==local(h[0]['at']),'resubmission day')
        if i!=1:
            require(r['invoiceDate']<=r['paidDate']==local(h[-1]['at'])<=closure['closedOn'],'grant payment day')
    require(len(j['pdfs'])==2 and {f['kind'] for f in j['pdfs']}=={'worksheet-open','worksheet-closed'},'grant worksheet pair')
    for f in j['pdfs']:
        require(f['path']=='downloads/'+role+'-'+f['kind']+'.pdf','grant worksheet name')
        body=(folder/f['path']).read_bytes()
        require(body.startswith(b'%PDF-') and len(body)==f['bytes'] and hashlib.sha256(body).hexdigest()==f['sha256'],
                'grant worksheet bytes')
    ids=[award['awardId'],award['projectId'],*(r['invoiceId'] for r in requests)]
    require(len(set(ids))==5 and all(re.fullmatch('[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}',key) for key in ids),'grant identities')
    return True


def verify(role,result,folder,pin,output,require):
    check(role,result,folder,pin,require)
    # Recheck the same browser record after harmless metadata and each named fault.
    check(role,dict(result,unrelated=True),folder,pin,require)
    j=result['journey']
    faults=[
        (['workspacePlace','timeZoneStatus'],500,'saved grant geography and zone'),
        (['journey','workspaceTimeZone'],'UTC','saved grant geography and zone'),
        (['journey','health',1,'migrationsExpected'],461,'grant health'),
        (['journey','screens',0,'mode'],'wrong','grant screen set'),
        (['journey','screens',0,'axe','serious'],1,'grant screen set'),
        (['journey','refusals',0,'status'],200,'grant refusal set'),
        (['crossWorkspace','checks',0,'status'],200,'grant separation'),
        (['journey','requests',1,'paidDate'],'2026-12-01','grant replacement'),
        (['journey','requests',0,'paidDate'],'9999-12-30','grant payment day'),
        (['journey','requests',2,'invoiceDate'],'2026-01-01','resubmission day'),
        (['journey','closeOut','closedOn'],'2026-01-01','grant closeout day'),
        (['journey','closeOut','releasedAmount'],'95000.01','grant amounts and basis'),
        (['journey','pdfs',1,'sha256'],'0'*64,'grant worksheet bytes'),
    ]
    for path,value,reason in faults:
        other=copy.deepcopy(result)
        node=other
        for key in path[:-1]:
            node=node[key]
        node[path[-1]]=value
        try:
            check(role,other,folder,pin,require)
        except RuntimeError as exc:
            require(str(exc)==reason,'wrong grant refusal')
        else:
            raise RuntimeError('missed grant refusal '+reason)
    # The query receives only checked identifiers, calendar days and the fixed zone for this fixture.
    a=j['award']
    r1,r2,r3=j['requests']
    day=j['closeOut']['closedOn']
    sql=f"""SELECT count(*)=1 FROM public.funding_awards a
      JOIN public.workspaces w ON a.workspace_id=w.id
      JOIN public.project_milestones m ON m.project_id=a.project_id AND m.funding_award_id=a.id AND m.milestone_type='closeout'
      WHERE a.id='{a['awardId']}' AND a.project_id='{a['projectId']}'
      AND w.time_zone='{ZONES[role]}' AND a.closure_basis='reconciled_with_balance' AND a.spending_status='fully_spent'
      AND a.awarded_amount=200000 AND a.closure_released_amount=95000 AND a.closed_by=m.created_by AND m.status='complete'
      AND m.target_date=m.actual_date AND m.actual_date=(a.closed_at AT TIME ZONE w.time_zone)::date AND m.actual_date='{day}'
      AND (SELECT count(*) FROM public.billing_invoice_records i WHERE i.funding_award_id=a.id)=3
      AND (SELECT sum(public.reimbursement_request_net(amount,retention_amount,retention_percent)) FROM public.billing_invoice_records i WHERE i.funding_award_id=a.id AND i.status='paid')=105000
      AND EXISTS (SELECT FROM public.billing_invoice_records i WHERE i.id='{r1['invoiceId']}' AND i.funding_award_id=a.id
        AND i.status='paid' AND i.paid_date='{r1['paidDate']}' AND i.amount=60000)
      AND EXISTS (SELECT FROM public.billing_invoice_records i WHERE i.id='{r2['invoiceId']}' AND i.funding_award_id=a.id
        AND i.status='rejected' AND i.paid_date IS NULL AND i.amount=45000)
      AND EXISTS (SELECT FROM public.billing_invoice_records i WHERE i.id='{r3['invoiceId']}' AND i.funding_award_id=a.id
        AND i.status='paid' AND i.invoice_date='{r3['invoiceDate']}' AND i.paid_date='{r3['paidDate']}'
        AND i.amount=45000 AND i.resubmits_invoice_id='{r2['invoiceId']}')"""
    def read(statement):
        return output('docker','exec','supabase_db_award1212','psql','-XAt','-U','postgres','-d','postgres',
                      '-v','ON_ERROR_STOP=1','-c',statement)
    require(read(sql)=='t' and read(sql+' AND true')=='t','grant database comparison')
    for anchor,replacement in [('=105000','=105000.01'),('m.target_date=m.actual_date','m.target_date<>m.actual_date'),
                               ("i.status='rejected'","i.status='paid'"),('i.resubmits_invoice_id=', 'i.resubmits_invoice_id<>')]:
        require(sql.count(anchor)==1 and read(sql.replace(anchor,replacement))=='f','grant database control')
    return dict(database=True,recordFaults=len(faults),databaseFaults=4,worksheets=2,screens=16,
                fixture='new dated payments',acceptedHosted=False)
