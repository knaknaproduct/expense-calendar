# Календарь расходов, часть 1: план разработки

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Мини-приложение в Telegram, в котором один человек ведёт траты, плановые доходы, категории и людей, видит полгода вперёд, отмечает оплаченное и получает подсказку, сколько откладывать.

**Architecture:** React-приложение обращается к `/api/*`. Обработчик `Request → Response` работает в Cloudflare Worker и не знает о нём. Данные лежат в обычном PostgreSQL. Сервер отдаёт состояние календаря целиком, а наступления, суммы и подсказку считают чистые функции из `shared/`, общие для сервера и клиента.

**Tech Stack:** TypeScript 5.9, React 18, Vite 6, Vitest 3, `pg`, PGlite (PostgreSQL в процессе, для тестов и `npm run dev`), Wrangler 4.

**Spec:** `docs/superpowers/specs/2026-12-03-expense-calendar-design.md`

**Входит:** этапы 0 и 1 из раздела 8 описания, включая плановые доходы (5.14). **Следующие планы:** 2) совместное ведение, несколько календарей, скрытые записи; 3) напоминания; 4) платная версия; 5) первый запуск, согласие, удаление данных, проверка переноса.

**Решение владельца 5 декабря:** выкладка и проверка доступности (вторая половина Task 2 и Task 11) переносятся на время перед публикацией. До тех пор всё проверяется локально: тесты, `npm run dev`, `wrangler dev`.

## Global Constraints

- Проект целиком в `expense-calendar/`. Файлы `habit-tracker` и `marketplace` только читаем.
- Никакие файлы владельца не удаляем. Секреты вводит владелец, в код и git они не попадают.
- Интерфейс и сообщения об ошибках на русском.
- Суммы: целые, от 1 до 1 000 000 000. «Отложено»: от 0 до 1 000 000 000.
- Валюты: RUB, BYN, KZT, UZS, USD, EUR. По умолчанию RUB.
- Месяц везде строка `YYYY-MM`. Повтор: 1, 3, 6, 12 месяцев или `null` для разовой.
- Нет числа в месяце – берём последний день месяца.
- Готовые категории: «Подарки и праздники», «Кредиты», «Дом», «Базовые потребности».
- Лимиты на календарь: 500 трат, 200 людей, 50 категорий. Хранятся в `shared/limits.ts`.
- Из Telegram сохраняем только номер и имя. Суммы, имена и названия не пишем в журналы.
- Функции, которые есть только в Supabase, и его клиент не используем.
- Подпись `initData` действительна не больше 86 400 секунд.

## Review Focus

1. Двойное нажатие «Сохранить» на плохой связи: появляется одна трата, а не две (Task 6, 9).
2. Два одновременных первых запроса нового человека: создаётся один календарь (Task 5).
3. Сумма введена как `7 000`, с неразрывным пробелом или вставлена как `7000 ₽`: принимается 7000, а `7000,50` даёт понятную ошибку (Task 9).
4. Приложение осталось открытым, и наступил новый месяц: при возврате текущим становится новый месяц (Task 8).
5. Связь пропала во время сохранения: введённая форма остаётся на экране (Task 9).

## Файлы

| Файл | За что отвечает |
|---|---|
| `shared/types.ts`, `shared/limits.ts` | типы состояния и запросов; лимиты, валюты, готовые категории |
| `shared/months.ts` | арифметика месяцев и дней |
| `shared/calc.ts` | наступления, суммы месяца, подарки за год |
| `shared/hint.ts` | подсказка «сколько откладывать» |
| `server/sql.ts`, `server/sql.pg.ts`, `server/sql.pglite.ts` | интерфейс базы и две реализации |
| `server/auth.ts`, `server/http.ts`, `server/handler.ts` | вход, помощники, маршруты |
| `server/state.ts` | пользователь, проверка участия, чтение календаря |
| `server/lists.ts` | настройки, «отложено», категории, люди |
| `server/expenses.ts` | траты и отметки «оплачено» |
| `db/migrations/0001_init.sql` | таблицы |
| `worker/index.ts`, `wrangler.jsonc` | единственное место, знающее о Cloudflare |
| `dev/devApi.ts` | API на PGlite и тестовый вход для `npm run dev` |
| `src/lib/*`, `src/state/useCalendar.ts` | Telegram, запросы, состояние |
| `src/screens/*`, `src/components/*`, `src/styles.css` | экраны |

---

