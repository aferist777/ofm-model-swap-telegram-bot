# OFM Model Swap — Telegram bot for AI character swap in Instagram Reels

[![Latest release](https://img.shields.io/github/v/release/aferist777/ofm-model-swap-telegram-bot)](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Windows | Linux](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue)
![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)

A self-hosted Telegram bot that swaps the person in an Instagram reel or any short video for **your own AI character**,
keeping the original motion, timing and facial expressions. Built for AI influencer and OFM content: a character
library, outfits, a photo studio and image-to-video in one Telegram group with Topics.

**It runs on your computer or server and belongs only to you.** No third-party service in between: you create your own
bot in [`@BotFather`](https://t.me/BotFather), generations are paid from your own [kie.ai](https://kie.ai) balance, keys stay in `bot.env` next to
the program.

**[Installation](#installation)** · [Features](#features) · [Troubleshooting](#troubleshooting) ·
[Run from source](#run-from-source) · [Русская версия](#русский)

## Features

- **Character swap in Reels** — send an Instagram reel link or a video file, pick a character and a look; the bot
  renders a new video with your character in place of the person (Seedance 2.5 via kie.ai).
- **Character library** — characters with several looks (outfits); create a character from a photo.
- **Take the outfit** — dress your character in the clothes from any photo.
- **Photo studio** — new photos of your character based on a reference photo (Seedream).
- **Video studio** — animate a look from a text prompt, a reel link or a video file (image-to-video).
- **1080p upscale** for finished videos.
- **Instagram downloader** — reels, posts and carousels go straight into the group's topics.
- **Clean Telegram workflow** — the bot builds its own topics (Inbox Videos, Inbox Photos, Ready Videos, Ready Photos,
  Trash), a control panel in General and short guides; English and Russian interface.
- **Price on every button** before you start a generation.

## Installation

### What you need

- A Windows 10/11 x64 computer **or** a Linux x64 server (Ubuntu, Debian…). ffmpeg and yt-dlp are bundled — nothing
  else to install.
- A Telegram account.
- A [kie.ai](https://kie.ai) account with a balance — generations are paid there; the price is shown on each button.

The bot works while the program runs: on Windows — while its window is open and the PC is on; on a Linux server — 24/7
as a service.

### Step 1. Create your Telegram bot

1. Open [`@BotFather`](https://t.me/BotFather) in Telegram and send `/newbot`.
2. Enter any name, then a username that ends in `bot` (for example `my_reels_bot`).
3. BotFather replies with a token like `123456789:AAH…`. Keep it — the program asks for it once.

### Step 2a. Windows

1. Download `reels-bot-<version>-win-x64.zip` from
   [Releases](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest) → **Assets**.
2. Unzip it into its own folder, e.g. `C:\reels-bot`. Keep `reels-bot.exe` and the `vendor` folder together.
3. Double-click `reels-bot.exe`. If Windows shows “Windows protected your PC”, click **More info** → **Run anyway**
   (the program is not code-signed yet).
4. The window asks for the token: paste it with a **right click** and press **Enter**. The program checks the token and
   saves it to `bot.env` — it won't ask again.
5. The window shows a link to your bot — go to [Step 3](#step-3-set-up-in-telegram).

### Step 2b. Linux server (24/7)

Run these commands in the server terminal one by one. Set `VER` to the latest version from
[Releases](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest).

```bash
cd ~
VER=0.2.0
wget -O reels-bot.tar.gz "https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/download/v$VER/reels-bot-$VER-linux-x64.tar.gz"
tar -xzf reels-bot.tar.gz
mv "reels-bot-$VER-linux-x64" reels-bot
cd reels-bot
./reels-bot --check
```

First run — paste the token, press Enter, open the bot link it prints and tap **Start** in Telegram (see Step 3). When
you see that the bot is running, stop it with **Ctrl+C**:

```bash
./reels-bot
```

Run it as a service so it keeps working after a reboot (from the `reels-bot` folder):

```bash
printf '[Unit]\nDescription=Reels bot\nAfter=network-online.target\n[Service]\nWorkingDirectory=%s\nExecStart=%s/reels-bot\nRestart=always\n[Install]\nWantedBy=multi-user.target\n' "$(pwd)" "$(pwd)" | sudo tee /etc/systemd/system/reels-bot.service > /dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now reels-bot
```

Log: `journalctl -u reels-bot -f` · Stop: `sudo systemctl stop reels-bot`

### Step 3. Set up in Telegram

1. **Open your bot and tap Start.** Whoever taps first becomes the owner — do it yourself right after the first run.
2. **Create a group with Topics.** In Telegram create a group (you are the creator) → group settings → turn on
   **Topics**.
3. **Add the bot as an admin.** In the private chat the bot shows an **Add to a group** button → pick your group →
   confirm the admin rights. The bot creates its topics, pins a short guide in each and posts the control panel in
   General — no commands needed.
4. **Send your kie.ai key.** Right after that the bot asks for it in the private chat. Get the key at
   [kie.ai/api-key](https://kie.ai/api-key) (top up the balance first) and send it as a message — the bot checks it,
   shows the balance and deletes your message.

Done — send reel links, videos and photos to **General** in your group.

**Optional keys** (`/settings` → Keys): [Google AI Studio](https://aistudio.google.com/apikey) — free video analysis
and texts; [Claude](https://console.anthropic.com/settings/keys) — better texts, paid.

**AI helper.** Give `AI-SETUP.md` from the archive ([docs/release/AI-SETUP.md](docs/release/AI-SETUP.md)) to ChatGPT or
Claude — it walks you through installation and errors with simple questions.

### Updating

Your characters, videos and settings stay — they live in the `data` folder and `bot.env`.

- **Windows:** close the program window → copy **only** `reels-bot.exe` from the new archive into the program folder,
  replacing the old one → start it.
- **Linux:**

  ```bash
  sudo systemctl stop reels-bot
  cd ~ && rm -rf reels-bot-*-linux-x64
  VER=0.2.0   # new version
  wget -O new.tar.gz "https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/download/v$VER/reels-bot-$VER-linux-x64.tar.gz"
  tar -xzf new.tar.gz
  cp "reels-bot-$VER-linux-x64/reels-bot" ~/reels-bot/reels-bot && chmod +x ~/reels-bot/reels-bot
  sudo systemctl start reels-bot
  ```

**Moving from a PC to a server:** close the program on the PC, install on the server (Step 2b without the first run),
copy the `data` folder and `bot.env` into `~/reels-bot`, then start the service. No new token or Start needed.

### Troubleshooting

| What you see | What to do |
|---|---|
| “Windows protected your PC” | **More info** → **Run anyway**. |
| The window closes right away | Open `cmd` in the program folder and run `reels-bot.exe` — the error stays on screen. |
| “Telegram did not accept the token” | Copy the current token from [`@BotFather`](https://t.me/BotFather) (`/mybots` → your bot → API Token) and run `reels-bot --token`. |
| “Conflict: terminated by other getUpdates request” in the log | The same bot runs twice (e.g. on a PC and a server). Keep one. |
| The bot ignores you in the private chat | Someone else tapped Start first. Close the program, delete the `OWNER_ID=…` line in `bot.env`, start again and tap Start right away. |
| The bot does nothing in the group | Topics are on, the bot is an admin with rights to manage topics and pin messages, you don't post anonymously. |
| `--check` shows ✗ for ffmpeg or yt-dlp | The `vendor` folder is missing — unpack the whole archive again. |
| Reels don't download on a server | Instagram often blocks server IPs. Download the video yourself and send it to the bot as a file. |
| Generations don't start: no kie.ai key or low balance | Send the key in `/settings` → Keys and top up kie.ai. |

`bot.env` holds your token and keys — treat it like a password and never share it. Backup: copy the `data` folder and
`bot.env`.

## Run from source

Node.js 22 or newer.

```bash
npm install
npm run fetch-yt-dlp
npm run bot
```

Everything the bot keeps (data, log, `bot.env`) goes to `bot/`; set `BOT_DIR` for another folder. On the first run the
program asks for the token in the terminal, then continue with [Step 3](#step-3-set-up-in-telegram).

Build the program: `npm run build -- win` or `npm run build -- linux` → `dist/`. Offline checks that spend nothing:
`npm run standalone-check`, `npm run setup-check`.

## Responsible use

Use only content and faces you have the rights to, follow platform rules and the laws of your country. Whoever uses the
bot is responsible for what they create. License — [MIT](LICENSE).

---

## Русский

Telegram-бот для вашей группы с темами. Присылаете ссылку на рилс Instagram или видео — выбираете своего персонажа и
образ — бот делает видео, где вместо человека из рилса ваш персонаж: движения и мимика из исходника (модель Seedance
на [kie.ai](https://kie.ai)). Ещё: база персонажей и образов, «Взять одежду» с фото, фотостудия по референсу,
видеостудия (анимация образа), 1080p, скачивание рилсов, постов и каруселей Instagram.

**Бот работает у вас и принадлежит только вам.** Вы запускаете программу на своём компьютере с Windows или на сервере
с Linux, создаёте своего бота в [`@BotFather`](https://t.me/BotFather) — и всё: никаких чужих серверов и аккаунтов. Генерации оплачиваются с вашего
счёта kie.ai, ключи хранятся только у вас (файл `bot.env` рядом с программой).

### Что нужно

- Компьютер с Windows 10/11 (64 бит) **или** сервер с Linux (64 бит: Ubuntu, Debian…). ffmpeg и yt-dlp уже внутри —
  больше ничего ставить не надо.
- Аккаунт Telegram.
- Аккаунт [kie.ai](https://kie.ai) с балансом — генерации оплачиваются там, цена видна на кнопке до запуска.

Бот работает, пока работает программа: на Windows — пока открыто её окно и включён компьютер; на сервере с Linux —
круглосуточно, как служба.

### Шаг 1. Свой бот в Telegram

1. Откройте [`@BotFather`](https://t.me/BotFather) и отправьте `/newbot`.
2. Имя — любое, ник — латиницей с `bot` на конце (например `my_reels_bot`).
3. BotFather пришлёт токен вида `123456789:AAH…`. Сохраните его — программа спросит его один раз.

### Шаг 2а. Windows

1. Скачайте `reels-bot-<версия>-win-x64.zip` со страницы
   [Releases](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest) → **Assets**.
2. Распакуйте в отдельную папку, например `C:\reels-bot`. `reels-bot.exe` и папку `vendor` не разделяйте.
3. Запустите `reels-bot.exe` двойным щелчком. Если Windows покажет «Windows защитила компьютер» — «Подробнее» →
   «Выполнить в любом случае» (у программы пока нет цифровой подписи).
4. Окно попросит токен: вставьте его **правой кнопкой мыши** и нажмите **Enter**. Программа проверит токен и запомнит
   его в `bot.env` — больше спрашивать не будет.
5. В окне появится ссылка на вашего бота — дальше [шаг 3](#шаг-3-настройка-в-telegram).

### Шаг 2б. Сервер с Linux (круглосуточно)

Команды — в терминале сервера по одной. В `VER` — последняя версия со страницы
[Releases](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest).

```bash
cd ~
VER=0.2.0
wget -O reels-bot.tar.gz "https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/download/v$VER/reels-bot-$VER-linux-x64.tar.gz"
tar -xzf reels-bot.tar.gz
mv "reels-bot-$VER-linux-x64" reels-bot
cd reels-bot
./reels-bot --check
```

Первый запуск — вставьте токен, Enter, откройте ссылку на бота и нажмите «Старт» в Telegram (шаг 3). Когда бот
заработает — остановите программу: **Ctrl+C**.

```bash
./reels-bot
```

Служба — чтобы бот работал всегда, и после перезагрузки сервера (из папки `reels-bot`):

```bash
printf '[Unit]\nDescription=Reels bot\nAfter=network-online.target\n[Service]\nWorkingDirectory=%s\nExecStart=%s/reels-bot\nRestart=always\n[Install]\nWantedBy=multi-user.target\n' "$(pwd)" "$(pwd)" | sudo tee /etc/systemd/system/reels-bot.service > /dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now reels-bot
```

Журнал: `journalctl -u reels-bot -f` · Остановить: `sudo systemctl stop reels-bot`

### Шаг 3. Настройка в Telegram

1. **Откройте своего бота и нажмите «Старт».** Кто нажмёт первым, тот и хозяин — сделайте это сами сразу после первого
   запуска.
2. **Создайте группу с темами.** В Telegram создайте группу (создатель — вы) → настройки группы → включите «Темы».
3. **Добавьте бота администратором.** В личном чате бот покажет кнопку «Добавить в группу» → выберите группу →
   подтвердите права. Бот сам создаст темы, закрепит в каждой подсказку и пульт в General — команды не нужны.
4. **Пришлите ключ kie.ai.** Сразу после этого бот попросит его в личном чате. Ключ —
   [kie.ai/api-key](https://kie.ai/api-key) (сначала пополните баланс); пришлите его сообщением — бот проверит, покажет
   баланс и удалит ваше сообщение.

Готово — присылайте ссылки на рилсы, видео и фото в **General** вашей группы.

**По желанию** (`/settings` → «Ключи»): ключ [Google AI Studio](https://aistudio.google.com/apikey) — бесплатно смотрит
видео и пишет тексты; ключ [Claude](https://console.anthropic.com/settings/keys) — тексты аккуратнее, платно.

**Нейросеть в помощь.** Отдайте `AI-SETUP.md` из архива ([docs/release/AI-SETUP.md](docs/release/AI-SETUP.md))
ChatGPT или Claude — она проведёт по установке и ошибкам простыми вопросами.

### Обновление

Персонажи, видео и настройки остаются — они в папке `data` и файле `bot.env`.

- **Windows:** закройте окно программы → скопируйте из нового архива **только** `reels-bot.exe` в папку программы с
  заменой → запустите.
- **Linux:**

  ```bash
  sudo systemctl stop reels-bot
  cd ~ && rm -rf reels-bot-*-linux-x64
  VER=0.2.0   # новая версия
  wget -O new.tar.gz "https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/download/v$VER/reels-bot-$VER-linux-x64.tar.gz"
  tar -xzf new.tar.gz
  cp "reels-bot-$VER-linux-x64/reels-bot" ~/reels-bot/reels-bot && chmod +x ~/reels-bot/reels-bot
  sudo systemctl start reels-bot
  ```

**Перенос с компьютера на сервер:** закройте программу на компьютере, поставьте её на сервер (шаг 2б без первого
запуска), скопируйте папку `data` и файл `bot.env` в `~/reels-bot`, запустите службу. Токен и «Старт» заново не нужны.

### Если что-то не так

| Что видно | Что делать |
|---|---|
| «Windows защитила компьютер» | «Подробнее» → «Выполнить в любом случае». |
| Окно программы сразу закрывается | Откройте `cmd` в папке программы и запустите `reels-bot.exe` — текст ошибки останется на экране. |
| «Telegram не принял токен» | Возьмите актуальный токен в [`@BotFather`](https://t.me/BotFather) (`/mybots` → бот → API Token) и запустите `reels-bot --token`. |
| В журнале «Conflict: terminated by other getUpdates request» | Один и тот же бот запущен дважды (например, на компьютере и на сервере). Оставьте один. |
| Бот не отвечает в личном чате | «Старт» первым нажал кто-то другой. Закройте программу, удалите строку `OWNER_ID=…` в `bot.env`, запустите снова и сразу нажмите «Старт». |
| Бот не реагирует в группе | «Темы» включены, бот — администратор с правами на темы и закрепление, вы пишете не анонимно. |
| `--check`: ✗ у ffmpeg или yt-dlp | Нет папки `vendor` — распакуйте архив заново целиком. |
| Рилсы не скачиваются на сервере | Instagram часто не отдаёт видео на адреса серверов. Скачайте видео сами и пришлите боту файлом. |
| Генерации не идут: нет ключа kie.ai или мало денег | Пришлите ключ в `/settings` → «Ключи», пополните kie.ai. |

`bot.env` — как пароль: в нём токен и ключи, никому его не пересылайте. Резервная копия — папка `data` и файл `bot.env`.

### Запуск из исходников

Нужен Node.js 22 или новее: `npm install`, `npm run fetch-yt-dlp`, `npm run bot`. Всё бота — в папке `bot/` рядом
(данные, журнал, `bot.env`); другая папка — переменная `BOT_DIR`. Первый раз программа спросит токен в терминале,
дальше — [шаг 3](#шаг-3-настройка-в-telegram). Сборка: `npm run build -- win` или `npm run build -- linux` → `dist/`.
Проверки без сети и без трат: `npm run standalone-check`, `npm run setup-check`.

### Что важно знать

- Генерации платные — на вашем счёте kie.ai. Цена каждой видна на кнопке до запуска.
- Используйте только тот контент и те лица, на которые у вас есть права, и соблюдайте правила площадок и законы своей
  страны. Ответственность за созданное — на том, кто им пользуется.
- Лицензия — [MIT](LICENSE).
