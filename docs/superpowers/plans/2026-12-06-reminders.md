# Напоминания от бота: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Бот сам присылает человеку одно сообщение в день со всеми тратами, по которым наступил срок напоминания, в его час и по его часовому поясу.

**Architecture:** Чистая функция `dueReminders` в `shared/` решает, о чём напомнить сегодня. Серверный `runReminders` запускается по расписанию Cloudflare каждые 10 минут, берёт траты через `loadState` (скрытие отсекается там же, где и для экранов), закрепляет отправку строками `sent_reminders` и шлёт сообщение через Bot API. Приложение передаёт часовой пояс заголовком, показывает «Мои напоминания», час и кнопку «Разрешить».

**Tech Stack:** React 18, TypeScript, Vite 6, Vitest 3, Cloudflare Workers (Cron Triggers), PostgreSQL (`pg`, в тестах PGlite).

**Spec:** `docs/superpowers/specs/2026-12-03-expense-calendar-design.md` — разделы 5.7, 5.8, 6.3, 6.6, 7.

**База ветки:** `feat/reminders` от `feat/shared-calendar` (`e0dabfc`).

## Global Constraints

- Приходят от бота в выбранный человеком час по его часовому поясу, по умолчанию в 10:00.
- Трата без числа: для разовой считаем от первого дня месяца, для ежемесячной напоминаний нет.
- Оплаченные и скрытые траты не напоминаем.
- Если трату добавили, когда срок напоминания уже прошёл, это напоминание не отправляем, остаются следующие.
- Все напоминания человека за день приходят одним сообщением с кнопкой, открывающей приложение.
- Каждый включает и отключает напоминания для себя, отдельно по каждому календарю; в приложении переключатель подписан «Мои напоминания».
- Бот может писать только с разрешения. Приложение просит его, когда человек сохраняет первую трату с напоминанием. Если отказал или заблокировал бота, в настройках видно, что напоминания не приходят, и есть кнопка «Разрешить».
- Запуск каждые 10 минут; порция в пределах бесплатных лимитов, остаток уходит в следующий запуск.
- Отправка фиксируется в `sent_reminders`, повторный запуск не шлёт то же самое.
- Ошибка у одного человека не останавливает остальных. Ответ «бот заблокирован» отключает отправку до нового разрешения.
- Если порция не успела за сутки, напоминание уходит на следующий день, но не позже даты события.
- Имена людей, суммы и названия трат не пишем в журналы (`console.*`).
- Код `habit-tracker` и `marketplace` не меняем; `habit-tracker/server/bot.ts` и `habit-tracker/shared/report.ts` (`localClock`) копируем и адаптируем.
- Токен бота только в секретах Cloudflare (`wrangler secret put`), никогда в файлах проекта.

## Решения разработчика (в описании не заданы)

- Платёж раз в 3, 6 или 12 месяцев без числа напоминается от 1-го числа, как разовая; без напоминаний только ежемесячный без числа. Описание говорит лишь о ежемесячном.
- Доходы не напоминаем (у них нет `remindDays`, сервер это уже проверяет).
- Если за одно наступление сразу наступили несколько сроков (например, порции не было много дней), в сообщении одна строка, а в `sent_reminders` закрываются все сроки.
- Часовой пояс приходит заголовком `x-tz` с каждым запросом (`Intl.DateTimeFormat().resolvedOptions().timeZone`). Пока пояс неизвестен, напоминания человеку не идут.
- Разрешение писать: `allows_write_to_pm: true` в `initData` или успешный `requestWriteAccess` в приложении. Сбрасывается только ответом бота «заблокирован».
- Чтобы не пересчитывать всех каждые 10 минут, у человека хранится «проверен сегодня» (`reminders_checked_on`, местная дата). Его сбрасывают: создание и изменение траты в календаре (всем участникам), включение «Мои напоминания» и смена часа (себе).
- Кнопка в сообщении — ссылка `https://t.me/<бот>?startapp`: она открывает главное мини-приложение бота (шаг уже есть в `docs/launch.md`), отдельный адрес приложения не нужен.
- Порция: не больше `REMINDER_BATCH = 40` сообщений за запуск (бесплатный Worker — 50 внешних запросов за вызов).

