# opencode-inbox-compact

> [!NOTE]
> **Legacy / Frozen (OpenCode Desktop `<= 2.5.1` Electron only)**
>
> Starting with **OpenCode Desktop `2.6.0` (Rune / Psychoscript)**, Electron/Chromium DOM was removed and legacy `.cjs` GUI bundles are no longer loaded. Both features of this plugin are now **built into OpenCode Desktop 2.6.0+**:
> - **Single-line compact rows (`28 pt`)**: Sidebar *List Options* → disable `Time`, `Project`, and `Server` row metadata.
> - **Unread section**: Sidebar *List Options* → *Group by → Status* (places `Needs you` with Questions, Approvals, Failed, and Unread sessions at the top).
>
> **Для OpenCode Desktop `<= 2.5.1` (Electron):** в `2.6.0+` плагин не загружается; компактные однострочные записи (`28 pt`) включаются через *List Options* (отключить `Time`/`Project`/`Server`), а секция непрочитанных — через *Group by → Status* (`Needs you`).

GUI-плагин OpenCode: однострочные компактные записи сессий в сайдбаре для
раскладки интерфейса **Inbox** + иконка-переключатель 28×28 в шапке сайдбара,
рядом с иконками других плагинов, и опциональный раздел **«Непрочитанные»**.

## Зачем

В раскладке Inbox каждая сессия занимает две строки: название, а под ним —
проект/ветка и прижатые к правому краю индикатор состояния и прошедшее время,
всё внутри блока 54 px. Плагин оставляет одну строку 24 px: убирает
проект/ветку, но **сохраняет индикатор и время**.

Раздел «Непрочитанные» (1.2): в 2.4.x хост убрал из сайдбара Inbox
собственную секцию, где собирались сессии с непрочитанными сообщениями (и
ручной маркер «непрочитанное»); остались секции needs/recent/working/archived/
drafts, и весь список сортируется только по времени. Плагин возвращает секцию
**по выбору** — пока она выключена, разметка хоста не меняется ни на узел.
Включается в настройках (Settings → Inbox compact → «Unread section»).

С 1.3 секция **не переносит строки** — она их только поднимает порядком (см.
«Почему не переносить»).

`notification.session.unread` хост по-прежнему считает — но на строки инбокса в
2.4.x маркер не ставит (маркер остался на строках Home и на аватарах проекта).
Поэтому детекция двухступенчатая: первичный сигнал — статус строки `done`/`failed`
(в реестре Inbox он и называется unread) или прямой маркер `data-status="unread"`
/ `data-unread`, плюс best-effort память по названию — если хост где угодно в
документе пометил строку с таким же названием, соответствующая строка инбокса
собирается в секцию. Когда маркер исчезает, строка возвращается в список хоста
на следующем проходе (память перестраивается каждый проход).

## Что делает

Разметка записи (проверено по живому DOM, OpenCode 2.3.0/2.4.2):

```
button[data-slot="sidebar-inbox-item"]      h-[54px] flex-col gap-1.5 p-2
├── span                                    аватар проекта + название
└── span                                    вторая строка (h-4, ps-6)
    ├── span.absolute                       значок сервера (если серверов несколько)
    ├── span.flex-1                         проект · worktree · branch   ← скрывается
    └── span (ms-auto)                      sr-only статус · точка/ActivityRing · время  ← остаётся
```

Когда `unreadSection` включён и в документе есть `[data-slot="sidebar-inbox"]`:

- перед списком появляется свой заголовок `[data-oc-inbox-unread-h]` —
  «Непрочитанные»/«Unread» (13 px, приглушённый, как шапки секций хоста) со
  счётчиком; он вставляется **рядом** со scroll-контейнером, в
  `[data-slot="sidebar-inbox"]`, и `position: sticky; top: 0`, поэтому остаётся
  над списком при прокрутке и перекрывает шапки секций хоста (`z-index` выше их
  `z-30`). Заголовок виден всегда при включённой опции, поэтому включение даёт
  немедленный видимый результат, даже если непрочитанных строк сейчас нет;
