/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner and isolated TypeScript loader. */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// Run the project's TS/TSX with Node's built-in test runner, without adding a
// test dependency. Every database/session import is replaced by an in-memory fake.
function loader(mocks = {}) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const loadedModule = { exports: {} };
    cache.set(file, loadedModule);
    const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const localRequire = (specifier) => {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      const base = specifier.startsWith("@/")
        ? path.join(process.cwd(), specifier.slice(2))
        : specifier.startsWith(".") ? path.resolve(path.dirname(file), specifier) : null;
      if (!base) return require(specifier);
      const target = [base, `${base}.ts`, `${base}.tsx`].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (!target) throw new Error(`Unresolved test import: ${specifier}`);
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", code)(localRequire, loadedModule, loadedModule.exports, file, path.dirname(file));
    return loadedModule.exports;
  }
  return (file) => load(path.join(process.cwd(), file));
}

function matches(row, where = {}) {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return condition.some((option) => matches(row, option));
    if (key === "NOT") return !matches(row, condition);
    if (condition === null || typeof condition !== "object") return row[key] === condition;
    if ("in" in condition && !condition.in.includes(row[key])) return false;
    if ("not" in condition && row[key] === condition.not) return false;
    return true;
  });
}

/** Just enough of Prisma, in memory. It has no delete method: calling one fails the test. */
function createDatabase({ bookings = [], settings = null } = {}) {
  const tables = { booking: structuredClone(bookings), ramadanRequest: [], ramadanReservation: [], appSetting: [] };
  if (settings) tables.appSetting.push({ key: "site-settings", value: structuredClone(settings) });
  const defaults = {
    booking: { specialNeeds: "", extrasData: {}, totalPrice: 0, advancePayment: 0, remainingAmount: 0, adminNotes: "" },
    ramadanRequest: { adminNotes: "", totalPrice: 0, advancePayment: 0, remainingAmount: 0, privateNotes: "" },
    ramadanReservation: { activeKey: null, requestId: null, label: "", releasedAt: null },
    appSetting: {},
  };
  const state = { failReads: false, locks: 0 };
  let writes = 0;
  const stamp = () => ({ updatedAt: new Date(Date.UTC(2026, 11, 1, 10) + (writes += 1)) });

  const model = (name) => {
    const rows = tables[name];
    const find = (where) => {
      if (state.failReads) throw new Error("Database unavailable");
      return rows.filter((row) => matches(row, where));
    };
    const insert = (data) => {
      if (name === "ramadanReservation" && data.activeKey && rows.some((row) => row.activeKey === data.activeKey)) {
        throw new Error("Unique constraint failed on activeKey");
      }
      const row = { id: rows.length + 1, createdAt: new Date("2026-12-01T10:00:00Z"), ...stamp(), ...defaults[name], ...structuredClone(data) };
      rows.push(row);
      return structuredClone(row);
    };
    const withRequest = (row, include) => (row && include?.request
      ? { ...row, request: tables.ramadanRequest.find((request) => request.id === row.requestId) ?? null }
      : row);
    return {
      findMany: async ({ where } = {}) => structuredClone(find(where)),
      count: async ({ where } = {}) => find(where).length,
      findFirst: async ({ where, include }) => structuredClone(withRequest(find(where)[0], include)) ?? null,
      findUnique: async ({ where }) => structuredClone(find(where)[0]) ?? null,
      create: async ({ data }) => insert(data),
      createMany: async ({ data }) => ({ count: data.map(insert).length }),
      update: async ({ where, data }) => structuredClone(Object.assign(find(where)[0], stamp(), structuredClone(data))),
      updateMany: async ({ where, data }) => ({ count: find(where).map((row) => Object.assign(row, stamp(), structuredClone(data))).length }),
      upsert: async ({ where, create, update }) => {
        const [row] = rows.filter((item) => matches(item, where));
        return row ? Object.assign(row, structuredClone(update)) : insert(create);
      },
    };
  };

  const prisma = Object.fromEntries(Object.keys(tables).map((name) => [name, model(name)]));
  prisma.$executeRaw = async (parts) => {
    const sql = parts.join("?");
    if (/\b(drop|delete|truncate)\b(?!\s+set null)/i.test(sql.replace(/ON DELETE SET NULL/g, ""))) throw new Error(`Destructive SQL: ${sql}`);
    if (sql.includes("pg_advisory_xact_lock")) state.locks += 1;
    return 0;
  };
  // Transactions run one after the other, as the advisory lock guarantees in PostgreSQL.
  let queue = Promise.resolve();
  prisma.$transaction = (work) => {
    const run = queue.then(() => work(prisma));
    queue = run.catch(() => {});
    return run;
  };

  return { prisma, tables, state };
}

const SETTINGS = {
  packs: [
    { id: 1, title: "Pack Mariage", description: "", detailedDescription: "", basePrice: 3500, features: [], images: [{ url: "a", alt: "" }, { url: "b", alt: "" }] },
    { id: 2, title: "Fiançailles & Outia", description: "", detailedDescription: "", basePrice: 2200, features: [], images: [] },
  ],
  extras: { decoration: { label: "Décoration", price: 600 }, extra_1: { label: "Photographe", price: 450 } },
};

/** Loads the server actions against the in-memory database. */
function createServer(options) {
  const database = createDatabase({ settings: SETTINGS, ...options });
  const cookieStore = new Map();
  const emails = [];
  const requestHeaders = new Map([["x-forwarded-for", `test-${Math.random()}`]]);
  const load = loader({
    "@/lib/prisma": { prisma: database.prisma },
    "next/cache": { revalidatePath: () => {} },
    "next/headers": {
      headers: async () => requestHeaders,
      cookies: async () => ({
        get: (name) => (cookieStore.get(name) ? { value: cookieStore.get(name) } : undefined),
        set: (name, value) => cookieStore.set(name, value),
      }),
    },
    resend: { Resend: class { emails = { send: async (email) => { emails.push(email); return {}; } }; } },
  });
  return { ...database, load, emails, cookieStore };
}

module.exports = { SETTINGS, createServer, loader };