## Review Focus

1. Пояс с нецелым смещением или без летнего времени (`Asia/Kolkata`, `Asia/Kathmandu`): напоминание приходит в выбранный местный час, а не на 30–45 минут раньше или позже. Тест в Task 1 (`localClock`) и Task 3.
2. Событие 2 января с напоминанием за 14 дней: срок в декабре прошлого года, а не теряется на смене года. Тест в Task 1.
3. Ежемесячный платёж на 31-е в феврале: дата 28 февраля, «за 3 дня» — 25 февраля. Тест в Task 1.
4. Запись скрыта от участника: ему не приходит, автору приходит. Тест в Task 3.
5. Два запуска идут одновременно (предыдущий не успел): сообщение уходит один раз. Тест в Task 3.

---

### Task 1: Схема и расчёт «о чём напомнить сегодня»

**Files:**
- Create: `db/migrations/0003_reminders.sql`
- Create: `shared/days.ts`
- Create: `shared/reminders.ts`
- Create: `shared/money.ts` (перенос `money` и `SIGN` из `src/lib/format.ts`; `format.ts` реэкспортирует)
- Modify: `src/lib/format.ts`
- Test: `tests/shared/days.test.ts`, `tests/shared/reminders.test.ts`

**Interfaces:**
- Produces:
  - Миграция: `users.timezone text null`, `users.remind_hour smallint not null default 10 check (remind_hour between 0 and 23)`, `users.bot_allowed boolean not null default false`, `users.reminders_checked_on date null`; `members.reminders boolean not null default true`; таблица `sent_reminders(expense_id uuid references expenses on delete cascade, user_id uuid references users on delete cascade, occurs_on date, days smallint, sent_at timestamptz not null default now(), primary key (expense_id, user_id, occurs_on, days))`, RLS включён.
  - `type Day = string` (`'YYYY-MM-DD'`), `addDays(d: Day, n: number): Day`, `dayDiff(a: Day, b: Day): number` (b − a в днях), `monthOfDay(d: Day): Month`, `dayOfMonth(m: Month, day: number): Day` в `shared/days.ts`.
  - `localClock(timeZone: string, at: Date): { day: Day; hour: number } | null` в `shared/days.ts` (из `habit-tracker/shared/report.ts`, без дня недели); `validTimeZone(tz: string): boolean`.
  - `interface DueReminder { expense: Expense; date: Day; amount: number; days: number[] }` и `dueReminders(expenses: Expense[], today: Day, createdOn: (expenseId: string) => Day): DueReminder[]` в `shared/reminders.ts`, по дате события, затем по названию.
  - `money(n: number, c: Currency): string` в `shared/money.ts`.

- [ ] **Step 1: Write the failing tests**

`tests/shared/days.test.ts`:
```ts
test('addDays и dayDiff через границу года', () => {
  expect(addDays('2026-12-25', 14)).toBe('2027-01-08');
  expect(dayDiff('2026-12-19', '2027-01-02')).toBe(14);
});
test('dayOfMonth: 31-е в феврале → 28-е, 29.02 в високосный', () => {
  expect(dayOfMonth('2027-02', 31)).toBe('2027-02-28');
  expect(dayOfMonth('2028-02', 29)).toBe('2028-02-29');
});
test('localClock: Москва, Калькутта (+5:30), Катманду (+5:45)', () => {
  const at = new Date('2026-12-06T04:40:00Z');
  expect(localClock('Europe/Moscow', at)).toEqual({ day: '2026-12-06', hour: 7 });
  expect(localClock('Asia/Kolkata', at)).toEqual({ day: '2026-12-06', hour: 10 });
  expect(localClock('Asia/Kathmandu', at)).toEqual({ day: '2026-12-06', hour: 10 });
  expect(localClock('America/Los_Angeles', at)).toEqual({ day: '2026-12-05', hour: 20 });
});
test('validTimeZone', () => {
  expect(validTimeZone('Asia/Almaty')).toBe(true);
  expect(validTimeZone('Mars/Base')).toBe(false);
  expect(validTimeZone('')).toBe(false);
});
```