### Task 1: Каркас проекта

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, `index.html`, `.dev.vars.example`, `wrangler.jsonc`, `worker/index.ts`, `server/{sql,sql.pg,sql.pglite,http,handler,auth}.ts`, `dev/devApi.ts`, `src/{main,App}.tsx`, `src/lib/{telegram,api}.ts`, `tests/{setup,helpers}.ts`
- Modify: `../.claude/launch.json` (добавить запись `expense-calendar`, порт 5174, запись `habit-tracker` не менять)
- Test: `tests/server/auth.test.ts`, `tests/server/handler.test.ts`, `tests/build-secrets.test.ts`

**Interfaces:**
- Produces:
  - `interface Sql { query<T>(text: string, params?: unknown[]): Promise<T[]>; tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T> }`
  - `withPg<T>(url: string, fn: (sql: Sql) => Promise<T>): Promise<T>` открывает соединение на один запрос и закрывает его
  - `pgliteSql(): Promise<Sql & { close(): Promise<void> }>` применяет все `db/migrations/*.sql` по порядку имён
  - `type Deps = { withSql: <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>; botToken: string; now: () => number }`
  - `makeHandler(deps: Deps): (req: Request) => Promise<Response>`
  - `verifyInitData(initData, botToken, nowSec, maxAgeSec = 86400): Promise<{ id: number; first_name: string; startParam?: string } | null>`
  - `HttpError`, `json`, `bad`, `str`, `body`, `routeOf`, `UUID` из `marketplace/server/http.ts`
  - клиентские `api<T>(path, init?)`, `ApiError`, `tg` из `marketplace/src/lib/`

- [ ] **Step 1: Создать git-репозиторий в `expense-calendar/`** и `.gitignore`: `node_modules/ dist/ .dev.vars .wrangler/ .superpowers/ .DS_Store`
- [ ] **Step 2: Настроить зависимости и сборку.** Взять версии и скрипты из `marketplace/package.json`, убрать `@supabase/supabase-js`, `tsx`, `smoke:repo`, добавить `pg` и `@types/pg`. В `wrangler.jsonc`: имя `expense-calendar`, `compatibility_flags: ["nodejs_compat"]`, `assets` как в `marketplace`, без `triggers`.
- [ ] **Step 3: Написать падающие тесты**

```ts
// tests/server/handler.test.ts
test('health проверяет базу', async () => {
  const res = await handle(new Request('http://x/api/health'));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, db: true });
});
test('health отвечает 503, если база недоступна', async () => {
  const broken = makeHandler({ ...deps, withSql: async () => { throw new Error('down'); } });
  const res = await broken(new Request('http://x/api/health'));
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false, db: false });
});
test('без подписи 401', async () => {
  expect((await handle(new Request('http://x/api/me'))).status).toBe(401);
});
```

`auth.test.ts`: верная подпись даёт пользователя; изменённое имя, чужой токен, пустой токен и возраст 86 401 с дают `null`. Подпись делает `signInitData` из `marketplace/tests/helpers.ts`. `build-secrets.test.ts` взять оттуда же, запрещённые слова: `DATABASE_URL`, `BOT_TOKEN`.

- [ ] **Step 4: Убедиться, что тесты падают.** Run: `npx vitest run`. Expected: FAIL, модули не найдены.
- [ ] **Step 5: Реализовать файлы из списка.** `auth.ts` копируется без поля `username`. `worker/index.ts` собирает `Deps` из `BOT_TOKEN` и `DATABASE_URL`. `App.tsx` пока показывает «Календарь расходов» и результат `/api/health`.
- [ ] **Step 6: Проверить.** Run: `npx vitest run && npm run build`. Expected: PASS, сборка без ошибок типов.
- [ ] **Step 7: Commit** `feat: каркас приложения, вход через Telegram и подключение базы`

---

### Task 2: Проверка хостинга (нужен владелец)

Результат решает, остаёмся ли на Cloudflare. До него Task 3 не начинаем.

**Files:**
- Create: `docs/launch.md`, `docs/hosting-check.md`

- [ ] **Step 1: Написать `docs/launch.md`**: пошагово создать бота в BotFather, бесплатный проект Supabase (проверить, есть ли свободный), взять строку подключения через пулер в режиме transaction, выполнить `npx wrangler login`, задать `BOT_TOKEN` и `DATABASE_URL` через `npx wrangler secret put`, запустить `npm run deploy`, указать адрес приложения в BotFather.
- [ ] **Step 2: Владелец выполняет шаги из `docs/launch.md`.** Токены и пароли вводит сам.
- [ ] **Step 3: Проверить базу.** Run: `curl https://<адрес>/api/health`. Expected: `{"ok":true,"db":true}`. Если ошибка TLS или драйвера, исправить `server/sql.pg.ts` и повторить.
- [ ] **Step 4: Проверить доступность без VPN.** Владелец открывает приложение у трёх мобильных операторов и через домашний интернет. В `docs/hosting-check.md` записать таблицу: сеть, открылось ли, сколько секунд.
- [ ] **Step 5: Записать действующие бесплатные лимиты** Cloudflare Workers (время процессора, внешние запросы за запуск) и Supabase (число проектов, остановка без активности) со ссылками на официальные страницы.
- [ ] **Step 6: Решение владельца.** Открылось во всех четырёх сетях: продолжаем. Иначе возвращаемся к выбору хостинга: меняется только `worker/` и запуск.
- [ ] **Step 7: Commit** `docs: запуск и проверка хостинга`

