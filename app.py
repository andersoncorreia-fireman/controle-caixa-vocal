import os
import sqlite3
from datetime import datetime
from flask import Flask, g, jsonify, render_template, request

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "controle_caixa.db")

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

IS_POSTGRES = bool(DATABASE_URL)

try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    psycopg2 = None


app = Flask(__name__)
app.config["JSON_SORT_KEYS"] = False

MONTHS = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"]
SECTIONS = ["Soprano", "Contralto", "Tenor", "Baixo"]


# -------------------- Database wrapper (SQLite local / PostgreSQL no Render) --------------------

class _DBConn:
    def __init__(self, conn, is_pg):
        self.conn = conn
        self.is_pg = is_pg

    def _sql(self, query):
        if self.is_pg:
            return query.replace("?", "%s")
        return query

    def execute(self, query, params=()):
        q = self._sql(query)
        if self.is_pg and psycopg2 is not None:
            cur = self.conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            cur.execute(q, params)
            return cur

        return self.conn.execute(q, params)

    def commit(self):
        self.conn.commit()

    def close(self):
        self.conn.close()


def _connect():
    if IS_POSTGRES:
        raw = psycopg2.connect(DATABASE_URL)
        return _DBConn(raw, True)
    raw = sqlite3.connect(DB_PATH)
    raw.row_factory = sqlite3.Row
    raw.execute("PRAGMA foreign_keys = ON")
    return _DBConn(raw, False)


def get_db():
    if "db" not in g:
        g.db = _connect()
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    db = _connect()
    if IS_POSTGRES:
        statements = [
            """
            CREATE TABLE IF NOT EXISTS members (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                section TEXT NOT NULL CHECK(section IN ('Soprano','Contralto','Tenor','Baixo')),
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS voice_payments (
                id SERIAL PRIMARY KEY,
                member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
                year INTEGER NOT NULL,
                month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
                amount DOUBLE PRECISION NOT NULL DEFAULT 0,
                UNIQUE(member_id, year, month)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS contribution_people (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                year INTEGER NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS contribution_payments (
                id SERIAL PRIMARY KEY,
                person_id INTEGER NOT NULL REFERENCES contribution_people(id) ON DELETE CASCADE,
                month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
                amount DOUBLE PRECISION NOT NULL DEFAULT 0,
                UNIQUE(person_id, month)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS snack_people (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                year INTEGER NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS snack_payments (
                id SERIAL PRIMARY KEY,
                person_id INTEGER NOT NULL REFERENCES snack_people(id) ON DELETE CASCADE,
                month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
                amount DOUBLE PRECISION NOT NULL DEFAULT 0,
                UNIQUE(person_id, month)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS expenses (
                id SERIAL PRIMARY KEY,
                date TEXT,
                description TEXT,
                category TEXT,
                amount DOUBLE PRECISION NOT NULL DEFAULT 0,
                month INTEGER,
                notes TEXT
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT
            )
            """,
        ]
        for stmt in statements:
            db.execute(stmt)
    else:
        db.conn.executescript(
            """
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                section TEXT NOT NULL CHECK(section IN ('Soprano','Contralto','Tenor','Baixo')),
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS voice_payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
                year INTEGER NOT NULL,
                month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
                amount REAL NOT NULL DEFAULT 0,
                UNIQUE(member_id, year, month)
            );
            CREATE TABLE IF NOT EXISTS contribution_people (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                year INTEGER NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS contribution_payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id INTEGER NOT NULL REFERENCES contribution_people(id) ON DELETE CASCADE,
                month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
                amount REAL NOT NULL DEFAULT 0,
                UNIQUE(person_id, month)
            );
            CREATE TABLE IF NOT EXISTS snack_people (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                year INTEGER NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS snack_payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id INTEGER NOT NULL REFERENCES snack_people(id) ON DELETE CASCADE,
                month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
                amount REAL NOT NULL DEFAULT 0,
                UNIQUE(person_id, month)
            );
            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                date TEXT,
                description TEXT,
                category TEXT,
                amount REAL NOT NULL DEFAULT 0,
                month INTEGER,
                notes TEXT
            );
            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT
            );
            """
        )
    db.commit()
    db.close()