`tests/shared/reminders.test.ts` (траты через `exp()` из `tests/shared/fixtures.ts`; `created = () => '2026-11-01'`, если не сказано иное):
```ts
test('подарок 12 декабря, за 14 и 3 дня: 28 ноября — срок 14', () => {
  const e = exp({ kind: 'gift', firstMonth: '2026-12', day: 12, every: 12, remindDays: [14, 3], amounts: [{ fromMonth: '2026-12', amount: 7000 }] });
  expect(dueReminders([e], '2026-11-28', created)).toEqual([{ expense: e, date: '2026-12-12', amount: 7000, days: [14] }]);
  expect(dueReminders([e], '2026-12-09', created)[0].days).toEqual([3]);
  expect(dueReminders([e], '2026-12-05', created)).toEqual([]); // между сроками
});
test('пропущенные сроки догоняются до дня события включительно, одной строкой', () => {
  const e = exp({ kind: 'gift', firstMonth: '2026-12', day: 12, every: 12, remindDays: [14, 3] });
  expect(dueReminders([e], '2026-12-10', created)[0].days).toEqual([14, 3]);
  expect(dueReminders([e], '2026-12-12', created)).toHaveLength(1);
  expect(dueReminders([e], '2026-12-13', created)).toEqual([]);
});
test('смена года: событие 2 января, за 14 дней → 19 декабря', () => {
  const e = exp({ kind: 'gift', firstMonth: '2027-01', day: 2, every: 12, remindDays: [14] });
  expect(dueReminders([e], '2026-12-19', created)[0].date).toBe('2027-01-02');
});
test('ежемесячный на 31-е: в феврале 28-е, за 3 дня → 25 февраля', () => {
  const e = exp({ kind: 'payment', firstMonth: '2027-01', day: 31, every: 1, remindDays: [3] });
  expect(dueReminders([e], '2027-02-25', created)[0].date).toBe('2027-02-28');
});
test('без числа: разовая от 1-го, ежемесячная — никогда, раз в 3 месяца — от 1-го', () => {
  const once = exp({ kind: 'one_off', firstMonth: '2027-04', day: null, every: null, remindDays: [14] });
  const monthly = exp({ kind: 'payment', firstMonth: '2026-12', day: null, every: 1, remindDays: [3] });
  const quarterly = exp({ kind: 'payment', firstMonth: '2027-01', day: null, every: 3, remindDays: [3] });
  expect(dueReminders([once], '2027-03-18', created)[0].date).toBe('2027-04-01');
  expect(dueReminders([monthly], '2026-12-29', created)).toEqual([]);
  expect(dueReminders([quarterly], '2026-12-29', created)[0].date).toBe('2027-01-01');
});
test('оплаченное, пропущенное и доход не напоминаем', () => {
  const paid = exp({ kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3], months: [{ month: '2026-12', amount: null, skipped: false, paid: true, fromSavings: 0 }] });
  const skipped = exp({ kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3], months: [{ month: '2026-12', amount: null, skipped: true, paid: false, fromSavings: 0 }] });
  const income = exp({ kind: 'income', categoryId: null, firstMonth: '2026-12', day: 10, every: 1, remindDays: [] });
  expect(dueReminders([paid, skipped, income], '2026-12-07', created)).toEqual([]);
});
test('трату добавили после срока: этот срок не шлём, следующий шлём', () => {
  const e = exp({ kind: 'gift', firstMonth: '2026-12', day: 12, every: 12, remindDays: [14, 3] });
  const late = () => '2026-12-01';
  expect(dueReminders([e], '2026-12-01', late)).toEqual([]);
  expect(dueReminders([e], '2026-12-09', late)[0].days).toEqual([3]);
});
test('сумма месяца — особая, если задана', () => {
  const e = exp({ kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3], amounts: [{ fromMonth: '2026-12', amount: 8000 }], months: [{ month: '2026-12', amount: 9500, skipped: false, paid: false, fromSavings: 0 }] });
  expect(dueReminders([e], '2026-12-07', created)[0].amount).toBe(9500);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/shared/days.test.ts tests/shared/reminders.test.ts`
