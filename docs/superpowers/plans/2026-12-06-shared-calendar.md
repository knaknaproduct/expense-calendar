# Совместный календарь: план реализации (часть 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Несколько календарей у человека, общий календарь с участниками, приглашение по ссылке и записи, скрытые от отдельных участников.

**Architecture:** Расширяем схему миграцией `0002`. Скрытие отсекается в одном месте на сервере: `loadState` и единый вход `visibleExpense` для всех маршрутов трат. Ограничения числа участников идут через новую функцию `entitlements()`; часть 4 (платная версия) добавит в неё тарифы, не меняя вызывающих. Клиент получает список календарей и выбранный календарь, экран вступления по ссылке, участников в настройках и поле «Скрыть от» в форме.

**Tech Stack:** как в части 1: React 18, TypeScript, Vite, Vitest, Cloudflare Worker, `pg`, PGlite в тестах.

**Spec:** `docs/superpowers/specs/2026-12-03-expense-calendar-design.md`, разделы 5.1, 5.7, 5.9, 6.3, 6.4, 6.7. Часть 1: `docs/superpowers/plans/2026-12-03-solo-calendar.md`.

## Global Constraints

- Роли: `owner` и `editor`. Все добавляют, меняют, удаляют и отмечают траты. Приглашает, убирает людей, переименовывает и удаляет календарь только владелец.
- Приглашение: ссылка `t.me/<бот>?startapp=inv_<код>` на одного человека, действует 3 дня, владелец может её отозвать. Код случайный, не короче 128 бит, в базе только его хеш. Использование одноразовое и при одновременных запросах.
- Перед вступлением показываем название календаря и имя пригласившего, человек подтверждает.
- Участник может выйти сам, его записи остаются. Владелец перед выходом передаёт права другому участнику.
- Скрыть запись можно от одного или нескольких участников, но не от того, кто её создал. Список «скрыть от» меняет только автор; если автор вышел, его меняет любой, кто запись видит.
- Сервер не отправляет скрытую запись этому участнику вообще: ни в списках, ни в суммах, ни в подсказке. Изменить или удалить её по номеру нельзя: ответ как для несуществующей (404).
- При удалении категории скрытые траты переносятся вместе с остальными. При удалении человека удаляются только видимые удаляющему записи, а карточка остаётся, если у человека остались скрытые от удаляющего записи.
- Если после выхода участника запись не видит никто, она удаляется.
- При делении траты «с этого месяца» новая часть получает те же настройки скрытия.
- Списание из «Отложено» для записи, скрытой хотя бы от одного участника, не делается и не предлагается.
- Лимиты: своих календарей (роль `owner`) до 2; всего календарей у человека до 10; участников в календаре бесплатно 2 (`entitlements().members`), абсолютный предел 10.
- При первом входе по ссылке `inv_…` свой календарь не создаётся.
- Тексты ошибок: использована — «Эту ссылку уже использовали. Попросите новую.»; просрочена — «Срок ссылки истёк. Попросите новую.»; отозвана — «Ссылку отозвали. Попросите новую.»; убрали из календаря — «Этот календарь вам больше недоступен».
- Сообщения в журналах не содержат имён, сумм и названий трат.

## Review Focus

1. Два человека одновременно открывают одну и ту же ссылку: вступает ровно один, второй видит «Эту ссылку уже использовали». Тест в Task 3.
2. Скрытая запись не просачивается через косвенные данные: сумма месяца, сумма человека на экране «Люди», подсказка, счётчик трат категории при удалении. Тест сходимости в Task 1.
3. Участника убрали, пока у него открыт календарь: следующий запрос даёт 404, клиент переходит к другому календарю с сообщением, а не показывает пустой экран. Тест в Task 4.
4. Владелец передал права и вышел, а в календаре была запись, скрытая от единственного оставшегося участника: запись удаляется. Тест в Task 2.
5. Тот, кто открыл ссылку, уже состоит в календаре: вступление не дублируется, ссылка не тратится, его просто переводят в календарь. Тест в Task 3.

