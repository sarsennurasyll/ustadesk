"""Real Android/HTTP layout regressions. Only an explicitly selected test emulator.

Start mobile-fixture.js and localhost Expo, reverse 3104/8084 on that emulator.
Credentials/results live only in workspace tmp. No production data or external mail.
"""
import argparse
import json
import os
import pathlib
import re
import shlex
import subprocess
import time
import uuid
import urllib.parse
from android_state import chooser_is_foreground
import urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('--evidence', required=True)
parser.add_argument('--serial', default='emulator-5580')
parser.add_argument('--phase', choices=['baseline', 'after'], default='after')
parser.add_argument('--suite', choices=['core', 'layouts', 'compact', 'cutout', 'preferences', 'links', 'sharing', 'search', 'search-back', 'approval-links', 'policies'], default='core')
parser.add_argument('--adb', default=str(pathlib.Path(os.environ.get('ANDROID_HOME', pathlib.Path.home() / 'Library/Android/sdk')) / 'platform-tools/adb'))
args = parser.parse_args()
OUT = pathlib.Path(args.evidence).resolve()
if not OUT.is_relative_to(ROOT / '.local/tmp') or not args.serial.startswith('emulator-'):
    raise SystemExit('An owned emulator and workspace tmp are required')
ADB = [args.adb, '-s', args.serial]
FIXTURE = json.loads((OUT / 'fixture.json').read_text())
RESULTS = []


def adb(*values):
    return subprocess.check_output(ADB + list(map(str, values)), timeout=30)


def ui():
    adb('shell', 'uiautomator', 'dump', '/sdcard/ustadesk-remediation04.xml')
    return list(ET.fromstring(adb('exec-out', 'cat', '/sdcard/ustadesk-remediation04.xml')).iter('node'))


def bounds(node):
    return list(map(int, re.findall(r'\d+', node.get('bounds', ''))))


def find(text=None, test_id=None, contains=False, nodes=None):
    for node in (nodes if nodes is not None else ui()):
        values = [node.get('text', ''), node.get('content-desc', '')]
        matched = node.get('resource-id', '').endswith(test_id) if test_id else any(text in v for v in values) if contains else text in values
        rect = bounds(node)
        if matched and len(rect) == 4 and rect[2] > rect[0] and rect[3] > rect[1]:
            return node
    return None