def db_has_data():
    db = _connect()
    cur = db.execute("SELECT COUNT(*) AS cnt FROM members")
    row = cur.fetchone()
    n = row["cnt"] if isinstance(row, dict) else row[0]
    db.close()
    return n > 0


def _insert_returning_id(db, sql_insert, params):
    if db.is_pg:
        cur = db.execute(sql_insert + " RETURNING id", params)
        return cur.fetchone()["id"]
    cur = db.execute(sql_insert, params)
    return cur.lastrowid


def month_from_date(date_str):
    if not date_str:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%d/%m/%Y"):
        try:
            return datetime.strptime(date_str.strip(), fmt).month
        except ValueError:
            continue
    try:
        return int(str(date_str)[5:7])
    except Exception:
        return None


def parse_amount(val):
    if val is None or val == "":
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace("R$", "").replace(" ", "")
    if not s:
        return 0.0
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0.0


def import_from_excel(xlsx_path, year=2026):
    from openpyxl import load_workbook

    wb = load_workbook(xlsx_path, data_only=True)
    db = _connect()

    for section in SECTIONS:
        if section not in wb.sheetnames:
            continue
        ws = wb[section]
        header_row = None
        col_map = {}
        for i, row in enumerate(ws.iter_rows(values_only=True), start=1):
            cells = [str(c).strip().upper() if c is not None else "" for c in row]
            if "NOME" in cells:
                header_row = i
                for idx, c in enumerate(cells):
                    col_map[c] = idx
                break
        if header_row is None:
            continue
        name_idx = col_map.get("NOME")
        num_idx = col_map.get("Nº") if "Nº" in col_map else col_map.get("N")
        if num_idx is None:
            for k, v in col_map.items():
                if k in ("Nº", "N", "NO", "N°"):
                    num_idx = v
                    break
        month_indices = {}
        for m_i, m_name in enumerate(MONTHS, start=1):
            if m_name in col_map:
                month_indices[m_i] = col_map[m_name]
        order = 0
        for row in ws.iter_rows(min_row=header_row + 1, values_only=True):
            raw_name = row[name_idx] if name_idx is not None and name_idx < len(row) else None
            name = str(raw_name).strip() if raw_name is not None else ""
            upper = name.upper()
            if upper in ("NOME", "TOTAL", "TOTAL ANUAL"):
                continue
            if "TOTAL" in upper:
                continue
            if upper.startswith("PREENCHA") or len(name) > 60:
                continue
            if name.replace(".", "", 1).replace(",", "", 1).isdigit():
                continue
            has_payment = False
            for m_i, c_idx in month_indices.items():
                if c_idx < len(row) and parse_amount(row[c_idx]) != 0:
                    has_payment = True
                    break
            if not name:
                if not has_payment:
                    continue
                num_val = row[num_idx] if num_idx is not None and num_idx < len(row) else None
                if num_val is not None and str(num_val).strip():
                    name = f"(Sem nome {str(num_val).strip()})"
                else:
                    name = "(Sem nome)"
            order += 1
            member_id = _insert_returning_id(
                db,
                "INSERT INTO members (name, section, active, sort_order) VALUES (?,?,1,?)",
                (name, section, order),
            )
            for m_i, c_idx in month_indices.items():
                if c_idx < len(row):
                    amt = parse_amount(row[c_idx])
                    if amt != 0:
                        db.execute(
                            """
                            INSERT INTO voice_payments (member_id, year, month, amount)
                            VALUES (?,?,?,?)
                            ON CONFLICT(member_id, year, month) DO UPDATE SET amount=excluded.amount
                            """,
                            (member_id, year, m_i, amt),
                        )

    if "Contribuição" in wb.sheetnames:
        _import_people_sheet(db, wb["Contribuição"], "contribution_people", "contribution_payments", year)
    if "Lanches" in wb.sheetnames:
        _import_people_sheet(db, wb["Lanches"], "snack_people", "snack_payments", year)

    if "Saídas" in wb.sheetnames:
        ws = wb["Saídas"]
        header_row = None
        col_map = {}
        for i, row in enumerate(ws.iter_rows(values_only=True), start=1):
            cells = [str(c).strip().upper() if c is not None else "" for c in row]
            if "VALOR (R$)" in cells or "VALOR" in cells or "DESCRIÇÃO" in cells or "DESCRICAO" in cells:
                header_row = i
                for idx, c in enumerate(cells):
                    col_map[c] = idx
                break
        if header_row:
            def gidx(*names):
                for n in names:
                    if n in col_map:
                        return col_map[n]
                return None
            date_idx = gidx("DATA")
            desc_idx = gidx("DESCRIÇÃO", "DESCRICAO")
            cat_idx = gidx("CATEGORIA")
            val_idx = gidx("VALOR (R$)", "VALOR")
            month_idx = gidx("MÊS", "MES")
            obs_idx = gidx("OBSERVAÇÕES", "OBSERVACOES", "OBSERVACAO")
            for row in ws.iter_rows(min_row=header_row + 1, values_only=True):
                if all(v is None for v in row):
                    continue
                val = parse_amount(row[val_idx]) if val_idx is not None and val_idx < len(row) else 0.0
                desc = row[desc_idx] if desc_idx is not None and desc_idx < len(row) else None
                date_val = row[date_idx] if date_idx is not None and date_idx < len(row) else None
                cat = row[cat_idx] if cat_idx is not None and cat_idx < len(row) else None
                obs = row[obs_idx] if obs_idx is not None and obs_idx < len(row) else None
                month_val = row[month_idx] if month_idx is not None and month_idx < len(row) else None
                if val == 0 and not desc and not date_val and not cat:
                    continue
                date_str = None
                if isinstance(date_val, datetime):
                    date_str = date_val.strftime("%Y-%m-%d")
                elif date_val is not None:
                    date_str = str(date_val).strip()
                    if len(date_str) >= 10:
                        date_str = date_str[:10]
                m = None
                if month_val is not None:
                    try:
                        m = int(float(str(month_val).strip()))
                    except Exception:
                        m = None
                if m is None and date_str:
                    m = month_from_date(date_str)
                db.execute(
                    "INSERT INTO expenses (date, description, category, amount, month, notes) VALUES (?,?,?,?,?,?)",
                    (
                        date_str,
                        str(desc).strip() if desc else None,
                        str(cat).strip() if cat else None,
                        val,
                        m,
                        str(obs).strip() if obs else None,
                    ),
                )

    db.execute(
        """
        INSERT INTO meta (key, value) VALUES ('imported_year', ?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value
        """,
        (str(year),),
    )
    db.commit()
    db.close()


