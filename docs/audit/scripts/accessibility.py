"""Real local browser axe checks. Store findings without page capabilities/HTML."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path.cwd();e=root/'.codex-progress/tmp/audit-20261024';f=json.loads((e/'private-fixture.json').read_text());results=[]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless=True,chromium_sandbox=True)
    for theme in ['light','dark']:
        context=browser.new_context(viewport={'width':390,'height':844},color_scheme=theme)
        page=context.new_page();page.goto('http://127.0.0.1:4173'+f['tracking']['url']);page.wait_for_selector('section h2')
        page.add_script_tag(path=str(root/'.codex-progress/cache/audit-a11y/node_modules/axe-core/axe.min.js'))
        for locale in ['ru','kk','en']:
            page.locator('select').select_option(locale)
            report=page.evaluate("""async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return {violations:r.violations.map(x=>({id:x.id,impact:x.impact,help:x.help,nodes:x.nodes.map(n=>({target:n.target,failureSummary:n.failureSummary}))})),passes:r.passes.length,incomplete:r.incomplete.map(x=>({id:x.id,help:x.help,nodes:x.nodes.length}))}}""")
            results.append({'theme':theme,'locale':locale,**report})
        page.keyboard.press('Tab');results[-1]['keyboardFocusTag']=page.evaluate('document.activeElement.tagName')
        context.close()
    browser.close()
(e/'accessibility.json').write_text(json.dumps(results,indent=2,ensure_ascii=False));print('Axe:',len(results),'real rendered views;',sum(len(x['violations']) for x in results),'violations, with incomplete checks recorded')
