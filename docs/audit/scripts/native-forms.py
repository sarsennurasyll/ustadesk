import importlib.util,time,json
from pathlib import Path
s=importlib.util.spec_from_file_location('n',Path(__file__).with_name('native-ui.py'));n=importlib.util.module_from_spec(s);s.loader.exec_module(n)
assert n.tap('Register owner');n.screenshot('register-en-dark')
assert n.tap('Submit');n.screenshot('register-validation');observed={'registerValidation':n.labels()}
assert n.find('Recover password',4);n.screenshot('recovery-en-dark');observed['recovery']=n.labels()
assert n.tap('Reset password');n.screenshot('reset-en-dark');observed['reset']=n.labels()
assert n.tap('Accept invitation');n.screenshot('accept-en-dark');observed['accept']=n.labels()
assert n.find('Sign in',4)
f=json.loads((n.E/'private-fixture.json').read_text())
# Use real synthetic technician credentials, no token injection into the app.
for label,value in [('Email',f['technician']['user']['email']),('Password (12–128 characters)',f['password'])]:
    nodes=[x for x in n.ui() if x.get('class')=='android.widget.EditText' and x.get('content-desc')==label]
    assert nodes
    import re
    a,b,c,d=map(int,re.findall(r'\d+',nodes[0].get('bounds')))
    n.adb('shell','input','tap',(a+c)//2,(b+d)//2);n.adb('shell','input','text',value)
n.adb('shell','input','keyevent','4');assert n.tap('Submit');time.sleep(2)
assert n.tap('Customers');n.screenshot('technician-crm-forbidden');observed['technicianCRM']=n.labels()
assert n.tap('More');n.screenshot('technician-more');observed['technicianMore']=n.labels()
# Genuine process restart on the isolated emulator, preserving SecureStore.
n.adb('shell','am','force-stop','host.exp.exponent');n.adb('shell','am','start','-a','android.intent.action.VIEW','-d','exp://127.0.0.1:8084','-p','host.exp.exponent');time.sleep(5)
n.adb('shell','am','start','-W','-a','android.intent.action.VIEW','-d','exp://127.0.0.1:8084','-p','host.exp.exponent')
for _ in range(15):
    if n.tap('Ещё') or n.tap('More'):break
    time.sleep(1)
else:raise AssertionError('Cold process did not restore protected navigation')
observed['coldRestart']=n.labels()
assert any('Synthetic technician' in x[0] for x in observed['coldRestart'])
n.screenshot('cold-restart')
(n.E/'native-forms.json').write_text(json.dumps(observed,ensure_ascii=False,indent=2));print('PASS: native form modes, validation, technician policy and SecureStore cold restart executed')