Expected: FAIL — модули `shared/days` и `shared/reminders` не найдены.

- [ ] **Step 3: Implement `shared/days.ts`, `shared/reminders.ts`, `shared/money.ts`, migration**

`dueReminders`: для каждой траты (`kind !== 'income'`, `remindDays` не пуст) перебрать месяцы от `monthOfDay(today)` до `monthOfDay(addDays(today, max(remindDays)))`, взять `occurrence(e, m)` из `shared/calc.ts`, пропустить `null` и `paid`. День: `o.day`, иначе `1`, кроме `every === 1` (пропуск). Сроки: `r` из `remindDays`, у которых `addDays(date, -r) <= today && addDays(date, -r) >= createdOn(e.id)`, при `date >= today`. Даты считать в UTC (`Date.UTC`), не в местном времени устройства. Миграция — по Interfaces, в стиле `0002_sharing.sql`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/shared && npx tsc --noEmit`
Expected: PASS, ошибок типов нет (включая старые тесты `format`).

- [ ] **Step 5: Commit**

```bash
git add db/migrations/0003_reminders.sql shared/days.ts shared/reminders.ts shared/money.ts src/lib/format.ts tests/shared/days.test.ts tests/shared/reminders.test.ts
git commit -m "feat: расчёт напоминаний и схема"
```

---

### Task 2: Настройки напоминаний на сервере

**Files:**
- Modify: `server/auth.ts` (вернуть `allows_write_to_pm`), `server/state.ts` (`ensureUser`, `loadState`), `server/handler.ts`, `server/expenses.ts`, `shared/types.ts`
- Create: `server/reminderSettings.ts`
- Modify: `tests/shared/fixtures.ts`, `tests/server/setup.ts` (`as(id, { tz?, allowsWrite? })`)
- Test: `tests/server/reminderSettings.test.ts`

**Interfaces:**
- Consumes: `validTimeZone` (Task 1), миграция `0003` (Task 1).
- Produces:
  - `TgUser` получает `allowsWrite: boolean`; `ensureUser(sql, tg: { id; first_name; startParam?; allowsWrite?: boolean; timeZone?: string })` — пишет `timezone`, если он корректен и изменился; ставит `bot_allowed = true`, если `allowsWrite`.
  - `CalendarState.myReminders: boolean` (из `members.reminders`).
  - `GET /api/me` → `{ name, calendars, remindHour: number, botAllowed: boolean }`.
  - `PATCH /api/me` body `{ remindHour?: 0..23 (целое), botAllowed?: true }` → тот же ответ, что `GET /api/me`; `botAllowed: false` → 400.
  - `PUT /api/calendars/:id/reminders` body `{ on: boolean }` → `CalendarState`.
  - `resetChecked(sql: Sql, calendarId: string): Promise<void>` — `reminders_checked_on = null` всем участникам; вызывается в `createExpense`, `patchExpense`.
  - Заголовок `x-tz` читает `makeHandler`.

- [ ] **Step 1: Write the failing tests** (`tests/server/reminderSettings.test.ts`, `// @vitest-environment node`)

