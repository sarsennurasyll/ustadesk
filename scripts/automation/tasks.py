"""Version-2 work units layered on the original sequential Pipeline."""
from __future__ import annotations
import json
import hashlib
from pathlib import Path
import re
from runner import Pipeline, atomic, inside, read_json, stamp, stages_for, state_for, state_path, lock_info


def tasks_for(root):
    from github_sync import validate_subject
    data = read_json(root / '.codex-progress/tasks.json')
    tasks = data.get('tasks', [])
    if data.get('version') != 2 or len(tasks) != 36:
        raise RuntimeError('Expected task manifest version 2 with 36 tasks')
    expected = [f'{s:02}-{t:02}' for s in range(1, 10) for t in range(1, 5)]
    if [t['id'] for t in tasks] != expected:
        raise RuntimeError('Task IDs/order invalid')
    subjects = set()
    for index, task in enumerate(tasks):
        if task['parent_stage'] != task['id'][:2] or task['depends_on'] != ([expected[index-1]] if index else []):
            raise RuntimeError('Invalid task dependencies/parent: ' + task['id'])
        validate_subject(task['commit'])
        if task['commit'] in subjects:
            raise RuntimeError('Duplicate commit description')
        subjects.add(task['commit'])
        if not task['criteria'] or not task['checks'] or task['min_acceptance_tests'] < 4 or not task.get('result'):
            raise RuntimeError('Task lacks mandatory acceptance criteria')
        if task.get('state_file')!='.codex-progress/tasks/'+task['id']+'.json':
            raise RuntimeError('Task lacks its own state file')
        for relative in task['files']:
            if Path(relative).is_absolute() or not inside(root, root / relative):
                raise RuntimeError('Unsafe task artifact')
    return tasks


def assert_artifacts(root, tasks):
    for task in tasks:
        for relative in task['files']:
            path = root / relative
            if not inside(root, path) or path.is_symlink() or not path.is_file() or not path.stat().st_size:
                raise RuntimeError('Missing/unsafe task artifact: ' + relative)
        for module in task['modules']:
            path = root / 'services/api/src/modules' / module
            if not inside(root, path) or path.is_symlink() or not any(p.stat().st_size for p in path.rglob('*.js') if p.is_file()):
                raise RuntimeError('Missing task module: ' + module)


def assert_task_reports(root, tasks, evidence):
    from verify import assert_test_report
    # Check every suite individually; aggregate totals cannot hide a missing suite.
    minimum = sum(t['min_acceptance_tests'] for t in tasks)
    path = evidence / 'tasks.json'
    assert_test_report(path, minimum)
    results = read_json(path)['testResults']
    for task in tasks:
        suffix = '/tests/tasks/task-' + task['id'] + '.test.js'
        rows = [r for r in results if str(r.get('name','')).replace('\\','/').endswith(suffix)]
        if len(rows) != 1 or len(rows[0].get('assertionResults',[])) < task['min_acceptance_tests']:
            raise RuntimeError('Missing/too few assertions for task ' + task['id'])