---

### Task 1: Скрытые записи и участники в состоянии календаря

**Files:**
- Create: `db/migrations/0002_sharing.sql`, `server/entitlements.ts`, `server/hidden.ts`
- Modify: `shared/types.ts`, `shared/limits.ts`, `server/state.ts`, `server/expenses.ts`, `server/lists.ts`, `server/handler.ts`, `tests/shared/fixtures.ts`
- Test: `tests/server/hidden.test.ts`

**Interfaces:**
- Produces:
  - Таблицы: `expense_hidden (expense_id → expenses on delete cascade, user_id → users on delete cascade, pk (expense_id, user_id))`; `invites (id uuid pk, calendar_id → calendars cascade, code_hash text unique, created_by → users set null, created_at, expires_at timestamptz, used_by → users set null, used_at, revoked_at)`; `invite_hidden (invite_id → invites cascade, expense_id → expenses cascade, pk)`. RLS включён, как в `0001`.
  - `shared/types.ts`: `Member { userId: string; name: string; role: Role }`; в `CalendarState` новые поля `me: string` и `members: Member[]` (по `joined_at`); в `Expense` новые поля `createdBy: string | null` и `hiddenFrom: string[]` (сортировано). `ExpenseInput` получает необязательное `hiddenFrom?: string[]`: его читает только `POST /expenses`, `PATCH` его не трогает (скрытие меняется через `PUT …/hidden`).
  - `shared/limits.ts`: `LIMITS.ownCalendars = 2`, `LIMITS.calendars = 10`, `LIMITS.members = 10`.
  - `server/entitlements.ts`: `entitlements(sql: Sql, calendarId: string, nowSec: number): Promise<{ members: number; aheadMonths: number; paid: string[] }>`; сейчас всегда `{ members: 2, aheadMonths: 6, paid: [] }`.
  - `server/hidden.ts`: `visibleExpense(sql: Sql, userId: string, calendarId: string, expenseId: string): Promise<void>` — 404 «Не найдено», если трата не в календаре или скрыта от `userId`; `setHidden(sql: Sql, expenseId: string, userIds: string[]): Promise<void>`; `canEditHidden(sql, userId, calendarId, expenseId): Promise<boolean>`.
  - Маршрут `PUT /api/calendars/:id/expenses/:eid/hidden` `{ userIds: string[] }` → `CalendarState`.

- [ ] **Step 1: Написать падающие тесты** в `tests/server/hidden.test.ts`. Второго участника добавлять прямо в базу (`insert into members … role 'editor'`) через `ctx.db` из `tests/server/setup.ts`:
  - `GET` календаря отдаёт `me` и `members` с именами и ролями владельца и участника;
  - трата с `hiddenFrom: [участник]` (через `POST /expenses`) есть у владельца с `hiddenFrom` и `createdBy`, у участника её нет;
  - **сходимость** для участника: сумма `monthSummary` равна сумме категорий и сумме видимых трат; у владельца больше ровно на скрытую трату; `personYear` человека у участника без скрытой;
  - участник получает 404 на `PATCH`, `DELETE`, `PUT …/paid` и `PUT …/hidden` скрытой траты, тот же ответ, что на случайный UUID;
  - `hiddenFrom` с автором → 400 «Нельзя скрыть запись от её автора»; с человеком не из календаря → 400;
  - `PUT …/hidden` от не автора, пока автор в календаре → 403 «Скрытие меняет только автор записи»;
  - отметка «оплачено» со `fromSavings: true` у скрытой записи ничего не списывает;
  - удаление категории с `to` переносит и скрытую трату;
  - удаление человека участником удаляет только видимые ему траты; карточка человека остаётся, пока у него есть скрытые от удаляющего траты; без них удаляется;
  - деление траты «с этого месяца» (`PATCH scope: 'following'` со сменой числа) копирует `expense_hidden` в новую часть.
