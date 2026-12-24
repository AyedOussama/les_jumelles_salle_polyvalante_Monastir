/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner. */
const assert = require("node:assert/strict");
const test = require("node:test");
const { SETTINGS, createServer } = require("./helpers.cjs");

process.env.ADMIN_PASSWORD = "test-password-only";
delete process.env.RESEND_API_KEY;
console.error = () => {}; // Refusals are expected here and logged by the actions.

const NEXT_YEAR = new Date().getFullYear() + 1;
const storedBooking = (values) => ({
  id: 1, dossierNum: "JUM-1001", date: 20, month: 5, year: NEXT_YEAR, slot: "soiree", status: "pending",
  name: "Client Test", phone: "22123456", eventType: "Pack Mariage", specialNeeds: "", extrasData: {},
  decoration: false, sonorisation: false, climatisation: false, traiteur: false, autres: false,
  totalPrice: 3000, advancePayment: 0, remainingAmount: 0, adminNotes: "", createdAt: new Date(), ...values,
});
const publicRequest = (values) => ({
  date: 20, month: 5, year: NEXT_YEAR, slot: "soiree", name: "Client Test", phone: "22 123 456",
  eventType: "Pack Mariage", extras: {}, ...values,
});

async function openServer(options) {
  const server = createServer(options);
  const auth = server.load("app/actions/auth.ts");
  assert.equal((await auth.verifyAdminPassword("test-password-only")).success, true);
  return { ...server, auth, actions: server.load("app/actions/booking.ts"), settings: server.load("app/actions/settings.ts") };
}

test("the price and the options come from the settings, not from the browser", async () => {
  const { actions, tables } = await openServer();
  const result = await actions.createBookingAction(publicRequest({
    totalPrice: 1, extras: { decoration: true, extra_1: true, invented: true },
  }));
  assert.equal(result.success, true);
  assert.equal(tables.booking[0].totalPrice, 3500 + 600 + 450);
  assert.equal(tables.booking[0].remainingAmount, 3500 + 600 + 450);
  assert.equal("invented" in tables.booking[0].extrasData, false);

  await actions.createBookingAction(publicRequest({ eventType: "Autre: Exposition", extras: { decoration: true } }));
  assert.equal(tables.booking[1].totalPrice, 600);
});

