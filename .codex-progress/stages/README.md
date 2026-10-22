# State

Initial 01.json … 09.json files contain pending, not completion claims.
Only the runner updates them atomically during a real run.
States: pending, running, retrying, verified, sync_pending, completed, failed, interrupted, blocked.
Each completion includes its run, attempt, verification evidence and confirmed GitHub SHA.
Publication journals are local-only in .codex-progress/github/NN.json; do not edit.
Never mark a stage complete by hand or from an agent session.
On resume historical evidence/artifacts are checked; the next unfinished stage
runs the cumulative regression. If all are completed, stage 09 is fully rechecked.