- непрочитанные строки помечаются атрибутом `data-oc-inbox-unread-row="true"`;
  хост считает их непрочитанными по `data-status="done"` / `"failed"` (в реестре
  Inbox это и есть «unread» — завершённый ответ, который ещё не прочитан),
  ручному маркеру `data-status="unread"` / `data-unread`, точке unread внутри
  строки, а также строки, чьё название хост пометил unread в другом месте
  документа; проверено по живому DOM 2.4.2: `data-status` у строк принимает
  значения `done | ready | working | approval`, поэтому поднимаются именно
  `done` (и `failed`, если есть);
- CSS поднимает помеченные строки наверх: `order: -1` у самой строки,
  `order: 0` у заголовка и `display: contents` у анонимных групп-обёрток внутри
  `[data-slot="sidebar-inbox-scroll"]`, чтобы их строки попали в общий flex-ряд
  контейнера. **Ни один узел хоста не меняет родителя**;
- строка, потерявшая маркер, просто теряет флаг на следующем проходе и
  остаётся ровно там, где её оставил хост;
- новая или пересортированная хостом строка и смена `data-status` (unread/read)
  пересобирают флаги на ближайшем проходе: gate наблюдает ещё и атрибуты
  `data-status`, `data-unread`, `lang`;
- выключение опции или скрытый документ (`document.hidden`) — заголовок
  снимается, флаги снимаются, корневой маркер `html[data-oc-inbox-unread]`
  убирается; список хоста после этого побайтно тот, что был до включения.

Правила (все — только под `html[data-oc-inbox-compact]` для старого поведения;
правила секции живут под собственными маркерами и существуют только пока
плагин их вставил):

- запись становится grid-ом `minmax(0,1fr) auto`: название слева, метаданные
  справа, высота `54 → 24 px`, `padding 8 → 2px 8px`, `gap 6px`, радиус 4 px;
- вторая строка перестаёт быть отдельной строкой (`position: static`,
  `width: auto`, `padding: 0`) и целиком уезжает в правую колонку;
- скрывается только `> span.flex-1` (проект/ветка); значок сервера
  (`> span.absolute`) становится строчным и остаётся;
- `[data-slot="sidebar-inbox-scroll"]`: `gap 2 → 1 px`;
- под `html[data-oc-inbox-unread]`: `>div{display:contents}` у групп-обёрток
  scroll-контейнера, `order:-1` у `[data-oc-inbox-unread-row="true"]`, `order:0`
  у своего заголовка; компактная высота (24 px + `overflow:hidden`) навешивается
  по флагу строки, а не по родителю, — иначе поднятая строка поехала бы по
  высоте от соседнего узла.

## Переключатель и настройки

Иконка 28×28 в шапке сайдбара — в том же ряду, где живут часы
`opencode-session-timestamps` (`[data-ocst-kind="toggle"]`) и пилюля
`opencode-llama-swap-stats`. Обе прежних разметки остаются: компактный тумблер
(`data-on`, `aria-pressed`, локаль en/ru) и состояние в `Store.global`.

Настройки — реестром `SettingsPage` (Settings → **Inbox compact**), страница
оформлена как у остальных плагинов: заголовок с бейджем **Plugin**, карточка
с строками и фиолетовыми переключателями (`role="switch"`, `data-on`):
- «Compact list» / «Компактный список» — компактность (по умолчанию включён);
- «Unread section» / «Раздел „Непрочитанные"» — секция (по умолчанию выключен).

Иконка в боковом меню настроек подсвечивается тем же фиолетовым (`#9d7cd8`),
что и у других плагинов.

Команда палитры `inbox-compact.toggle` — компактность; `inbox-compact.unread-section` —
раздел «Непрочитанные» (дублирует чекбокс).

Почему не `TitlebarItem`: в vertical/Inbox-раскладке хост рисует этот реестр в
`[data-slot="vertical-tabs-footer"]`, то есть в самом низу сайдбара.

## Устройство