```ts
test('x-tz сохраняется, неверный пояс игнорируется', async () => {
  // as(id, { tz: 'Asia/Almaty' }) → users.timezone = 'Asia/Almaty'; затем tz 'Mars/Base' → остаётся 'Asia/Almaty'
});
test('allows_write_to_pm: true ставит botAllowed; отсутствие поля не сбрасывает', async () => {
  // GET /api/me → botAllowed true после входа с allowsWrite; следующий вход без поля → всё ещё true
});
test('GET /api/me по умолчанию: remindHour 10, botAllowed false', async () => { /* toMatchObject */ });
test('PATCH /api/me: remindHour 21 сохраняется; 24, 9.5, "x" → 400; botAllowed false → 400', async () => {});
test('PUT reminders: myReminders false, только у себя; чужой календарь → 404', async () => {
  // владелец выключает — у участника myReminders остаётся true
});
test('создание траты сбрасывает reminders_checked_on у всех участников календаря', async () => {
  // выставить checked_on напрямую SQL, POST /expenses, проверить null у обоих
});
test('включение «Мои напоминания» и смена часа сбрасывают checked_on только себе', async () => {});
```
Каждый тест — с конкретными `expect` по описанию в комментарии (статусы и значения из Interfaces).

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/server/reminderSettings.test.ts`
Expected: FAIL — `remindHour` undefined, маршруты дают 404.

- [ ] **Step 3: Implement** по Interfaces. `auth.ts`: `allowsWrite: user.allows_write_to_pm === true`. `fixtures.ts`: `myReminders: true` в состоянии по умолчанию.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run && npx tsc --noEmit`
Expected: все тесты проходят, ошибок типов нет.

- [ ] **Step 5: Commit**

```bash
git add server shared/types.ts tests
git commit -m "feat: настройки напоминаний на сервере"
```

---

### Task 3: Рассылка по расписанию

**Files:**
- Create: `server/bot.ts` (из `habit-tracker/server/bot.ts`), `server/reminders.ts`
- Modify: `worker/index.ts` (`scheduled`), `wrangler.jsonc` (`"triggers": { "crons": ["*/10 * * * *"] }`), `dev/devApi.ts` (маршрут `POST /__dev/reminders`), `docs/launch.md`
- Test: `tests/server/reminders.test.ts`

**Interfaces:**
- Consumes: `dueReminders`, `localClock`, `addDays` (Task 1); `loadState` (`server/state.ts`); колонки из Task 1–2; `money` (Task 1).
- Produces:
  - `type SendResult = 'ok' | 'blocked'`; `type Send = (chatId: number, text: string, buttonUrl: string) => Promise<SendResult>`; `telegramSender(botToken: string): Send` — кнопка `{ text: 'Открыть календарь', url: buttonUrl }`, без `parse_mode`.
  - `REMINDER_BATCH = 40` в `shared/limits.ts`.
  - `runReminders(deps: { withSql: Deps['withSql']; send: Send; botUsername: string; now: number }): Promise<{ sent: number; blocked: number; failed: number }>`.
  - `reminderText(groups: { calendar: string; currency: Currency; items: DueReminder[]; people: Person[] }[], today: Day): string`.

**Алгоритм `runReminders`:**
1. Кандидаты: `bot_allowed` и `timezone is not null`, есть членство с `reminders = true`; номер чата из `user_logins` (`provider = 'telegram'`). Для каждого `localClock(timezone, now)`; дальше только те, у кого `hour >= remind_hour` и `reminders_checked_on` пусто или меньше местного дня. Порядок — по `users.id`.
2. Для человека: по каждому календарю с `reminders = true` — `loadState(sql, userId, cal)`, даты создания трат (`select id, created_at from expenses where calendar_id = $1`) в его поясе через `localClock`, `dueReminders(...)`.
3. В одной транзакции вставить строки `sent_reminders` для всех `(expense, occurs_on, days)` с `on conflict do nothing returning`; в сообщение идут только наступления, у которых вставилась хоть одна строка.
4. Если строк нет — отметить `reminders_checked_on = день` и дальше. Иначе `send(chatId, reminderText(...), 'https://t.me/<бот>?startapp')`:
   - `'ok'` → отметить `reminders_checked_on`, `sent++`;
   - `'blocked'` → удалить вставленные строки, `bot_allowed = false`, `blocked++`;
   - исключение → удалить вставленные строки, `console.error('reminders: отправка не удалась', userId)` без текста, `failed++`, перейти к следующему.
5. Остановиться, когда `sent + blocked + failed` достиг `REMINDER_BATCH`.

