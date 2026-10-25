"""Migration-policy regressions: parse SQL only; never execute destructive SQL."""
from pathlib import Path
import re
import tempfile
import unittest
import migrations as verify


ROOT = Path(__file__).resolve().parents[2]


class MigrationPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / '.local/tmp/quality-tests', prefix='sql-policy-')
        self.path = Path(self.temp.name) / 'migration.sql'

    def tearDown(self):
        self.temp.cleanup()

    def check(self, sql):
        self.path.write_text(sql)
        verify.assert_safe_migrations([self.path])

    def reject(self, statements):
        for sql in statements:
            with self.subTest(sql=sql), self.assertRaises(verify.GateFailure):
                self.check(sql)

    def foreign_key(self, action):
        return 'ALTER TABLE child ADD CONSTRAINT fk FOREIGN KEY (parent_id) REFERENCES parent(id) ON DELETE ' + action + ';'

    def test_current_owner_auth_migration_reproduces_old_false_positive_and_passes(self):
        path = ROOT / 'services/api/prisma/migrations/202610230001_owner_auth/migration.sql'
        sql = path.read_text()
        self.assertEqual(sql.upper().count('ON DELETE RESTRICT'), 3)
        self.assertIsNotNone(re.search(r'\b(?:DROP|TRUNCATE|DELETE)\b', sql, re.I))
        verify.assert_safe_migrations([path])

    def test_restrict_foreign_key_is_safe(self):
        self.check(self.foreign_key('RESTRICT'))

    def test_no_action_foreign_key_is_safe(self):
        self.check(self.foreign_key('NO ACTION'))

    def test_keyword_case_whitespace_and_comments_in_fk(self):
        self.check('alter table child add foreign key (id) references parent(id) '
                   'oN /* safe FK */ dElEtE\n nO -- safe action\n aCtIoN on update cascade;')

    def test_create_table_and_inline_foreign_keys(self):
        self.check('CREATE TABLE child (id int REFERENCES parent(id) ON DELETE NO ACTION, '
                   'other_id int, FOREIGN KEY (other_id) REFERENCES parent(id) ON DELETE RESTRICT);')

    def test_comments_and_nested_block_comments_are_not_sql_commands(self):
        self.check('-- DELETE FROM customer;\rCREATE TABLE sample (id int); '
                   '/* DROP TABLE sample; /* nested DELETE FROM sample; */ TRUNCATE sample; */')

    def test_quoted_identifiers_are_not_keywords(self):
        self.check('CREATE TABLE "DROP" ("DELETE" text, "TRUNCATE" text, "a""DROP" text);')

    def test_string_literals_and_comment_markers_inside_them(self):
        self.check("CREATE TABLE sample (note text DEFAULT 'DELETE FROM x; -- DROP /* data */', "
                   "other text DEFAULT 'it''s safe to mention TRUNCATE');")

    def test_escape_strings_keep_escaped_quote_and_semicolon_inside_literal(self):
        self.check(r"CREATE TABLE sample (note text DEFAULT E'it\'s DELETE FROM x; /* text */');")

    def test_dollar_quoted_default_is_literal_data(self):
        self.check('CREATE TABLE sample (a text DEFAULT $$DELETE FROM x;$$, '
                   'b text DEFAULT $note$DROP TABLE x;$note$);')

    def test_real_delete_commands_blocked_including_ctes(self):
        self.reject(['DELETE FROM customer;', 'dElEtE\nFROM customer;',
                     'DELETE /* comment */ FROM customer WHERE id = 1;',
                     'WITH removed AS (DELETE FROM customer RETURNING id) SELECT * FROM removed;'])

    def test_drop_table_column_constraint_and_other_objects_remain_blocked(self):
        self.reject(['DROP TABLE customer;', 'DROP SCHEMA public CASCADE;', 'DROP TYPE role;',
                     'DROP INDEX customer_email_idx;', 'ALTER TABLE customer DROP COLUMN name;',
                     'ALTER TABLE customer DROP CONSTRAINT fk;', 'DROP DATABASE local_test;'])

    def test_truncate_variants_remain_blocked(self):
        self.reject(['TRUNCATE customer;', 'truncate table "customer" restart identity cascade;'])

    def test_safe_fk_cannot_hide_later_destructive_statement(self):
        for action in ['RESTRICT', 'NO ACTION']:
            for destructive in ['DELETE FROM customer;', 'DROP TABLE customer;', 'TRUNCATE customer;']:
                self.reject([self.foreign_key(action) + destructive])

    def test_comment_or_literal_does_not_hide_following_delete(self):
        self.reject(["CREATE TABLE sample (note text DEFAULT 'ON DELETE RESTRICT'); DELETE FROM sample;",
                     '-- ON DELETE NO ACTION\nDELETE FROM customer;',
                     '/* safe /* nested */ FK */ DELETE FROM customer;'])

    def test_unsupported_fk_actions_remain_conservatively_blocked(self):
        self.reject([self.foreign_key(action) for action in ['CASCADE', 'SET NULL', 'SET DEFAULT']])

    def test_fk_exception_requires_real_unquoted_tokens_in_same_ddl(self):
        self.reject(['SELECT 1 ON DELETE RESTRICT;', 'ALTER TABLE child ON DELETE RESTRICT;',
                     'CREATE TABLE child (id int REFERENCES parent(id)); DELETE RESTRICT;',
                     'ALTER TABLE child ADD FOREIGN KEY (id) REFERENCES parent(id) "ON" DELETE RESTRICT;',
                     "ALTER TABLE child ADD FOREIGN KEY (id) REFERENCES parent(id) ON 'text' DELETE RESTRICT;"])

    def test_procedural_and_dynamic_sql_cannot_hide_destructive_literals(self):
        self.reject(["DO $$ BEGIN DELETE FROM customer; END $$;",
                     "DO $body$ BEGIN EXECUTE 'DE' || 'LETE FROM customer'; END $body$;",
                     "CREATE FUNCTION clear_data() RETURNS void LANGUAGE sql AS 'DELETE FROM customer;';",
                     "CREATE OR REPLACE PROCEDURE clear_data() LANGUAGE plpgsql AS $$ BEGIN TRUNCATE customer; END $$;",
                     "EXECUTE clear_data;", "PREPARE clear_data AS DELETE FROM customer;", 'CALL clear_data();'])

    def test_psql_meta_execution_is_not_accepted_as_literal_data(self):
        self.reject(["SELECT 'DELETE FROM customer;' \\gexec"])

    def test_changes_to_string_interpretation_require_manual_review(self):
        self.reject(['SET standard_conforming_strings = off;'])

    def test_unterminated_sql_constructs_fail_closed(self):
        self.reject(["CREATE TABLE x (a text DEFAULT 'missing);", 'CREATE TABLE "missing (id int);',
                     '/* unterminated', '/* outer /* nested */', 'CREATE TABLE x (a text DEFAULT $tag$missing);'])

    def test_all_project_migrations_are_checked_without_modification(self):
        paths = list((ROOT / 'services/api/prisma/migrations').glob('*/migration.sql'))
        self.assertIn(ROOT / 'services/api/prisma/migrations/202610230001_owner_auth/migration.sql', paths)
        verify.assert_safe_migrations(paths)

    def reviewed_copy(self, content=None):
        source = ROOT / 'services/api/prisma/migrations/202610230014_payments/migration.sql'
        path = Path(self.temp.name) / source.parent.name / 'migration.sql'
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(source.read_bytes() if content is None else content)
        return path

    def test_exact_reviewed_ledger_migration_is_accepted(self):
        verify.assert_safe_migrations([self.reviewed_copy()])

    def test_review_does_not_authorize_appended_destructive_sql(self):
        path = self.reviewed_copy()
        original = path.read_bytes()
        for sql in [b'DELETE FROM "Payment";', b'DROP TABLE "Payment";', b'TRUNCATE "Payment";']:
            with self.subTest(sql=sql), self.assertRaisesRegex(verify.GateFailure, 'checksum changed'):
                verify.assert_safe_migrations([self.reviewed_copy(original + sql)])

    def test_review_rejects_changed_body_or_trigger_and_even_formatting(self):
        original = self.reviewed_copy().read_bytes()
        variants = [original.replace(b'RAISE EXCEPTION', b'EXECUTE'),
                    original.replace(b'BEFORE UPDATE OR DELETE', b'AFTER INSERT'),
                    original.replace(b'23514', b'00000'), original + b'\n',
                    original.replace(b'\n', b'\r\n')]
        for sql in variants:
            with self.subTest(variant=sql[:30]), self.assertRaisesRegex(verify.GateFailure, 'checksum changed'):
                verify.assert_safe_migrations([self.reviewed_copy(sql)])

    def test_review_does_not_authorize_renamed_or_extracted_procedures(self):
        source = self.reviewed_copy()
        self.path.write_bytes(source.read_bytes())
        with self.assertRaisesRegex(verify.GateFailure, 'manual review'):
            verify.assert_safe_migrations([self.path])
        with self.assertRaisesRegex(verify.GateFailure, 'checksum changed'):
            verify.assert_safe_migrations([self.reviewed_copy(b'CREATE FUNCTION x() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;')])

    def test_other_migrations_are_still_scanned_after_a_reviewed_one(self):
        source = self.reviewed_copy()
        self.path.write_text('DELETE FROM "Payment";')
        with self.assertRaisesRegex(verify.GateFailure, 'destructive SQL'):
            verify.assert_safe_migrations([source, self.path])
