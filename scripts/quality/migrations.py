"""PostgreSQL migration safety, including the immutable reviewed ledger trigger."""
import hashlib
import re
from common import GateFailure, require

def migration_tokens(sql):
    """Lex PostgreSQL SQL; keep literal/identifier boundaries, omit comments."""
    i = 0
    while i < len(sql):
        if sql[i].isspace():
            i += 1
        elif sql.startswith('--', i):
            end = re.search(r'[\r\n]', sql[i + 2:])
            i = i + 2 + end.start() if end else len(sql)
        elif sql.startswith('/*', i):
            depth = 1
            i += 2
            while i < len(sql) and depth:
                if sql.startswith('/*', i): depth += 1; i += 2
                elif sql.startswith('*/', i): depth -= 1; i += 2
                else: i += 1
            require(depth == 0, 'Unterminated SQL block comment')
        elif sql[i] in "'\"" or (sql[i:i + 1].upper() == 'E' and sql[i + 1:i + 2] == "'"):
            escape = sql[i] not in "'\""
            if escape: i += 1
            quote = sql[i]
            i += 1
            while i < len(sql):
                if escape and sql[i] == '\\': i += 2
                elif sql[i] == quote:
                    if sql[i + 1:i + 2] == quote: i += 2
                    else: i += 1; break
                else: i += 1
            else:
                raise GateFailure('Unterminated SQL quoted value')
            yield ('IDENT' if quote == '"' else 'LITERAL', '')
        elif sql[i] == '$' and (tag := re.match(r'\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$', sql[i:])):
            delimiter = tag.group()
            end = sql.find(delimiter, i + len(delimiter))
            require(end >= 0, 'Unterminated SQL dollar-quoted value')
            i = end + len(delimiter)
            yield ('LITERAL', '')
        elif sql[i].isalpha() or sql[i] == '_':
            start = i
            i += 1
            while i < len(sql) and (sql[i].isalnum() or sql[i] in '_$'): i += 1
            yield ('WORD', sql[start:i].upper())
        else:
            yield ('SYMBOL', sql[i])
            i += 1

# Explicit maintenance review of the ENTIRE immutable SQL file, not a general
# exception for functions/triggers. Any byte change requires a new review.
# This migration only creates three ledger tables, indexes, restrictive FKs and
# bounds; its trigger function always RAISEs 23514, with no writes/dynamic SQL,
# SECURITY DEFINER, or external effects. Three BEFORE UPDATE OR DELETE triggers
# reject changes to Payment, Refund and RepairDiscount. Existing data is untouched.
REVIEWED_MIGRATIONS = {
    '202610230014_payments': '64eb84b46e4f6ef1df62aa68a05d2675c9e9f7bd544d88fdf9fb8fa64f5f151d',
}


def assert_safe_migrations(migrations):
    for path in migrations:
        data = path.read_bytes()
        reviewed = REVIEWED_MIGRATIONS.get(path.parent.name) if path.name == 'migration.sql' else None
        if reviewed:
            require(hashlib.sha256(data).hexdigest() == reviewed,
                    'Reviewed migration checksum changed; manual review required: ' + str(path))
            continue
        statement = []
        tokens = list(migration_tokens(data.decode())) + [('SYMBOL', ';')]
        for token in tokens:
            if token != ('SYMBOL', ';'):
                statement.append(token)
                continue
            words = [value if kind == 'WORD' else None for kind, value in statement]
            head = [word for word in words[:5] if word is not None]
            # Opaque executable bodies cannot be treated as harmless string data.
            opaque = bool(head and head[0] in {'DO', 'CALL', 'EXECUTE', 'PREPARE'})
            opaque |= bool(head and head[0] == 'CREATE' and any(w in {'FUNCTION', 'PROCEDURE'} for w in head[1:4]))
            opaque |= bool(head and head[0] == 'SET' and 'STANDARD_CONFORMING_STRINGS' in words)
            require(not opaque and ('SYMBOL', '\\') not in statement,
                    'Procedural/dynamic SQL requires manual review: ' + str(path))
            ddl = words[:2] == ['ALTER', 'TABLE'] or (head and head[0] == 'CREATE' and 'TABLE' in head[1:4])
            for index, word in enumerate(words):
                if word not in {'DROP', 'TRUNCATE', 'DELETE'}:
                    continue
                safe_fk = (word == 'DELETE' and ddl and index > 0 and words[index - 1] == 'ON'
                    and 'REFERENCES' in words[:index - 1]
                    and (words[index + 1:index + 2] == ['RESTRICT'] or words[index + 1:index + 3] == ['NO', 'ACTION']))
                require(safe_fk, 'Non-additive/destructive SQL is not allowed in automatic migrations: ' + str(path))
            statement = []
