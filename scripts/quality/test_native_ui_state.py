import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[2] / 'tests/native/android_state.py'
spec = importlib.util.spec_from_file_location('ustadesk_android_state', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class NativeForegroundTests(unittest.TestCase):
    def test_android36_actual_foreground_chooser(self):
        self.assertTrue(module.chooser_is_foreground('    topResumedActivity=ActivityRecord{abc u0 com.android.intentresolver/.ChooserActivityLauncher t11}\n'))

    def test_legacy_foreground_format(self):
        self.assertTrue(module.chooser_is_foreground('  mResumedActivity: ActivityRecord{abc u0 com.android.intentresolver/.ChooserActivity t11}\n'))

    def test_background_history_is_not_a_foreground_receipt(self):
        self.assertFalse(module.chooser_is_foreground('topResumedActivity=ActivityRecord{abc u0 host.exp.exponent/.ExperienceActivity t11}\nHist #0: ActivityRecord{def u0 com.android.intentresolver/.ChooserActivityLauncher t10}'))

    def test_unrelated_activity_and_similar_package_rejected(self):
        for state in ['', 'Resumed: ActivityRecord{abc u0 com.android.intentresolver/.ChooserActivityLauncher t11}',
                      'topResumedActivity=ActivityRecord{abc u0 com.android.intentresolver.fake/.ChooserActivity t11}',
                      'topResumedActivity=ActivityRecord{abc u0 com.whatsapp/.Main t11}']:
            with self.subTest(state=state):
                self.assertFalse(module.chooser_is_foreground(state))


if __name__ == '__main__':
    unittest.main()
