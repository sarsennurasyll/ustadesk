"""Real Chromium browser checks; all capabilities remain in ignored private fixtures."""
import json,re,time
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path.cwd();evidence=root/'.codex-progress/tmp/audit-20261024';shots=root/'docs/audit/assets/screenshots'
f=json.loads((evidence/'private-fixture.json').read_text());token=f['tracking']['token']
results={'checks':[],'screenshots':[],'console_errors':[],'metrics':[]}
def record(name,passed=True,**extra):results['checks'].append({'check':name,'passed':passed,**extra})
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless=True,chromium_sandbox=True)
 context=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce')
 page=context.new_page();page.on('pageerror',lambda error:results['console_errors'].append(re.sub('[a-f0-9]{64}','[capability]',str(error))))
 for width,label in [(390,'mobile'),(1280,'desktop')]:
  page.set_viewport_size({'width':width,'height':844})
  for theme in ['light','dark']:
   page.emulate_media(color_scheme=theme)
   response=page.goto('http://127.0.0.1:4173'+f['tracking']['url']);page.wait_for_selector('section h2')
   record('tracking-browser-loaded',response.status==200,width=width,theme=theme)
   for locale in ['ru','kk','en']:
    page.locator('header select').select_option(locale)
    assert page.locator('section').count()>=6
    assert page.locator('body').inner_text().find(f['order']['number'])>=0
    assert page.locator('img[onerror]').count()==0
    assert not page.evaluate('Boolean(window.__auditXss)')
    overflow=page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
    record('portal-overflow-and-xss',not overflow,width=width,locale=locale,theme=theme)
    name=f'portal-{label}-{theme}-{locale}.png';page.screenshot(path=str(shots/name),full_page=True);results['screenshots'].append(name)
    results['metrics'].append(page.evaluate('''() => ({width:innerWidth,lang:document.documentElement.lang,theme:matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light',h1:getComputedStyle(document.querySelector('h1')).fontSize,body:getComputedStyle(document.body).fontSize,buttons:[...document.querySelectorAll('button,select')].map(e=>({height:e.getBoundingClientRect().height,color:getComputedStyle(e).color,background:getComputedStyle(e).backgroundColor}))})'''))
 record('public-private-note-absent','PRIVATE_AUDIT_SENTINEL' not in page.locator('body').inner_text())
 page.set_viewport_size({'width':390,'height':844});page.emulate_media(color_scheme='light')
 decisions=[];page.on('request',lambda request:decisions.append(request.method) if request.url.endswith('/decision') else None)
 page.goto('http://127.0.0.1:4173'+f['approval']['url']);page.wait_for_selector('form')
 assert page.locator('form button').is_disabled();assert not decisions
 record('approval-get-is-read-only-and-confirmation-required')
 page.screenshot(path=str(shots/'approval-before.png'),full_page=True)
 page.locator('input[type=checkbox]').check();page.locator('form button').click();page.wait_for_function("!document.querySelector('form')")
 assert decisions==['POST'];record('approval-explicit-browser-post-once')
 page.screenshot(path=str(shots/'approval-after.png'),full_page=True)
 page.reload();page.wait_for_function("document.querySelector('section') && !document.querySelector('form')")
 assert decisions==['POST'];record('approval-reload-does-not-repeat-decision')
 page.goto('http://127.0.0.1:4173/tracking/'+'0'*64);page.wait_for_timeout(500)
 assert page.locator('section').count()==0;record('invalid-tracking-hides-data')
 page.screenshot(path=str(shots/'portal-unavailable.png'),full_page=True)
 page.goto('http://127.0.0.1:4173'+f['tracking']['url']);page.wait_for_selector('section h2')
 context.set_offline(True);page.get_by_role('button').first.click();page.wait_for_timeout(800)
 record('offline-refresh-clears-stale-capability',page.locator('section').count()==0)
 page.screenshot(path=str(shots/'portal-offline.png'),full_page=True);context.set_offline(False)
 page.get_by_role('button').first.click();page.wait_for_selector('section h2');record('portal-network-recovery')
 browser.close()
(evidence/'portal-browser.json').write_text(json.dumps(results,indent=2,ensure_ascii=False))
assert all(check['passed'] for check in results['checks'])
print('PASS:',len(results['checks']),'real browser checks;',len(results['screenshots'])+4,'screenshots')
