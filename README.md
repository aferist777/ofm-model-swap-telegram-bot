# OFM Model Swap — Telegram bot for AI character swap in Instagram Reels

[![Latest release](https://img.shields.io/github/v/release/aferist777/ofm-model-swap-telegram-bot)](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Windows | Linux](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue)
![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)

A self-hosted Telegram bot that swaps the person in an Instagram reel or any short video for **your own AI character**,
keeping the original motion, timing and facial expressions. Built for AI influencer and OFM content: a character
library, outfits, a photo studio and image-to-video in one Telegram group with Topics.

**It runs on your computer or server and belongs only to you.** No third-party service in between: you create your own
bot in @BotFather, generations are paid from your own [kie.ai](https://kie.ai) balance, keys stay in `bot.env` next to
the program.

[Русская версия ниже](#русский)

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

## Quick start

1. **Create your bot.** In Telegram open @BotFather → `/newbot` → any name → a username ending in `bot`. Copy the token
   (`123456789:AAH…`).
2. **Download the program** from [Releases](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest):
   Windows — `reels-bot-…-win-x64.zip`, Linux — `reels-bot-…-linux-x64.tar.gz`. Unpack it.
3. **Run** `reels-bot.exe` (Linux: `./reels-bot`) and paste the token. Windows may show “Windows protected your PC” —
   click “More info” → “Run anyway” (the program is not code-signed yet).
4. **Open your bot in Telegram and tap Start.** Whoever taps first becomes the owner.
5. **Add the bot as an admin to a group with Topics.** Create a group (you are the creator), turn on Topics and use the
   bot's “Add to a group” button. The bot creates its topics, pins a guide in each and posts the control panel in
   General.
6. **Send your kie.ai key** when the bot asks for it in the private chat ([kie.ai/api-key](https://kie.ai/api-key), the
   account needs a balance). Done — send reel links to General.

Optional keys (`/settings` → Keys): [Google AI Studio](https://aistudio.google.com/apikey) — free video analysis and
texts; [Claude](https://console.anthropic.com/settings/keys) — better texts, paid.

The bot works while the program window is open (Windows) or as a service (Linux — see `README.txt` in the archive).
Step-by-step guide for an AI assistant that helps with installation: `AI-SETUP.md` in the archive
([docs/release/AI-SETUP.md](docs/release/AI-SETUP.md)).

## Requirements

- Windows 10/11 x64 or a Linux x64 server (ffmpeg and yt-dlp are bundled).
- A Telegram account and a group with Topics.
- A [kie.ai](https://kie.ai) account with a balance — generations are paid there; the price is shown on each button.

## Run from source

Node.js 22 or newer.

```
npm install
npm run fetch-yt-dlp
npm run bot
```

Everything the bot keeps (data, log, `bot.env`) goes to `bot/`; set `BOT_DIR` for another folder. On the first run the
program asks for the token in the terminal, then continue from step 4 of Quick start.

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
с Linux, создаёте своего бота в @BotFather — и всё: никаких чужих серверов и аккаунтов. Генерации оплачиваются с вашего
счёта kie.ai, ключи хранятся только у вас (файл `bot.env` рядом с программой).

### Как начать

1. **Свой бот в Telegram.** @BotFather → `/newbot` → имя любое → ник с `bot` на конце. Сохраните токен вида
   `123456789:AAH…`.
2. **Скачайте программу** со страницы [Releases](https://github.com/aferist777/ofm-model-swap-telegram-bot/releases/latest):
   Windows — `reels-bot-…-win-x64.zip`, Linux — `reels-bot-…-linux-x64.tar.gz`. Распакуйте.
3. **Запустите** `reels-bot.exe` (Linux: `./reels-bot`) и вставьте токен. Windows может предупредить «Windows защитила
   компьютер» — «Подробнее» → «Выполнить в любом случае» (у программы пока нет цифровой подписи).
4. **Откройте своего бота в Telegram и нажмите «Старт».** Кто нажмёт первым, тот и хозяин бота.
5. **Добавьте бота администратором в группу с темами.** Создайте группу (создатель — вы), включите в ней «Темы» и
   нажмите у бота «Добавить в группу». Бот сам создаст темы, закрепит в каждой подсказку и пульт в General.
6. **Пришлите ключ kie.ai** — бот попросит его в личном чате сразу после развёртывания
   ([kie.ai/api-key](https://kie.ai/api-key), нужен баланс). Готово: присылайте ссылки на рилсы в General.

По желанию (`/settings` → «Ключи»): ключ [Google AI Studio](https://aistudio.google.com/apikey) — бесплатно смотрит
видео и пишет тексты; ключ [Claude](https://console.anthropic.com/settings/keys) — тексты аккуратнее, платно.

Бот работает, пока открыто окно программы (Windows) или как служба (Linux — инструкция в `README.txt` внутри
архива). Подробная пошаговая инструкция для нейросети, которая поможет с установкой, — `AI-SETUP.md` в архиве
([docs/release/AI-SETUP.md](docs/release/AI-SETUP.md)).

### Запуск из исходников

Нужен Node.js 22 или новее: `npm install`, `npm run fetch-yt-dlp`, `npm run bot`. Всё бота — в папке `bot/` рядом
(данные, журнал, `bot.env`); другая папка — переменная `BOT_DIR`. Первый раз программа спросит токен в терминале,
дальше — как в «Как начать» с шага 4. Сборка: `npm run build -- win` или `npm run build -- linux` → `dist/`. Проверки
без сети и без трат: `npm run standalone-check`, `npm run setup-check`.

### Что важно знать

- Генерации платные — на вашем счёте kie.ai. Цена каждой видна на кнопке до запуска.
- Используйте только тот контент и те лица, на которые у вас есть права, и соблюдайте правила площадок и законы своей
  страны. Ответственность за созданное — на том, кто им пользуется.
- Лицензия — [MIT](LICENSE).