def tap(text=None, test_id=None, contains=False):
    node = find(text, test_id, contains)
    if node is None:
        raise AssertionError('Visible control unavailable: ' + str(test_id or text))
    x1, y1, x2, y2 = bounds(node)
    adb('shell', 'input', 'tap', (x1+x2)//2, (y1+y2)//2)
    time.sleep(.35)


def tab(text):
    candidates = [n for n in ui() if any(text in n.get(k, '') for k in ['text', 'content-desc']) and len(bounds(n)) == 4]
    if not candidates:
        raise AssertionError('Tab unavailable: ' + text)
    node = max(candidates, key=lambda n: bounds(n)[1])
    x1, y1, x2, y2 = bounds(node)
    adb('shell', 'input', 'tap', (x1+x2)//2, (y1+y2)//2)
    time.sleep(.5)


def wait_for(text=None, test_id=None, contains=False, seconds=20):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        nodes = ui()
        if text == 'Email' and find('SDK version:', contains=True, nodes=nodes) is not None:
            if find('Continue', nodes=nodes) is not None:
                tap('Continue')
            elif find('Close', nodes=nodes) is not None:
                tap('Close')
            continue
        node = find(text, test_id, contains, nodes)
        if node is not None:
            return node
        time.sleep(.3)
    raise AssertionError('Timed out waiting for: ' + str(test_id or text))


def fill(text, value):
    # Resolve coordinates after hiding the IME. A previous field may have
    # scrolled/resized the form; stale coordinates can type into that field.
    if 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method').decode():
        adb('shell', 'input', 'keyevent', 4)
    node = next((n for n in ui() if n.get('class') == 'android.widget.EditText' and n.get('content-desc') == text), None)
    if node is None:
        raise AssertionError('Input unavailable: ' + text)
    x1, y1, x2, y2 = bounds(node)
    adb('shell', 'input', 'tap', (x1+x2)//2, (y1+y2)//2)
    adb('shell', 'input', 'keyevent', 123)
    old = node.get('text', '')
    if old:
        adb('shell', 'input', 'keyevent', *([67] * len(old)))
    adb('shell', 'input', 'text', value.replace(' ', '%s'))


def screenshot(name):
    (OUT / (name + '.png')).write_bytes(adb('exec-out', 'screencap', '-p'))


def scroll_to(text=None, test_id=None, limit=7, editable=False, contains=False):
    for _ in range(limit):
        # A preceding 24dp Label shares the input's name. Match the actual
        # EditText, not that shorter label, when locating an editable field.
        pool = [n for n in ui() if n.get('class') == 'android.widget.EditText'] if editable else None
        node = find(text, test_id, contains=contains, nodes=pool)
        if node is not None and bounds(node)[3] - bounds(node)[1] >= 80:
            return node
        viewport = find(test_id='screen-scroll')
        rect = bounds(viewport) if viewport is not None else [0, 700, 1080, 2150]
        adb('shell', 'input', 'swipe', 540, int(rect[1] + .8*(rect[3]-rect[1])), 540, int(rect[1] + .25*(rect[3]-rect[1])), 400)
    raise AssertionError('Control not reachable by scrolling: ' + str(test_id or text))


def top():
    for _ in range(3):
        adb('shell', 'input', 'swipe', 540, 850, 540, 1850, 250)


def section(name):
    tap(test_id='repair-sections')
    scroll_to(test_id='repair-section-' + name)
    tap(test_id='repair-section-' + name)
    time.sleep(.5)


def input_value(label):
    return next((node.get('text') for node in ui() if node.get('class') == 'android.widget.EditText' and node.get('content-desc') == label), None)


def control(method='GET', url='/state'):
    with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:3106' + url, method=method), timeout=10) as response:
        return json.load(response)


def login_mode():
    top()
    node = find('Вход')
    if node is not None and node.get('class') != 'android.widget.Button':
        return  # Already at the login heading, rather than its mode button.
    scroll_to('Вход')
    tap('Вход')
    top()


def check(name, predicate):
    value = predicate()
    passed = bool(value)
    RESULTS.append({'name': name, 'passed': passed})
    print(('PASS: ' if passed else 'FAIL: ') + name, flush=True)
    if not passed and args.phase != 'baseline':
        raise AssertionError(name)


def safe_title():
    node = find('UstaDesk')
    state = adb('shell', 'dumpsys', 'window', 'displays').decode()
    frames = re.findall(r'type=(?:statusBars|displayCutout) frame=\[0,0\]\[\d+,(\d+)\]', state)
    if node is None or not frames:
        return False
    title_top, inset_bottom = bounds(node)[1], max(map(int, frames))
    measurement = {'titleTop': title_top, 'statusBarBottom': inset_bottom,
                   'displayCutout': [line.strip() for line in state.splitlines() if 'mDisplayCutout=' in line],
                   'density': adb('shell', 'wm', 'density').decode().strip(),
                   'fontScale': adb('shell', 'settings', 'get', 'system', 'font_scale').decode().strip()}
    (OUT / (args.phase + '-safe-area.json')).write_text(json.dumps(measurement))
    return title_top >= inset_bottom


def login(actor='owner'):
    fill('Email', FIXTURE[actor]['email'])
    fill('Пароль (12–128 символов)', FIXTURE[actor]['password'])
    adb('shell', 'input', 'keyevent', 4)
    tap('Отправить')
    wait_for('Заказы', contains=True)


def anonymous():
    until = time.monotonic() + 60
    while time.monotonic() < until:
        nodes = ui()
        if find('Email', nodes=nodes) is not None:
            return
        if find('Continue', nodes=nodes) is not None:
            tap('Continue')
        elif find('SDK version:', contains=True, nodes=nodes) is not None and find('Close', nodes=nodes) is not None:
            tap('Close')
        elif find('Выйти', nodes=nodes) is not None:
            tap('Выйти')
        elif find('Сбросить пароль', nodes=nodes) is not None:
            top()
        elif find(test_id='more-account', nodes=nodes) is not None:
            tap(test_id='more-account')
        elif find('Ещё', contains=True, nodes=nodes) is not None:
            tab('Ещё')
            nodes = ui()
            if find(test_id='more-account', nodes=nodes) is None and find('Назад', nodes=nodes) is not None:
                tap('Назад')
        time.sleep(.4)
    raise AssertionError('Could not reach the synthetic auth scenario')


def main():
    anonymous()
    screenshot(args.phase + '-auth')
    check('auth title clears the real status-bar inset', safe_title)
    login()
    tab('Заказы')
    time.sleep(1)
    screenshot(args.phase + '-orders')
    check('orders are visible without scrolling through filters', lambda: find(FIXTURE['order']['number'], contains=True) is not None or find(FIXTURE['assigned']['number'], contains=True) is not None)
    check('create is visible above the order list', lambda: find('Создать') is not None)
    tab('Ещё')
    time.sleep(.5)
    screenshot(args.phase + '-more')
    check('settings have a direct entry instead of following all account/inbox content', lambda: find('Настройки') is not None)
    if args.phase == 'baseline':
        return
    tap(test_id='more-settings')
    check('language and theme controls are directly reachable', lambda: find('Русский') is not None and find('Тёмная') is not None)
    tap('English')
    check('English settings render', lambda: find('Settings') is not None)
    tap('Қазақша')
    check('Kazakh settings render', lambda: find('Баптаулар') is not None)
    tap('Русский')
    tap('Тёмная')
    screenshot('after-settings-dark')
    tap('Светлая')
    adb('shell', 'input', 'keyevent', 4)
    check('hardware back returns to More menu', lambda: find(test_id='more-settings') is not None)
    tab('Заказы')
    tap(test_id='repair-' + FIXTURE['order']['id'])
    wait_for(test_id='repair-sections')
    check('repair opens a concise overview', lambda: find('Изменить мастера') is not None and find('Записать платёж') is None)
    section('payments')
    wait_for('Сумма (₸)')
    fill('Сумма (₸)', '12.34')
    fill('Причина возврата', 'Synthetic draft')
    adb('shell', 'input', 'keyevent', 4)
    section('diagnostics')
    check('diagnostics are reachable from the section menu', lambda: find('История диагностики') is not None)
    section('payments')
    check('payment draft survives section changes', lambda: input_value('Сумма (₸)') == '12.34' and input_value('Причина возврата') == 'Synthetic draft')
    initial = control()
    if initial['payments'] or initial['paymentRequests']:
        raise AssertionError('Fresh isolated fixture required for lost-response scenario')
    control('POST', '/drop-next-payment')
    scroll_to('Записать платёж')
    tap('Записать платёж')
    time.sleep(3)
    # The proxy drops only the real successful API response, after DB commit.
    section('diagnostics')
    adb('shell', 'input', 'keyevent', 4)
    wait_for('Сначала подтвердите результат')
    check('back cannot discard an unconfirmed payment request', lambda: find('Сначала подтвердите результат') is not None)
    tap('OK')
    wait_for(test_id='repair-sections')
    check('unconfirmed amount remains locked after navigation', lambda: input_value('Сумма (₸)') == '12.34')
    scroll_to('Повторить')
    tap('Повторить')
    time.sleep(2)
    state = control()
    (OUT / 'payment-oracle.json').write_text(json.dumps(state, indent=2))
    check('lost response retry uses the same key and creates exactly one DB payment', lambda: len(state['payments']) == 1 and state['payments'][0]['amountMinor'] == '1234' and len(state['paymentRequests']) == 2 and state['paymentRequests'][0]['key'] == state['paymentRequests'][1]['key'] and all(row['status'] == 201 for row in state['paymentRequests']))
    screenshot('after-payment-retry')
    top()
    check('successful acknowledgment clears payment draft', lambda: input_value('Сумма (₸)') == '')
    tap('Назад')
    wait_for(test_id='orders-filters')
    tap(test_id='orders-filters')
    scroll_to('Без назначения')
    tap('Без назначения')
    tap('Закрыть')

    time.sleep(1)
    check('unassigned filter applies to the real list', lambda: find(test_id='repair-' + FIXTURE['order']['id']) is not None and find(test_id='repair-' + FIXTURE['assigned']['id']) is None)
    screenshot('after-filtered-orders')
    tap(test_id='orders-filters')
    top()
    tap('Все заказы')
    tap('Закрыть')
    time.sleep(1)
    check('reset filters restores both real orders', lambda: find(test_id='repair-' + FIXTURE['assigned']['id']) is not None and find(test_id='repair-' + FIXTURE['order']['id']) is not None)
    anonymous()
    login('technician')
    tab('Ещё')
    tap(test_id='more-account')
    wait_for(FIXTURE['technician']['organization'])
    tap(FIXTURE['technician']['organization'])
    time.sleep(1)
    tab('Заказы')
    wait_for(test_id='repair-' + FIXTURE['assigned']['id'])
    check('technician sees only assigned repairs and no intake action', lambda: find(test_id='repair-' + FIXTURE['order']['id']) is None and find(test_id='orders-create') is None)
    tap(test_id='repair-' + FIXTURE['assigned']['id'])
    wait_for(test_id='repair-sections')
    tap(test_id='repair-sections')
    check('technician has no finance section', lambda: find(test_id='repair-section-payments') is None)
    screenshot('after-technician-sections')
    tap('Закрыть')


def layouts():
    # These are ephemeral settings on this explicitly selected read-only AVD.
    anonymous()
    login_mode()
    for density, scale, cutout in [(480, '1.3', False), (420, '2.0', True)]:
        adb('shell', 'wm', 'density', density)
        adb('shell', 'settings', 'put', 'system', 'font_scale', scale)
        if cutout:
            adb('shell', 'cmd', 'overlay', 'enable', 'com.android.internal.display.cutout.emulation.tall')
        time.sleep(3)
        # Density changes may recreate the activity; wait for the actual form.
        wait_for('Email', seconds=40)
        top()
        check(f'auth clears system inset at {density}dpi/font {scale}/cutout={cutout}', safe_title)
        screenshot(f'after-auth-{density}-{scale}-cutout-{cutout}')
        scroll_to('Регистрация владельца')
        tap('Регистрация владельца')
        top()
        check(f'registration clears system inset at {density}dpi/font {scale}', safe_title)
        scroll_to('Пароль (12–128 символов)')
        fill('Пароль (12–128 символов)', 'placeholder-native-keyboard')
        check(f'registration keyboard opens at font {scale}', lambda: 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method').decode())
        screenshot(f'after-keyboard-{density}-{scale}')
        scroll_to('Отправить')
        check(f'registration submit reachable after keyboard editing/scroll at font {scale}', lambda: find('Отправить') is not None)
        tap('Отправить')
        if 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method').decode():
            adb('shell', 'input', 'keyevent', 4)
        top()
        check(f'validation errors remain reachable at font {scale}', lambda: find('Проверьте поле') is not None)
        scroll_to('Восстановить пароль')
        tap('Восстановить пароль')
        top()
        check(f'recovery clears system inset at font {scale}', safe_title)
        screenshot(f'after-recovery-{density}-{scale}')
        scroll_to('Вход')
        tap('Вход')
    adb('shell', 'cmd', 'overlay', 'disable', 'com.android.internal.display.cutout.emulation.tall')
    adb('shell', 'wm', 'density', 420)
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0')


def compact():
    anonymous()
    login_mode()
    adb('shell', 'wm', 'density', 480)
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3')
    time.sleep(3)
    wait_for('Email')
    login()
    tab('Заказы')
    wait_for(test_id='repair-' + FIXTURE['order']['id'])
    check('360dp enlarged-font list and create remain immediately visible', lambda: find(test_id='repair-' + FIXTURE['order']['id']) is not None and find(test_id='orders-create') is not None)
    screenshot('after-orders-360dp')
    tap(test_id='repair-' + FIXTURE['order']['id'])
    wait_for(test_id='repair-sections')
    section('diagnostics')
    check('360dp diagnostics reachable without preceding forms', lambda: find('История диагностики') is not None)
    tab('Ещё')
    check('360dp settings menu entry remains immediately visible', lambda: find(test_id='more-settings') is not None)
    tap(test_id='more-scanner')
    tap(test_id='document-scan-open')
    time.sleep(1)
    if find('While using the app') is not None:
        tap('While using the app')
    wait_for(test_id='document-camera')
    check('scanner camera opens explicitly', lambda: find(test_id='document-camera') is not None)
    tab('Заказы')
    tab('Ещё')
    check('scanner camera closes after tab blur', lambda: find(test_id='document-camera') is None)
    tap(test_id='document-scan-open')
    wait_for(test_id='document-camera')
    adb('shell', 'input', 'keyevent', 4)
    check('scanner camera is unmounted on return to More menu', lambda: find(test_id='more-scanner') is not None and find(test_id='document-camera') is None)
    anonymous()
    adb('shell', 'wm', 'density', 420)
    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0')
    time.sleep(2)
    scroll_to('Тёмная')
    tap('Тёмная')
    for locale in ['Русский', 'Қазақша', 'English']:
        scroll_to(locale)
        tap(locale)
        top()
        check('dark auth safe inset: ' + locale, safe_title)
        screenshot('after-auth-dark-' + {'Русский': 'ru', 'Қазақша': 'kk', 'English': 'en'}[locale])
    scroll_to('Русский')
    tap('Русский')
    scroll_to('Светлая')
    tap('Светлая')
    cutout()


def cutout():
    adb('shell', 'cmd', 'overlay', 'enable-exclusive', '--category', 'com.android.internal.display.cutout.emulation.tall')
    time.sleep(3)
    top()
    display = adb('shell', 'dumpsys', 'window', 'displays').decode()
    (OUT / 'cutout-display.txt').write_text(display)
    check('tall cutout is present in the Android display state', lambda: re.search(r'DisplayCutout\{insets=Rect\(0,\s*[1-9]\d*\s*-\s*0,\s*0\)', display) is not None)
    check('auth title clears effective tall-cutout/status inset', safe_title)
    screenshot('after-auth-effective-cutout')
    adb('shell', 'cmd', 'overlay', 'disable', 'com.android.internal.display.cutout.emulation.tall')


def selected(text):
    node = find(text)
    return node is not None and node.get('selected') == 'true'


def cold_restart(expected, uri='exp://127.0.0.1:8084'):
    # Only Expo Go in the explicitly selected owned emulator; keep its vault.
    time.sleep(1)
    adb('shell', 'am', 'force-stop', 'host.exp.exponent')
    time.sleep(1)
    adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', shlex.quote(uri), 'host.exp.exponent')
    wait_for(expected, contains=True, seconds=60)


def preference_restart():
    anonymous()
    login_mode()
    login()
    tab('Ещё')
    tap(test_id='more-settings')
    check('fresh native preferences default to ru/system', lambda: selected('Русский') and selected('Системная'))
    tap('English')
    tap('Dark')
    cold_restart('Orders')
    tab('More')
    check('session identity survives preference hydration and cold restart', lambda: find(FIXTURE['technician']['organization'], contains=True) is not None)
    tap(test_id='more-settings')
    check('English/dark survive native process death', lambda: selected('English') and selected('Dark'))
    screenshot('preferences-cold-en-dark')
    tap('Қазақша')
    tap('Жүйелік')
    adb('shell', 'cmd', 'uimode', 'night', 'yes')
    cold_restart('Тапсырыстар')
    tab('Тағы')
    tap(test_id='more-settings')
    check('Kazakh/system survive native process death', lambda: selected('Қазақша') and selected('Жүйелік'))
    screenshot('preferences-cold-kk-system-dark')
    adb('shell', 'cmd', 'uimode', 'night', 'no')
    time.sleep(1)
    check('system preference remains selected after OS theme changes', lambda: selected('Жүйелік'))
    screenshot('preferences-kk-system-light')
    tap('Русский')
    tap('Светлая')
    cold_restart('Заказы')
    tab('Ещё')
    tap(test_id='more-settings')
    check('Russian/light survive native process death', lambda: selected('Русский') and selected('Светлая'))
    screenshot('preferences-cold-ru-light')
    anonymous()
    cold_restart('Email')
    check('logout remains effective after a separate preference restore', lambda: find('Email') is not None and find('Заказы', contains=True) is None)
    scroll_to('Русский')
    check('locale survives logout and anonymous cold restart', lambda: selected('Русский'))
    scroll_to('Светлая')
    check('theme survives logout and anonymous cold restart', lambda: selected('Светлая'))


def linking():
    top()
    anonymous()
    cases = [('unicode', '%D2%B0%D1%81%D1%82%D0%B0%2Brepair'), ('malformed', '%C0' * 2048)]
    for name, query in cases:
        uri = 'exp://127.0.0.1:8084/--/login?probe=' + query
        cold_restart('Email', uri)
        check(name + ' deep link stays anonymous', lambda: find('Email') is not None and find('Заказы', contains=True) is None)
        scroll_to('English')
        tap('English')
        top()
        wait_for('Sign in')
        check(name + ' deep link leaves JavaScript responsive', lambda: find('Sign in') is not None)
        scroll_to('Русский')
        tap('Русский')
        top()
        wait_for('Вход')
        check(name + ' deep link permits returning to Russian', lambda: find('Вход') is not None)
        screenshot('links-' + name + '-responsive')



def sharing():
    # Real app + real HTTP/DB. Only this owned emulator's loopback reverse is
    # temporarily removed; shared Docker services and source data stay intact.
    # Authentication is covered by the core suite; this run may reuse its current
    # synthetic owner session. A mismatched session cannot access the fixture order.
    if find('Email') is not None:
        login_mode()
        login()
    credentials = {key: FIXTURE['owner'][key] for key in ['email', 'password']}
    def api(method, path, body=None, token=None):
        payload = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request('http://127.0.0.1:3104/api/v1' + path,
            data=payload, method=method, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + token} if token else {})})
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)['data']
    actor = api('POST', '/auth/login', credentials)
    token = actor['accessToken']
    def rotations(order_id):
        return [row for row in api('GET', '/repairs/' + order_id + '/audit', token=token)['items'] if row['action'] == 'TRACKING_ROTATED']
    baseline_rotations = len(rotations(FIXTURE['order']['id']))
    tab('Заказы')
    if any(n.get('class') == 'android.widget.EditText' and n.get('content-desc') == 'Заявленная неисправность' for n in ui()):
        # This suite's previous incomplete intake draft, not shared source data.
        scroll_to('Отмена')
        tap('Отмена')
    if find(test_id='repair-sections') is not None:
        top()
        tap('Назад')
    wait_for(test_id='repair-' + FIXTURE['order']['id'])
    tap(test_id='repair-' + FIXTURE['order']['id'])
    wait_for('Ссылка клиенту')
    scroll_to(test_id='customer-link-rotate')
    check('reopening an order does not silently rotate its existing link', lambda: len(rotations(FIXTURE['order']['id'])) == baseline_rotations and find(test_id='share-copy') is None)
    adb('reverse', '--remove', 'tcp:3104')
    try:
        tap(test_id='customer-link-rotate')
        wait_for('Не удалось получить ссылку', contains=True, seconds=35)
        check('failed offline rotation is visible and leaves the server unchanged', lambda: len(rotations(FIXTURE['order']['id'])) == baseline_rotations)
        screenshot('sharing-offline-error')
    finally:
        adb('reverse', 'tcp:3104', 'tcp:3104')
    tap(test_id='customer-link-rotate')
    wait_for(test_id='share-whatsapp')
    scroll_to(test_id='share-copy')
    tap(test_id='share-copy')
    wait_for('Ссылка скопирована')
    check('real native Clipboard acknowledges an explicitly generated link', lambda: len(rotations(FIXTURE['order']['id'])) == baseline_rotations + 1)
    screenshot('sharing-owner-copy')
    top()
    scroll_to(test_id='share-whatsapp')
    check('WhatsApp is absent on the disposable fixture', lambda: not adb('shell', 'pm', 'list', 'packages', 'com.whatsapp').strip())
    tap(test_id='share-whatsapp')
    until = time.monotonic() + 15
    chooser = False
    while time.monotonic() < until:
        current = adb('shell', 'dumpsys', 'activity', 'activities').decode()
        if chooser_is_foreground(current):
            chooser = True
            break
        time.sleep(.3)
    check('missing WhatsApp opens the real system Share chooser', lambda: chooser)
    screenshot('sharing-system-chooser')
    adb('shell', 'input', 'keyevent', 4)
    time.sleep(.4)
    check('Copy and Share did not rotate the link again', lambda: len(rotations(FIXTURE['order']['id'])) == baseline_rotations + 1)
    top()
    tap('Назад')
    wait_for(test_id='orders-create')
    tap(test_id='orders-create')
    wait_for('Synthetic Native Customer')
    tap('Synthetic Native Customer')
    wait_for('Native')
    tap('Native')
    top()
    scroll_to('Заявленная неисправность', editable=True)
    case_issue = 'Synthetic native share intake ' + uuid.uuid4().hex
    fill('Заявленная неисправность', case_issue)
    adb('shell', 'input', 'keyevent', 4)
    scroll_to('Сохранить')
    tap('Сохранить')
    wait_for('Ссылка клиенту')
    scroll_to(test_id='share-copy')
    orders = api('GET', '/repairs?search=' + urllib.parse.quote(case_issue) + '&pageSize=20', token=token)['items']
    check('intake opens the created order with its one-time link already in memory', lambda: len(orders) == 1 and find(test_id='share-copy') is not None and not rotations(orders[0]['id']))
    tap(test_id='share-copy')
    wait_for('Ссылка скопирована')
    screenshot('sharing-new-intake-copy')
    top()
    tap('Назад')
    wait_for(test_id='repair-' + orders[0]['id'])
    tap(test_id='repair-' + orders[0]['id'])
    wait_for('Ссылка клиенту')
    check('leaving the card discards the raw capability without revoking it automatically', lambda: find(test_id='share-copy') is None and not rotations(orders[0]['id']))
    anonymous()
    login('technician')
    tab('Ещё')
    tap(test_id='more-account')
    wait_for(FIXTURE['technician']['organization'])
    tap(FIXTURE['technician']['organization'])
    tab('Заказы')
    wait_for(test_id='repair-' + FIXTURE['assigned']['id'])
    tap(test_id='repair-' + FIXTURE['assigned']['id'])
    wait_for(test_id='repair-sections')
    check('technician card does not expose customer-link generation or sharing controls', lambda: find(test_id='customer-link-rotate') is None and find(test_id='share-copy') is None)
    screenshot('sharing-technician-card')


