"""SQL for the database lab: PostgreSQL, MariaDB (MySQL compatible) and SQLite, all inside the student's own container."""
import csv
import glob
import io
import os
import re
import sqlite3
import threading
import time

ROWS = 1000
links, guard = {}, threading.Lock()


class Failed(Exception):
    pass


def started(socket):
    """The servers need some seconds after the workspace starts. Wait for them instead of failing the first query."""
    for _ in range(100):
        if os.path.exists(socket):
            return
        time.sleep(0.2)
    raise Failed("The database server is not running. Restart the workspace.")


def connect(engine, db):
    if engine == "postgres":
        import psycopg
        started("/tmp/.s.PGSQL.5432")
        return psycopg.connect(host="/tmp", user="student", dbname=db or "postgres", autocommit=True, connect_timeout=5)
    if engine == "mysql":
        import pymysql
        started("/tmp/mysql.sock")
        return pymysql.connect(unix_socket="/tmp/mysql.sock", user="root", database=db or None, autocommit=True, connect_timeout=5)
    path = os.path.normpath(os.path.join("/workspace", db or "database.sqlite"))
    if not path.startswith("/workspace/"):
        raise Failed("SQLite files must be inside the project")
    link = sqlite3.connect(path, isolation_level=None, check_same_thread=False, timeout=5)
    link.execute("PRAGMA foreign_keys=ON")
    return link


def broken(engine, link):
    return link.closed if engine == "postgres" else not link.open if engine == "mysql" else False


class Link:
    """One connection per editor tab, so that a transaction belongs to its tab."""
    def __init__(self, engine, db):
        self.engine, self.lock, self.raw = engine, threading.Lock(), connect(engine, db)


def link(engine, db, tab):
    key = (engine, db, tab)
    with guard:
        found = links.get(key)
        if found is None or broken(engine, found.raw):
            try:
                found = links[key] = Link(engine, db)
            except Failed:
                raise
            except Exception as exc:
                raise Failed(text(exc)) from None
        return found


def text(exc):
    if exc.__class__.__module__.startswith("pymysql") and len(exc.args) > 1:
        return f"ERROR {exc.args[0]}: {exc.args[1]}"
    return str(exc).strip() or type(exc).__name__


TOKEN = re.compile(r"""--[^\n]*|\#[^\n]*|/\*.*?\*/|'(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*"|`[^`]*`|\$(\w*)\$.*?\$\1\$|;""", re.S)
PLAIN = re.compile(r"""--[^\n]*|/\*.*?\*/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\$(\w*)\$.*?\$\1\$|;""", re.S)


def split(source, engine):
    """Statements, without cutting inside strings, comments, $$ bodies or BEGIN ... END bodies."""
    parts, start = [], 0
    for m in (TOKEN if engine == "mysql" else PLAIN).finditer(source):
        if m[0] != ";":
            continue
        body = source[start:m.start()]
        bare = re.sub(r"--[^\n]*|/\*.*?\*/", " ", body, flags=re.S).strip()
        if (engine != "postgres" and re.match(r"create\s+(?:or\s+replace\s+|temp\w*\s+)?(?:trigger|procedure|function)\b", bare, re.I)
                and re.search(r"\bbegin\b", bare, re.I) and not re.search(r"\bend\s*$", bare, re.I)):
            continue
        if bare:
            parts.append(body.strip())
        start = m.end()
    rest = source[start:]
    if re.sub(r"--[^\n]*|/\*.*?\*/", " ", rest, flags=re.S).strip():
        parts.append(rest.strip())
    return parts


def cell(value):
    if value is None or isinstance(value, (bool, float)) or isinstance(value, int) and abs(value) < 2**53:
        return value
    if isinstance(value, (bytes, bytearray, memoryview)):
        return "0x" + bytes(value)[:64].hex()
    return str(value)[:5000]


def pending(target):
    raw = target.raw
    if target.engine == "postgres":
        return raw.info.transaction_status.name in ("INTRANS", "INERROR")
    return bool(raw.server_status & 1) if target.engine == "mysql" else raw.in_transaction


