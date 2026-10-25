"""Independent instruction-only project-skill validation. No network/model/installer calls."""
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
    from common import inside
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
    return {'names': list(NAMES), 'instruction_only': True}