- [ ] **Step 2: Убедиться, что падают.** Run: `npx vitest run tests/server/hidden.test.ts`. Expected: FAIL.
- [ ] **Step 3: Реализовать.** Миграция `0002`. В `loadState` траты выбираются с условием `not exists (select 1 from expense_hidden h where h.expense_id = e.id and h.user_id = $user)`, связанные `expense_amounts`, `expense_months` и `expense_hidden` — только для видимых. `loadExpense` в `server/expenses.ts` и все маршруты трат начинают с `visibleExpense`. `createExpense` и деление в `patchExpense` записывают скрытие в той же транзакции. `setPaid` берёт `fromSavings` в расчёт, только если у траты нет строк `expense_hidden`. В `peopleRoute` `DELETE` удаляет видимые траты человека, затем саму карточку, только если у неё не осталось трат.
- [ ] **Step 4: Поправить фикстуры.** `demoState()` получает `me: 'u-me'`, `members: [{ userId: 'u-me', name: 'Ник', role: 'owner' }]`, `exp()` — `createdBy: 'u-me'`, `hiddenFrom: []`.
- [ ] **Step 5: Проверить.** Run: `npx vitest run && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: скрытые записи и участники в состоянии календаря`

---

### Task 2: Календари, участники, выход и передача прав

**Files:**
- Create: `server/members.ts`
- Modify: `server/handler.ts`, `server/state.ts`
- Test: `tests/server/members.test.ts`

**Interfaces:**
- Consumes: `entitlements`, `LIMITS`, `createCalendar(sql, userId, name)`.
- Produces (все возвращают JSON, `GET /api/me` теперь `{ name, calendars: { id, name, role }[] }`):
  - `POST /api/calendars` `{ name }` → `201 { id }`; 409 «Своих календарей не больше 2» и «Календарей не больше 10».
  - `DELETE /api/calendars/:id` → `204`, только владелец (403).
  - `DELETE /api/calendars/:id/members/:userId` → `CalendarState`; владелец убирает участника; `me` вместо `userId` — выход самого себя (для владельца 409 «Сначала передайте права другому участнику»; для единственного участника 409 «Вы единственный участник. Удалите календарь в настройках.»). Выход самого себя возвращает `204`.
  - `PUT /api/calendars/:id/owner` `{ userId }` → `CalendarState`; только владелец; цель — участник календаря, иначе 400. Прежний владелец становится `editor`.
  - `removeMember(sql: Sql, calendarId: string, userId: string): Promise<void>` в `server/members.ts`: удаляет строку `members`, строки `expense_hidden` этого человека в календаре, затем траты календаря, которые не видит ни один оставшийся участник.

- [ ] **Step 1: Написать падающие тесты** `tests/server/members.test.ts`:
  - создание третьего своего календаря → 409; одиннадцатого календаря у человека (через вступление, вставкой в `members`) → 409;
  - список `GET /api/me` после создания упорядочен по `joined_at` и содержит роль;
  - участник не может удалить календарь, убрать другого, передать права (403);
  - владелец убирает участника: тот получает 404 на `GET` календаря;
  - участник выходит сам (`DELETE …/members/me` → 204), его траты остаются, `createdBy` у них прежний;
  - владелец не может выйти без передачи прав; после `PUT …/owner` бывший владелец выходит;
  - владелец передал права и вышел; запись, скрытая от единственного оставшегося, удалена;
  - после выхода автора скрытие его записи меняет любой, кто её видит (`PUT …/hidden` → 200);
  - удаление календаря удаляет его вместе с тратами (`select count(*) from expenses where calendar_id`) = 0.
- [ ] **Step 2: Убедиться, что падают.** Run: `npx vitest run tests/server/members.test.ts`. Expected: FAIL.
- [ ] **Step 3: Реализовать** в `server/members.ts`, маршруты подключить в `handler.ts`. Изменения состава — в `sql.tx` с `select … for update` строки календаря.
- [ ] **Step 4: Проверить.** Run: `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: несколько календарей, выход и передача прав`