def do_run(engine, source, db=None, tab="main"):
    target = link(engine, db, tab)
    if not target.lock.acquire(timeout=1):
        raise Failed("A query is still running in this tab. Cancel it first.")
    results = []
    try:
        for statement in split(source, engine):
            began = time.perf_counter()
            row = dict(sql=statement[:2000])
            cursor = target.raw.cursor()
            try:
                cursor.execute(statement)
                if cursor.description:
                    rows = cursor.fetchmany(ROWS + 1)
                    row.update(columns=[c[0] for c in cursor.description], rows=[[cell(v) for v in r] for r in rows[:ROWS]], more=len(rows) > ROWS,
                               count=cursor.rowcount if cursor.rowcount >= 0 else len(rows[:ROWS]))
                else:
                    row["affected"] = max(0, cursor.rowcount)
                    row["tag"] = getattr(cursor, "statusmessage", None) or statement.split(None, 1)[0].upper()
            except Exception as exc:
                row["error"] = text(exc)
            finally:
                row["ms"] = round((time.perf_counter() - began) * 1000, 2)
                try:
                    cursor.close()
                except Exception:
                    pass
            results.append(row)
            if "error" in row:
                break
        return dict(results=results, transaction=False if broken(engine, target.raw) else pending(target))
    finally:
        target.lock.release()


def do_cancel(engine, db=None, tab="main"):
    target = links.get((engine, db, tab))
    if not target or not target.lock.locked():
        return
    if engine == "postgres":
        target.raw.cancel()
    elif engine == "sqlite":
        target.raw.interrupt()
    else:
        other = connect("mysql", None)
        with other.cursor() as cursor:
            cursor.execute(f"KILL QUERY {int(target.raw.thread_id())}")
        other.close()


def query(target, statement, *args):
    cursor = target.raw.cursor()
    try:
        cursor.execute(statement, args) if args else cursor.execute(statement)
        return cursor.fetchall()
    finally:
        cursor.close()


def do_databases():
    """Every engine, whether it answers, and its databases."""
    found = []
    for engine, name, statement in (
        ("postgres", "PostgreSQL", "SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1"),
        ("mysql", "MariaDB (MySQL compatible)", "SHOW DATABASES"),
    ):
        try:
            target = link(engine, None, "explorer")
            with target.lock:
                rows = [r[0] for r in query(target, statement)]
                version = query(target, "SELECT version()")[0][0]
            hidden = {"information_schema", "mysql", "performance_schema", "sys"} if engine == "mysql" else set()
            found.append(dict(engine=engine, name=name, version=str(version).split(" on ")[0].replace("PostgreSQL ", ""), databases=[r for r in rows if r not in hidden]))
        except (Failed, ImportError) as exc:
            found.append(dict(engine=engine, name=name, error=str(exc), databases=[]))
        except Exception as exc:
            found.append(dict(engine=engine, name=name, error=text(exc), databases=[]))
    files = [os.path.relpath(f, "/workspace") for pattern in ("*.sqlite", "*.sqlite3", "*.db") for f in
             glob.glob("/workspace/**/" + pattern, recursive=True)]
    return [*found, dict(engine="sqlite", name="SQLite", version=sqlite3.sqlite_version, databases=sorted({"database.sqlite", *files}))]


def do_schema(engine, db=None):
    """Tables with columns, keys, indexes and size, for the explorer and the relationship diagram."""
    target = link(engine, db, "explorer")
    with target.lock:
        try:
            return dict(postgres=postgres, mysql=mysql, sqlite=lite)[engine](target, db)
        except Exception as exc:
            raise Failed(text(exc)) from None


def assemble(tables, columns, keys, indexes):
    found = {(s, n): dict(schema=s, name=n, kind=kind, rows=rows, columns=[], keys=[], indexes=[]) for s, n, kind, rows in tables}
    for s, n, name, kind, null, default, primary in columns:
        if (s, n) in found:
            found[s, n]["columns"].append(dict(name=name, type=str(kind), null=bool(null), default=None if default is None else str(default), primary=bool(primary)))
    for s, n, column, other, target in keys:
        if (s, n) in found:
            found[s, n]["keys"].append(dict(column=column, table=other, target=target))
    for s, n, name in indexes:
        if (s, n) in found:
            found[s, n]["indexes"].append(name)
    return list(found.values())


def postgres(target, db):
    where = "n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'"
    return assemble(
        query(target, f"""SELECT n.nspname, c.relname, CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END,
            CASE WHEN c.relkind IN ('r','p') THEN GREATEST(c.reltuples,0)::bigint END FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE c.relkind IN ('r','v','m','p') AND {where} ORDER BY 1,2"""),
        query(target, f"""SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid,a.atttypmod), NOT a.attnotnull, pg_get_expr(d.adbin,d.adrelid),
            EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey))
            FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
            WHERE a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','v','m','p') AND {where} ORDER BY 1,2,a.attnum"""),
        query(target, f"""SELECT n.nspname, c.relname, a.attname, f.relname, fa.attname FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
            JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_class f ON f.oid=k.confrelid
            CROSS JOIN LATERAL unnest(k.conkey,k.confkey) AS u(x,y)
            JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=u.x JOIN pg_attribute fa ON fa.attrelid=f.oid AND fa.attnum=u.y
            WHERE k.contype='f' AND {where}"""),
        query(target, "SELECT schemaname, tablename, indexname FROM pg_indexes WHERE schemaname NOT IN ('pg_catalog','information_schema')"))


