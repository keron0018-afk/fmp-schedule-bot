# Публикация на Vercel + Supabase

Исходники для Vercel: `app.py`, `server.py`, `requirements.txt`, `vercel.json`, `index.html`, `app.js`, `style.css`. SQLite и исходный Excel в GitHub не загружаются. База в Supabase уже заполнена 7317 занятиями первого курса.

1. Импортируйте этот приватный репозиторий в Vercel как новый проект. Vercel выдаст адрес `*.vercel.app`, отдельный домен покупать не нужно.
2. В разделе Environment Variables проекта задайте:
   - `SUPABASE_URL`: URL проекта Supabase.
   - `SUPABASE_SECRET_KEY`: **secret** ключ Supabase. Только на сервере, никогда в исходниках GitHub.
   - `BOT_TOKEN`: новый токен после перевыпуска в @BotFather.
   - `OWNER_TELEGRAM_ID`: `6413448412`.
   - `WEB_APP_URL`: итоговый адрес Vercel с `https://`.
   - `WEBHOOK_SECRET`: случайная строка латинскими буквами, цифрами, `_` или `-` длиной 32–64 символа.
3. После задания переменных сделайте redeploy и проверьте `/api/me` в обычном браузере: должен возвращаться HTTP 401. В Telegram он откроется с подписанными данными пользователя.
4. Настройте `setWebhook` и `setChatMenuButton` через `register_webhook.py` с теми же тремя переменными `BOT_TOKEN`, `WEB_APP_URL`, `WEBHOOK_SECRET`. Можно также задать Menu Button вручную в @BotFather; webhook всё равно нужен для ответа на `/start` и `/id`.

Новый токен и ключ Supabase нельзя публиковать в GitHub. Прежний токен бота был отправлен в переписке и должен быть перевыпущен.