def _import_people_sheet(db, ws, people_table, payments_table, year):
    header_row = None
    col_map = {}
    for i, row in enumerate(ws.iter_rows(values_only=True), start=1):
        cells = [str(c).strip().upper() if c is not None else "" for c in row]
        if "NOME" in cells:
            header_row = i
            for idx, c in enumerate(cells):
                if c and c not in col_map:
                    col_map[c] = idx
            break
    if header_row is None:
        return
    name_idx = col_map.get("NOME")
    num_idx = col_map.get("Nº") if "Nº" in col_map else col_map.get("N")
    if num_idx is None:
        for k, v in col_map.items():
            if k in ("Nº", "N", "NO", "N°"):
                num_idx = v
                break
    month_indices = {}
    for m_i, m_name in enumerate(MONTHS, start=1):
        if m_name in col_map:
            month_indices[m_i] = col_map[m_name]
    order = 0
    for row in ws.iter_rows(min_row=header_row + 1, values_only=True):
        raw_name = row[name_idx] if name_idx is not None and name_idx < len(row) else None
        name = str(raw_name).strip() if raw_name is not None else ""
        upper = name.upper()
        if upper in ("NOME", "TOTAL", "TOTAL ANUAL"):
            continue
        if "TOTAL" in upper:
            continue
        if upper.startswith("PREENCHA") or len(name) > 60:
            continue
        if name.replace(".", "", 1).replace(",", "", 1).isdigit():
            continue
        has_payment = False
        for m_i, c_idx in month_indices.items():
            if c_idx < len(row) and parse_amount(row[c_idx]) != 0:
                has_payment = True
                break
        if not name:
            if not has_payment:
                continue
            num_val = row[num_idx] if num_idx is not None and num_idx < len(row) else None
            if num_val is not None and str(num_val).strip():
                name = f"(Sem nome {str(num_val).strip()})"
            else:
                name = "(Sem nome)"
        order += 1
        person_id = _insert_returning_id(
            db,
            f"INSERT INTO {people_table} (name, year, active, sort_order) VALUES (?,?,1,?)",
            (name, year, order),
        )
        for m_i, c_idx in month_indices.items():
            if c_idx < len(row):
                amt = parse_amount(row[c_idx])
                if amt != 0:
                    db.execute(
                        f"""
                        INSERT INTO {payments_table} (person_id, month, amount)
                        VALUES (?,?,?)
                        ON CONFLICT(person_id, month) DO UPDATE SET amount=excluded.amount
                        """,
                        (person_id, m_i, amt),
                    )


