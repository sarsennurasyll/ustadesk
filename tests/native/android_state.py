"""Parse actual foreground activity, not a stale activity history entry."""
import re


def chooser_is_foreground(state):
    return bool(re.search(
        r'(?m)^\s*(?:topResumedActivity=|mResumedActivity:\s*)ActivityRecord\{[^\n]*\bcom\.android\.intentresolver/[^\n]*\bChooserActivity\w*\b',
        state))
