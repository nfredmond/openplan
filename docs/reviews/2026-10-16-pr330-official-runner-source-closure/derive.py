"""Pure source comparisons and empty CLI DDL derivation, no SQL execution."""
import hashlib
import json
import os
from pathlib import Path
import re

ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016')
CLI='6d4c19870ed213ba7f682f117d0345c8a40bfa94'
AUTH='5acfdea63bc033b79cfb0ebb08a1d4696d942aac'
HISTORY_KEYS=['SET_LOCK_TIMEOUT','CREATE_VERSION_SCHEMA','CREATE_VERSION_TABLE','ADD_STATEMENTS_COLUMN','ADD_NAME_COLUMN']


def blob(data):return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()


def check_blob(data,expected):
    if blob(data)!=expected:raise ValueError('official Git blob bytes differ')


def history_ddl(text):
    matches=re.findall(r'^\s*([A-Z_]+)\s*=\s*("[^"\n]*")\s*$',text,re.M)
    values={}
    for key,value in matches:
        if key in values:raise ValueError('duplicate official constant')
        values[key]=json.loads(value)
    if any(k not in values for k in HISTORY_KEYS):raise ValueError('official history constant absent')
    return '\n'.join(values[k]+';' for k in HISTORY_KEYS[1:])+'\n'


def main():
    os.umask(0o077)
    trees={repo:{x['path']:x for x in json.loads((ROOT/f'public/{repo}-tree/body').read_text())['tree'] if x['type']=='blob'} for repo in ['auth','cli']}
    results=[]
    for directory in sorted((ROOT/'public').iterdir()):
        if not (directory/'body').exists():continue
        rec=json.loads((directory/'receipt.json').read_text())
        match=re.fullmatch(r'https://raw.githubusercontent.com/supabase/(auth|cli)/([0-9a-f]{40})/(.+)',rec['url'])
        if not match:continue
        repo,commit,path=match.groups()
        if commit!={'auth':AUTH,'cli':CLI}[repo]:raise ValueError('unexpected official source revision')
        data=(directory/'body').read_bytes();check_blob(data,trees[repo][path]['sha'])
        results.append({'repository':repo,'commit':commit,'path':path,'url':rec['url'],'bytes':len(data),'gitBlob':blob(data),'sha256':hashlib.sha256(data).hexdigest()})
    source=(ROOT/'public/cli-apps_cli-go_pkg_migration_history.go/body').read_text()
    sql='-- Derived solely from immutable official CLI history constants.\n-- https://github.com/supabase/cli/blob/'+CLI+'/apps/cli-go/pkg/migration/history.go\n'+history_ddl(source)
    (ROOT/'official-history.sql').write_text(sql)
    lock=re.search(r'SET_LOCK_TIMEOUT\s*=\s*("[^"\n]*")',source)
    (ROOT/'official-history-session.sql').write_text(json.loads(lock.group(1))+';\n')
    (ROOT/'official-sources.json').write_text(json.dumps({'sources':results,'historyDdlSha256':hashlib.sha256(sql.encode()).hexdigest(),'sqlExecuted':False},indent=2)+'\n')
    print(json.dumps({'officialFilesBlobVerified':len(results),'officialHistorySha256':hashlib.sha256(sql.encode()).hexdigest()}))


if __name__=='__main__':main()