---

### Task 3: Месяцы, наступления и суммы

**Files:**
- Create: `shared/types.ts`, `shared/limits.ts`, `shared/months.ts`, `shared/calc.ts`
- Test: `tests/shared/fixtures.ts`, `tests/shared/months.test.ts`, `tests/shared/calc.test.ts`

**Interfaces:**
- Produces:

```ts
// shared/types.ts
export type Month = string; // 'YYYY-MM'
export type Kind = 'gift' | 'payment' | 'one_off' | 'income';
export type Every = 1 | 3 | 6 | 12 | null;
export type Currency = 'RUB' | 'BYN' | 'KZT' | 'UZS' | 'USD' | 'EUR';
export interface Category { id: string; name: string; color: string; sort: number }
export interface Person { id: string; name: string }
export interface ExpenseMonth { month: Month; amount: number | null; skipped: boolean; paid: boolean; fromSavings: number }
export interface Expense {
  id: string; kind: Kind; categoryId: string | null; personId: string | null; title: string; // categoryId null только у дохода
  firstMonth: Month; day: number | null; every: Every; lastMonth: Month | null;
  remindDays: number[]; version: number;
  amounts: { fromMonth: Month; amount: number }[]; months: ExpenseMonth[];
}
export interface CalendarState {
  id: string; name: string; currency: Currency; role: 'owner' | 'editor';
  hintEnabled: boolean; savings: number | null; savingsUpdatedAt: string | null;
  categories: Category[]; people: Person[]; expenses: Expense[];
}
// shared/months.ts
addMonths(m: Month, n: number): Month
monthsBetween(a: Month, b: Month): number            // '2026-12','2027-03' → 3
monthOf(d: Date): Month                              // по местному времени устройства
dayIn(m: Month, day: number | null): number | null   // с учётом длины месяца
nextYearly(day: number, month: number, today: Date): Month // ближайшее наступление, сегодня включительно
// shared/calc.ts
export interface Occurrence { expense: Expense; month: Month; day: number | null; amount: number; paid: boolean }
occurrence(e: Expense, m: Month): Occurrence | null   // null: не наступает или пропущена
occurrences(s: CalendarState, m: Month): Occurrence[] // по дню, без числа последними
// occurrences() возвращает и доходы; monthSummary и подсказка не складывают их с тратами
monthSummary(s: CalendarState, m: Month): { total: number; left: number; income: number; free: number | null; incomes: Occurrence[]; categories: { category: Category; total: number; items: Occurrence[] }[] }
// free = income − total, null если доходов в месяце нет
personYear(s: CalendarState, personId: string, from: Month): { total: number; items: Occurrence[] } // 12 месяцев
```

- [ ] **Step 1: Сделать `fixtures.ts`** с `demoState()`: ипотека 25 000 (5-го, каждый месяц), коммуналка 8 000 (10-го), продукты 20 000 (без числа), Новый год 12 000 (31 декабря), папа 6 000 (18 февраля), мама 3 000 (8 марта) и 7 000 (12 марта), Саша 5 000 (20 марта), Оля 4 000 (14 мая). Все начинаются с `2026-12` или ближайшего наступления. `savings: null`, подсказка включена. Доходов в `demoState()` нет, `withIncome()` добавляет зарплату 80 000 (5-го) и аванс 40 000 (20-го), каждый месяц.
- [ ] **Step 2: Написать падающие тесты**

```ts
test('суммы месяцев как на макете', () => {
  const t = ['2026-12','2027-01','2027-02','2027-03','2027-04','2027-05'].map((m) => monthSummary(demoState(), m).total);
  expect(t).toEqual([65000, 53000, 59000, 68000, 53000, 57000]);
});
test('сумма месяца равна сумме категорий, а категории – сумме трат', () => {
  const r = monthSummary(demoState(), '2027-03');
  expect(r.categories.reduce((a, c) => a + c.total, 0)).toBe(r.total);
  for (const c of r.categories) expect(c.items.reduce((a, i) => a + i.amount, 0)).toBe(c.total);
});
test('короткие месяцы', () => {
  expect(dayIn('2027-02', 31)).toBe(28);
  expect(dayIn('2028-02', 29)).toBe(29);
  expect(dayIn('2027-04', null)).toBeNull();
});
test('прошедшая в этом году дата переходит на следующий', () => {
  expect(nextYearly(12, 3, new Date(2026, 11, 3))).toBe('2027-03');
  expect(nextYearly(3, 12, new Date(2026, 11, 3))).toBe('2026-12');
});
```