class TaskPipeline(Pipeline):
    def __init__(self, root, tasks, *args, **kwargs):
        super().__init__(root, tasks, *args, **kwargs)
        self.main_stages = stages_for(root)
        self.task_map = {t['id']:t for t in tasks}
        self.last_message = ''

    def acquire(self):
        super().acquire()
        atomic(self.directory / 'run-result.json', {'run_id':self.run_id,'status':'running','started_at':stamp()})

    def log(self, message):
        self.last_message = message
        super().log(message)

    def update(self, identifier, result, reason='', **extra):
        # Same durable transitions, attempts, history and PROGRESS append as v1.
        super().update(identifier, result, reason, **extra)
        state = state_for(self.root, identifier)
        state.update(version=2, parent_stage=identifier[:2])
        atomic(state_path(self.root, identifier), state)
        if result in ('failed','blocked','interrupted','sync_pending'):
            with (self.directory / 'error.log').open('a') as stream:
                stream.write(f'{stamp()} {identifier} {result}: {reason}; evidence={state.get("evidence", "")}\n')
        atomic(self.directory / 'run-result.json', self.run_summary('running'))
        if result == 'completed':
            self.rollup(identifier[:2])

    def run_summary(self, result):
        current = state_for(self.root, self.current_stage) if self.current_stage else {}
        receipts = [state_for(self.root,t['id']) for t in self.stages
                    if state_for(self.root,t['id']).get('github',{}).get('remote_confirmed')]
        return {'version':2,'run_id':self.run_id,'status':result,'updated_at':stamp(),
                'stage':self.current_stage[:2] if self.current_stage else None,'task':self.current_stage,
                'reason':current.get('reason') if result == 'running' else self.last_message,
                'last_successful_commit':receipts[-1]['github']['commit'] if receipts else None,
                'push_status': 'confirmed' if current.get('status')=='completed' else current.get('status','not_started'),
                'error_log':str(self.directory / 'error.log')}

    def rollup(self, parent):
        children = [state_for(self.root,t['id']) for t in self.stages if t['parent_stage']==parent]
        if not children:
            return
        old = state_for(self.root, parent)
        # A legacy completed record is retained intact, not converted to v2 evidence.
        if old['status']=='completed' and not old.get('granular'):
            return
        completed = all(s['status']=='completed' for s in children)
        result = 'completed' if completed else 'running'
        if old.get('granular') and old.get('status')==result:
            return
        entry = {'at':stamp(),'run_id':self.run_id,'status':result,'reason':'Aggregated from confirmed task states'}
        old['history'].append(entry)
        old.update(entry, version=2,granular=True,tasks=[t['id'] for t in self.stages if t['parent_stage']==parent])
        if completed:
            old['github'] = children[-1]['github']
            old['evidence'] = children[-1]['evidence']
        atomic(state_path(self.root,parent),old)

    def legacy_helper(self):
        legacy = Pipeline(self.root,self.main_stages,self.stage_timeout,self.verify_timeout)
        legacy.run_id,legacy.directory,legacy.github = self.run_id,self.directory,self.github
        legacy.stop_requested = self.stop_requested
        return legacy

    def resume_publications(self):
        # Recover old prepared/committed/pushed transactions before any v2 work.
        legacy = self.legacy_helper()
        for stage in self.main_stages:
            state = state_for(self.root,stage['id'])
            if state.get('granular'):
                continue
            path = state_path(self.root,stage['id'])
            backup = self.root / '.codex-progress/migration-backup/stages' / path.name
            if path.exists() and not backup.exists():
                if backup.parent.is_symlink() or not inside(self.root,backup):
                    raise RuntimeError('Unsafe migration backup')
                atomic(backup,state)
            if state['status'] in ('verified','sync_pending'):
                self.current_stage = stage['id']+'-01'
                if self.github.reverify_if_uncommitted(stage['id'],state.get('verified_snapshot','')):
                    legacy.update(stage['id'],'interrupted','Source changed before legacy commit; preserve and reverify in subtasks.')
                    state = state_for(self.root,stage['id'])
                else:
                    legacy.validate_completion(stage,state)
                    try:
                        legacy.publish_stage(stage,state)
                    except (OSError,RuntimeError,ValueError) as exc:
                        legacy.update(stage['id'],'sync_pending',str(exc))
                        raise
                    state = state_for(self.root,stage['id'])
            if state['status']=='completed':
                # Require actual old gates and remote receipt, not only a status bit.
                self.current_stage = stage['id']+'-01'
                self.confirming_completed = True
                legacy.validate_completion(stage,state)
                self.github.confirm_completed(stage,state.get('github',{}))
                self.confirming_completed = False
                for task in self.stages:
                    if task['parent_stage']==stage['id'] and state_for(self.root,task['id'])['status']!='completed':
                        self.update(task['id'],'completed','Imported independently verified legacy stage; no duplicate development/commit.',
                                    evidence=state['evidence'],github=state['github'],inherited_stage=stage['id'])
            elif state.get('evidence'):
                first = stage['id']+'-01'
                task_state = state_for(self.root,first)
                if task_state['status']=='pending' and not task_state.get('legacy_stage_evidence'):
                    task_state['legacy_stage_evidence']=state['evidence']
                    atomic(state_path(self.root,first),task_state)
        self.current_stage = None
        super().resume_publications()
        # Repair a crash after completed task state but before aggregate stage write.
        for stage in self.main_stages:
            if any(state_for(self.root,t['id'])['status']=='completed' for t in self.stages if t['parent_stage']==stage['id']):
                self.rollup(stage['id'])

    def publish_stage(self, task, state):
        self.dependencies(task)
        super().publish_stage(task,state)

    def dependencies(self, task):
        for dependency in task['depends_on']:
            if state_for(self.root,dependency)['status']!='completed':
                raise RuntimeError('Unconfirmed task dependency: '+dependency)

    def prompt(self, task, attempt_number, previous):
        from skills import prompt_context
        self.dependencies(task)
        legacy_evidence=state_for(self.root,task['id']).get('legacy_stage_evidence','нет')
        parent=self.main_stages[int(task['parent_stage'])-1]
        return f'''Реализуй только подзадачу {task['id']} — {task['title']} в UstaDesk.
Родительский этап {parent['id']} — {parent['title']}; попытка {attempt_number}.
Прочитай AGENTS.md и следуй пакету продолжения:
{prompt_context(self.root,task)}
docs/stages/{parent['id']}.md и предыдущие отчёты читай только по текущей задаче/зависимостям.
Сохрани и продолжи существующие результаты. Диагностика текущей работы: {previous or 'нет'}.
Отчёты старого формата для повторного использования: {legacy_evidence}.
Результат и критерии готовности:
{chr(10).join('- '+c for c in task['criteria'])}
Артефакты: {json.dumps(task['files'],ensure_ascii=False)}.
Зависимости уже подтверждены: {json.dumps(task['depends_on'])}.
Обязательные независимые gates: {', '.join(task['checks'])}.
Напиши tests/tasks/task-{task['id']}.test.js: минимум {task['min_acceptance_tests']} настоящих behavioural assertions;
все прежние task suites сохраняются и проходят. Unit tests обязательны с первой задачи,
integration с 01-02, Expo export с 01-03, Vite build с 07-03. Root Vitest должен включать tests/tasks.
На NN-04 дополнительно выполни ВСЕ исходные критерии родительского этапа из плана и
создай tests/acceptance/stage-{parent['id']}.test.js (минимум {parent['min_acceptance_tests']} assertions).
На ранних подзадачах не требуются будущие функции; partial files не объявляй завершёнными.
Обнови docs/stages/{parent['id']}.md, а с 01-02 — docs/openapi.json. Реальные API/DB, tenant/RBAC,
ru/kk/en, API contracts и инварианты из плана обязательны. Проверяй реализацию, исправляй причину сбоя.
ENV предоставляет runner: DATABASE_URL(dev), TEST_DATABASE_URL(выделенная localhost test DB), S3/SMTP/JWT.
Не печатай secrets, не копируй runtime.env. Только additive migrations: никаких reset/drop/truncate/удалений.
Никогда не используй DATABASE_URL или TEST_DATABASE_URL как shadow database: Prisma пересоздаёт её схему.
Runner не предоставляет disposable shadow DB; --shadow-database-url и migrate dev запрещены.
Для генерации SQL используй migrate diff --from-schema-datamodel <предыдущая схема из Git в tmp>
--to-schema-datamodel services/api/prisma/schema.prisma --script, без URL и подключения к БД.
Применение — только migrate deploy; P3005/утрата migration history требуют остановки, не baseline из агента.
Только текущий репозиторий и workspace-write; никакого вложенного Codex и внешних MCP/сообщений/deploy.
Не редактируй automation/verifiers/criteria/state/PROGRESS.md. Не выполняй git add/commit/push;
публикацию делает runner после gates только в codex/ustadesk-development.
Плановый subject после успешных проверок: {task['commit']}.
Если реальные изменения не соответствуют этому результату, верни incomplete/blocked с причиной;
не объявляй неготовую функцию готовой. При остановке сохрани частичную работу, не начинай следующую задачу.
Верни строгий JSON: stage="{parent['id']}", task="{task['id']}", status, summary,
changed_files, checks, limitations, next_steps. Device/native/external непроверенные пункты указать честно.
'''

    def exec_args(self, attempt):
        from skills import validate_skills
        validate_skills(self.root)
        args=super().exec_args(attempt)
        args[args.index('--output-schema')+1]=str(self.root/'.codex-progress/task-report.schema.json')
        return args

    def validate_report(self, path, identifier):
        if '-' not in identifier:
            return super().validate_report(path,identifier)
        report=read_json(path)
        schema=read_json(self.root/'.codex-progress/task-report.schema.json')
        if set(report)!=set(schema['required']) or report.get('stage')!=identifier[:2] or report.get('task')!=identifier:
            raise ValueError('Wrong/missing task report fields or identity')
        if report.get('status') not in ('completed','blocked','incomplete') or not isinstance(report.get('summary'),str) or not report['summary'].strip():
            raise ValueError('Invalid task status/summary')
        for key in ('changed_files','checks','limitations','next_steps'):
            if not isinstance(report[key],list) or any(not isinstance(x,str) for x in report[key]):
                raise ValueError('Invalid task report list')
        for relative in report['changed_files']:
            if not inside(self.root,self.root/relative):
                raise ValueError('Changed file outside repository')
        return report

    def verification_args(self, task, evidence):
        args=super().verification_args(task,evidence)
        args[args.index(str(self.root/'scripts/automation/verify.py'))]=str(self.root/'scripts/automation/verify_tasks.py')
        args[args.index('--stage')]='--task'
        return args

    def validate_completion(self, task, state):
        try:
            return self.saved_completion(task,state)
        except (OSError,RuntimeError,ValueError) as exc:
            if state['status']=='completed':
                # A missing/corrupt historical proof stops the run. It must not
                # turn a published task back into a development job on next run.
                self.confirming_completed=True
            raise

    def saved_completion(self, task, state):
        if state.get('inherited_stage'):
            parent=state['inherited_stage']
            if parent!=task['parent_stage']:
                raise RuntimeError('Legacy task parent mismatch')
            return self.legacy_helper().validate_completion(self.main_stages[int(parent)-1],state)
        from verify import assert_test_report
        evidence=self.root/state.get('evidence','')
        if not inside(self.root/'.codex-progress/runs',evidence):
            raise RuntimeError('Unsafe task evidence')
        report=self.validate_report(evidence/'report.json',task['id'])
        if read_json(evidence/'exit.json').get('codex_exit')!=0:
            raise RuntimeError('Task lacks a successful Codex result')
        if report['status'] != 'completed':
            # An explicitly requested runner recheck may recover an implementation
            # whose original model report was blocked by a verifier defect. Keep
            # that original report intact; bind real new gates to protected state.
            receipt_path = evidence / 'reverification.json'
            if report['status'] != 'blocked' or receipt_path.is_symlink() or not receipt_path.is_file():
                raise RuntimeError('Task lacks a successful Codex result or independent recovery')
            digest = hashlib.sha256(receipt_path.read_bytes()).hexdigest()
            if state.get('independent_recovery_sha256') != digest:
                raise RuntimeError('Independent recovery receipt is not bound to protected task state')
            receipt = read_json(receipt_path)
            if (receipt.get('operation') != 'independent-blocked-task-recovery' or receipt.get('task') != task['id']
                    or receipt.get('passed') is not True or receipt.get('verified_snapshot') != state.get('verified_snapshot')
                    or receipt.get('report_sha256') != hashlib.sha256((evidence/'report.json').read_bytes()).hexdigest()
                    or receipt.get('verification_sha256') != hashlib.sha256((evidence/'verification/result.json').read_bytes()).hexdigest()):
                raise RuntimeError('Independent recovery does not match the original report and new gates')
        result=read_json(evidence/'verification/result.json')
        if result.get('stage')!=task['id'] or result.get('passed') is not True:
            raise RuntimeError('Task lacks independent verification')
        # Legacy inherited tasks have stage suites, not invented task suites.
        previous=[t for t in self.stages if t['id']<=task['id'] and not state_for(self.root,t['id']).get('inherited_stage')]
        assert_artifacts(self.root,previous)
        assert_task_reports(self.root,previous,evidence/'verification')
        assert_test_report(evidence/'verification/unit.json',1)
        if task['id']!='01-01':
            assert_test_report(evidence/'verification/integration.json',1)
        if task['id'].endswith('04'):
            parent=self.main_stages[int(task['parent_stage'])-1]
            # Full verifier evidence is nested; retain original report/exit in parent.
            assert_artifacts(self.root,[{'files':parent['files'],'modules':parent['modules']}])
            full=evidence/'verification/full-stage'
            full_result=read_json(full/'result.json')
            if full_result.get('passed') is not True or full_result.get('stage')!=parent['id']:
                raise RuntimeError('Missing original full-stage gate result')
            for label,min_count in [('unit',1),('integration',1),('acceptance',sum(s['min_acceptance_tests'] for s in self.main_stages[:int(parent['id'])]))]:
                assert_test_report(full/(label+'.json'),min_count)
        return True

    def finish_run(self, overall):
        # Called by the original finally while its lock is still held.
        try:
            summary=self.run_summary(overall)
        except (OSError,RuntimeError,ValueError,KeyError) as exc:
            summary={'version':2,'run_id':self.run_id,'status':'failed','task':self.current_stage,
                     'reason':self.last_message+'; unable to read state: '+str(exc),
                     'error_log':str(self.directory/'error.log')}
        summary['ended_at']=stamp()
        atomic(self.directory/'run-result.json',summary)
        if overall!='completed' and not (self.directory/'error.log').exists():
            (self.directory/'error.log').write_text(self.last_message+'\nSee runner.log, preflight.json and the current attempt logs.\n')


