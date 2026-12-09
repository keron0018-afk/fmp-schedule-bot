#!/usr/bin/env python3
"""Configure an already deployed Telegram bot's webhook and menu button."""
import json
import os
from urllib.request import Request, urlopen

token = os.environ.get('BOT_TOKEN', '')
url = os.environ.get('WEB_APP_URL', '').rstrip('/')
secret = os.environ.get('WEBHOOK_SECRET', '')
if not token or not url.startswith('https://') or not secret:
    raise SystemExit('Set BOT_TOKEN, WEB_APP_URL and WEBHOOK_SECRET')


def call(method, payload):
    req = Request(f'https://api.telegram.org/bot{token}/{method}',
                  data=json.dumps(payload).encode(),
                  headers={'Content-Type': 'application/json'})
    with urlopen(req, timeout=15) as response:
        result = json.load(response)
    if not result.get('ok'):
        raise RuntimeError(f'Telegram rejected {method}')


call('setWebhook', {'url': url + '/telegram/webhook', 'secret_token': secret, 'allowed_updates': ['message']})
call('setChatMenuButton', {'menu_button': {'type': 'web_app', 'text': 'Расписание', 'web_app': {'url': url + '/'}}})
print('Webhook and menu button configured')