Ещё тесты, по одному утверждению на каждое правило: повтор раз в 3 месяца наступает в `2026-12` и `2027-03`, но не в `2027-01`; после `lastMonth` наступлений нет; новая запись `amounts` с `2027-02` не меняет `2027-01`; особая сумма месяца важнее `amounts`; пропущенный месяц даёт `null`; оплаченная трата уменьшает `left`, но не `total`; категории без трат в месяце не попадают в `monthSummary`; `personYear` для мамы с `2026-12` равен 10 000; с `withIncome()` в марте `income` 120 000, `total` по-прежнему 68 000, `free` 52 000; без доходов `free` равен `null`; доходы не попадают в `categories`.

- [ ] **Step 3: Убедиться, что падают.** Run: `npx vitest run tests/shared`. Expected: FAIL.
- [ ] **Step 4: Реализовать функции.** В `limits.ts`: `LIMITS`, `CURRENCIES`, `DEFAULT_CATEGORIES` с цветами макета по порядку: `#d4523f`, `#3566b8`, `#23907f`, `#b98516`.
- [ ] **Step 5: Проверить.** Run: `npx vitest run tests/shared`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: расчёт наступлений и сумм по месяцам`

---

### Task 4: Подсказка «сколько откладывать»

**Files:**
- Create: `shared/hint.ts`
- Test: `tests/shared/hint.test.ts`

**Interfaces:**
- Consumes: `occurrences`, `addMonths`, `monthsBetween`, `CalendarState`
- Produces:

```ts
export type Hint =
  | { kind: 'off' } | { kind: 'ask' } | { kind: 'done' }
  | { kind: 'save'; total: number; parts: { month: Month; missing: number; perMonth: number }[] };
savingsHint(s: CalendarState, current: Month): Hint
savingsStale(s: CalendarState, current: Month): boolean // обновляли раньше текущего месяца
```

- [ ] **Step 1: Написать падающие тесты.** Исходные данные: `demoState()` без Нового года.

```ts
test.each([
  [0, 8800, [['2027-02', 6000, 3000], ['2027-03', 15000, 5000], ['2027-05', 4000, 800]]],
  [10000, 4467, [['2027-03', 11000, 3667], ['2027-05', 4000, 800]]],
])('отложено %i', (savings, total, parts) => {
  const h = savingsHint({ ...noNewYear(), savings }, '2026-12');
  expect(h).toEqual({ kind: 'save', total, parts: parts.map(([month, missing, perMonth]) => ({ month, missing, perMonth })) });
});
test('всё отложено', () => expect(savingsHint({ ...noNewYear(), savings: 25000 }, '2026-12')).toEqual({ kind: 'done' }));
test('сумма не вписана', () => expect(savingsHint({ ...noNewYear(), savings: null }, '2026-12')).toEqual({ kind: 'ask' }));
test('подсказка скрыта', () => expect(savingsHint({ ...noNewYear(), savings: 0, hintEnabled: false }, '2026-12')).toEqual({ kind: 'off' }));
test('траты текущего месяца забирают отложенное первыми', () => {
  // Новый год 12 000 в декабре: 12 000 из 18 000 уходит на него, 6 000 закрывают февраль
  const h = savingsHint({ ...demoState(), savings: 18000 }, '2026-12');
  expect(h).toMatchObject({ kind: 'save', total: 5800 });
});
```

Ещё: ежемесячные траты и доходы не входят; оплаченная и пропущенная не входят; трата через 7 месяцев не входит, через 6 входит; `savingsStale` истинно для `2026-11-30` и ложно для `2026-12-01` при текущем `2026-12`.

- [ ] **Step 2: Убедиться, что падают.** Run: `npx vitest run tests/shared/hint.test.ts`. Expected: FAIL.
- [ ] **Step 3: Реализовать** по разделу 5.6 описания. Округление вверх делается для каждого месяца, `total` складывается из округлённых частей.
- [ ] **Step 4: Проверить.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: подсказка, сколько откладывать`

---

### Task 5: База, пользователь и чтение календаря

**Files:**
- Create: `db/migrations/0001_init.sql`, `server/state.ts`
- Modify: `server/handler.ts`
- Test: `tests/server/state.test.ts`, `tests/server/setup.ts`