**Текст** (пример для теста, без `parse_mode`, неразрывные пробелы как в `money`):
```
Напоминания

«Семья»
• сегодня — Ипотека, 25 000 ₽
• 12 декабря, через 3 дня — Мама: День рождения, 7 000 ₽
```
Для подарка с человеком — «Имя: повод», без человека — только название. «завтра» для 1 дня, «через N дней» с правильным склонением («через 2 дня», «через 5 дней», «через 21 день»).

- [ ] **Step 1: Write the failing tests** (`tests/server/reminders.test.ts`, `// @vitest-environment node`; `send` — подделка, которая копит `{chatId, text}` и может вернуть `'blocked'` или бросить)

```ts
test('приходит в свой час по своему поясу: 10:00 Алматы, не раньше', async () => {
  // tz 'Asia/Almaty' (+5), подарок через 3 дня с remindDays [3]
  // now = 2026-12-09T04:50Z (09:50 местного) → sent 0; now = 05:00Z (10:00) → sent 1
});
test('Калькутта: час 10 наступает в 04:30 UTC', async () => {});
test('повторный запуск в тот же день ничего не шлёт', async () => { /* второй run → sent 0, у send 1 вызов */ });
test('одно сообщение на человека за день, оба календаря в нём', async () => {
  // text содержит «Семья» и «Личный», send вызван 1 раз
});
test('скрытая запись не приходит тому, от кого скрыта; автору приходит', async () => {});
test('«Мои напоминания» выключены в календаре — из него ничего', async () => {});
test('бот заблокирован: bot_allowed = false, строки sent_reminders удалены, остальные получают', async () => {
  // двое; send для первого → 'blocked'; второй получает; GET /api/me первого → botAllowed false
});
test('ошибка Telegram у одного: остальные получают, у него повтор в следующий запуск', async () => {});
test('порция: 41 человек → первый запуск шлёт 40, второй — 1', async () => {});
test('не успели за сутки: уходит назавтра, но не после даты события', async () => {
  // run впервые на день события → шлёт; run на следующий день после события → не шлёт
});
test('одновременные запуски не дублируют', async () => {
  // await Promise.all([run(), run()]) → у send ровно 1 вызов на человека
});
test('reminderText: пример из плана', () => {
  // ожидаемая строка из раздела «Текст» с NBSP
});
test('сообщение без названий в журнале', async () => {
  // spy console.error при ошибке send: в аргументах нет названия траты и имени
});
```
Каждый тест — с конкретными `expect` по комментарию.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/server/reminders.test.ts`
Expected: FAIL — `server/reminders` не найден.

- [ ] **Step 3: Implement** `server/bot.ts`, `server/reminders.ts`, `REMINDER_BATCH`.

- [ ] **Step 4: Wire the schedule**

- `worker/index.ts`: `async scheduled(_e, env, ctx) { ctx.waitUntil(runReminders({ withSql: (fn) => withPg(env.DATABASE_URL, fn), send: telegramSender(env.BOT_TOKEN), botUsername: env.BOT_USERNAME, now: Math.floor(Date.now() / 1000) }).then((r) => console.log('reminders', r))) }` — в журнал только счётчики.
- `wrangler.jsonc`: `"triggers": { "crons": ["*/10 * * * *"] }`.
- `dev/devApi.ts`: в тестовом `user` добавить `allows_write_to_pm: true`; `POST /__dev/reminders` запускает `runReminders` с `send`, который печатает текст в консоль сервера разработки, и возвращает счётчики (только в `npm run dev`).
- `docs/launch.md`: в разделе 3 строка, что расписание задано в `wrangler.jsonc` и включается при `npm run deploy`; в разделе 5 проверка: `npx wrangler tail`, через 10 минут строка `reminders {...}`.

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run && npx tsc --noEmit && npm run build`
Expected: все тесты проходят, сборка собирается.

- [ ] **Step 6: Commit**

```bash
git add server shared/limits.ts worker/index.ts wrangler.jsonc dev/devApi.ts docs/launch.md tests/server/reminders.test.ts
git commit -m "feat: рассылка напоминаний по расписанию"
```

---

### Task 4: Напоминания в приложении