---

### Task 3: Приглашения на сервере

**Files:**
- Create: `server/invites.ts`
- Modify: `server/handler.ts` (`Deps` получает `botUsername: string`), `server/state.ts` (`ensureUser`), `worker/index.ts`, `wrangler.jsonc` (`vars.BOT_USERNAME`), `.dev.vars.example`, `dev/devApi.ts`, `docs/launch.md`
- Test: `tests/server/invites.test.ts`

**Interfaces:**
- Consumes: `entitlements`, `LIMITS`; `verifyInitData` уже отдаёт `startParam`.
- Produces:
  - `POST /api/calendars/:id/invites` `{ hiddenExpenseIds: string[] }` → `201 { id, link, expiresAt }`; `link` = `https://t.me/${botUsername}?startapp=inv_${code}`; код — 16 случайных байт в base64url (22 знака); в базе `sha256(code)` в hex; срок `now + 3 дня`. Только владелец (403). Если участников уже `entitlements().members` → 409 «В календаре уже 2 участника». `hiddenExpenseIds` — только траты этого календаря, видимые владельцу, иначе 400.
  - `GET /api/calendars/:id/invites` → `{ id, createdAt, expiresAt }[]` действующих (не использованных, не отозванных, не просроченных); только владелец.
  - `DELETE /api/calendars/:id/invites/:inviteId` → `204`; только владелец.
  - `GET /api/invites/:code` → `200 { calendarId, calendarName, inviterName, alreadyMember: boolean }`; неизвестный код → 404 «Ссылка не найдена. Попросите новую.»; использована, просрочена, отозвана → 410 с текстами из Global Constraints.
  - `POST /api/invites/:code/accept` → `200 { calendarId }`. В одной транзакции: `select … for update` приглашения, проверки, затем `select … for update` календаря, проверка лимита участников и `LIMITS.calendars`, вставка `members (role 'editor')`, вставка `expense_hidden` для ещё существующих `invite_hidden`, отметка `used_by`, `used_at`. Если уже участник — `200 { calendarId }` без траты ссылки.
  - `ensureUser(sql, tg)`: новый пользователь со `startParam`, начинающимся с `inv_`, получается без календаря.

- [ ] **Step 1: Написать падающие тесты** `tests/server/invites.test.ts`:
  - владелец создаёт ссылку, `link` соответствует `/^https:\/\/t\.me\/test_bot\?startapp=inv_[A-Za-z0-9_-]{22}$/`; в таблице `invites.code_hash` не равен коду;
  - новый человек, вошедший с `startParam: 'inv_…'`, получает `GET /api/me` с пустым списком календарей; после `accept` — с этим календарём и ролью `editor`;
  - предварительный просмотр отдаёт название календаря и имя владельца;
  - траты из `hiddenExpenseIds` скрыты от вступившего с первого же `GET`;
  - **одновременно** два разных человека вызывают `accept` одного кода (`Promise.all`): ровно один `200`, второй `410` «Эту ссылку уже использовали. Попросите новую.»;
  - **уже участник** открывает ссылку: `alreadyMember: true`, `accept` → 200, ссылка остаётся действующей для другого;
  - просроченная (часы `NOW + 3*86400 + 1`) и отозванная → 410 с нужным текстом; неизвестный код → 404;
  - лимит: при двух участниках создание ссылки → 409; вступление по ссылке, созданной до заполнения, → 409 «В календаре уже 2 участника», ссылка не тратится;
  - участник (не владелец) не может создать, увидеть список или отозвать (403).