**Interfaces:**
- Produces:
  - `type Ctx = { sql: Sql; userId: string; now: number }`
  - `ensureUser(sql: Sql, tg: { id: number; first_name: string }): Promise<string>` возвращает внутренний номер; при первом входе создаёт календарь «Мой календарь» с готовыми категориями
  - `requireMember(sql: Sql, userId: string, calendarId: string): Promise<'owner' | 'editor'>` бросает 404, если не участник
  - `loadState(sql: Sql, userId: string, calendarId: string): Promise<CalendarState>`
  - `GET /api/me` → `{ name: string; calendars: { id: string; name: string; role: 'owner' | 'editor' }[] }`
  - `GET /api/calendars/:id` → `CalendarState`
  - в `tests/server/setup.ts`: `setup()` → `{ sql, as(userId: number): (method, path, body?) => Promise<{ status: number; data: any }> }`

- [ ] **Step 1: Написать миграцию.** Таблицы `users`, `user_logins`, `calendars`, `members`, `categories`, `people`, `expenses`, `expense_amounts`, `expense_months` с полями из раздела 6.3. Остальные таблицы придут со своими планами. Решения:
  - номера `uuid`, месяцы `text` с проверкой `^\d{4}-(0[1-9]|1[0-2])$`, суммы `integer` с границами из Global Constraints;
  - `user_logins` уникальна по `(provider, external_id)`, один владелец на календарь обеспечивает частичный уникальный индекс;
  - `expenses.person_id` и `category_id` ссылаются на пару `(calendar_id, id)`, чтобы база не приняла категорию чужого календаря;
  - `category_id` пуст ровно у дохода: проверка `(kind = 'income') = (category_id is null)`;
  - удаление календаря удаляет всё внутри каскадом;
  - у всех таблиц включён `row level security` без политик: публичные ключи Supabase ничего не видят.
- [ ] **Step 2: Написать падающие тесты**

```ts
test('новый человек получает календарь с готовыми категориями', async () => {
  const me = await as(1)('GET', '/api/me');
  expect(me.data.calendars).toHaveLength(1);
  const cal = await as(1)('GET', `/api/calendars/${me.data.calendars[0].id}`);
  expect(cal.data).toMatchObject({ currency: 'RUB', role: 'owner', hintEnabled: true, savings: null, expenses: [] });
  expect(cal.data.categories.map((c) => c.name)).toEqual(['Подарки и праздники', 'Кредиты', 'Дом', 'Базовые потребности']);
});
test('два одновременных первых запроса создают один календарь', async () => {
  await Promise.all([as(2)('GET', '/api/me'), as(2)('GET', '/api/me')]);
  expect((await as(2)('GET', '/api/me')).data.calendars).toHaveLength(1);
});
test('чужой календарь не виден', async () => {
  const id = (await as(1)('GET', '/api/me')).data.calendars[0].id;
  expect((await as(3)('GET', `/api/calendars/${id}`)).status).toBe(404);
});
```

PGlite работает в одном сеансе, поэтому гонку дополнительно исключает сама база: `insert into user_logins … on conflict do nothing` в одной транзакции с созданием пользователя. Если вставка не прошла, транзакция откатывается и читается готовый номер. Отдельный тест вызывает `ensureUser` дважды подряд и получает один номер. Ещё тест: некорректный номер календаря даёт 404, а не 500.

- [ ] **Step 3: Убедиться, что падают.** Run: `npx vitest run tests/server/state.test.ts`. Expected: FAIL.
- [ ] **Step 4: Реализовать `server/state.ts` и маршруты.** `loadState` читает части отдельными запросами и собирает их в памяти.
- [ ] **Step 5: Проверить.** Expected: PASS.
- [ ] **Step 6: Commit** `feat: база данных и чтение календаря`

---

### Task 6: Изменение данных

Все изменяющие запросы возвращают свежий `CalendarState`: клиенту не нужно собирать его самому.

**Files:**
- Create: `server/lists.ts`, `server/expenses.ts`
- Modify: `server/handler.ts`, `shared/types.ts`
- Test: `tests/server/lists.test.ts`, `tests/server/expenses.test.ts`

**Interfaces:**
- Consumes: `requireMember`, `loadState`, `occurrence`, `addMonths`
- Produces (все пути начинаются с `/api/calendars/:id`):

