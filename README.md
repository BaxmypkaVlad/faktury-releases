# Faktury · Paws Prague

Приложение для выставления фактур (на чешском) для петситтинга Светы.
Работает прямо в браузере, без сервера и интернета.

## Windows-приложение
Скачайте `Faktury-Setup-X.Y.Z.exe` со страницы
[Releases](https://github.com/BaxmypkaVlad/faktury-releases/releases/latest) и запустите. Ставится без прав
администратора, создаёт ярлык «Faktury» на рабочем столе и дальше обновляется сама
(Nastavení → «Zkontrolovat aktualizace»; когда новая версия скачана, сверху появляется «Restartovat a aktualizovat»).
Windows может показать «Windows ochránil váš počítač» — «Další informace → Přesto spustit» (у программы нет платной подписи).

- Данные: `%APPDATA%\Faktury\data.json` (атомарная запись, `data.prev.json` — прошлая версия),
  при каждом запуске автокопия в `backups\` (последние 30, восстановление: Nastavení → «Obnovit z automatické kopie…»).
- PDF: на странице фактуры «Uložit PDF» → по умолчанию `Dokumenty\Faktury\`.
- Перенос данных из браузерной версии: в браузере Nastavení → Stáhnout zálohu, в программе Nastavení → Obnovit ze zálohy.

### Выпуск новой версии
1. Поднять `version` в `package.json` (например `1.0.1`), закоммитить и отправить в `main`.
2. GitHub Actions (`.github/workflows/release.yml`) соберёт установщик на Windows и опубликует релиз.
   Установленные программы подтянут обновление в течение 4 часов или по кнопке.

Локально: `npm install`, `npm start` — окно приложения; `npm run dist` — установщик (на Windows).
Код Electron: `electron/main.js` (окно, файл данных, автокопии, PDF, обновления через electron-updater),
`electron/preload.js` (`window.desktop`). `js/store.js` сам выбирает хранилище: есть `window.desktop` → файл, нет → localStorage.

## Как открыть (PWA)
Адрес: **http://localhost:8790** — локальный сервер стартует сам вместе с Mac
(LaunchAgent `com.baxmypka.faktury`, раздаёт копию из `~/Library/Application Support/FakturySveta`).
В Chrome: значок «Установить» в адресной строке → приложение «Faktury» в Dock, работает и офлайн.

После правок кода: `npm run publish-local` (копирует файлы и перезапускает сервер; в `sw.js` поднять VERSION).

## Первый запуск
1. **Nastavení** — имя, адрес, IČO, номер счёта (проверяется, сразу показывается IBAN).
   В поле «Zápis v rejstříku» допишите, какой živnostenský úřad ведёт запись.
2. **Služby** — подправьте цены (там примерные).
3. **+ Nová faktura** → выбрать/создать клиента → «Rychle přidat» услуги → Uložit.
4. На странице фактуры: **Tisk / uložit PDF** → «Uložit jako PDF», **Poslat e-mailem** (готовое письмо, PDF приложить), **✓ Přišla platba**.

## Что есть
- Нумерация по годам (`{YYYY}{NNN}` → 2026001), номер = variabilní symbol.
- QR Platba (стандарт ČBA) — клиент оплачивает, сканировав код в банковском приложении.
- Статусы: čeká na platbu / po splatnosti / zaplaceno; суммы за год.
- Duplikovat — для постоянных клиентов.
- Старые фактуры не меняются при изменении настроек (данные «фотографируются» в фактуру).

## Учёт
- **Klienti → karta klienta**: контакты, заметки, животные (имя, вид, заметка), история фактур, суммы.
- В фактуре отмечается, за какое животное.
- **Statistiky**: по месяцам, клиентам, услугам, животным.
- **Daně**: оценка налога, sociální и zdravotní pro vedlejší činnost (paušál 60 %), по оплаченным фактурам. Параметры года — `TAX_PARAMS` в `js/core.js`, обновлять каждый январь.

## Важно: данные
Всё хранится в браузере (localStorage) на этом компьютере + **автосохранение в файл**
(Nastavení → Automatické ukládání, выбрать файл в iCloud Drive). Дополнительно раз в месяц можно
**Nastavení → Stáhnout zálohu**, файл положить в iCloud Drive. Восстановление — там же.

## Разработка
- `js/core.js` — чистая логика (IBAN, SPD, нумерация, суммы), тесты: `npm test`
- `js/store.js` — хранилище и бэкап, `js/sheet.js` — шаблон A4, `js/app.js` — экраны
- `vendor/qrcode.js` — qrcode-generator 1.4.4 (MIT)