- [ ] **Step 2: Убедиться, что падают.** Run: `npx vitest run tests/server/invites.test.ts`. Expected: FAIL.
- [ ] **Step 3: Реализовать.** Хеш через `crypto.subtle.digest('SHA-256', …)`, случайные байты через `crypto.getRandomValues`. `BOT_USERNAME` в `wrangler.jsonc` как переменная (не секрет), в тестах `'test_bot'`, в `dev/devApi.ts` `'dev_bot'`. В `docs/launch.md` шаг: указать имя бота в `wrangler.jsonc` и включить у бота Main Mini App в BotFather, чтобы работал `startapp`.
- [ ] **Step 4: Проверить.** Run: `npx vitest run && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: приглашения по ссылке`

---

### Task 4: Несколько календарей в приложении

**Files:**
- Create: `src/components/CalendarSwitcher.tsx`, `src/screens/NoCalendar.tsx`
- Modify: `src/state/useCalendar.ts`, `src/App.tsx`, `src/lib/telegram.ts`, `tests/src/helpers.tsx`
- Test: `tests/src/calendars.test.tsx`

**Interfaces:**
- Produces:
  - `useCalendar()` дополнительно возвращает `calendars: { id: string; name: string; role: Role }[]`, `switchTo(id: string): Promise<void>`, `createCalendar(name: string): Promise<void>`, `notice: string | null`. Выбранный календарь хранится в `localStorage` под ключом `ec.calendar`; если его нет в списке — первый.
  - `tg.startParam: string` — `initDataUnsafe.start_param`, иначе параметр адреса `tgWebAppStartParam`, иначе `''`.
  - `renderApp(state, opts)` в `tests/src/helpers.tsx` принимает `opts.calendars` (по умолчанию один календарь из `state`) и `opts.startParam`.

- [ ] **Step 1: Написать падающие тесты** `tests/src/calendars.test.tsx`:
  - название календаря вверху — кнопка; она открывает список с отметкой текущего; выбор другого загружает `GET /api/calendars/<другой>` и запоминает его в `localStorage`; после перезапуска открывается он же;
  - «Создать календарь» отправляет `POST /api/calendars { name }` и переключает на новый; при двух своих кнопка неактивна с подписью «Своих календарей не больше 2»;
  - `GET` выбранного календаря отвечает 404: приложение перезагружает список, открывает первый доступный и показывает «Этот календарь вам больше недоступен»;
  - список календарей пуст (вошёл по ссылке и не вступил): экран «Создайте свой календарь» с полем названия и кнопкой.
- [ ] **Step 2: Убедиться, что падают.** Run: `npx vitest run tests/src/calendars.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Реализовать.** Переключатель — `Sheet` из части 1. Состояние прежнего календаря при переключении не показывается: пока грузится новый — «Загружаем…».
- [ ] **Step 4: Проверить.** Run: `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: переключение между календарями`

---

### Task 5: Вступление по ссылке

**Files:**
- Create: `src/screens/Join.tsx`
- Modify: `src/App.tsx`
- Test: `tests/src/Join.test.tsx`

**Interfaces:**
- Consumes: `tg.startParam`, `GET /api/invites/:code`, `POST /api/invites/:code/accept`, `useCalendar().switchTo`.

- [ ] **Step 1: Написать падающие тесты** `tests/src/Join.test.tsx` (`startParam: 'inv_abc'`):
  - экран «Вас пригласили в календарь «Семья»» и «Пригласил(а): Ник»; кнопки «Вступить» и «Не сейчас»;
  - «Вступить» отправляет `POST /api/invites/abc/accept` и открывает этот календарь;
  - «Не сейчас» открывает обычный экран (или «Создайте свой календарь», если календарей нет); повторно экран за этот запуск не показывается;
  - `alreadyMember: true`: экрана нет, сразу открывается этот календарь;
  - 410 и 404: текст ошибки с сервера и кнопка «Понятно», ведущая к обычному экрану;
  - `startParam` без `inv_` экран не показывает.
- [ ] **Step 2: Убедиться, что падают.** Expected: FAIL.
- [ ] **Step 3: Реализовать.**
- [ ] **Step 4: Проверить.** Run: `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: экран вступления по приглашению`

---

### Task 6: Участники и приглашение в настройках

**Files:**
- Create: `src/components/InviteSheet.tsx`
- Modify: `src/screens/Settings.tsx`, `src/lib/telegram.ts`
- Test: `tests/src/Members.test.tsx`

**Interfaces:**
- Consumes: маршруты Task 2 и Task 3; `state.members`, `state.me`, `state.role`.
- Produces: `tg.share(url: string, text: string)` — открывает `https://t.me/share/url?url=…&text=…` через `openTelegramLink`.