# -------------------- Routes --------------------

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/health")
def health():
    return jsonify({"ok": True, "db": "postgresql" if IS_POSTGRES else "sqlite"})


@app.route("/api/summary")
def summary():
    year = int(request.args.get("year", 2026))
    db = get_db()

    def section_month_totals(section):
        rows = db.execute(
            """
            SELECT vp.month, COALESCE(SUM(vp.amount),0) as total
            FROM voice_payments vp
            JOIN members m ON m.id = vp.member_id
            WHERE m.section = ? AND vp.year = ?
            GROUP BY vp.month
            """,
            (section, year),
        ).fetchall()
        return {r["month"]: float(r["total"]) for r in rows}

    def people_month_totals(payments_table, people_table):
        rows = db.execute(
            f"""
            SELECT p.month, COALESCE(SUM(p.amount),0) as total
            FROM {payments_table} p
            JOIN {people_table} pe ON pe.id = p.person_id
            WHERE pe.year = ?
            GROUP BY p.month
            """,
            (year,),
        ).fetchall()
        return {r["month"]: float(r["total"]) for r in rows}

    sec_totals = {s: section_month_totals(s) for s in SECTIONS}
    contrib = people_month_totals("contribution_payments", "contribution_people")
    snacks = people_month_totals("snack_payments", "snack_people")

    exp_rows2 = db.execute(
        """
        SELECT month, COALESCE(SUM(amount),0) as total
        FROM expenses
        WHERE (date IS NOT NULL AND substr(date,1,4) = ?) OR (date IS NULL)
        GROUP BY month
        """,
        (str(year),),
    ).fetchall()
    expenses = {r["month"]: float(r["total"]) for r in exp_rows2 if r["month"] is not None}

    # carryover from previous years
    prev_voice = db.execute(
        """
        SELECT COALESCE(SUM(vp.amount),0) as total
        FROM voice_payments vp
        WHERE vp.year < ?
        """,
        (year,),
    ).fetchone()["total"]
    prev_contrib = db.execute(
        """
        SELECT COALESCE(SUM(p.amount),0) as total
        FROM contribution_payments p
        JOIN contribution_people pe ON pe.id = p.person_id
        WHERE pe.year < ?
        """,
        (year,),
    ).fetchone()["total"]
    prev_snacks = db.execute(
        """
        SELECT COALESCE(SUM(p.amount),0) as total
        FROM snack_payments p
        JOIN snack_people pe ON pe.id = p.person_id
        WHERE pe.year < ?
        """,
        (year,),
    ).fetchone()["total"]
    prev_expenses = db.execute(
        """
        SELECT COALESCE(SUM(amount),0) as total
        FROM expenses
        WHERE date IS NOT NULL AND CAST(substr(date,1,4) AS INTEGER) < ?
        """,
        (year,),
    ).fetchone()["total"]
    carryover = float(prev_voice or 0) + float(prev_contrib or 0) + float(prev_snacks or 0) - float(prev_expenses or 0)

    months_data = []
    total_entradas = 0.0
    total_saidas = 0.0
    for m in range(1, 13):
        row = {
            "month": m,
            "month_name": MONTHS[m - 1],
            "soprano": sec_totals["Soprano"].get(m, 0.0),
            "contralto": sec_totals["Contralto"].get(m, 0.0),
            "tenor": sec_totals["Tenor"].get(m, 0.0),
            "baixo": sec_totals["Baixo"].get(m, 0.0),
            "contribuicao": contrib.get(m, 0.0),
            "lanches": snacks.get(m, 0.0),
        }
        row["entradas"] = row["soprano"] + row["contralto"] + row["tenor"] + row["baixo"] + row["contribuicao"] + row["lanches"]
        row["saidas"] = expenses.get(m, 0.0)
        row["saldo"] = row["entradas"] - row["saidas"]
        total_entradas += row["entradas"]
        total_saidas += row["saidas"]
        months_data.append(row)

    # cumulative balance (includes carryover from previous years)
    running = carryover
    for row in months_data:
        running += row["saldo"]
        row["saldo_acumulado"] = running

    totals = {
        "soprano": sum(sec_totals["Soprano"].values()),
        "contralto": sum(sec_totals["Contralto"].values()),
        "tenor": sum(sec_totals["Tenor"].values()),
        "baixo": sum(sec_totals["Baixo"].values()),
        "contribuicao": sum(contrib.values()),
        "lanches": sum(snacks.values()),
        "entradas": total_entradas,
        "saidas": total_saidas,
        "saldo": total_entradas - total_saidas,
        "saldo_acumulado": carryover + (total_entradas - total_saidas),
        "saldo_anterior": carryover,
    }

    return jsonify({"year": year, "carryover": carryover, "months": months_data, "totals": totals})