| Файл | Назначение |
|---|---|
| `src/gui.tsx` | исходник; собирается в `gui-experimental.cjs` (vite + vite-plugin-solid) — один CommonJS-файл, как требует загрузчик GUI-плагинов |
| `src/settings.ts` | подписи (en/ru) и `labelFor` — следуют `documentElement.lang` |
| `src/settings-view.tsx` | страница настроек: карточка, строки-переключатели, бейдж Plugin и фиолетовый акцент (как у соседних плагинов) |
| `test/unit.mjs` | 32 офлайн-проверки: экспорт, сборка, настройки (два переключателя и бейдж), CSS, инъекция заголовка, флаги строк, идемпотентность, **неприкосновенность дерева хоста** (строка не меняет родителя ни при включении, ни при выключении), новые строки, смена статуса, наблюдение атрибутов, уборка следов устаревшего экземпляра, язык, стоимость перерисовки, скрытый документ, подавление двойного клика, главный выключатель, снятие слушателей при teardown |

Хост сам подставляет модули, поэтому в бандле только
`require("@opencode/plugin/gui")` и `require("effect")` и (внутрь через сборку)
`opencode-plugin-dom` — никаких зависимостей во время выполнения не нужно.

Один gate (`createMutationGate` из `opencode-plugin-dom`) на плагин: шапка и
секция — relevance-фильтр, throttle 500 мс, пропуск при `document.hidden`;
подписанные контейнеры и атрибуты `data-status`/`data-unread`/`lang` —
единственное, на что он реагирует. Сырая `MutationObserver` в исходнике нет —
`check:dom` чистый.

Контракт хоста 2.3→2.4, на который опирается плагин:

- записи списка — `button[data-slot="sidebar-inbox-item"]`, `data-status` =
  `working | approval | input | failed | done | ready` (**в 2.4.x маркер `unread`
  строка инбокса не несёт** — в 2.3 секция Unread была, в 2.4 её нет);
- шапка сайдбара — `[data-slot="sidebar-header"]` (Home + кнопка сворачивания
  `button[aria-controls="vertical-tabs-sidebar"]`); сюда же session-timestamps и
  llama-swap переносят свои иконки;
- `SettingsPage` — реестр настроек хоста (страница появляется в Settings сама);
- `Style` вставляет CSS в документ, пока плагин активен;
- строки списка рендерит keyed-`<For>` (`app/src/shell/titlebar/inbox.tsx`):
  Solid держит в своём массиве **сами DOM-узлы** и на следующем обновлении
  вставляет новые строки относительно соседа из этого массива. Отсюда правило
  ниже.

### Почему не переносить

Версия 1.2 собирала непрочитанные строки в свой контейнер
(`section.wrapper.appendChild(row)` с памятью `{parent, next}` для отката). Это
выглядело косметикой и роняло весь renderer.

29 ноября 2026 OpenCode Desktop 2.4.2 ушёл в лавину из одиннадцати крашей за
16 минут. Стек в `~/Library/Application Support/ai.opencode.desktop/logs/*/
renderer.log` по sourcemap из `app.asar` оказался целиком солидным:
`reconcileArrays` → `insertExpression` → `createRenderEffect` — ни одного кадра
плагина (стеку не хватает глубины до `setup`). Причина: хост перерисовывал
список (закрытие вкладки, смена `data-status`), а якорь `b[bStart - 1].nextSibling`
к этому моменту жил уже внутри нашего wrapper'а, поэтому
`parentNode.insertBefore(node, anchor)` бросал
`NotFoundError: Failed to execute 'insertBefore' on 'Node': The node before
which the new node is to be inserted is not a child of this node`. Исключение
прилетело **из кода хоста**, и без sourcemap виновника в нём не найти.

Поэтому 1.3 только помечает строки и переставляет их порядком: `order` плюс
`display: contents` у групп-обёрток. Родительский узел каждого хостового узла
остаётся тем, каким его оставил Solid, — инвариант реконсилятора не сломать в
принципе. Ограничение: стрелки ↑/↓ в списке ходят в DOM-порядке, а не в
визуальном; настоящая перестановка — это слот в апстрим (`DOM-CONTRACT.md`,
пункт 16).

## Установка

После клонирования нужна сборка (экспорт `./gui-experimental` указывает на
собранный `gui-experimental.cjs`):

```bash
git clone https://github.com/Realmagnum/opencode-inbox-compact ~/plugins/opencode-inbox-compact
cd ~/plugins/opencode-inbox-compact
npm install && npm run build
```

Путь в `plugins` должен быть абсолютным, без `~`:

```json
{
  "plugins": ["/Users/<you>/plugins/opencode-inbox-compact"]
}
```

GUI-часть читается только из `opencode.json(c)`. Проверка, что сервер видит
GUI-часть (сервис Desktop, пароль — `~/.config/opencode/service.json`):

```bash
PW=$(node -e 'console.log(require(process.env.HOME+"/.config/opencode/service.json").password)')
curl -s -u "opencode:$PW" http://127.0.0.1:49374/api/plugin \
  | python3 -c "import json,sys;[print(p['id'],p['features'],p['state']) for p in json.load(sys.stdin)['data'] if p['id']=='opencode-inbox-compact']"
# opencode-inbox-compact {'gui': True} {'status': 'active'}

curl -s -u "opencode:$PW" -G http://127.0.0.1:49374/api/plugin/gui \
  --data-urlencode "id=opencode-inbox-compact" \
  --data-urlencode "location[directory]=$PWD" | grep -c grid-template-columns
# 1
```

Серверная часть у плагина отсутствует намеренно: пакет без `"."`-экспорта — это
поддерживаемый вариант «только GUI».

## Как включить и выключить

1. Settings → Preferences → **Interface layout** → **Inbox**.
2. Иконка в шапке сайдбара — **главный выключатель плагина** (подсвеченная —
   включён) или команда `inbox-compact.toggle`. Выключение убирает и компактность,
   и секцию «Непрочитанные», но не забывает настройку секции: при следующем
   включении она вернётся.
3. Раздел «Непрочитанные» — Settings → **Inbox compact** → «Unread section»
   (по умолчанию выключен) или команда `inbox-compact.unread-section`.
   Работает только при включённом плагине.
4. Состояние обоих предпочтений сохраняется; при следующем запуске применяется
   автоматически.

Полностью отключить — убрать путь из `plugins` в `~/.config/opencode/opencode.json`.

## Тесты

```bash
npm run build && node test/unit.mjs
# ok 1 ... ok 32
```

После замены `gui-experimental.cjs` перезагрузите GUI (`Cmd + R`) или перезапустите
OpenCode — загрузчик читает собранный файл один раз при старте окна.

Проверки идут офлайн, без сервера: подменяют `@opencode/plugin/gui` и `effect`,
поднимают минимальный фейковый DOM (дерево, селекторы, descendant-комбинаторы,
InsertionOrder-согласованность `parentElement`/`children`, MutationObserver) и
прогоняют `setup` с фейковым контекстом предпочтений.

Контракт DOM:

```bash
npm run check:dom
# DOM contract: 2 plugin(s) clean
```

## Проверка на живом клиенте

Разметка строки снята с работающего клиента (сервис Desktop :49374, веб-клиент
того же сервиса, раскладка Inbox, 18 записей): во второй строке ровно две группы
— `span.flex-1` (проект/ветка) и `span.ms-auto` (статус + время). Шапка сайдбара
— `[data-slot="sidebar-header"]` с Home в конце и кнопкой сворачивания
`button[aria-controls="vertical-tabs-sidebar"]`; иконки плагинов вставляются
прямо перед ней. Секции инбокса в 2.4.2: needs/recent/working/archived/drafts —
секции Unread в разметке хоста нет, маркер `data-status="unread"` рендерится на
строках Home и на аватарах проекта (`data-unread`), поэтому секцию собирает
плагин по сигналам выше.

Ожидаемое поведение после `Cmd + R`:

| Состояние | Высота записи | Вторая строка | Статус и время | Секция «Непрочитанные» |
|---|---|---|---|---|
| компактность off, секция off | 54 px | видна | на месте | нет (хост как был) |
| компактность on, секция off | 24 px | проект/ветка скрыты | на месте (точка/ring + `49m`) | нет |
| секция on, строки с маркером | 24 px (если on) | — | на месте | sticky-заголовок над списком, помеченные строки подняты `order:-1`, родители не тронуты |
| строка потеряла маркер | — | — | — | флаг снят на следующем проходе, строка остаётся там же, где её оставил хост |
| секция on, пусто | — | — | — | заголовок виден со счётчиком `0` |
| выключить секцию | как на компактности | — | на месте | заголовок и все флаги сняты, DOM хоста идентичен исходному |