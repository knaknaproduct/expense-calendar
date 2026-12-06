// Применение миграций к базе: каждая один раз, по порядку имён, в своей транзакции.
// Учёт — в таблице schema_migrations. db: { exec(sql), query(sql, params) → rows }.
export async function migrate(db, files, log = () => {}) {
  await db.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query('select name from schema_migrations')).map((r) => r.name));
  const applied = [];
  for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    if (done.has(f.name)) continue;
    await db.exec('begin');
    try {
      await db.exec(f.sql);
      await db.query('insert into schema_migrations (name) values ($1)', [f.name]);
      await db.exec('commit');
    } catch (e) {
      await db.exec('rollback');
      throw new Error(`${f.name}: ${e instanceof Error ? e.message : e}`);
    }
    applied.push(f.name);
    log(`применена ${f.name}`);
  }
  return applied;
}