def task_status(root):
    tasks=tasks_for(root)
    active,info=lock_info(root)
    states=[state_for(root,t['id']) for t in tasks]
    done=sum(s['status']=='completed' for s in states)
    current=next((t for t,s in zip(tasks,states) if s['status']!='completed'),tasks[-1])
    latest=root/'.codex-progress/LATEST'
    run={}
    if latest.exists():
        directory=Path(latest.read_text().strip())
        if not inside(root/'.codex-progress/runs',directory):
            raise RuntimeError('Unsafe latest run path')
        if (directory/'run-result.json').exists():
            run=read_json(directory/'run-result.json')
    last_state=run.get('status','not_started')
    if last_state=='running' and not active:
        last_state='interrupted (lock released without final receipt; work preserved)'
    receipts=[s['github'] for s in states if s['status']=='completed' and s.get('github',{}).get('remote_confirmed')]
    print('UstaDesk — '+('RUNNING' if active else 'not running'))
    print('Current stage:',current['parent_stage'],stages_for(root)[int(current['parent_stage'])-1]['title'])
    print('Current task:',current['id'],current['title'])
    print(f'Completed: {done}/36; Remaining: {36-done}')
    print('Last run:',last_state,run.get('run_id',info.get('run_id','—')))
    print('Last successful commit:',receipts[-1]['commit'] if receipts else '—')
    state=state_for(root,current['id'])
    print('GitHub push:', 'confirmed' if state['status']=='completed' else 'pending (existing local commit retained)' if state['status']=='sync_pending' else 'not yet confirmed')
    print('Stop reason:',run.get('reason') or state.get('reason') or '—')
    print('Error log:',run.get('error_log','—'))
    for task,s in zip(tasks,states):
        print(task['id'],s['status'],task['title'])
    return 0
