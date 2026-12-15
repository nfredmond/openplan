"""Temporary isolated readback of synthetic Poppler text on a failing test run."""
import json
import subprocess as sp
import tempfile
from pathlib import Path


def inspect(app,output,env,source,record,receipt,require):
    test='src/test/proven-job-award-real-pdf.test.ts'
    path=app/test
    initial=path.read_bytes()
    old=b'expect(() => check(printed)).not.toThrow();'
    require(initial.count(old)==2,'worksheet diagnosis anchors')
    try:
        name=b'pdf.path = `real/${engine}-${entry.role}-${pdf.kind}.pdf`;'
        require(initial.count(name)==1,'unique synthetic name')
        path.write_bytes(initial.replace(old,b'check(printed);').replace(name,b'pdf.path = `real/${engine}-${roles.length}-${entry.role}-${pdf.kind}.pdf`;'))
        with tempfile.TemporaryDirectory() as work:
            report=output/'baseline.json'
            args=['node','node_modules/vitest/vitest.mjs','run',test,'--no-file-parallelism','--maxWorkers=1',
                  '--reporter=json','--outputFile='+str(report),'-t','honest variations|splits across']
            with (output/'baseline.txt').open('xb') as f:
                code=sp.run(args,cwd=app,env=dict(env,OPENPLAN_KEEP_AWARD_PDFS='1',TMPDIR=work),
                            stdout=f,stderr=sp.STDOUT,stdin=sp.DEVNULL,timeout=400).returncode
            data=json.loads(report.read_bytes())
            receipt['diagnosticOnly']=True
            receipt['pdfFailures']=data['numFailedTests']
            for pdf in Path(work).glob('openplan-proven-award-real-*/real/chrome-*-worksheet-*.pdf*'):
                require(pdf.is_file() and pdf.resolve().is_relative_to(Path(work)) and pdf.stat().st_size<3000000,'synthetic PDF')
                with (output/pdf.name).open('xb') as f:
                    f.write(pdf.read_bytes())
    finally:
        path.write_bytes(initial)
        require(path.read_bytes()==initial,'restore')
    source()
    record('Read synthetic worksheet diagnostics')
    require(code==0 and data['numPassedTests']==2,'worksheet reproduction')