test("a confirmed slot is refused, a pending one still accepts requests", async () => {
  const { actions, tables } = await openServer({ bookings: [storedBooking({ status: "confirmed" })] });
  const refused = await actions.createBookingAction(publicRequest());
  assert.equal(refused.success, false);
  assert.match(refused.error, /vient d'être réservé/);
  assert.doesNotMatch(refused.error, /JUM-/);
  assert.equal(tables.booking.length, 1);

  const other = await openServer({ bookings: [storedBooking()] });
  assert.equal((await other.actions.createBookingAction(publicRequest())).success, true);
});

test("a booking of a past year can still be edited, without opening other past years", async () => {
  const lastYear = new Date().getFullYear() - 1;
  const { actions, tables } = await openServer({
    bookings: [storedBooking({ year: lastYear, status: "confirmed", advancePayment: 500 })],
  });
  const result = await actions.updateBookingAction(1, { date: 20, month: 5, year: lastYear, advancePayment: 1000 });
  assert.equal(result.success, true);
  assert.equal(tables.booking[0].remainingAmount, 2000);
  assert.equal((await actions.updateBookingAction(1, { year: lastYear - 1 })).error, "Année invalide.");
});

test("admin errors are returned with their message, and an expired session is identified", async () => {
  const { actions, auth, cookieStore } = await openServer({ bookings: [storedBooking()] });
  const refused = await actions.updateBookingAction(1, { status: "confirmed" });
  assert.deepEqual([refused.success, refused.sessionExpired], [false, false]);
  assert.match(refused.error, /avance est obligatoire/);

  await auth.logoutAdmin();
  assert.equal(cookieStore.get("admin_session"), "");
  for (const result of [
    await actions.getBookingsAction(), await actions.rejectBookingAction(1),
    await actions.cancelBookingAction(1), await actions.updateBookingAction(1, { name: "X" }),
  ]) assert.deepEqual([result.success, result.sessionExpired], [false, true]);
});

test("two confirmations of the same slot: only the first one passes", async () => {
  const { actions, tables, state } = await openServer({
    bookings: [storedBooking(), storedBooking({ id: 2, dossierNum: "JUM-1002" })],
  });
  const results = await Promise.all([1, 2].map((id) => actions.updateBookingAction(id, { status: "confirmed", advancePayment: 500 })));
  assert.deepEqual(results.map((result) => result.success), [true, false]);
  assert.match(results[1].error, /déjà confirmé.*JUM-1001/);
  assert.equal(tables.booking.filter((booking) => booking.status === "confirmed").length, 1);
  assert.ok(state.locks >= 2);
});

test("a refused booking is kept, traced, and can be put back to pending", async () => {
  const { actions, tables } = await openServer({ bookings: [storedBooking({ adminNotes: "Note" })] });
  assert.equal((await actions.rejectBookingAction(1)).booking.status, "rejected");
  assert.equal((await actions.cancelBookingAction(1)).booking.status, "pending");
  assert.equal(tables.booking.length, 1);
  assert.match(tables.booking[0].adminNotes, /^Note\n.*refusée par.*\n.*Demande refusée remise en attente/);
});

test("only a refused booking can be deleted, and its row stays in the database", async () => {
  const { actions, tables } = await openServer({ bookings: [storedBooking(), storedBooking({ id: 2, status: "confirmed" })] });
  for (const id of [1, 2, 99]) assert.match((await actions.deleteBookingAction(id)).error, /Seule une demande refusée/);

  await actions.rejectBookingAction(1);
  assert.equal((await actions.deleteBookingAction(1)).success, true);
  assert.deepEqual((await actions.getBookingsAction()).bookings.map((booking) => booking.id), [2]);
  assert.equal(tables.booking.length, 2);
  assert.equal(tables.booking[0].status, "deleted");
  assert.match((await actions.cancelBookingAction(1)).error, /introuvable/);
  assert.match((await actions.updateBookingAction(1, { status: "pending" })).error, /introuvable/);
});

test("deleting a booking requires the administrator", async () => {
  const { load, tables } = createServer({ bookings: [storedBooking({ status: "rejected" })] });
  assert.equal((await load("app/actions/booking.ts").deleteBookingAction(1)).sessionExpired, true);
  assert.equal(tables.booking[0].status, "rejected");
});

test("an unreadable database never replaces the real settings with the initial ones", async () => {
  const { settings, state, tables } = await openServer();
  state.failReads = true;
  assert.ok((await settings.getSettingsAction()).packs.length > 0, "the public site still gets something to show");
  assert.equal((await settings.getAdminSettingsAction()).success, false);
  assert.equal((await settings.deleteSiteImageAction("pack:1:0")).success, false);
  state.failReads = false;
  assert.deepEqual(tables.appSetting[0].value, SETTINGS);

  const deleted = await settings.deleteSiteImageAction("pack:1:0");
  assert.equal(deleted.success, true);
  assert.deepEqual(tables.appSetting[0].value.packs.map((pack) => pack.basePrice), [3500, 2200]);
  assert.deepEqual(tables.appSetting[0].value.packs[0].images.map((image) => image.url), ["b"]);
});

test("wrong passwords are refused and then rate limited", async () => {
  const { load } = createServer();
  const { verifyAdminPassword } = load("app/actions/auth.ts");
  for (let attempt = 0; attempt < 8; attempt++) assert.equal((await verifyAdminPassword("wrong")).error, "Mot de passe incorrect.");
  assert.match((await verifyAdminPassword("test-password-only")).error, /Trop de tentatives/);
});
