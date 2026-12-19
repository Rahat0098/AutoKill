import json, urllib.request, time

B = 'http://127.0.0.1:8787'

def post(path, obj, timeout=120):
    req = urllib.request.Request(B + path, data=json.dumps(obj).encode(), headers={'Content-Type': 'application/json'})
    return json.loads(urllib.request.urlopen(req, timeout=timeout).read())

r = post('/v1/chromium/open', {'url': 'http://127.0.0.1:8787/', 'viewport': {'w': 412, 'h': 900}})
pid = r.get('pageId')
print('page', pid)
if not pid:
    print(r)
    raise SystemExit(1)

try:
    def E(js, quiet=True):
        rr = post('/v1/chromium/action', {'pageId': pid, 'action': 'eval', 'js': js})
        if not rr.get('ok'):
            if not quiet:
                print('EVAL ERR', rr)
            return None
        return rr.get('result')

    state = {
        'onboarding_complete': True,
        'user': {'uid': 'tester', 'email': 't@example.com'},
        'settings': {'theme': 'dark', 'defaultTabs': 2, 'defaultRefreshSec': 30, 'defaultScrollSec': 8, 'preferredProxyCountry': 'NL', 'notifications': True},
        'vpn': {'mode': 'Auto', 'country': 'NL', 'status': 'Off', 'maxLatencyMs': 300, 'autoFailover': True, 'autoConnect': True, 'server': None, 'customWg': ''},
        'sessions': [], 'schedules': [], 'servers': [], 'proxies': [],
        'profiles': [{'id': 'default', 'name': 'QA-Profile-01', 'status': 'running'}],
        'activeProfileId': 'default', 'profileProxies': {}, 'tests': [],
        'myProxies': [
            {'name': 'Local A', 'protocol': 'socks5', 'host': '127.0.0.1', 'port': 18096, 'username': '', 'password': '', 'enabled': True, 'exitIp': '127.0.0.1', 'country': 'US', 'detectState': 'detected', 'detectUrl': 'http://127.0.0.1.nip.io:8798/blocked', 'detectSnippet': 'Proxy detected Your connection appears to be using a proxy', 'detectMatched': ['proxy detected', 'using a proxy/vpn']},
            {'name': 'Local B', 'protocol': 'socks5', 'host': '127.0.0.1', 'port': 18097, 'username': '', 'password': '', 'enabled': True, 'exitIp': '127.0.0.1', 'country': 'US', 'detectState': 'clean', 'detectUrl': 'http://127.0.0.1.nip.io:8798/clean'},
            {'name': 'Off C', 'protocol': 'socks5', 'host': '127.0.0.1', 'port': 18098, 'username': '', 'password': '', 'enabled': False, 'exitIp': '127.0.0.1', 'country': 'US'},
        ],
        'pdUrl': '',
    }
    E("localStorage.setItem('autopilot_clone_v1', " + json.dumps(json.dumps(state)) + "); true")
    E("location.href='http://127.0.0.1:8787/?t=ui1#proxies'; true")
    time.sleep(3.2)

    cards_js = r"""
JSON.stringify([...document.querySelectorAll('#main .nested')]
  .filter(el => el.querySelector('[data-act="px-delete"], [data-act="px-stay"]'))
  .map(el => ({
    title: el.querySelector('b')?.textContent || '',
    btns: [...el.querySelectorAll('.btn-row button')].map(b => ({act: b.dataset.act, label: b.textContent.trim()})),
    chip: el.querySelector('.chip.auth')?.textContent || '',
    text: el.innerText.replace(/\n+/g, ' | ').slice(0, 300)
  })))
"""

    def cards(label):
        raw = E(cards_js, False)
        arr = json.loads(raw or '[]')
        for item in arr:
            item['hasDet'] = ('DETECTED' in item['text'] or 'Proxy detected' in item['text'])
        summary = [{'t': c['title'], 'acts': [b['act'] for b in c['btns']], 'labels': [b['label'] for b in c['btns']], 'chip': c['chip'], 'hasDet': c['hasDet']} for c in arr]
        print(label, json.dumps(summary, ensure_ascii=False))
        return arr

    def click_stay(name):
        js = r"""
(() => {
  const card = [...document.querySelectorAll('#main .nested')].find(el => (el.querySelector('b')?.textContent || '') === %s);
  const btn = card && card.querySelector('[data-act="px-stay"]');
  if (!btn) return 'NO_BTN';
  btn.click(); return 'OK';
})()
""" % json.dumps(name)
        res = E(js, False)
        print('click_stay', name, res)
        return res

    c = cards('INITIAL')
    assert [b['act'] for b in c[0]['btns']] == ['px-delete', 'px-stay'], 'A must show only Delete Proxy + Stay Proxy'
    assert c[0]['btns'][0]['label'] == 'Delete Proxy' and c[0]['btns'][1]['label'] == 'Stay Proxy'
    assert 'DETECTED' in c[0]['chip'], 'A DETECTED chip missing'
    assert [b['act'] for b in c[1]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'], 'B normal 4 buttons'
    assert [b['act'] for b in c[2]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and c[2]['btns'][2]['label'] == 'Enable', 'C normal 4 buttons with Enable'
    assert 'DETECTED' not in c[1]['chip'] and 'DETECTED' not in c[2]['chip']

    assert click_stay('Local A') == 'OK'
    time.sleep(0.8)
    c = cards('AFTER_STAY')
    st = json.loads(E("JSON.stringify({ack:!!S.myProxies[0].detectAck, state:S.myProxies[0].detectState, toast:document.querySelector('#toast')?.innerText||''})", False))
    print('STATE AFTER STAY:', st)
    assert [b['act'] for b in c[0]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'], 'A 4 buttons back after Stay'
    assert 'DETECTED' in c[0]['chip'] and c[0]['hasDet'] and st['ack'] and st['state'] == 'detected', 'DETECTED mark must stay after Stay'

    # reload and confirm persistence
    E("location.reload(); true")
    time.sleep(3.2)
    c = cards('AFTER_RELOAD')
    assert [b['act'] for b in c[0]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and 'DETECTED' in c[0]['chip'], 'Stay + mark persist after reload'

    def run_detect(url, maxs=50):
        E("document.querySelector('#pd-url').value = " + json.dumps(url) + "; document.querySelector('[data-act=\"pd-run\"]').click(); true")
        last = None
        for _ in range(int(maxs / 1.2)):
            time.sleep(1.2)
            raw = E("JSON.stringify({running: typeof _pdRunning!=='undefined' ? _pdRunning : null, last: S.pdLast || null, res: document.querySelector('#pd-result')?.textContent || '', px: S.myProxies.map(p => ({n:p.name, st:p.detectState||null, ack:!!p.detectAck, err:p.detectError||null, snip:(p.detectSnippet||'').slice(0,45)}))})", False)
            if not raw:
                continue
            last = json.loads(raw)
            if last['running'] is False and last['last']:
                break
        print('RUN', url.split('/')[-1], json.dumps({'last': last and last['last'], 'px': last and last['px'], 'res': last and last['res']}, ensure_ascii=False))
        time.sleep(0.5)
        return cards('CARDS after ' + url.split('/')[-1])

    # 1) clean run clears detection + ack -> normal 4 buttons, no mark
    c = run_detect('http://127.0.0.1.nip.io:8798/clean')
    assert [b['act'] for b in c[0]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and 'DETECTED' not in c[0]['chip'], 'A clean clears DETECTED mark'
    ack = json.loads(E("JSON.stringify({ack: 'detectAck' in S.myProxies[0], state: S.myProxies[0].detectState})", False))
    print('A AFTER CLEAN:', ack)
    assert ack['ack'] is False and ack['state'] == 'clean'

    # 2) blocked run re-detects A and B -> 2 buttons each + DETECTED
    c = run_detect('http://127.0.0.1.nip.io:8798/blocked')
    assert [b['act'] for b in c[0]['btns']] == ['px-delete', 'px-stay'] and [b['act'] for b in c[1]['btns']] == ['px-delete', 'px-stay'], 'Both detected show 2 buttons'
    assert 'DETECTED' in c[0]['chip'] and 'DETECTED' in c[1]['chip']
    assert [b['act'] for b in c[2]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'], 'Failed C stays normal 4 buttons'

    # 3) Stay on A only; rerun blocked -> A stays 4 buttons + DETECTED, B stays 2 + DETECTED
    assert click_stay('Local A') == 'OK'
    time.sleep(0.6)
    c = cards('STAY_A_AGAIN')
    assert [b['act'] for b in c[0]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and 'DETECTED' in c[0]['chip']
    c = run_detect('http://127.0.0.1.nip.io:8798/blocked')
    assert [b['act'] for b in c[0]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and 'DETECTED' in c[0]['chip'], 'A stays 4 btns + DETECTED after rerun'
    assert [b['act'] for b in c[1]['btns']] == ['px-delete', 'px-stay'] and 'DETECTED' in c[1]['chip'], 'B still 2 btns + DETECTED'

    # 4) final clean clears A mark (ack removed) and B mark
    c = run_detect('http://127.0.0.1.nip.io:8798/clean')
    assert [b['act'] for b in c[0]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and 'DETECTED' not in c[0]['chip'], 'A final clean clears mark'
    assert [b['act'] for b in c[1]['btns']] == ['px-test-one', 'px-edit', 'px-toggle', 'px-delete'] and 'DETECTED' not in c[1]['chip'], 'B final clean clears mark'
    print('UI LIFECYCLE TEST PASSED')
finally:
    post('/v1/chromium/close', {'pageId': pid})