def mysql(target, db):
    if not db:
        return []
    return assemble(
        query(target, "SELECT '', table_name, IF(table_type='VIEW','view','table'), table_rows FROM information_schema.tables WHERE table_schema=%s ORDER BY 2", db),
        query(target, """SELECT '', table_name, column_name, column_type, is_nullable='YES', column_default, column_key='PRI'
            FROM information_schema.columns WHERE table_schema=%s ORDER BY 2, ordinal_position""", db),
        query(target, """SELECT '', table_name, column_name, referenced_table_name, referenced_column_name FROM information_schema.key_column_usage
            WHERE table_schema=%s AND referenced_table_name IS NOT NULL""", db),
        query(target, "SELECT DISTINCT '', table_name, index_name FROM information_schema.statistics WHERE table_schema=%s", db))


def lite(target, db):
    names = query(target, "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY 1")
    tables, columns, keys, indexes = [], [], [], []
    for name, kind in names:
        ident = '"' + name.replace('"', '""') + '"'
        tables.append(("", name, kind, query(target, f"SELECT count(*) FROM {ident}")[0][0] if kind == "table" else None))
        columns += [("", name, c[1], c[2], not c[3], c[4], c[5]) for c in query(target, f"PRAGMA table_info({ident})")]
        keys += [("", name, k[3], k[2], k[4]) for k in query(target, f"PRAGMA foreign_key_list({ident})")]
        indexes += [("", name, i[1]) for i in query(target, f"PRAGMA index_list({ident})")]
    return assemble(tables, columns, keys, indexes)


def guess(values):
    values = [v for v in values if v != ""]
    if values and all(re.fullmatch(r"[+-]?(0|[1-9]\d{0,17})", v) for v in values):
        return "BIGINT"
    if values and all(re.fullmatch(r"[+-]?\d+(\.\d+)?([eE][+-]?\d+)?", v) for v in values):
        return "DOUBLE PRECISION"
    return "TEXT"


def do_load(engine, table, content, db=None):
    """Load CSV text into a table. A new table is created with types taken from the data. All rows, or none."""
    rows = [r for r in csv.reader(io.StringIO(content.lstrip("\ufeff"))) if r]
    if len(rows) < 2:
        raise Failed("The CSV file needs a header row and at least one data row")
    head, body = [h.strip() or f"column_{i + 1}" for i, h in enumerate(rows[0])], rows[1:]
    if not re.fullmatch(r"[A-Za-z_]\w{0,62}", table):
        raise Failed("Use letters, digits and _ for the table name")
    bad = next((i for i, r in enumerate(body) if len(r) != len(head)), None)
    if bad is not None:
        raise Failed(f"Line {bad + 2} has {len(body[bad])} values, but the header has {len(head)}")
    mark = "`" if engine == "mysql" else '"'

    def ident(name):
        return mark + name.replace(mark, mark * 2) + mark
    exists = any(t["name"].lower() == table.lower() for t in do_schema(engine, db))
    target = link(engine, db, "explorer")
    with target.lock:
        cursor = target.raw.cursor()
        try:
            cursor.execute("BEGIN")
            if not exists:
                cursor.execute(f"CREATE TABLE {ident(table)} (" + ", ".join(f"{ident(h)} {guess([r[i] for r in body])}" for i, h in enumerate(head)) + ")")
            place = "?" if engine == "sqlite" else "%s"
            cursor.executemany(f"INSERT INTO {ident(table)} ({', '.join(map(ident, head)).replace('%', '%%') if engine != 'sqlite' else ', '.join(map(ident, head))}) "
                               f"VALUES ({', '.join([place] * len(head))})", [[None if v == "" else v for v in r] for r in body])
            cursor.execute("COMMIT")
        except Exception as exc:
            if not broken(engine, target.raw):
                cursor.execute("ROLLBACK")
            raise Failed(text(exc)) from None
    return dict(rows=len(body), created=not exists)