- [ ] **Step 1: Написать падающие тесты** `tests/src/Members.test.tsx`, раздел «Участники» в настройках по макету `other-screens.html` (экран 4):
  - список: «Вы — владелец», «Аня — участник»;
  - владелец: «Пригласить по ссылке» открывает окно со списком трат-подарков и праздников для отметки «Скрыть от нового участника»; «Создать ссылку» отправляет `POST …/invites { hiddenExpenseIds: [отмеченные] }` и вызывает `tg.share` с полученной ссылкой и текстом «Присоединяйтесь к календарю расходов «Семья»»; под кнопкой подпись «Ссылка на одного человека, действует 3 дня»;
  - при двух участниках вместо приглашения подпись «В календаре уже 2 участника»;
  - действующие ссылки видны с датой окончания и кнопкой «Отозвать» (`DELETE …/invites/:id`);
  - владелец: «Убрать» у участника с подтверждением; «Передать права» у участника с подтверждением; «Удалить календарь» с подтверждением вводом названия;
  - участник: кнопки приглашения, «Убрать», «Удалить календарь» не видны; «Выйти из календаря» с подтверждением отправляет `DELETE …/members/me` и открывает другой календарь;
  - владелец при «Выйти» видит «Сначала передайте права другому участнику».
- [ ] **Step 2: Убедиться, что падают.** Expected: FAIL.
- [ ] **Step 3: Реализовать.**
- [ ] **Step 4: Проверить.** Run: `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: участники и приглашения в настройках`

---

### Task 7: «Скрыть от» в форме траты

**Files:**
- Modify: `src/screens/ExpenseForm.tsx`, `src/screens/Home.tsx`
- Test: `tests/src/Hidden.test.tsx`

**Interfaces:**
- Consumes: `Expense.hiddenFrom`, `Expense.createdBy`, `state.members`, `state.me`, `PUT …/expenses/:eid/hidden`.

- [ ] **Step 1: Написать падающие тесты** `tests/src/Hidden.test.tsx`:
  - в календаре одного человека поля «Скрыть от» нет;
  - при двух участниках у новой траты есть группа «Скрыть от» с «Аня» и подписью «Аня не увидит запись и её сумму в итогах»; отметка уходит в `POST` как `hiddenFrom: ['u-anya']`;
  - у чужой записи, автор которой в календаре, группа видна, но отключена с подписью «Меняет только автор записи»;
  - у своей записи изменение только скрытия отправляет `PUT …/hidden { userIds }` без вопроса о месяцах; изменение суммы и скрытия — сначала `PATCH`, затем `PUT`;
  - отметка «оплачено» скрытой хотя бы от одного записи при вписанном «Отложено» не спрашивает «Списать из отложенного?» и отправляет `fromSavings: false`.
- [ ] **Step 2: Убедиться, что падают.** Expected: FAIL.
- [ ] **Step 3: Реализовать.**
- [ ] **Step 4: Проверить в браузере** через `npm run dev`: два пользователя (второй — другое `VITE_DEV_INIT_DATA` или вставка участника в базу разработки), скрытая запись не видна второму; в консоли нет ошибок; ширина 320 px не ломает окно приглашения.
- [ ] **Step 5: Проверить всё.** Run: `npx vitest run && npx tsc --noEmit && npm run build`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: скрытие записей от участников`

---

## После плана

Итоговая проверка ветки, затем план 3 «Напоминания» (раздел 5.8 и 6.6, переключатель «Мои напоминания» в настройках).
