/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner. */
const assert = require("node:assert/strict");
const test = require("node:test");
const { createServer } = require("./helpers.cjs");

process.env.ADMIN_PASSWORD = "test-password-only";
delete process.env.RESEND_API_KEY;
delete process.env.RAMADAN_ADMIN_USERNAME;
delete process.env.RAMADAN_ADMIN_PASSWORD;
console.error = () => {}; // Refusals are expected here and logged by the actions.

// The rules compare the requested days with today's date: freeze it before Ramadan.
test.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-10T09:00:00Z") });

const slot = (day, period = "soiree") => ({ day, period });
const request = (values) => ({
  person: "Responsable Test", organization: "Club Test", organizationType: "Club de chant / نادي غناء",
  phone: "22 123 456", email: "", social: "", eventType: "Spectacle musical / عرض غنائي",
  preferredTime: "21:00", audience: 120, technicalNeeds: "Son", slots: [slot("2027-02-12")], ...values,
});
const mainBooking = (values) => ({
  id: 1, dossierNum: "JUM-1001", date: 12, month: 1, year: 2027, slot: "soiree", status: "pending",
  name: "Client Privé", phone: "22123456", eventType: "Pack Mariage", decoration: false, sonorisation: false,
  climatisation: false, traiteur: false, autres: false, totalPrice: 3000, advancePayment: 500, remainingAmount: 2500,
  adminNotes: "", extrasData: {}, specialNeeds: "", createdAt: new Date(), ...values,
});

async function openServer(options) {
  const server = createServer(options);
  assert.equal((await server.load("app/actions/auth.ts").verifyAdminPassword("test-password-only")).success, true);
  return { ...server, ramadan: server.load("app/actions/ramadan.ts"), bookings: server.load("app/actions/booking.ts") };
}
const statusOf = async (ramadan, day, period) =>
  (await ramadan.getRamadanAvailabilityAction()).availability.find((item) => item.day === day && item.period === period)?.status ?? "available";
const mainEntry = async (bookings, date, name) =>
  (await bookings.getPublicAvailabilityAction()).find((item) => item.year === 2027 && item.month === 1 && item.date === date && item.slot === name);

test("a request covers several dates and periods and stays pending", async () => {
  const { ramadan, tables } = await openServer();
  const result = await ramadan.createRamadanRequestAction(request({
    slots: [slot("2027-02-14"), slot("2027-02-12", "matin"), slot("2027-02-12"), slot("2027-02-12")],
  }));
  assert.match(result.dossierNum, /^RAM-\d{4}$/);
  assert.deepEqual(tables.ramadanRequest[0].requestedSlots, [slot("2027-02-12", "matin"), slot("2027-02-12"), slot("2027-02-14")]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "matin"), "pending");
  assert.equal(await statusOf(ramadan, "2027-02-12", "apres_midi"), "available");
});