# ---- Members / voice payments ----

@app.route("/api/members")
def list_members():
    section = request.args.get("section")
    year = int(request.args.get("year", 2026))
    db = get_db()
    if section not in SECTIONS:
        return jsonify({"error": "Seção inválida"}), 400
    members = db.execute(
        "SELECT id, name, section, active, sort_order FROM members WHERE section = ? ORDER BY sort_order, id",
        (section,),
    ).fetchall()
    result = []
    for m in members:
        payments = db.execute(
            "SELECT month, amount FROM voice_payments WHERE member_id = ? AND year = ?",
            (m["id"], year),
        ).fetchall()
        pay_map = {p["month"]: float(p["amount"]) for p in payments}
        months = {str(i): pay_map.get(i, 0.0) for i in range(1, 13)}
        total = sum(months.values())
        result.append({
            "id": m["id"],
            "name": m["name"],
            "section": m["section"],
            "active": bool(m["active"]),
            "sort_order": m["sort_order"],
            "months": months,
            "total": total,
        })
    return jsonify({"section": section, "year": year, "members": result})


@app.route("/api/members", methods=["POST"])
def create_member():
    data = request.get_json(force=True)
    name = (data.get("name") or "").strip()
    section = data.get("section")
    if not name:
        return jsonify({"error": "Nome é obrigatório"}), 400
    if section not in SECTIONS:
        return jsonify({"error": "Seção inválida"}), 400
    db = get_db()
    row = db.execute("SELECT COALESCE(MAX(sort_order),0) AS mx FROM members WHERE section = ?", (section,)).fetchone()
    max_order = row["mx"] if isinstance(row, dict) else row[0]
    new_id = _insert_returning_id(
        db,
        "INSERT INTO members (name, section, active, sort_order) VALUES (?,?,1,?)",
        (name, section, max_order + 1),
    )
    db.commit()
    return jsonify({"id": new_id, "name": name, "section": section}), 201