| Запрос | Тело |
|---|---|
| `PATCH /` | `{ name?, currency?, hintEnabled? }`, только владелец для `name` |
| `PUT /savings` | `{ amount: number }` |
| `POST /categories`, `PATCH /categories/:cid` | `{ name, color }` |
| `DELETE /categories/:cid?to=<id>` | – |
| `POST /people`, `PATCH /people/:pid` | `{ name }` |
| `DELETE /people/:pid` | – |
| `POST /expenses` | `ExpenseInput & { id: string }`, номер создаёт клиент |
| `PATCH /expenses/:eid` | `ExpensePatch` |
| `DELETE /expenses/:eid?scope=month\|following\|all&month=YYYY-MM` | – |
| `PUT /expenses/:eid/months/:month/paid` | `{ paid: boolean; fromSavings: boolean }` |

```ts
// shared/types.ts
export interface ExpenseInput {
  kind: Kind; categoryId: string; personId: string | null; title: string;
  firstMonth: Month; day: number | null; every: Every; lastMonth: Month | null;
  remindDays: number[]; amount: number;
}
export type ExpensePatch =
  | { scope: 'month'; month: Month; version: number; amount: number }
  | ({ scope: 'following'; month: Month; version: number } & ExpenseInput);
```

Правила `PATCH` с `scope: 'following'`:
- название, категория, человек, напоминания и `lastMonth` меняются у траты целиком;
- новая сумма добавляет строку `amounts` с `month`, более поздние строки и особые суммы удаляются;
- если изменились `day`, `every` или `firstMonth`, а `month` позже прежнего `firstMonth`: старая трата получает `lastMonth = month − 1`, новая создаётся с `firstMonth` из запроса, отметки начиная с `month` переходят к ней;
- если `month` равен прежнему `firstMonth` или трата разовая, она меняется на месте;
- `version` не совпала: 409 «Запись уже изменили».

- [ ] **Step 1: Написать падающие тесты для `lists.ts`**: чужой человек получает 404 на каждый маршрут; `savings` принимает 0 и отклоняет −1, 1.5 и 1 000 000 001; смена валюты не меняет суммы; удаление категории с `to` переносит траты; удаление непустой категории без `to` даёт 409; последнюю категорию удалить нельзя (409); `to` из чужого календаря даёт 400; удаление человека удаляет его траты; 51-я категория и 201-й человек дают 409.
- [ ] **Step 2: Написать падающие тесты для `expenses.ts`**

```ts
test('повтор того же запроса не создаёт вторую трату', async () => {
  await call('POST', `${cal}/expenses`, mortgage);
  const r = await call('POST', `${cal}/expenses`, mortgage);
  expect(r.status).toBe(200);
  expect(r.data.expenses).toHaveLength(1);
});
test('новая сумма со следующего месяца не меняет прошлое', async () => {
  const s = await patch({ scope: 'following', month: '2027-02', amount: 30000 });
  expect([monthSummary(s, '2027-01').total, monthSummary(s, '2027-02').total]).toEqual([25000, 30000]);
});
test('новое число платежа делит трату и сохраняет отметки', async () => {
  await paid('2027-02', true);
  const s = await patch({ scope: 'following', month: '2027-02', firstMonth: '2027-02', day: 15 });
  expect(s.expenses).toHaveLength(2);
  expect(occurrences(s, '2027-01')[0].day).toBe(5);
  expect(occurrences(s, '2027-02')).toMatchObject([{ day: 15, paid: true }]);
});
test('списание из отложенного и возврат', async () => {
  // отложено 5 000, подарок 7 000
  expect((await paidGift(true, true)).savings).toBe(0);
  expect((await paidGift(true, true)).savings).toBe(0);      // повтор ничего не списывает
  expect((await paidGift(false, false)).savings).toBe(5000); // вернулось ровно списанное
});
```

Ещё тесты: устаревшая `version` даёт 409 и ничего не меняет; `fromSavings` для ежемесячной траты, при скрытой подсказке и при `savings: null` ничего не списывает; отметка месяца, в котором трата не наступает, даёт 404; `DELETE month` пропускает только его, `following` завершает трату, `following` с первого месяца и `all` удаляют её; категория или человек чужого календаря дают 400; чужая трата даёт 404; номер, уже занятый в чужом календаре, даёт 409 и не раскрывает её; 501-я трата даёт 409. Проверка полей: сумма 0 и 1.5, число 0 и 32, месяц `2027-13`, `lastMonth` раньше `firstMonth`, `gift` с числом `null`, `one_off` с `every`, `payment` без `every`, `income` с категорией или человеком, отметка «оплачено» у дохода дают 400. Доход с `every: null` (разовая премия) допустим.

- [ ] **Step 3: Убедиться, что падают.** Run: `npx vitest run tests/server`. Expected: FAIL.
- [ ] **Step 4: Реализовать.** Каждое изменение идёт в `sql.tx`. Отметка «оплачено» сначала блокирует строку календаря (`select … for update`), сумму считает через `occurrence`, списывает `min(сумма, savings)`.
- [ ] **Step 5: Проверить.** Run: `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: изменение трат, категорий, людей и отметки «оплачено»`

