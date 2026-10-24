"""Audit-only Android UI helpers; operates only on the owned read-only emulator."""
import subprocess, time, re, json, xml.etree.ElementTree as ET
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3]
E=ROOT/'.codex-progress/tmp/audit-20261024'
ADB='/Users/nurassyl/Library/Android/sdk/platform-tools/adb'
def adb(*args, timeout=25):
    return subprocess.check_output([ADB,'-s','emulator-5580',*map(str,args)],timeout=timeout)
def ui():
    adb('shell','uiautomator','dump','/sdcard/ustadesk-audit.xml')
    value=adb('exec-out','cat','/sdcard/ustadesk-audit.xml')
    return list(ET.fromstring(value).iter('node'))
def labels():
    return [(n.get('text') or n.get('content-desc'),n.get('bounds')) for n in ui() if n.get('text') or n.get('content-desc')]
def tap(label, contains=False):
    for n in ui():
        values=[n.get('text',''),n.get('content-desc','')]
        if (any(label in x for x in values) if contains else label in values):
            a,b,c,d=map(int,re.findall(r'\d+',n.get('bounds')))
            if c<=a or d<=b or b>=2337 or d<300:continue
            adb('shell','input','tap',(a+c)//2,(b+d)//2);time.sleep(.5);return True
    return False
def swipe(up=True):
    adb('shell','input','swipe',540,1950 if up else 500,540,450 if up else 1950,320);time.sleep(.4)
def screenshot(name):
    (ROOT/'docs/audit/assets/screenshots'/f'android-{name}.png').write_bytes(adb('exec-out','screencap','-p'))
def find(label,steps=20,contains=False):
    for _ in range(steps):
        if tap(label,contains):return True
        swipe()
    return False
if __name__=='__main__':
    import sys
    if sys.argv[1]=='labels':print(json.dumps(labels(),ensure_ascii=False,indent=2))
    elif sys.argv[1]=='tap':print(tap(sys.argv[2],contains='--contains' in sys.argv))
    elif sys.argv[1]=='scroll':
        for _ in range(int(sys.argv[2])):swipe()
        print(json.dumps(labels(),ensure_ascii=False,indent=2))
    elif sys.argv[1]=='shot':screenshot(sys.argv[2])