def global_search():
    anonymous()
    login_mode()
    login()
    tab('Заказы')
    wait_for(test_id='orders-global-search')
    tap(test_id='orders-global-search')
    wait_for(test_id='global-search-field')
    def enter(value, label='Поиск по мастерской'):
        fill(label, value)
        adb('shell', 'input', 'keyevent', 4)
    def owner_results():
        wait_for(test_id='search-repair-' + FIXTURE['assigned']['id'])
        scroll_to(test_id='search-repair-' + FIXTURE['assigned']['id'])
        scroll_to(test_id='search-repair-' + FIXTURE['order']['id'])
        return True
    enter('0199')
    check('native phone suffix search renders both real owner orders', owner_results)
    screenshot('search-owner-phone')
    tap(test_id='search-repair-' + FIXTURE['order']['id'])
    wait_for(test_id='repair-sections')
    check('native search opens the selected persisted repair', lambda: find(FIXTURE['order']['number'], contains=True) is not None)
    top()
    tap('Назад')
    wait_for(test_id='global-search-field')
    check('returning from repair preserves the search query', lambda: input_value('Поиск по мастерской') == '0199')
    for name, value in [('full-order', FIXTURE['order']['number']), ('short-order', FIXTURE['order']['number'].split('-')[-1].lstrip('0') or '0'), ('imei', '490154203237518')]:
        enter(value)
        wait_for(test_id='search-repair-' + FIXTURE['order']['id'])
        check('native ' + name + ' query finds the real repair', lambda: find(test_id='search-repair-' + FIXTURE['order']['id']) is not None)
    enter('no-native-match-' + uuid.uuid4().hex)
    wait_for(test_id='global-search-empty')
    check('native empty results are explicit', lambda: find(test_id='global-search-empty') is not None)
    adb('reverse', '--remove', 'tcp:3104')
    try:
        enter('0199')
        until = time.monotonic() + 40
        failed = False
        while time.monotonic() < until:
            if find('Не удалось подключиться') is not None or find('Не удалось обновить данные') is not None:
                failed = True
                break
            time.sleep(.5)
        check('native network failure has visible retry feedback', lambda: failed and find('Повторить') is not None)
        screenshot('search-network-error')
    finally:
        adb('reverse', 'tcp:3104', 'tcp:3104')
    tap('Повторить')
    check('native retry recovers real HTTP results', owner_results)
    tap(test_id='document-scan-open')
    until = time.monotonic() + 10
    while time.monotonic() < until:
        nodes = ui()
        if find(test_id='document-camera', nodes=nodes) is not None:
            break
        if find('While using the app', nodes=nodes) is not None:
            tap('While using the app')
        time.sleep(.3)
    wait_for(test_id='document-camera')
    check('search exposes the real staff QR camera', lambda: find(test_id='document-camera') is not None)
    tab('Ещё')
    tab('Заказы')
    check('leaving search closes its camera while retaining the query', lambda: find(test_id='document-camera') is None and input_value('Поиск по мастерской') == '0199')
    cases = [
        ('ru', 'Русский', 'Заказы', 'Ещё', 'Поиск по мастерской', 'Светлая', 'Тёмная'),
        ('kk', 'Қазақша', 'Тапсырыстар', 'Тағы', 'Шеберханада іздеу', 'Жарық', 'Қараңғы'),
        ('en', 'English', 'Orders', 'More', 'Search workshop', 'Light', 'Dark'),
    ]
    more = 'Ещё'
    for language, choice, orders, next_more, title, light, dark in cases:
        for theme, label in [('light', light), ('dark', dark)]:
            tab(more)
            tap(test_id='more-settings')
            tap(choice)
            tap(label)
            adb('shell', 'input', 'keyevent', 4)
            tab(orders)
            wait_for(title)
            scroll_to(test_id='search-repair-' + FIXTURE['order']['id'])
            check('native search renders ' + language + '/' + theme, lambda: find(title) is not None and find(test_id='search-repair-' + FIXTURE['order']['id']) is not None)
            screenshot('search-' + language + '-' + theme)
            more = next_more
    tab('More')
    tap(test_id='more-settings')
    tap('Русский')
    tap('Светлая')
    adb('shell', 'input', 'keyevent', 4)
    anonymous()
    login_mode()
    login('technician')
    tab('Ещё')
    tap(test_id='more-account')
    wait_for(FIXTURE['technician']['organization'])
    tap(FIXTURE['technician']['organization'])
    tab('Заказы')
    tap(test_id='orders-global-search')
    wait_for(test_id='global-search-field')
    enter('0199')
    wait_for(test_id='search-repair-' + FIXTURE['assigned']['id'])
    check('native technician search excludes unassigned orders and masks the phone', lambda: find(test_id='search-repair-' + FIXTURE['order']['id']) is None and find('••••0199', contains=True) is not None and find('+12025550199', contains=True) is None)
    check('native technician search has no staff scanner or CRM result controls', lambda: find(test_id='document-scan-open') is None and not any('search-customers-' in node.get('resource-id', '') or 'search-devices-' in node.get('resource-id', '') for node in ui()))
    screenshot('search-technician')
    tab('Ещё')
    tap(test_id='more-account')
    wait_for(FIXTURE['technician']['ownOrganization'])
    tap(FIXTURE['technician']['ownOrganization'])
    tab('Заказы')
    tap(test_id='orders-global-search')
    wait_for(test_id='global-search-field')
    enter('0199')
    wait_for(test_id='global-search-empty')
    check('native organization switch clears previous tenant search results', lambda: find(test_id='search-repair-' + FIXTURE['assigned']['id']) is None and find(test_id='global-search-empty') is not None)
    screenshot('search-foreign-organization')