@app.route("/api/members/<int:member_id>", methods=["PUT"])
def update_member(member_id):
    data = request.get_json(force=True)
    db = get_db()
    row = db.execute("SELECT * FROM members WHERE id = ?", (member_id,)).fetchone()
    if not row:
        return jsonify({"error": "Membro não encontrado"}), 404
    name = (data.get("name") or row["name"]).strip()
    active = row["active"] if data.get("active") is None else (1 if data.get("active") else 0)
    db.execute("UPDATE members SET name=?, active=? WHERE id=?", (name, active, member_id))
    db.commit()
    return jsonify({"ok": True})


@app.route("/api/members/<int:member_id>", methods=["DELETE"])
def delete_member(member_id):
    db = get_db()
    db.execute("DELETE FROM members WHERE id = ?", (member_id,))
    db.commit()
    return jsonify({"ok": True})


@app.route("/api/voice-payments", methods=["PUT"])
def upsert_voice_payment():
    data = request.get_json(force=True)
    member_id = int(data["member_id"])
    year = int(data.get("year", 2026))
    month = int(data["month"])
    amount = parse_amount(data.get("amount", 0))
    if month < 1 or month > 12:
        return jsonify({"error": "Mês inválido"}), 400
    db = get_db()
    exists = db.execute("SELECT id FROM members WHERE id=?", (member_id,)).fetchone()
    if not exists:
        return jsonify({"error": "Membro não encontrado"}), 404
    db.execute(
        """
        INSERT INTO voice_payments (member_id, year, month, amount)
        VALUES (?,?,?,?)
        ON CONFLICT(member_id, year, month) DO UPDATE SET amount=excluded.amount
        """,
        (member_id, year, month, amount),
    )
    db.commit()
    return jsonify({"ok": True})


# ---- Generic helpers for contribution/snack sheets ----

def _list_people(people_table, payments_table, year):
    db = get_db()
    people = db.execute(
        f"SELECT id, name, year, active, sort_order FROM {people_table} WHERE year = ? ORDER BY sort_order, id",
        (year,),
    ).fetchall()
    result = []
    for p in people:
        payments = db.execute(
            f"SELECT month, amount FROM {payments_table} WHERE person_id = ?",
            (p["id"],),
        ).fetchall()
        pay_map = {r["month"]: float(r["amount"]) for r in payments}
        months = {str(i): pay_map.get(i, 0.0) for i in range(1, 13)}
        result.append({
            "id": p["id"],
            "name": p["name"],
            "active": bool(p["active"]),
            "months": months,
            "total": sum(months.values()),
        })
    return result


def _create_person(people_table, year, name):
    db = get_db()
    row = db.execute(
        f"SELECT COALESCE(MAX(sort_order),0) AS mx FROM {people_table} WHERE year = ?", (year,)
    ).fetchone()
    max_order = row["mx"] if isinstance(row, dict) else row[0]
    new_id = _insert_returning_id(
        db,
        f"INSERT INTO {people_table} (name, year, active, sort_order) VALUES (?,?,1,?)",
        (name, year, max_order + 1),
    )
    db.commit()
    return new_id


def _update_person(people_table, person_id, data):
    db = get_db()
    row = db.execute(f"SELECT * FROM {people_table} WHERE id=?", (person_id,)).fetchone()
    if not row:
        return False
    name = (data.get("name") or row["name"]).strip()
    active = row["active"] if data.get("active") is None else (1 if data.get("active") else 0)
    db.execute(f"UPDATE {people_table} SET name=?, active=? WHERE id=?", (name, active, person_id))
    db.commit()
    return True


def _delete_person(people_table, person_id):
    db = get_db()
    db.execute(f"DELETE FROM {people_table} WHERE id=?", (person_id,))
    db.commit()


