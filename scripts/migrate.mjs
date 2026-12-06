// Создаёт и обновляет таблицы в базе (Supabase). Строка подключения вводится скрыто и никуда не сохраняется.
// Запуск: npm run migrate. Повторный запуск безопасен: уже применённые миграции пропускаются.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from './migrate-core.mjs';

function askHidden(question) {
  return new Promise((resolve) => {
    stdout.write(question);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stdout.write('\n');
          return resolve(value.trim());
        }
        if (ch === '\u0003') process.exit(1);
        if (ch === '\u007f') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const dir = join(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
const files = readdirSync(dir).filter((n) => n.endsWith('.sql')).map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
const url = await askHidden('Строка подключения к базе (не отображается): ');
if (!/^postgres(ql)?:\/\//.test(url)) {
  console.error('Нужна строка, начинающаяся с postgresql://');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
try {
  await client.connect();
  const applied = await migrate(
    { exec: (sql) => client.query(sql), query: async (sql, params) => (await client.query(sql, params)).rows },
    files,
    console.log,
  );
  console.log(applied.length ? `Готово: применено ${applied.length}.` : 'Всё уже применено, база актуальна.');
} catch (e) {
  console.error('Не удалось:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
