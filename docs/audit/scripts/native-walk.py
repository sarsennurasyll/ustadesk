import importlib.util, time, json
from pathlib import Path
spec=importlib.util.spec_from_file_location('native',Path(__file__).with_name('native-ui.py'));n=importlib.util.module_from_spec(spec);spec.loader.exec_module(n)
observed={}
for i in range(7):
    n.screenshot(f'order-reverse-{i}');observed[f'order-reverse-{i}']=n.labels();n.swipe(False)
for label,name in [('Клиенты','customers'),('Склад','inventory'),('Ещё','more')]:
    assert n.tap(label);time.sleep(1);n.screenshot(name);observed[name]=n.labels()
    for i in range(6 if label=='Ещё' else 2):
        n.swipe();n.screenshot(f'{name}-scroll-{i}');observed[f'{name}-scroll-{i}']=n.labels()
(n.E/'native-walk.json').write_text(json.dumps(observed,ensure_ascii=False,indent=2))
print('Native views captured:',len(observed))