def search_back():
    anonymous()
    login_mode()
    login()
    tab('Заказы')
    tap(test_id='orders-global-search')
    wait_for(test_id='global-search-field')
    fill('Поиск по мастерской', '0199')
    adb('shell', 'input', 'keyevent', 4)
    wait_for(test_id='search-repair-' + FIXTURE['assigned']['id'])
    check('first native Back hides the IME without closing search', lambda: find(test_id='global-search-field') is not None)
    adb('shell', 'input', 'keyevent', 4)
    wait_for(test_id='orders-global-search')
    check('native Back closes search to the orders list', lambda: find(test_id='global-search-field') is None and find(test_id='orders-global-search') is not None)
    screenshot('search-back-orders')
    tap(test_id='orders-global-search')
    wait_for(test_id='global-search-field')
    fill('Поиск по мастерской', '0199')
    adb('shell', 'input', 'keyevent', 4)
    wait_for(test_id='search-repair-' + FIXTURE['assigned']['id'])
    tap(test_id='search-repair-' + FIXTURE['assigned']['id'])
    wait_for(test_id='repair-sections')
    adb('shell', 'input', 'keyevent', 4)
    wait_for(test_id='global-search-field')
    check('native Back from the repair restores search and query', lambda: input_value('Поиск по мастерской') == '0199')
    tab('Ещё')
    tap(test_id='more-settings')
    wait_for('Настройки')
    adb('shell', 'input', 'keyevent', 4)
    wait_for(test_id='more-settings')
    tab('Заказы')
    check('inactive search does not consume another tab Back action', lambda: find(test_id='global-search-field') is not None and input_value('Поиск по мастерской') == '0199')
    screenshot('search-back-restored')
    adb('shell', 'input', 'keyevent', 4)
    wait_for(test_id='orders-global-search')