**Files:**
- Modify: `src/lib/api.ts` (заголовок `x-tz`), `src/lib/telegram.ts` (`requestWriteAccess`), `src/state/useCalendar.ts` (профиль), `src/screens/Settings.tsx`, `src/screens/ExpenseForm.tsx`
- Create: `src/components/RemindersSection.tsx`
- Modify: `tests/src/helpers.tsx` (`renderApp(state, { profile?, writeAccess?: boolean })`; маршруты `GET/PATCH /api/me`, `PUT …/reminders`)
- Test: `tests/src/Reminders.test.tsx`

**Interfaces:**
- Consumes: `GET/PATCH /api/me`, `PUT /api/calendars/:id/reminders`, `CalendarState.myReminders` (Task 2).
- Produces:
  - `tg.timeZone(): string` — `Intl.DateTimeFormat().resolvedOptions().timeZone`, при ошибке `''`; `api()` ставит `x-tz`, если не пусто.
  - `tg.requestWriteAccess(): Promise<boolean>` — `WebApp.requestWriteAccess(cb)`; вне Telegram `false`.
  - `useCalendar()` дополнительно возвращает `profile: { remindHour: number; botAllowed: boolean } | null` и `updateProfile(patch: { remindHour?: number; botAllowed?: true }): Promise<void>`.

**Экран «Настройки», раздел «Этот календарь»** (`RemindersSection`, после «Подсказка, сколько откладывать»):
- Переключатель «Мои напоминания» (`aria-pressed`) → `PUT …/reminders`.
- «Время напоминаний» — список `00:00`…`23:00`, подпись под ним «Для всех ваших календарей» → `PATCH /api/me`.
- Если `botAllowed === false`: текст «Напоминания не приходят: бот не может вам писать» и кнопка «Разрешить» → `requestWriteAccess()`; при `true` — `updateProfile({ botAllowed: true })`; при `false` — текст остаётся.

**Форма траты:** после успешного сохранения траты с непустым `remindDays`, если `profile.botAllowed === false`, один раз за запуск вызвать `requestWriteAccess()`; при `true` — `updateProfile({ botAllowed: true })`. Отказ не мешает сохранению и не показывает ошибку.

- [ ] **Step 1: Write the failing tests** (`tests/src/Reminders.test.tsx`)

```ts
test('«Мои напоминания» выключаются: PUT …/reminders { on: false }, переключатель aria-pressed=false', async () => {});
test('час 21:00 уходит PATCH /api/me { remindHour: 21 }', async () => {});
test('бот не может писать: виден текст и «Разрешить»; согласие → PATCH { botAllowed: true }, текст пропал', async () => {});
test('отказ в «Разрешить»: PATCH не уходит, текст остаётся', async () => {});
test('первая трата с напоминанием просит разрешение один раз; без напоминаний — не просит', async () => {
  // writeAccess-подделка считает вызовы: после двух сохранений с remindDays — 1 вызов
});
test('бот уже может писать — ни текста, ни запроса', async () => {});
test('запросы несут x-tz', async () => {
  // подделка fetch видит заголовок x-tz, равный Intl...timeZone
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/src/Reminders.test.tsx`
Expected: FAIL — нет «Мои напоминания».

- [ ] **Step 3: Implement** по Interfaces и описанию экрана. Стиль — существующие классы `.list`, `.row`, `.sw` из `src/styles.css` (`docs/style.md`).

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run && npx tsc --noEmit && npm run build`
Expected: всё проходит.

- [ ] **Step 5: Check in the browser**

`preview_start` `expense-calendar` (порт 5174): ширина 320 px, «Настройки» → «Мои напоминания» и «Время напоминаний» видны, нет горизонтальной прокрутки, нет ошибок консоли. Поставить час на текущий местный, добавить трату на завтра с «за 1 день», выполнить `fetch('/__dev/reminders', {method:'POST'})` в странице — в журнале сервера разработки (`preview_logs`) текст напоминания, повторный вызов даёт `sent: 0`.

- [ ] **Step 6: Commit**

```bash
git add src tests
git commit -m "feat: напоминания в приложении"
```
