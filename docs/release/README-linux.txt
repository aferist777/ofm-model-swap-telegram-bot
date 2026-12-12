БОТ ДЛЯ РИЛСОВ — КАК ЗАПУСТИТЬ НА СЕРВЕРЕ (Linux x64), версия {{VERSION}}
=========================================================================

Нужен сервер с Linux (Ubuntu, Debian и т. п., 64 бит) и доступ к его терминалу.
Команды ниже набираются в терминале сервера по одной.

1. Свой бот в Telegram: @BotFather -> /newbot -> имя любое -> ник с «bot» на
   конце. BotFather пришлёт токен вида 123456789:AAH... — сохраните его.

2. Скачайте архив на сервер (со страницы проекта на GitHub: {{REPO}}/releases)
   и распакуйте:
      cd ~
      wget -O reels-bot.tar.gz "{{REPO}}/releases/download/v{{VERSION}}/{{DIR}}.tar.gz"
      tar -xzf reels-bot.tar.gz
      mv {{DIR}} reels-bot
      cd reels-bot

3. Проверка, всё ли на месте:
      ./reels-bot --check

4. Первый запуск — токен и хозяин:
      ./reels-bot
   Вставьте токен и нажмите Enter. Программа покажет ссылку на бота: откройте
   её в Telegram и нажмите «Старт» — кто нажмёт первым, тот и хозяин. Когда в
   окне появится «Бот работает» — остановите программу: Ctrl+C.

5. Чтобы бот работал всегда (и после перезагрузки сервера) — служба systemd.
   Выполните, находясь в папке программы (шаг 2, команда cd), — первая команда
   одной строкой:
      printf '[Unit]\nDescription=Reels bot\nAfter=network-online.target\n[Service]\nWorkingDirectory=%s\nExecStart=%s/reels-bot\nRestart=always\n[Install]\nWantedBy=multi-user.target\n' "$(pwd)" "$(pwd)" | sudo tee /etc/systemd/system/reels-bot.service > /dev/null
      sudo systemctl daemon-reload
      sudo systemctl enable --now reels-bot
   Журнал бота:  journalctl -u reels-bot -f
   Остановить:   sudo systemctl stop reels-bot

6. Группа: создайте группу в Telegram (создатель — вы), включите «Темы» и
   нажмите у бота «Добавить в группу» — он сам создаст темы, потом попросит
   ключ kie.ai.

ПОЛЕЗНОЕ
- Обновление (данные остаются — папка data, файл bot.env):
      sudo systemctl stop reels-bot
      cd ~
      wget -O new.tar.gz "НОВАЯ_ССЫЛКА"
      tar -xzf new.tar.gz
      cp reels-bot-*-linux-x64/reels-bot ~/reels-bot/reels-bot
      chmod +x ~/reels-bot/reels-bot
      sudo systemctl start reels-bot
- Нейросеть в помощь: отдайте файл AI-SETUP.md из архива ChatGPT или Claude —
  она проведёт по установке и ошибкам простыми вопросами.
- Сменить токен: sudo systemctl stop reels-bot; ./reels-bot --token;
  потом Ctrl+C и sudo systemctl start reels-bot.
- Перенос с компьютера: скопируйте на сервер всю папку с data и bot.env
  (Windows-файлы reels-bot.exe и vendor замените файлами из этого архива).
- bot.env — как пароль: в нём токен и ключи. Никому его не пересылайте.
- Instagram иногда не отдаёт видео на адреса серверов. Если рилсы по ссылке
  не скачиваются — скачайте видео сами и пришлите боту файлом.


REELS BOT — RUNNING ON A SERVER (Linux x64), version {{VERSION}}
================================================================
1. Create a bot with @BotFather (/newbot) and keep the token.
2. Download and unpack (from the project page on GitHub: {{REPO}}/releases):
      cd ~ && wget -O reels-bot.tar.gz "LINK" && tar -xzf reels-bot.tar.gz && mv {{DIR}} reels-bot && cd reels-bot
3. Check: ./reels-bot --check
4. First run: ./reels-bot — paste the token, press Enter, open the bot link it
   prints and tap "Start" — whoever taps first is the owner. Then Ctrl+C.
5. Run it as a systemd service — see step 5 above (same commands).
6. Create a Telegram group with "Topics" on and add the bot as an admin —
   it sets itself up, then asks for a kie.ai key.
Update: stop the service, replace the reels-bot file, chmod +x, start again.
AI helper: give AI-SETUP.md from the archive to ChatGPT or Claude — it walks you through.
bot.env holds your token and keys — never share it.