def approval_links():
    if not FIXTURE.get('approvalOrder'):
        raise AssertionError('Start the isolated fixture with --approval')
    anonymous()
    login_mode()
    login()
    tab('Заказы')
    wait_for(test_id='repair-' + FIXTURE['approvalOrder']['id'])
    tap(test_id='repair-' + FIXTURE['approvalOrder']['id'])
    wait_for(test_id='repair-sections')
    section('estimates')
    scroll_to(test_id='issue-approval')
    check('native approval no longer offers an unavailable identity switch', lambda: not any(n.get('class') == 'android.widget.Switch' for n in ui()))
    tap(test_id='issue-approval')
    scroll_to(test_id='share-copy')
    tap(test_id='share-copy')
    wait_for('Ссылка скопирована')
    check('native approval copy succeeds with one persisted challenge and no decision', lambda: len(control()['approvals']) == 1 and control()['approvals'][0]['decision'] is None)
    screenshot('approval-copy')
    scroll_to(test_id='share-whatsapp')
    check('approval WhatsApp fallback uses a device without WhatsApp', lambda: not adb('shell', 'pm', 'list', 'packages', 'com.whatsapp').strip())
    tap(test_id='share-whatsapp')
    until = time.monotonic() + 15
    chooser = False
    while time.monotonic() < until:
        if chooser_is_foreground(adb('shell', 'dumpsys', 'activity', 'activities').decode()):
            chooser = True
            break
        time.sleep(.3)
    check('native approval missing WhatsApp opens actual local share chooser', lambda: chooser)
    screenshot('approval-chooser')
    adb('shell', 'input', 'keyevent', 4)
    wait_for('Ещё', contains=True)
    cases = [('ru', 'Русский', 'Заказы', 'Ещё', 'Светлая', 'Тёмная'), ('kk', 'Қазақша', 'Тапсырыстар', 'Тағы', 'Жарық', 'Қараңғы'), ('en', 'English', 'Orders', 'More', 'Light', 'Dark')]
    more = 'Ещё'
    for locale, language, orders, next_more, light, dark in cases:
        for theme, label in [('light', light), ('dark', dark)]:
            tab(more)
            tap(test_id='more-settings')
            tap(language)
            tap(label)
            adb('shell', 'input', 'keyevent', 4)
            tab(orders)
            scroll_to(test_id='share-copy')
            check('native approval renders ' + locale + '/' + theme, lambda: find(test_id='share-copy') is not None and find(test_id='share-system') is not None)
            screenshot('approval-' + locale + '-' + theme)
            more = next_more
    check('native approval share leaves one challenge without recording consent', lambda: len(control()['approvals']) == 1 and control()['approvals'][0]['decision'] is None)


