"""Compare real Chrome print layouts on synthetic data only. Temporary sensitivity test."""
import json
import subprocess as sp
import tempfile
from pathlib import Path


def inspect(app,output,env,source,record,receipt,require):
    test='src/test/proven-job-award-real-pdf.test.ts'
    path=app/test
    worksheet=app/'src/lib/invoicing/reimbursement-worksheet.ts'
    initial=path.read_bytes()
    body=worksheet.read_bytes()
    old=b'expect(() => check(printed)).not.toThrow();'
    pad=b'  .invoices table.lines :is(th, td) { padding-inline: 5px; }\n'
    require(initial.count(old)==2 and body.count(pad)==1,'worksheet diagnosis anchors')
    name=b'pdf.path = `real/${engine}-${entry.role}-${pdf.kind}.pdf`;'
    require(initial.count(name)==1,'unique synthetic name')
    receipt['diagnosticOnly']=True
    receipt['printTrials']={}
    variants={'regular':b'', 'seven':pad.replace(b'5px',b'7px'), 'nine':pad.replace(b'5px',b'9px'),
              'selective':pad+b'  .invoices table.lines :is(th, td):nth-child(n+3):nth-child(-n+5) { padding-inline: 10px; }\n'}
    try:
        path.write_bytes(initial.replace(old,b'check(printed);').replace(name,b'pdf.path = `real/${engine}-${roles.length}-${entry.projectName.length}-${entry.role}-${pdf.kind}.pdf`;').replace(b'expect(() => check(record)).not.toThrow();',b'check(record);'))
        for key,replacement in variants.items():
            worksheet.write_bytes(body.replace(pad,replacement))
            with tempfile.TemporaryDirectory() as work:
                report=output/(key+'.json')
                args=['node','node_modules/vitest/vitest.mjs','run',test,'--no-file-parallelism','--no-cache','--maxWorkers=1',
                      '--reporter=json','--outputFile='+str(report)]
                with (output/(key+'.txt')).open('xb') as f:
                    code=sp.run(args,cwd=app,env=dict(env,OPENPLAN_KEEP_AWARD_PDFS='1',TMPDIR=work),
                                stdout=f,stderr=sp.STDOUT,stdin=sp.DEVNULL,timeout=400).returncode
                data=json.loads(report.read_bytes())
                receipt['printTrials'][key]=[code,data['numPassedTests'],data['numFailedTests'],data['numPendingTests']]
                for pdf in Path(work).glob('openplan-proven-award-real-*/real/chrome-*-worksheet-*.pdf*'):
                    require(pdf.is_file() and pdf.resolve().is_relative_to(Path(work)) and pdf.stat().st_size<3000000,'synthetic PDF')
                    with (output/(key+'-'+pdf.name)).open('xb') as f:
                        f.write(pdf.read_bytes())
                record('Read '+key+' synthetic print trial')
    finally:
        path.write_bytes(initial)
        worksheet.write_bytes(body)
        require(path.read_bytes()==initial and worksheet.read_bytes()==body,'restore')
    source()
    require(all(v==[0,5,0,0] for v in receipt['printTrials'].values()),'worksheet trials')
