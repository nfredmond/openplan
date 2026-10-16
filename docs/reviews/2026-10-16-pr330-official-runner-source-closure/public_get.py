"""Bounded public GET collector. No tokens, shell downloads, or runtime configs."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016')
MAX_BYTES=2*1024*1024


def allowed(url):
    u=urllib.parse.urlsplit(url)
    if u.scheme!='https' or u.username or u.password or u.port or u.fragment:
        raise ValueError('public HTTPS URL required')
    if u.hostname=='api.github.com':
        ok=re.fullmatch(r'/repos/supabase/[a-zA-Z0-9_-]+/(git/(ref|refs|tags|trees)/[^?#]+|commits/[^/?#]+|contents/[^?#]+)',u.path)
    elif u.hostname in ('raw.githubusercontent.com','github.com'):
        ok=re.fullmatch(r'/supabase/[a-zA-Z0-9_-]+/[^?#]+',u.path)
    elif u.hostname=='supabase.com':
        ok=u.path.startswith('/docs/') or u.path=='/changelog.md'
    else:
        ok=False
    if not ok or any(p in ('.env','.env.local','.env.production','credentials','secrets') for p in u.path.split('/')):
        raise ValueError('source URL outside allowlist')
    return url


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        allowed(newurl)
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def get(name,url):
    allowed(url)
    if not re.fullmatch('[a-zA-Z0-9_.-]+',name):
        raise ValueError('receipt name outside own root')
    out=ROOT/'public'/name
    out.mkdir(mode=0o700,parents=False)
    request=urllib.request.Request(url,headers={'User-Agent':'OpenPlan-static-source-preparation','Accept':'application/vnd.github+json' if 'api.github.com/' in url else '*/*'},method='GET')
    opener=urllib.request.build_opener(Redirect())
    receipt={'url':url,'method':'GET','maxBytes':MAX_BYTES,'timeoutSeconds':20}
    try:
        with opener.open(request,timeout=20) as response:
            declared=response.headers.get('Content-Length')
            if declared and int(declared)>MAX_BYTES:
                raise ValueError('declared source size bound')
            body=response.read(MAX_BYTES+1)
            if len(body)>MAX_BYTES:
                raise ValueError('source byte bound')
            receipt.update(status=response.status,finalUrl=response.url,bytes=len(body),sha256=hashlib.sha256(body).hexdigest())
            (out/'body').write_bytes(body)
    except urllib.error.HTTPError as error:
        receipt.update(status=error.code,error='HTTP error; no error body retained')
    except Exception as error:
        receipt.update(error=type(error).__name__+': '+str(error))
    (out/'receipt.json').write_text(json.dumps(receipt,indent=2,sort_keys=True)+'\n')
    return receipt


if __name__=='__main__':
    os.umask(0o077)
    (ROOT/'public').mkdir(mode=0o700,exist_ok=True)
    print(json.dumps(get(sys.argv[1],sys.argv[2])))
