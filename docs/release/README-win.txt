БОТ ДЛЯ РИЛСОВ — КАК ЗАПУСТИТЬ (Windows), версия {{VERSION}}
================================================================

1. Распакуйте архив в отдельную папку, например C:\reels-bot.
   Внутри — reels-bot.exe и папка vendor (ffmpeg, yt-dlp). Не разделяйте их.

2. Создайте своего бота в Telegram: откройте @BotFather, отправьте /newbot,
   имя — любое, ник — латиницей с «bot» на конце (например my_reels_bot).
   BotFather пришлёт токен — строку вида 123456789:AAH... Сохраните её у себя.

3. Запустите reels-bot.exe двойным щелчком.
   Если Windows покажет «Windows защитила компьютер» — нажмите «Подробнее»,
   потом «Выполнить в любом случае».

4. Окно попросит токен. Вставьте его ПРАВОЙ КНОПКОЙ МЫШИ и нажмите Enter.
   Программа проверит токен и запомнит его — больше спрашивать не будет.

5. В окне появится ссылка на вашего бота. Откройте её в Telegram и нажмите
   «Старт» — кто нажмёт первым, тот и хозяин бота.

6. Бот попросит добавить его администратором в группу с темами:
   создайте группу в Telegram (создатель — вы), включите в ней «Темы»
   и нажмите у бота «Добавить в группу» — он сам создаст темы.
   Потом бот попросит ключ kie.ai (Google и Claude — по желанию, /settings).

Бот работает, пока открыто окно программы и включён компьютер.
Чтобы бот работал круглосуточно — перенесите всю папку на свой сервер
(версия для Linux, там свой README).

ПОЛЕЗНОЕ
- Обновление: закройте окно, замените reels-bot.exe новым (из нового архива —
  только этот файл), запустите снова. Персонажи, видео и настройки остаются
  (папка data и файл bot.env).
- Проверка, всё ли на месте: в папке программы откройте командную строку
  (в адресной строке Проводника наберите cmd и Enter) и выполните:
      reels-bot.exe --check
- Сменить токен: reels-bot.exe --token
- Файл bot.env — как пароль: в нём токен и ключи. Никому его не пересылайте.
- Перенос на другой компьютер: копируйте всю папку целиком. На сервер с Linux —
  только папку data и файл bot.env (программа там своя, из Linux-архива).
- Нейросеть в помощь: отдайте файл AI-SETUP.md из этой папки ChatGPT или
  Claude — она проведёт по установке и ошибкам простыми вопросами.


REELS BOT — HOW TO RUN (Windows), version {{VERSION}}
=====================================================

1. Unzip the archive into its own folder, e.g. C:\reels-bot.
   Inside: reels-bot.exe and the vendor folder (ffmpeg, yt-dlp). Keep them together.
2. Create your Telegram bot: open @BotFather, send /newbot, any name, a username
   ending in "bot". BotFather sends a token like 123456789:AAH... Keep it.
3. Double-click reels-bot.exe. If Windows says "Windows protected your PC",
   click "More info" -> "Run anyway".
4. The window asks for the token: paste it with a RIGHT CLICK and press Enter.
5. The window shows a link to your bot. Open it in Telegram and tap "Start" —
   whoever taps first becomes the owner.
6. The bot asks you to add it as an admin to a group with Topics: create a
   Telegram group (you are the creator), turn on "Topics" and tap "Add to a
   group" in the bot — it creates its topics itself, then asks for the kie.ai
   key (Google and Claude are optional, /settings).

The bot runs while the program window is open and the computer is on.
Update: close the window, replace reels-bot.exe with the new one, start again —
your characters, videos and settings stay (the data folder and bot.env).
Check: reels-bot.exe --check   Change the token: reels-bot.exe --token
bot.env holds your token and keys — never share it.
AI helper: give AI-SETUP.md from this folder to ChatGPT or Claude — it walks you through.