def _upsert_payment(people_table, payments_table, person_id, month, amount):
    db = get_db()
    exists = db.execute(f"SELECT id FROM {people_table} WHERE id=?", (person_id,)).fetchone()
    if not exists:
        return False
    db.execute(
        f"""
        INSERT INTO {payments_table} (person_id, month, amount)
        VALUES (?,?,?)
        ON CONFLICT(person_id, month) DO UPDATE SET amount=excluded.amount
        """,
        (person_id, month, amount),
    )
    db.commit()
    return True


# ---- Contributions ----

@app.route("/api/contributions")
def list_contributions():
    year = int(request.args.get("year", 2026))
    return jsonify({"year": year, "items": _list_people("contribution_people", "contribution_payments", year)})


@app.route("/api/contributions", methods=["POST"])
def create_contribution_person():
    data = request.get_json(force=True)
    name = (data.get("name") or "").strip()
    year = int(data.get("year", 2026))
    if not name:
        return jsonify({"error": "Nome é obrigatório"}), 400
    pid = _create_person("contribution_people", year, name)
    return jsonify({"id": pid, "name": name}), 201


@app.route("/api/contributions/<int:person_id>", methods=["PUT"])
def update_contribution_person(person_id):
    data = request.get_json(force=True)
    if not _update_person("contribution_people", person_id, data):
        return jsonify({"error": "Não encontrado"}), 404
    return jsonify({"ok": True})


@app.route("/api/contributions/<int:person_id>", methods=["DELETE"])
def delete_contribution_person(person_id):
    _delete_person("contribution_people", person_id)
    return jsonify({"ok": True})


@app.route("/api/contributions/payment", methods=["PUT"])
def upsert_contribution_payment():
    data = request.get_json(force=True)
    person_id = int(data["person_id"])
    month = int(data["month"])
    amount = parse_amount(data.get("amount", 0))
    if month < 1 or month > 12:
        return jsonify({"error": "Mês inválido"}), 400
    if not _upsert_payment("contribution_people", "contribution_payments", person_id, month, amount):
        return jsonify({"error": "Pessoa não encontrada"}), 404
    return jsonify({"ok": True})


# ---- Snacks (Lanches) ----

@app.route("/api/snacks")
def list_snacks():
    year = int(request.args.get("year", 2026))
    return jsonify({"year": year, "items": _list_people("snack_people", "snack_payments", year)})


@app.route("/api/snacks", methods=["POST"])
def create_snack_person():
    data = request.get_json(force=True)
    name = (data.get("name") or "").strip()
    year = int(data.get("year", 2026))
    if not name:
        return jsonify({"error": "Nome é obrigatório"}), 400
    pid = _create_person("snack_people", year, name)
    return jsonify({"id": pid, "name": name}), 201


@app.route("/api/snacks/<int:person_id>", methods=["PUT"])
def update_snack_person(person_id):
    data = request.get_json(force=True)
    if not _update_person("snack_people", person_id, data):
        return jsonify({"error": "Não encontrado"}), 404
    return jsonify({"ok": True})


@app.route("/api/snacks/<int:person_id>", methods=["DELETE"])
def delete_snack_person(person_id):
    _delete_person("snack_people", person_id)
    return jsonify({"ok": True})


@app.route("/api/snacks/payment", methods=["PUT"])
def upsert_snack_payment():
    data = request.get_json(force=True)
    person_id = int(data["person_id"])
    month = int(data["month"])
    amount = parse_amount(data.get("amount", 0))
    if month < 1 or month > 12:
        return jsonify({"error": "Mês inválido"}), 400
    if not _upsert_payment("snack_people", "snack_payments", person_id, month, amount):
        return jsonify({"error": "Pessoa não encontrada"}), 404
    return jsonify({"ok": True})


# ---- Expenses ----