def policies():
    if not FIXTURE.get('approvalOrder'):
        raise AssertionError('Start the isolated fixture with --policies')
    anonymous()
    login_mode()
    login()
    tab('Заказы')
    wait_for(test_id='repair-' + FIXTURE['approvalOrder']['id'])
    tap(test_id='repair-' + FIXTURE['approvalOrder']['id'])
    wait_for(test_id='repair-sections')
    section('workflow')
    scroll_to(test_id='blocked-transition-IN_REPAIR')
    blocked = find(test_id='blocked-transition-IN_REPAIR')
    check('native server-blocked repair action is disabled', lambda: blocked.get('enabled') == 'false')
    tap(test_id='blocked-transition-IN_REPAIR')
    check('tapping blocked action sends no transition and preserves awaiting status', lambda: not control()['transitionRequests'] and control()['policyStatus'] == 'AWAITING_APPROVAL')
    screenshot('policy-blocked-owner')
    cases = [('ru', 'Русский', 'Заказы', 'Ещё', 'Светлая', 'Тёмная'), ('kk', 'Қазақша', 'Тапсырыстар', 'Тағы', 'Жарық', 'Қараңғы'), ('en', 'English', 'Orders', 'More', 'Light', 'Dark')]
    more = 'Ещё'
    for locale, language, orders, next_more, light, dark in cases:
        for theme, label in [('light', light), ('dark', dark)]:
            tab(more)
            tap(test_id='more-settings')
            tap(language)
            tap(label)
            adb('shell', 'input', 'keyevent', 4)
            tab(orders)
            scroll_to(test_id='blocked-transition-IN_REPAIR')
            check('native blocked policy renders ' + locale + '/' + theme, lambda: find(test_id='blocked-transition-IN_REPAIR').get('enabled') == 'false')
            screenshot('policy-' + locale + '-' + theme)
            more = next_more
    tab('More')
    tap(test_id='more-settings')
    tap('Русский')
    tap('Светлая')
    adb('shell', 'input', 'keyevent', 4)
    tab('Заказы')
    state = control('POST', '/record-verbal')
    check('new staff attestation acknowledges rejection without rewriting the customer decision', lambda: len(state['manualApprovals']) == 1 and state['manualApprovals'][0]['customerDecisionId'] == state['approvals'][0]['id'] and state['approvals'][0]['decision'] == 'REJECT')
    scroll_to('Обновить решение и статус')
    tap('Обновить решение и статус')
    top()  # Refreshed hint is above the retained form scroll position.
    wait_for('Сотрудник зафиксировал устное согласие', contains=True)
    check('native workflow shows exact KZT instead of raw tiyn', lambda: find('123,45', contains=True) is not None and find('12345', contains=True) is None)
    check('native workflow localizes the persisted customer decision time', lambda: any('Отказ' in n.get('text', '') and 'GMT+5' in n.get('text', '') and re.search(r'\d{4}-\d{2}-\d{2}T', n.get('text', '')) is None for n in ui()))
    scroll_to(test_id='workflow-transition-IN_REPAIR')
    check('refreshed scoped staff consent enables the actual repair action', lambda: find(test_id='workflow-transition-IN_REPAIR').get('enabled') == 'true')
    screenshot('policy-verbal-allowed')
    tap(test_id='workflow-transition-IN_REPAIR')
    until = time.monotonic() + 20
    while time.monotonic() < until and control()['policyStatus'] != 'IN_REPAIR':
        time.sleep(.3)
    state = control()
    check('native repair action persists one transition through the real API', lambda: state['policyStatus'] == 'IN_REPAIR' and state['transitionRequests'] == [{'status': 200}] and sum(row['toStatus'] == 'IN_REPAIR' for row in state['policyHistory']) == 1)
    control('POST', '/prepare-ready')
    scroll_to('Обновить решение и статус')
    tap('Обновить решение и статус')
    wait_for('Готов к выдаче', contains=True)
    scroll_to('Выдан')
    tap('Выдан')
    scroll_to('Сохранить')
    tap('Сохранить')
    wait_for('Проверьте поле')
    check('delivery without reason stays local and does not submit or change the order', lambda: control()['policyStatus'] == 'READY' and len(control()['transitionRequests']) == 1)
    screenshot('policy-reason-required')
    scroll_to('Причина перехода или исключения', editable=True)
    fill('Причина перехода или исключения', 'Synthetic owner debt exception')
    adb('shell', 'input', 'keyevent', 4)
    scroll_to('Сохранить')
    tap('Сохранить')
    until = time.monotonic() + 20
    while time.monotonic() < until and control()['policyStatus'] != 'DELIVERED':
        time.sleep(.3)
    state = control()
    check('authorized owner reason reaches immutable history with one delivery effect', lambda: state['policyStatus'] == 'DELIVERED' and state['transitionRequests'] == [{'status': 200}, {'status': 200}] and sum(row['toStatus'] == 'DELIVERED' and row['reason'] == 'Synthetic owner debt exception' for row in state['policyHistory']) == 1)
    screenshot('policy-delivered-with-reason')
    tab('Главная')
    scroll_to('Устное согласие зафиксировано сотрудником', contains=True)
    check('native dashboard translates the persisted staff-verbal audit event', lambda: find('Устное согласие зафиксировано сотрудником', contains=True) is not None)
    screenshot('policy-manual-audit')


try:
    if args.suite == 'layouts':
        layouts()
    elif args.suite == 'compact':
        compact()
    elif args.suite == 'cutout':
        cutout()
    elif args.suite == 'preferences':
        preference_restart()
    elif args.suite == 'links':
        linking()
    elif args.suite == 'sharing':
        sharing()
    elif args.suite == 'search':
        global_search()
    elif args.suite == 'search-back':
        search_back()
    elif args.suite == 'approval-links':
        approval_links()
    elif args.suite == 'policies':
        policies()
    else:
        main()
except Exception as error:
    RESULTS.append({'name': 'native scenario', 'passed': False, 'error': str(error)})
    screenshot(args.phase + '-failure')
finally:
    (OUT / (args.phase + '-' + args.suite + '-results.json')).write_text(json.dumps(RESULTS, ensure_ascii=False, indent=2))
print(json.dumps(RESULTS, ensure_ascii=False))
raise SystemExit(0 if RESULTS and all(row['passed'] for row in RESULTS) else 1)