---

### Task 7: Стиль главного экрана (нужен владелец)

- [ ] **Step 1: Показать 2–3 варианта стиля** макета B (`.superpowers/brainstorm/10428-1796291104/content/home-screen.html`) в светлой и тёмной теме на одинаковых данных.
- [ ] **Step 2: Владелец выбирает.** Выбор, цвета, размеры и скругления записать в `docs/style.md`.
- [ ] **Step 3: Commit** `docs: стиль приложения`

---

### Task 8: Главный экран

**Files:**
- Create: `src/state/useCalendar.ts`, `src/lib/{format,router}.ts`, `src/components/{TabBar,MonthBars,HintCard,Sheet,Toast}.tsx`, `src/screens/Home.tsx`, `src/styles.css`, `tests/src/helpers.tsx`
- Modify: `src/App.tsx`, `src/main.tsx`
- Test: `tests/src/Home.test.tsx`, `tests/src/format.test.ts`

**Interfaces:**
- Consumes: `monthSummary`, `savingsHint`, `savingsStale`, API из Task 5–6, `docs/style.md`
- Produces:
  - `useCalendar(): { state: CalendarState | null; error: string | null; current: Month; reload(): Promise<void>; mutate(method: string, path: string, body?: unknown): Promise<CalendarState> }`. `mutate` заменяет состояние ответом, ошибку бросает дальше. `reload` и пересчёт `current` вызываются при возврате в приложение (`visibilitychange`)
  - `money(n: number, c: Currency): string` → `68 000 ₽`
  - `monthTitle(m: Month): string` → `Март 2027`; `dateText(m: Month, day: number | null): string` → `12 марта` или `в течение месяца`
  - `useRoute()`: `home`, `people`, `settings`, `expense/new`, `expense/:id/:month`, с кнопкой «назад» Telegram
  - `renderApp(state: CalendarState, opts?: { now?: string })` в `tests/src/helpers.tsx`: поддельный `fetch` и часы

- [ ] **Step 1: Написать падающие тесты** на `demoState()` и дату 3 декабря 2026:
  - текущий месяц: «Осталось оплатить», `65 000 ₽`, «из 65 000 ₽ за месяц»; столбики от «Дек» до «Май»;
  - с `withIncome()` на марте строка «Доходы 120 000 ₽ · Обязательные 68 000 ₽ · Свободно 52 000 ₽»; если трат больше доходов, вместо «Свободно» «Не хватает» с классом `warn`; без доходов строки нет;
  - нажатие на «Мар» показывает `68 000 ₽` и четыре категории; раскрытие «Подарки и праздники» показывает маму, Сашу и их даты;
  - `savings: null`: «Впишите, сколько уже отложено» и «Скрыть»; «Скрыть» отправляет `PATCH { hintEnabled: false }`;
  - `savings: 10000` без Нового года: «Отложите в этом месяце 4 467 ₽»; на марте «На март не хватает 11 000 ₽. Откладывайте по 3 667 ₽ в месяц»;
  - сумма обновлена в ноябре: просьба проверить «Отложено»;
  - отметка ежемесячной траты отправляет `paid: true` без вопроса; отметка подарка при вписанном «Отложено» спрашивает «Списать из отложенного?» и передаёт ответ;
  - дата сменилась на 1 января 2027, пришёл `visibilitychange`: текущим стал январь;
  - нет трат: «Добавьте первую трату» и кнопка; ошибка загрузки: текст и «Повторить».
- [ ] **Step 2: Убедиться, что падают.** Run: `npx vitest run tests/src`. Expected: FAIL.
- [ ] **Step 3: Реализовать** по макету B и `docs/style.md`. Лента месяцев листается на 12 месяцев назад и на 6 после текущего (бесплатный обзор из 5.13; платный план расширит его), сначала видны текущий и пять следующих. Доходы в столбики не входят. Столбики – кнопки с подписью «Март 2027: 68 000 ₽» для экранного диктора.
- [ ] **Step 4: Проверить тесты.** Expected: PASS.
- [ ] **Step 5: Проверить в браузере** через `npm run dev`: ширина 320, 375 и 430 px, обе темы, сумма 1 000 000 000 и название из 60 букв не ломают строку, в консоли нет ошибок.
- [ ] **Step 6: Commit** `feat: главный экран на полгода вперёд`

---

### Task 9: Добавление и изменение траты

**Files:**
- Create: `src/screens/ExpenseForm.tsx`, `src/lib/parseAmount.ts`
- Modify: `src/App.tsx`
- Test: `tests/src/ExpenseForm.test.tsx`, `tests/src/parseAmount.test.ts`