@app.route("/api/expenses")
def list_expenses():
    year = request.args.get("year")
    db = get_db()
    if year:
        rows = db.execute(
            """
            SELECT * FROM expenses
            WHERE (date IS NOT NULL AND substr(date,1,4) = ?)
               OR (date IS NULL)
            ORDER BY date DESC, id DESC
            """,
            (str(year),),
        ).fetchall()
    else:
        rows = db.execute("SELECT * FROM expenses ORDER BY date DESC, id DESC").fetchall()
    items = []
    for r in rows:
        items.append({
            "id": r["id"],
            "date": r["date"],
            "description": r["description"],
            "category": r["category"],
            "amount": float(r["amount"] or 0),
            "month": r["month"],
            "notes": r["notes"],
        })
    if year:
        y = str(year)
        filtered = []
        for it in items:
            if it["date"]:
                if it["date"].startswith(y):
                    filtered.append(it)
            else:
                filtered.append(it)
        items = filtered
    total = sum(i["amount"] for i in items)
    return jsonify({"items": items, "total": total})


@app.route("/api/expenses", methods=["POST"])
def create_expense():
    data = request.get_json(force=True)
    date = (data.get("date") or "").strip() or None
    description = (data.get("description") or "").strip() or None
    category = (data.get("category") or "").strip() or None
    amount = parse_amount(data.get("amount", 0))
    month = data.get("month")
    if month in ("", None):
        month = month_from_date(date)
    else:
        try:
            month = int(month)
        except Exception:
            month = month_from_date(date)
    notes = (data.get("notes") or "").strip() or None
    db = get_db()
    new_id = _insert_returning_id(
        db,
        "INSERT INTO expenses (date, description, category, amount, month, notes) VALUES (?,?,?,?,?,?)",
        (date, description, category, amount, month, notes),
    )
    db.commit()
    return jsonify({"id": new_id}), 201


@app.route("/api/expenses/<int:expense_id>", methods=["PUT"])
def update_expense(expense_id):
    data = request.get_json(force=True)
    db = get_db()
    row = db.execute("SELECT * FROM expenses WHERE id=?", (expense_id,)).fetchone()
    if not row:
        return jsonify({"error": "Não encontrado"}), 404
    date = data.get("date", row["date"])
    date = (date or "").strip() or None
    description = data.get("description", row["description"])
    description = (description or "").strip() or None
    category = data.get("category", row["category"])
    category = (category or "").strip() or None
    amount = parse_amount(data.get("amount", row["amount"]))
    month = data.get("month", row["month"])
    if month in ("", None):
        month = month_from_date(date)
    else:
        try:
            month = int(month)
        except Exception:
            month = month_from_date(date)
    notes = data.get("notes", row["notes"])
    notes = (notes or "").strip() or None
    db.execute(
        "UPDATE expenses SET date=?, description=?, category=?, amount=?, month=?, notes=? WHERE id=?",
        (date, description, category, amount, month, notes, expense_id),
    )
    db.commit()
    return jsonify({"ok": True})


@app.route("/api/expenses/<int:expense_id>", methods=["DELETE"])
def delete_expense(expense_id):
    db = get_db()
    db.execute("DELETE FROM expenses WHERE id=?", (expense_id,))
    db.commit()
    return jsonify({"ok": True})


# ---- Bootstrap ----

def ensure_seed():
    init_db()
    if db_has_data():
        return
    candidates = [
        os.path.join(BASE_DIR, "Controle Caixa - Vocal Acorde Solene.xlsx"),
        r"C:\Cantos na igreja\Controle Caixa - Vocal Acorde Solene.xlsx",
    ]
    for p in candidates:
        if os.path.exists(p):
            try:
                import_from_excel(p, year=2026)
                print(f"[ok] Dados importados de: {p}")
                return
            except Exception as e:
                print(f"[aviso] Falha ao importar {p}: {e}")
    print("[aviso] Nenhuma planilha encontrada para importação. Banco criado vazio.")


ensure_seed()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    print(f"\n  Sistema Controle de Caixa - Vocal Acorde Solene")
    print(f"  Banco: {'PostgreSQL (Supabase)' if IS_POSTGRES else 'SQLite (local)'}")
    print(f"  Acesse: http://localhost:{port}\n")
    app.run(host="0.0.0.0", port=port, debug=False)
