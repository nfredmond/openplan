"""Independent reader of the synthetic stale draft, two reloads and failure log."""
import datetime, json, re, subprocess, copy

STEP = 'draft-backup-create-link-cycle-stale-refusal'
ERROR = 'The claim changed. Refresh the page and review the current request before continuing.'
LOCAL = 'http://localhost:3590'

def expect(value, label):
    if not value:
        raise ValueError(label)

def verify(o, origin):
    s = o['synthetic']
    first, other = s['claims']
    draft, submitted, paid = [o['backup'][k] for k in ('draft','submitted','paid')]
    subject = dict(workspaceId=s['workspaceId'],measureId=s['measureId'],claimId=first['id'],
                   documentId=draft['documentId'],linkId=draft['linkId'])
    identities = [*subject.values(),draft['originalLinkId'],other['id']]
    expect(len(set(identities))==7 and all(re.fullmatch('[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}',k) for k in identities),'identities')
    expect(first['amount']==100 and first['documentCount']==1 and other['amount']==50 and other['documentCount']==0
           and first['reference'].startswith('PRIOR-') and first['backupTitle']==draft['title']=='Synthetic backup '+first['reference'][6:],'named draft')
    expect(all(draft.get(k)==v for k,v in subject.items()) and draft['documentCount']==1 and draft['documentStatus']=='ready'
           and draft['detachedAndReattached'] is True and draft['actions']==['paste','attach','detach','attach','stale'],'actions')
    expect(draft['stale']==dict(status=409,reason='stale-version',expectedUpdatedAt=draft['initialVersion'],error=ERROR,
                               alert=True,draftAfter=draft['version']),'specific conflict')
    for name, obj in [('paid',paid),('submitted',submitted)]:
        expect(obj==dict(subject,documentCount=1,status=name,version=obj['version'],backupEditable=False,reloaded=True)
               and obj['backupEditable'] is False and obj['reloaded'] is True,'locked record')
    times=[datetime.datetime.fromisoformat(z) for z in [draft['initialVersion'],draft['attachedVersion'],draft['detachedVersion'],
            draft['version'],submitted['version'],paid['version']]]
    expect(all(z.utcoffset() is not None for z in times) and all(a<b for a,b in zip(times,times[1:]))
           and first['updatedAt']==paid['version'],'versions')
    route='/api/measures/'+s['measureId']+'/claims/'+first['id']
    ok=[x for x in o['responses'] if x['kind']=='visible-control' and x['route']==route and x['method']=='PATCH']
    expect(len(ok)==4 and all(r['status']==200 for r in ok) and ok[0]['expectedUpdatedAt']==draft['version']
           and ok[1]['expectedUpdatedAt']==submitted['version'],'fresh review')
    base=dict(step=STEP,origin=origin,route=route,primary=True)
    expect(o['httpErrors']==[dict(base,status=409,method='PATCH')],'http')
    failures=[r for r in o['console'] if r['kind'] in ('error','pageerror')]
    expect(len(failures)<=1 and all(x in [dict(base,kind='error',message='Failed to load resource: the server responded with a status of 409 ('+reason+')')
           for reason in ('Conflict','')] for x in failures),'console')
    for name in (STEP,'submitted-backup-reload-locked','paid-backup-reload-locked'):
        expect([r['status'] for r in o['steps'] if r['step']==name]==['passed'],'steps')
    for slug in ('pasted-backup','stale-draft-refusal','submitted-backup','paid-backup','draft-before-backup'):
        expect(sorted(r['width'] for r in o['screens'] if r['screen']==slug)==[390,1440],'views')
    return True

def validate_controls(root):
    raw=subprocess.check_output(['node','--max-old-space-size=64',str(root/'recipient/backup-controls.cjs'),'fixture'],timeout=18)
    good=json.loads(raw)
    verify(good,LOCAL)
    verify(dict(good,console=[]),LOCAL)
    verify(dict(good,console=good['console']+[dict(kind='warning')]),LOCAL)
    controls=[
        ('identities',['backup','draft','originalLinkId'],good['backup']['draft']['linkId']),
        ('actions',['backup','draft','actions'],['paste','attach','stale']),
        ('actions',['backup','draft','measureId'],good['synthetic']['workspaceId']),
        ('named draft',['synthetic','claims',1,'documentCount'],1),
        ('named draft',['synthetic','claims',0,'backupTitle'],'Synthetic backup other'),
        ('versions',['backup','draft','attachedVersion'],good['backup']['draft']['detachedVersion']),
        ('versions',['backup','paid','version'],good['backup']['draft']['version']),
        ('specific conflict',['backup','draft','stale','error'],'Different conflict'),
        ('specific conflict',['backup','draft','stale','draftAfter'],good['backup']['draft']['initialVersion']),
        ('specific conflict',['backup','draft','stale','alert'],False),
        ('locked record',['backup','submitted','linkId'],None),
        ('locked record',['backup','paid','backupEditable'],True),
        ('fresh review',['responses',0,'expectedUpdatedAt'],good['backup']['draft']['initialVersion']),
        ('http',['httpErrors',0,'origin'],'https://example.test'),
        ('http',['httpErrors',0,'route'],'/api/measures'),
        ('http',['httpErrors',0,'primary'],False),
        ('http',['httpErrors'],good['httpErrors']*2),
        ('console',['console',0,'message'],'Unexpected 409'),
        ('console',['console',0,'route'],'/api/measures'),
        ('console',['console'],good['console']+[dict(kind='pageerror')]),
        ('steps',['steps',1,'status'],'failed'),
        ('views',['screens'],good['screens'][1:]),
    ]
    for reason, path, value in controls:
        changed=copy.deepcopy(good)
        leaf=changed
        for key in path[:-1]:
            leaf=leaf[key]
        expect(leaf[path[-1]]!=value,'vacuous fixture')
        leaf[path[-1]]=value
        try:
            verify(changed,LOCAL)
        except ValueError as problem:
            if str(problem)!=reason:
                raise
        else:
            raise ValueError('missed '+reason)
    return dict(baseline=1,harmless=2,refused=len(controls))
