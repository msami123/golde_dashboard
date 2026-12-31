import { neon } from "@neondatabase/serverless";
import { compare, hash, truncates } from "bcryptjs";

const COST = 12;
const USER_FIELDS = "id, username, is_admin";

function user(row) {
  return row ? { ...row, is_admin: Boolean(row.is_admin) } : null;
}

function passwordAllowed(password) {
  return typeof password === "string" && !password.includes("\0") && !truncates(password);
}

export function createStore(env) {
  // Never silently fall back to a different database on a connection failure.
  const pg = env.DATABASE_URL
    ? neon(env.DATABASE_URL.replace(/^postgresql\+psycopg2?:\/\//, "postgresql://"))
    : null;

  // All SQL text is static. Bind every user-provided value separately.
  function query(text, ...values) {
    if (pg) {
      let position = 0;
      return pg.query(text.replace(/\?/g, () => "$" + ++position), values);
    }
    const stmt = env.DB.prepare(text);
    return values.length ? stmt.bind(...values) : stmt;
  }

  async function rows(...args) {
    const stmt = query(...args);
    return pg ? await stmt : (await stmt.all()).results;
  }

  async function atomic(statements) {
    if (pg) return pg.transaction(statements, { isolationLevel: "RepeatableRead" });
    return (await env.DB.batch(statements)).map(result => result.results);
  }

  // Only offload bcrypt to an explicitly enabled pgcrypto installation.
  async function bcryptOperation(statement, values, fallback) {
    if (pg && env.USE_PGCRYPTO === "true") {
      try {
        const [result] = await rows(statement, ...values);
        return result.output;
      } catch (error) {
        if (error.code !== "42883") throw error; // undefined function
      }
    }
    return fallback();
  }

  async function readBars(owner, id) {
    const data = await rows(`
      SELECT b.id, CAST(b.purchase_date AS TEXT) AS purchase_date, b.purchase_price,
        b.grams, b.bar_type, b.ownership_percentage, b.notes,
        p.participant_name, p.ownership_percentage AS participant_pct
      FROM gold_bars b
      LEFT JOIN ownership_participants p ON p.gold_bar_id = b.id
      WHERE b.owner_id = ? ${id === undefined ? "" : "AND b.id = ?"}
      ORDER BY b.purchase_date DESC, b.id DESC, p.id`,
      owner, ...(id === undefined ? [] : [id]));
    const bars = new Map();
    for (const { participant_name, participant_pct, ...bar } of data) {
      if (!bars.has(bar.id)) bars.set(bar.id, { ...bar, participants: [] });
      if (participant_name != null) {
        bars.get(bar.id).participants.push({ participant_name, ownership_percentage: participant_pct });
      }
    }
    return [...bars.values()];
  }

  function removeParticipants(owner, id) {
    return query(`DELETE FROM ownership_participants
      WHERE gold_bar_id IN (SELECT id FROM gold_bars WHERE owner_id = ? AND id = ?)`, owner, id);
  }

  async function writeBar(owner, id, bar) {
    const creating = id === null;
    const values = [bar.purchase_date, bar.purchase_price, bar.grams, bar.bar_type,
      bar.ownership_percentage, bar.notes ?? null];
    const statements = creating
      ? [query(`INSERT INTO gold_bars (owner_id, purchase_date, purchase_price, grams,
          bar_type, ownership_percentage, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) RETURNING id`, owner, ...values)]
      : [query(`UPDATE gold_bars SET purchase_date = ?, purchase_price = ?, grams = ?,
          bar_type = ?, ownership_percentage = ?, notes = ?
          WHERE owner_id = ? AND id = ? RETURNING id`, ...values, owner, id),
        removeParticipants(owner, id)];

    const participants = (bar.participants ?? []).map(({ participant_name, ownership_percentage }) =>
      ({ participant_name, ownership_percentage }));
    if (participants.length) {
      // Select the inserted parent once, inside the same transaction, before any children.
      const inserted = pg
        ? "currval(pg_get_serial_sequence('gold_bars', 'id'))"
        : "last_insert_rowid()";
      const source = pg
        ? `SELECT participant_name, ownership_percentage
            FROM jsonb_to_recordset(?::jsonb) AS p(participant_name text, ownership_percentage double precision)`
        : `SELECT json_extract(value, '$.participant_name') AS participant_name,
            json_extract(value, '$.ownership_percentage') AS ownership_percentage FROM json_each(?)`;
      statements.push(query(`
        WITH parent AS MATERIALIZED (
          SELECT id FROM gold_bars WHERE owner_id = ? AND id = ${creating ? inserted : "?"}
        )
        INSERT INTO ownership_participants (gold_bar_id, participant_name, ownership_percentage)
        SELECT parent.id, p.participant_name, p.ownership_percentage
        FROM parent CROSS JOIN (${source}) AS p`,
        owner, ...(creating ? [] : [id]), JSON.stringify(participants)));
    }
    const [changed] = await atomic(statements);
    if (!changed.length) return null;
    return {
      id: changed[0].id, purchase_date: bar.purchase_date, purchase_price: bar.purchase_price,
      grams: bar.grams, bar_type: bar.bar_type, ownership_percentage: bar.ownership_percentage,
      notes: bar.notes ?? null, participants,
    };
  }

  return {
    async health() {
      await rows(`SELECT u.id, b.id AS bar_id, p.id AS participant_id FROM users u
        JOIN gold_bars b ON b.owner_id = u.id
        JOIN ownership_participants p ON p.gold_bar_id = b.id WHERE 1 = 0`);
      if (pg && env.USE_PGCRYPTO === "true") {
        const [check] = await rows(`SELECT to_regprocedure('crypt(text,text)') IS NOT NULL
          AND to_regprocedure('gen_salt(text,integer)') IS NOT NULL AS ready`);
        return check.ready;
      }
      return true;
    },

    async hashPassword(password) {
      if (!passwordAllowed(password)) throw new Error("invalid_password");
      return bcryptOperation("SELECT crypt(?, gen_salt('bf', ?)) AS output", [password, COST],
        () => hash(password, COST));
    },

    async verifyPassword(password, encoded) {
      if (!passwordAllowed(password) || typeof encoded !== "string" ||
          !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(encoded)) return false;
      // pgcrypto expects the 2a prefix. Python bcrypt defaults to 2b.
      const compatible = "$2a" + encoded.slice(3);
      return bcryptOperation("SELECT crypt(?, ?) = ? AS output", [password, compatible, compatible],
        () => compare(password, encoded));
    },

    async getUserById(id) {
      return user((await rows(`SELECT ${USER_FIELDS}, password_hash FROM users WHERE id = ?`, id))[0]);
    },

    async getUserByName(username) {
      return user((await rows(`SELECT ${USER_FIELDS}, password_hash FROM users WHERE username = ?`,
        username.trim().toLowerCase()))[0]);
    },

    async listUsers() {
      return (await rows(`SELECT ${USER_FIELDS} FROM users ORDER BY username`)).map(user);
    },

    async addUser({ username, password_hash, is_admin = false }) {
      const [created] = await rows(`INSERT INTO users (username, password_hash, is_admin, created_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (username) DO NOTHING RETURNING ${USER_FIELDS}`,
        username.trim().toLowerCase(), password_hash, pg ? is_admin : Number(is_admin));
      if (!created) throw new Error("username_taken");
      return user(created);
    },

    async changePassword(id, password_hash, previousHash) {
      const guarded = previousHash !== undefined;
      const changed = await rows(
        `UPDATE users SET password_hash = ? WHERE id = ?${guarded ? " AND password_hash = ?" : ""} RETURNING id`,
        password_hash, id, ...(guarded ? [previousHash] : []));
      return changed.length > 0;
    },

    async deleteUser(id) {
      // SQLAlchemy's delete-orphan cascades are application-side on PostgreSQL.
      const [, , deleted] = await atomic([
        query(`DELETE FROM ownership_participants
          WHERE gold_bar_id IN (SELECT id FROM gold_bars WHERE owner_id = ?)`, id),
        query("DELETE FROM gold_bars WHERE owner_id = ?", id),
        query("DELETE FROM users WHERE id = ? RETURNING id", id),
      ]);
      return deleted.length > 0;
    },

    listBars: owner => readBars(owner),
    getBar: async (owner, id) => (await readBars(owner, id))[0] ?? null,
    createBar: (owner, bar) => writeBar(owner, null, bar),
    updateBar: (owner, id, bar) => writeBar(owner, id, bar),

    async deleteBar(owner, id) {
      const [, deleted] = await atomic([
        removeParticipants(owner, id),
        query("DELETE FROM gold_bars WHERE owner_id = ? AND id = ? RETURNING id", owner, id),
      ]);
      return deleted.length > 0;
    },
  };
}
