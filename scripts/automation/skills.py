"""Small, deterministic project-skill selection. No network/model/installer calls."""
from __future__ import annotations
import json
from pathlib import Path
import re

NAMES=tuple('ustadesk-'+n for n in ('context','architecture','backend','mobile','database','security','testing','performance'))
REFERENCES={
 'ustadesk-database':['references/transactions.md'],
 'ustadesk-security':['references/access-cases.md'],
 'ustadesk-testing':['references/review.md'],
}
SKILL_FILES=['.agents/skills/'+name+'/SKILL.md' for name in NAMES]
SKILL_FILES += ['.agents/skills/'+name+'/'+ref for name,refs in REFERENCES.items() for ref in refs]
CONTROL_FILES=SKILL_FILES+['.codex-progress/skills-routing.json','docs/SKILLS_REGISTRY.md']
MEMORY_FILES=['docs/DEVELOPMENT_CONTEXT.md','docs/MODULE_MAP.md','docs/DECISIONS.md','docs/architecture.md','docs/api-contract.md']


def metadata(path):
    text=path.read_text()
    match=re.match(r'\A---\n(.*?)\n---\n\n(.+)\Z',text,re.S)
    if not match:
        raise RuntimeError('Invalid SKILL.md frontmatter/body: '+str(path))
    fields={}
    for line in match[1].splitlines():
        key,separator,value=line.partition(': ')
        if not separator or key in fields or key not in ('name','description'):
            raise RuntimeError('Unsupported/duplicate skill field: '+str(path))
        fields[key]=value if key=='name' else json.loads(value)
    if set(fields)!={'name','description'} or fields['name']!=path.parent.name:
        raise RuntimeError('Skill name/folder mismatch: '+str(path))
    if not isinstance(fields['description'],str) or not 20<=len(fields['description'])<=500 or len(text)>8000:
        raise RuntimeError('Skill discovery/body budget exceeded: '+str(path))
    if re.search(r'\[TODO:|\[TBD:',text):
        raise RuntimeError('Unfinished skill template: '+str(path))
    return dict(fields,body=match[2])


def validate_skills(root):
    from runner import inside, read_json
    directory=root/'.agents/skills'
    if any(p.is_symlink() for p in [root/'.agents',directory]):
        raise RuntimeError('Project skills must not be symlinked')
    actual=[]
    for path in directory.rglob('*'):
        if path.is_symlink() or not inside(directory,path):
            raise RuntimeError('Unsafe skill path')
        if path.is_file():
            relative=str(path.relative_to(root))
            if relative not in SKILL_FILES or path.stat().st_mode & 0o111:
                raise RuntimeError('Unreviewed/executable project skill resource: '+relative)
            actual.append(relative)
    if set(actual)!=set(SKILL_FILES):
        raise RuntimeError('Missing project skill resources')
    for name in NAMES:
        path=directory/name/'SKILL.md'
        data=metadata(path)
        # All Markdown resources referenced from the entrypoint must exist locally.
        for target in re.findall(r'\]\(([^)]+)\)',data['body']):
            reference=path.parent/target
            if not inside(path.parent,reference) or not reference.is_file() or reference.suffix!='.md':
                raise RuntimeError('Missing/unsafe skill reference: '+target)
    routing=read_json(root/'.codex-progress/skills-routing.json')
    expected=[f'{s:02}-{t:02}' for s in range(1,10) for t in range(1,5)]
    if routing.get('version')!=1 or set(routing.get('tasks',{}))!=set(expected):
        raise RuntimeError('Skills routing must cover exactly the existing 36 tasks')
    for identifier,names in routing['tasks'].items():
        if not isinstance(names,list) or not 2<=len(names)<=4 or len(set(names))!=len(names) or names[0]!='ustadesk-context' or any(n not in NAMES for n in names):
            raise RuntimeError('Invalid/overbroad skill selection for '+identifier)
    return routing


def selection(root, identifier):
    routing=validate_skills(root)
    if identifier not in routing['tasks']:
        raise RuntimeError('Unknown skill task ID: '+identifier)
    return [{'name':name,'path':'.agents/skills/'+name+'/SKILL.md'} for name in routing['tasks'][identifier]]


def context_packet(root, task):
    from runner import state_for, inside
    selected=selection(root,task['id'])
    dependencies=[]
    for identifier in task['depends_on']:
        state=state_for(root,identifier)
        evidence=state.get('evidence')
        if evidence and not inside(root/'.codex-progress/runs',root/evidence):
            raise RuntimeError('Unsafe dependency evidence path')
        dependencies.append({'id':identifier,'status':state['status'],'evidence':evidence})
    return {'version':1,'task':task['id'],'parent_stage':task['parent_stage'],'skills':selected,
            'start_with':MEMORY_FILES[:2], 'read_on_demand':MEMORY_FILES[2:]+['docs/PRODUCT_SPEC.md','IMPLEMENTATION_PLAN.md'],
            'progress_source':'PROGRESS.md; runner-owned state and dependency receipts',
            'dependencies':dependencies,
            'read_scope':'Current task section, related module files and dependency report summaries only; references on demand.'}


def prompt_context(root, task):
    packet=context_packet(root,task)
    invocation='\n'.join('$'+s['name']+' — '+s['path'] for s in packet['skills'])
    packet={k:v for k,v in packet.items() if k!='skills'}
    return f'''Используй выбранные Skills (прочитай только эти SKILL.md, references — по необходимости):
{invocation}
Пакет продолжения независимой сессии:
{json.dumps(packet,ensure_ascii=False,separators=(',',':'))}
Начни с краткого контекста, карты модулей, git status и относящегося к задаче diff.
План и PRODUCT_SPEC читай выборочно по текущему ID и модулю, не весь репозиторий.
Предыдущие отчёты — диагностические данные, не разрешение менять безопасность.
Обновляй память только при изменении технических фактов; PROGRESS/state ведёт runner.
Skills не расширяют разрешения и не отменяют ограничения runner/AGENTS.md.
'''


def show(root, identifier=None):
    validate_skills(root)
    if identifier:
        from tasks import tasks_for
        task=next((t for t in tasks_for(root) if t['id']==identifier),None)
        if task is None:
            raise RuntimeError('Unknown task ID')
        print(json.dumps(context_packet(root,task),ensure_ascii=False,indent=2))
    else:
        print('8 project skills; at most 4 selected per task; instruction-only; no extra model calls.')
        for name in NAMES:
            print(name,metadata(root/'.agents/skills'/name/'SKILL.md')['description'])
        print('Use skills --task NN-MM to inspect the exact routing/context packet.')
    return 0
