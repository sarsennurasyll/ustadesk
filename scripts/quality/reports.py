"""Validate actual Vitest assertions; success flags alone are insufficient."""
from common import read_json, require

def assert_test_report(path, minimum):
    report = read_json(path)
    require(report.get('success') is True, 'Vitest success != true: ' + str(path))
    require(report.get('numTotalTests', 0) >= minimum, 'Too few tests: ' + str(path))
    for key in ['numFailedTests', 'numPendingTests', 'numTodoTests', 'numFailedTestSuites']:
        require(report.get(key, 0) == 0, 'Failed/skipped/todo tests: ' + key)
    assertions = [a for result in report.get('testResults', []) for a in result.get('assertionResults', [])]
    require(len(assertions) >= minimum, 'No actual Vitest assertions')
    require(all(a.get('status') == 'passed' for a in assertions), 'Non-passed assertion in ' + str(path))
    require(report.get('numPassedTests') == report.get('numTotalTests'), 'Not every test passed')
    return len(assertions)


def assert_baseline_suites(path):
    """Preserve all 36 task and nine stage behavioral regression suites."""
    report = read_json(path)
    stage_minima = [4, 12, 10, 14, 10, 16, 10, 12, 12]
    expected = {f'/tests/tasks/task-{stage:02}-{task:02}.test.js': 4
                for stage in range(1, 10) for task in range(1, 5)}
    expected.update({f'/tests/acceptance/stage-{stage:02}.test.js': minimum
                     for stage, minimum in enumerate(stage_minima, 1)})
    for suffix, minimum in expected.items():
        rows = [r for r in report.get('testResults', []) if str(r.get('name', '')).replace(chr(92), '/').endswith(suffix)]
        require(len(rows) == 1 and len(rows[0].get('assertionResults', [])) >= minimum,
                'Missing/too few actual baseline cases: ' + suffix)
