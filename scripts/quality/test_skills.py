"""Instruction-only Skills discovery and unsafe-resource regressions."""
import unittest
import skills
from policy_fixture import PolicyFixture

class SkillsTests(PolicyFixture, unittest.TestCase):
    def test_eight_valid_instruction_only_skills(self):
        result = skills.validate_skills(self.root)
        self.assertEqual(len(result['names']), 8)
        self.assertTrue(result['instruction_only'])
        self.assertEqual(len(skills.SKILL_FILES), 11)
        for name in result['names']:
            self.assertTrue(skills.metadata(self.root / '.agents/skills' / name / 'SKILL.md')['body'].strip())

    def test_symlink_resource_rejected(self):
        (self.root / '.agents/skills/ustadesk-context/escape.md').symlink_to(self.root / 'README.md')
        with self.assertRaisesRegex(RuntimeError, 'Unsafe'):
            skills.validate_skills(self.root)

    def test_extra_script_or_extra_skill_rejected(self):
        directory=self.root/'.agents/skills/ustadesk-context'
        path=directory/'run.py'
        path.write_text('print("not executed")\n')
        with self.assertRaisesRegex(RuntimeError,'Unreviewed'):
            skills.validate_skills(self.root)

    def test_missing_reference_is_not_silently_ignored(self):
        path=self.root/'.agents/skills/ustadesk-database/references/transactions.md'
        path.unlink() # Test-owned copy only.
        with self.assertRaisesRegex(RuntimeError,'Missing'):
            skills.validate_skills(self.root)

    def test_corrupt_skill_frontmatter_rejected(self):
        path=self.root/'.agents/skills/ustadesk-context/SKILL.md'
        path.write_text('---\nname: other\ndescription: "invalid"\n---\n\nInstructions\n')
        with self.assertRaisesRegex(RuntimeError,'mismatch'):
            skills.validate_skills(self.root)