test("invalid requests are refused by the server", async () => {
  const { ramadan, tables } = await openServer();
  for (const [values, message] of [
    [{ person: " " }, /obligatoires/], [{ organizationType: "Pirate" }, /type d'organisme/], [{ phone: "123" }, /téléphone/],
    [{ email: "invalide" }, /e-mail/], [{ eventType: "" }, /type d'événement/], [{ audience: -4 }, /spectateurs/],
    [{ slots: [] }, /au moins une date/], [{ slots: [slot("2027-02-07"), slot("2027-03-10"), slot("2027-02-12", "nuit")] }, /au moins une date/],
  ]) {
    const result = await ramadan.createRamadanRequestAction(request(values));
    assert.equal(result.success, false);
    assert.match(result.error, message);
  }
  assert.equal(tables.ramadanRequest.length, 0);
});

test("accepting updates both public calendars and prevents a double booking", async () => {
  const { ramadan, bookings, tables } = await openServer({ bookings: [mainBooking()] });
  await ramadan.createRamadanRequestAction(request());
  await ramadan.createRamadanRequestAction(request({ organization: "Autre club" }));
  assert.equal((await mainEntry(bookings, 12, "soiree")).pendingCount, 3);

  const accepted = await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12")]);
  assert.equal(accepted.data.requests.find((item) => item.id === 1).status, "accepted");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "booked");
  const entry = await mainEntry(bookings, 12, "soiree");
  assert.deepEqual([entry.status, entry.takenByRamadan], ["confirmed", true]);

  assert.match((await ramadan.acceptRamadanRequestAction(2, [slot("2027-02-12")])).error, /Déjà réservé : 12\/02\/2027/);
  assert.match((await bookings.updateBookingAction(1, { status: "confirmed" })).error, /Ramadan 2027 \(dossier RAM-/);
  assert.match((await ramadan.createRamadanRequestAction(request())).error, /vient d'être réservé/);
  const publicBooking = await bookings.createBookingAction({
    date: 12, month: 1, year: 2027, slot: "soiree", name: "Client", phone: "22123456", eventType: "Pack Mariage", extras: {},
  });
  assert.match(publicBooking.error, /vient d'être réservé/);
  assert.equal(tables.booking[0].status, "pending");
});

test("a confirmed main booking blocks the matching Ramadan periods only", async () => {
  const { ramadan } = await openServer({ bookings: [mainBooking({ slot: "matinee", status: "confirmed" })] });
  const statuses = [];
  for (const period of ["matin", "apres_midi", "fin_apres_midi", "soiree"]) statuses.push(await statusOf(ramadan, "2027-02-12", period));
  assert.deepEqual(statuses, ["booked", "booked", "available", "available"]);

  await ramadan.createRamadanRequestAction(request());
  assert.match((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12", "matin")])).error, /Déjà réservé/);
  assert.match((await ramadan.blockRamadanPeriodsAction("2027-02-12", ["apres_midi"], "")).error, /Déjà réservé/);
  assert.equal((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12", "fin_apres_midi")])).success, true);
});

test("a day that is full in the main calendar is full for Ramadan too", async () => {
  const evening = mainBooking({ id: 2, dossierNum: "JUM-1002", status: "pending" });
  const { ramadan, bookings } = await openServer({ bookings: [mainBooking({ slot: "matinee", status: "confirmed" }), evening] });
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-12", "fin_apres_midi"), slot("2027-02-14")] }));
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-12", "fin_apres_midi")] }));
  assert.equal((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12", "fin_apres_midi")])).success, true);

  assert.equal((await bookings.updateBookingAction(2, { status: "confirmed" })).success, true);
  for (const period of ["matin", "apres_midi", "fin_apres_midi", "soiree"]) assert.equal(await statusOf(ramadan, "2027-02-12", period), "booked");
  // The club accepted before keeps its period and can still be given another date.
  assert.equal((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12", "fin_apres_midi"), slot("2027-02-14")])).success, true);
  await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-14")]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "fin_apres_midi"), "booked");
  assert.match((await ramadan.acceptRamadanRequestAction(2, [slot("2027-02-12", "fin_apres_midi")])).error, /Déjà réservé/);
  assert.match((await ramadan.blockRamadanPeriodsAction("2027-02-12", ["fin_apres_midi"], "")).error, /Déjà réservé/);
});

test("main bookings just outside Ramadan are shown but cannot be requested", async () => {
  const { ramadan } = await openServer({ bookings: [mainBooking({ date: 13, month: 2, status: "confirmed" })] });
  assert.equal(await statusOf(ramadan, "2027-03-13", "soiree"), "booked");
  assert.match((await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-03-14")] }))).error, /au moins une date/);
});

test("the end of the afternoon does not touch the main calendar", async () => {
  const { ramadan, bookings } = await openServer();
  await ramadan.blockRamadanPeriodsAction("2027-02-12", ["fin_apres_midi"], "Répétition");
  assert.equal(await mainEntry(bookings, 12, "matinee"), undefined);
  assert.equal(await mainEntry(bookings, 12, "soiree"), undefined);
});

test("changing dates, refusing and restoring free the periods without deleting any row", async () => {
  const { ramadan, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-12"), slot("2027-02-13")] }));
  await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12"), slot("2027-02-13")]);
  await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-13"), slot("2027-02-20")]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.equal(await statusOf(ramadan, "2027-02-20", "soiree"), "booked");
  assert.equal(tables.ramadanReservation.length, 3);

  await ramadan.updateRamadanRequestStatusAction(1, "rejected");
  assert.equal(await statusOf(ramadan, "2027-02-13", "soiree"), "available");
  assert.equal((await ramadan.updateRamadanRequestStatusAction(1, "pending")).data.requests[0].status, "pending");
  assert.equal((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-13")])).success, true);
  assert.equal(tables.ramadanReservation.length, 4);
  assert.equal(tables.ramadanReservation.filter((row) => row.activeKey).length, 1);
  assert.equal(tables.ramadanRequest.length, 1);
});

test("only a refused request can be deleted, and its row stays in the database", async () => {
  const { ramadan, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  assert.match((await ramadan.deleteRamadanRequestAction(1)).error, /Seule une demande refusée/);
  await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12")]);
  assert.match((await ramadan.deleteRamadanRequestAction(1)).error, /Seule une demande refusée/);

  await ramadan.updateRamadanRequestStatusAction(1, "rejected");
  assert.deepEqual((await ramadan.deleteRamadanRequestAction(1)).data.requests, []);
  assert.equal(tables.ramadanRequest[0].status, "deleted");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.match((await ramadan.updateRamadanRequestStatusAction(1, "pending")).error, /introuvable/);
  assert.match((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12")])).error, /introuvable/);
});

test("manual blocks can be released, reservations of a request cannot be released that way", async () => {
  const { ramadan } = await openServer();
  const blocked = await ramadan.blockRamadanPeriodsAction("2027-02-15", ["matin", "soiree"], "Travaux");
  assert.deepEqual(blocked.data.reservations.map((item) => item.label), ["Travaux", "Travaux"]);
  assert.equal((await ramadan.unblockRamadanPeriodAction(blocked.data.reservations[0].id)).data.reservations.length, 1);

  await ramadan.createRamadanRequestAction(request());
  const accepted = await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12")]);
  const reservation = accepted.data.reservations.find((item) => item.requestId === 1);
  assert.equal((await ramadan.unblockRamadanPeriodAction(reservation.id)).success, false);
});

test("nothing private reaches the public or the Ramadan administrator", async () => {
  const { ramadan } = await openServer({ bookings: [mainBooking({ status: "confirmed" })] });
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-13")] }));
  const publicData = JSON.stringify(await ramadan.getRamadanAvailabilityAction());
  assert.doesNotMatch(publicData, /Club Test|Responsable|22 123|RAM-|JUM-|Client/);
  const adminData = JSON.stringify((await ramadan.getRamadanAdminDataAction()).data.mainBookings);
  assert.match(adminData, /JUM-1001/);
  assert.doesNotMatch(adminData, /Client Privé|22123456/);
});

test("the Ramadan sign-in only opens the Ramadan area", async () => {
  process.env.RAMADAN_ADMIN_USERNAME = "equipe";
  process.env.RAMADAN_ADMIN_PASSWORD = "another-test-password";
  try {
    const server = createServer({ bookings: [mainBooking()] });
    const ramadan = server.load("app/actions/ramadan.ts");
    const bookings = server.load("app/actions/booking.ts");
    assert.equal((await ramadan.getRamadanAdminDataAction()).sessionExpired, true);
    assert.equal((await ramadan.acceptRamadanRequestAction(1, [slot("2027-02-12")])).sessionExpired, true);
    assert.equal((await ramadan.blockRamadanPeriodsAction("2027-02-12", ["soiree"], "")).sessionExpired, true);
    assert.equal((await ramadan.loginRamadanAdminAction("admin", "LJ2027!")).success, false);
    assert.equal((await ramadan.loginRamadanAdminAction("equipe", "test-password-only")).success, false);
    assert.equal((await ramadan.loginRamadanAdminAction("Equipe", "another-test-password")).success, true);
    assert.equal((await ramadan.getRamadanAdminDataAction()).success, true);
    assert.equal((await bookings.getBookingsAction()).sessionExpired, true);
    // Its cookie cannot be renamed to enter the main dashboard.
    server.cookieStore.set("admin_session", server.cookieStore.get("ramadan_admin_session"));
    assert.equal((await bookings.getBookingsAction()).sessionExpired, true);
  } finally {
    delete process.env.RAMADAN_ADMIN_USERNAME;
    delete process.env.RAMADAN_ADMIN_PASSWORD;
  }
});

test("the notification lists the request and escapes its content", async () => {
  process.env.RESEND_API_KEY = "test";
  try {
    const { ramadan, emails } = await openServer();
    await ramadan.createRamadanRequestAction(request({ organization: "<script>Club</script>" }));
    assert.equal(emails.length, 1);
    assert.match(emails[0].text, /12\/02\/2027 · Soirée/);
    assert.doesNotMatch(emails[0].html, /<script>/);
  } finally {
    delete process.env.RESEND_API_KEY;
  }
});