**Interfaces:**
- Consumes: `useCalendar().mutate`, `ExpenseInput`, `ExpensePatch`, `nextYearly`, `Sheet`
- Produces: `parseAmount(text: string): number | null`

- [ ] **Step 1: Написать падающие тесты**

```ts
test.each([['7000', 7000], ['7 000', 7000], ['7 000 ₽', 7000], ['7000,50', null], ['0', null], ['', null], ['1000000001', null], ['-5', null]])(
  '%s', (text, n) => expect(parseAmount(text)).toBe(n));
```

Тесты формы:
- четыре вида («Подарок», «Платёж», «Разовая», «Доход») показывают поля из разделов 5.4 и 5.14 описания; у дохода нет категории, человека и напоминаний; «Скрыть от» в этой части нет;
- подарок: выбор «Мама», «День рождения», 12 марта, 7 000 отправляет `firstMonth: '2027-03'`, `every: 12`, `remindDays: [14, 3]`, категорию «Подарки и праздники»;
- «Новый человек» в поле «Кому» создаёт его и подставляет; пустое «Кому» допустимо;
- платёж по умолчанию ежемесячный, `remindDays: [3]`; разовая `remindDays: [14]`;
- двойное нажатие «Сохранить» отправляет один запрос; повтор после ошибки связи идёт с тем же `id`;
- ошибка связи: поля сохранены, видно «Не удалось сохранить. Повторить»;
- сумма `7000,50`: «Введите сумму целым числом»;
- у повторяющейся траты при изменении суммы спрашивают «Только этот месяц» или «Этот и все следующие»; при изменении других полей вопроса нет, идёт `following`;
- удаление повторяющейся предлагает три варианта, разовой – одно подтверждение;
- ответ 409: «Запись уже изменили», поля сохранены, свежее состояние загружено, повторное сохранение идёт с новой `version`.

- [ ] **Step 2: Убедиться, что падают.** Expected: FAIL.
- [ ] **Step 3: Реализовать.** Клавиатура для суммы числовая (`inputMode="numeric"`). Номер новой траты создаётся один раз при открытии формы через `crypto.randomUUID()`.
- [ ] **Step 4: Проверить.** Run: `npx vitest run tests/src`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: добавление и изменение трат`

---

### Task 10: Люди и настройки

**Files:**
- Create: `src/screens/People.tsx`, `src/screens/Settings.tsx`
- Modify: `src/App.tsx`
- Test: `tests/src/People.test.tsx`, `tests/src/Settings.test.tsx`

**Interfaces:**
- Consumes: `personYear`, `useCalendar().mutate`, `parseAmount`, `CURRENCIES`

- [ ] **Step 1: Написать падающие тесты**
  - «Люди»: сверху `25 000 ₽`; порядок папа, мама, Саша, Оля; раскрытие мамы показывает 8 марта 3 000 и 12 марта 7 000; человек без поводов стоит в конце с «Добавить повод», и кнопка открывает форму подарка с этим человеком; удаление предупреждает, сколько трат удалится.
  - «Настройки»: переключатель подсказки; «Отложено» с датой обновления, скрыто при выключенной подсказке; переименование календаря; смена валюты предупреждает «Суммы не пересчитываются»; категории можно добавить, переименовать, сменить цвет; удаление категории с тратами требует выбрать, куда их перенести; у последней категории кнопки удаления нет.
- [ ] **Step 2: Убедиться, что падают.** Expected: FAIL.
- [ ] **Step 3: Реализовать** по макету `other-screens.html`. Участников, приглашения, напоминания и другие календари не показываем до их планов.
- [ ] **Step 4: Проверить.** Run: `npx vitest run && npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: люди, категории и настройки`

---

### Task 11: Выкладка и проверка на телефоне (нужен владелец)

**Files:**
- Modify: `docs/launch.md`

- [ ] **Step 1: Применить `0001_init.sql`** к базе по инструкции в `docs/launch.md`, затем `npm run deploy`.
- [ ] **Step 2: Пройти сценарий в Telegram** на iPhone и Android, в светлой и тёмной теме: добавить ипотеку, коммуналку, продукты, день рождения и разовую трату; сверить суммы шести месяцев с ручным счётом; отметить оплату; вписать «Отложено», скрыть и вернуть подсказку; изменить сумму со следующего месяца; закрыть и открыть приложение.
- [ ] **Step 3: Исправить найденное**, на каждую ошибку сначала написать падающий тест.
- [ ] **Step 4: Commit** `docs: первая рабочая версия`

После этой части приложением можно пользоваться одному. До плана 4 (согласие и удаление данных) ссылку посторонним не даём.
