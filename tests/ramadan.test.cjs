/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner. */
const assert = require("node:assert/strict");
const test = require("node:test");
const zlib = require("node:zlib");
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
/** The sheet filled in by the manager when a request is confirmed. */
const sheet = (values) => ({
  slots: [slot("2027-02-12")], person: "Responsable Test", organization: "Club Test", phone: "22 123 456", email: "",
  eventType: "Spectacle musical / عرض غنائي", technicalNeeds: "Son",
  totalPrice: 1200, advancePayment: 400, privateNotes: "", ...values,
});
/** Opens the sheet as it is now, fills it in and saves it. */
const save = async (ramadan, id, values, status = "pending") => {
  const { data } = await ramadan.getRamadanAdminDataAction();
  const openedAt = data?.requests.find((item) => item.id === id)?.updatedAt ?? "";
  return ramadan.saveRamadanRequestAction(id, sheet(values), status, openedAt);
};
const confirm = (ramadan, id, slots, values) => save(ramadan, id, { slots, ...values }, "confirmed");
/** Confirms with the advance, then accepts: only this last step reserves the dates. */
const accept = async (ramadan, id, slots, values) => {
  const saved = await confirm(ramadan, id, slots, values);
  if (!saved.success || saved.data.requests.find((item) => item.id === id).status === "accepted") return saved;
  return ramadan.updateRamadanRequestStatusAction(id, "accepted");
};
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

  const accepted = await accept(ramadan, 1, [slot("2027-02-12")]);
  assert.equal(accepted.data.requests.find((item) => item.id === 1).status, "accepted");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "booked");
  const entry = await mainEntry(bookings, 12, "soiree");
  assert.deepEqual([entry.status, entry.takenByRamadan], ["confirmed", true]);

  assert.match((await accept(ramadan, 2, [slot("2027-02-12")])).error, /Déjà réservé : 12\/02\/2027/);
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
  assert.match((await accept(ramadan, 1, [slot("2027-02-12", "matin")])).error, /Déjà réservé/);
  assert.match((await ramadan.blockRamadanPeriodsAction("2027-02-12", ["apres_midi"], "")).error, /Déjà réservé/);
  assert.equal((await accept(ramadan, 1, [slot("2027-02-12", "fin_apres_midi")])).success, true);
});

test("a day that is full in the main calendar is full for Ramadan too", async () => {
  const evening = mainBooking({ id: 2, dossierNum: "JUM-1002", status: "pending" });
  const { ramadan, bookings } = await openServer({ bookings: [mainBooking({ slot: "matinee", status: "confirmed" }), evening] });
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-12", "fin_apres_midi"), slot("2027-02-14")] }));
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-12", "fin_apres_midi")] }));
  assert.equal((await accept(ramadan, 1, [slot("2027-02-12", "fin_apres_midi")])).success, true);

  assert.equal((await bookings.updateBookingAction(2, { status: "confirmed" })).success, true);
  for (const period of ["matin", "apres_midi", "fin_apres_midi", "soiree"]) assert.equal(await statusOf(ramadan, "2027-02-12", period), "booked");
  // The club accepted before keeps its period and can still be given another date.
  assert.equal((await accept(ramadan, 1, [slot("2027-02-12", "fin_apres_midi"), slot("2027-02-14")])).success, true);
  await accept(ramadan, 1, [slot("2027-02-14")]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "fin_apres_midi"), "booked");
  assert.match((await accept(ramadan, 2, [slot("2027-02-12", "fin_apres_midi")])).error, /Déjà réservé/);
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
  await accept(ramadan, 1, [slot("2027-02-12"), slot("2027-02-13")]);
  await accept(ramadan, 1, [slot("2027-02-13"), slot("2027-02-20")]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.equal(await statusOf(ramadan, "2027-02-20", "soiree"), "booked");
  assert.equal(tables.ramadanReservation.length, 3);

  await ramadan.updateRamadanRequestStatusAction(1, "rejected");
  assert.equal(await statusOf(ramadan, "2027-02-13", "soiree"), "available");
  assert.equal((await ramadan.updateRamadanRequestStatusAction(1, "pending")).data.requests[0].status, "pending");
  assert.equal((await accept(ramadan, 1, [slot("2027-02-13")])).success, true);
  assert.equal(tables.ramadanReservation.length, 4);
  assert.equal(tables.ramadanReservation.filter((row) => row.activeKey).length, 1);
  assert.equal(tables.ramadanRequest.length, 1);
});

test("a request is confirmed only once its advance is entered, and stays pending in the calendars", async () => {
  const { ramadan, bookings, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  for (const [values, message] of [
    [{ advancePayment: 0 }, /avance est obligatoire/], [{ advancePayment: Number.NaN }, /avance est obligatoire/],
    [{ advancePayment: -5 }, /avance est obligatoire/], [{ advancePayment: undefined }, /avance est obligatoire/],
    [{ totalPrice: 0 }, /prix total/], [{ advancePayment: 1500 }, /dépasser le prix/],
  ]) {
    assert.match((await confirm(ramadan, 1, [slot("2027-02-12")], values)).error, message);
    assert.equal(tables.ramadanRequest[0].status, "pending");
  }

  const { data } = await confirm(ramadan, 1, [slot("2027-02-12")]);
  const [confirmed] = data.requests;
  assert.deepEqual([confirmed.status, confirmed.totalPrice, confirmed.advancePayment, confirmed.remainingAmount], ["confirmed", 1200, 400, 800]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "pending");
  const entry = await mainEntry(bookings, 12, "soiree");
  assert.deepEqual([entry.status, entry.pendingCount, entry.takenByRamadan], ["pending", 1, false]);
  assert.equal(tables.ramadanReservation.length, 0);
  // Lowering the advance to zero afterwards would leave a confirmed request without any payment.
  assert.match((await confirm(ramadan, 1, [slot("2027-02-12")], { advancePayment: 0 })).error, /avance est obligatoire/);
  assert.equal(tables.ramadanRequest[0].advancePayment, 400);
});

test("a pending request is saved without being confirmed", async () => {
  const { ramadan, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  const { data } = await save(ramadan, 1, {
    slots: [slot("2027-02-14"), slot("2027-02-15", "matin")], organization: "Club Renommé", totalPrice: 900, advancePayment: 0, privateNotes: "Rappeler lundi",
  });
  const [saved] = data.requests;
  assert.deepEqual([saved.status, saved.organization, saved.totalPrice, saved.remainingAmount, saved.privateNotes], ["pending", "Club Renommé", 900, 900, "Rappeler lundi"]);
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.equal(await statusOf(ramadan, "2027-02-15", "matin"), "pending");
  assert.match(saved.adminNotes, /12\/02\/2027 · Soirée/); // The dates first asked for stay in the history.
  assert.equal(tables.ramadanReservation.length, 0);

  for (const [values, message] of [
    [{ slots: [] }, /au moins un créneau/], [{ person: " " }, /obligatoires/], [{ phone: "12" }, /téléphone/],
    [{ email: "faux" }, /e-mail/], [{ eventType: "Pirate" }, /type d'événement/],
  ]) assert.match((await save(ramadan, 1, values)).error, message);
  assert.equal((await save(ramadan, 1, {}, "rejected")).success, false);
  assert.equal((await ramadan.saveRamadanRequestAction(1, null, "confirmed", "")).success, false);
});

test("going back to pending keeps the price, the advance and the reserved dates", async () => {
  const { ramadan, bookings, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  await accept(ramadan, 1, [slot("2027-02-20")]);
  // A request accepted by the first version of the site: other dates than those asked for.
  tables.ramadanRequest[0].requestedSlots = [slot("2027-02-12")];

  const { data } = await ramadan.updateRamadanRequestStatusAction(1, "pending");
  assert.deepEqual([data.requests[0].status, data.requests[0].totalPrice, data.requests[0].advancePayment], ["pending", 1200, 400]);
  assert.deepEqual(data.requests[0].requestedSlots, [slot("2027-02-20")]);
  assert.equal(await statusOf(ramadan, "2027-02-20", "soiree"), "pending");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.equal((await mainEntry(bookings, 20, "soiree")).status, "pending");
  assert.equal((await accept(ramadan, 1, [slot("2027-02-20")])).success, true);
});

test("accepting a confirmed request reserves its dates, going back frees them", async () => {
  const { ramadan, bookings, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  assert.match((await ramadan.updateRamadanRequestStatusAction(1, "accepted")).error, /Seule une réservation confirmée/);
  assert.match((await ramadan.updateRamadanRequestStatusAction(1, "confirmed")).error, /Seule une réservation acceptée/);

  await confirm(ramadan, 1, [slot("2027-02-12")]);
  assert.equal((await ramadan.updateRamadanRequestStatusAction(1, "accepted")).data.requests[0].status, "accepted");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "booked");
  assert.equal((await mainEntry(bookings, 12, "soiree")).status, "confirmed");
  // Editing an accepted reservation does not send it back, and moves its reserved dates.
  const edited = await confirm(ramadan, 1, [slot("2027-02-13")], { advancePayment: 600 });
  assert.deepEqual([edited.data.requests[0].status, edited.data.requests[0].remainingAmount], ["accepted", 600]);
  assert.equal(await statusOf(ramadan, "2027-02-13", "soiree"), "booked");
  assert.match((await ramadan.deleteRamadanRequestAction(1)).error, /Seule une demande refusée/);

  assert.equal((await ramadan.updateRamadanRequestStatusAction(1, "confirmed")).data.requests[0].status, "confirmed");
  assert.equal(await statusOf(ramadan, "2027-02-13", "soiree"), "pending");
  await ramadan.updateRamadanRequestStatusAction(1, "pending");
  assert.equal(await statusOf(ramadan, "2027-02-13", "soiree"), "pending");
  assert.equal(tables.ramadanRequest[0].advancePayment, 600);

  // Accepted by the first version of the site, without any advance.
  Object.assign(tables.ramadanRequest[0], { status: "accepted", advancePayment: 0 });
  assert.match((await ramadan.updateRamadanRequestStatusAction(1, "confirmed")).error, /avance/);
});

test("of two confirmed requests for the same date, only the first accepted takes it", async () => {
  const { ramadan } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  await ramadan.createRamadanRequestAction(request({ organization: "Autre club" }));
  assert.equal((await confirm(ramadan, 1, [slot("2027-02-12")])).success, true);
  assert.equal((await confirm(ramadan, 2, [slot("2027-02-12")])).success, true);
  assert.equal((await ramadan.updateRamadanRequestStatusAction(2, "accepted")).success, true);
  assert.match((await ramadan.updateRamadanRequestStatusAction(1, "accepted")).error, /Déjà réservé : 12\/02\/2027/);
  // It keeps its place, its advance can still be corrected, and it can be given another date.
  assert.equal((await confirm(ramadan, 1, [slot("2027-02-12")], { advancePayment: 500 })).data.requests[0].status, "confirmed");
  assert.equal((await accept(ramadan, 1, [slot("2027-02-14")])).success, true);
});

test("requests are numbered in order, without touching the numbers already given", async () => {
  const { ramadan, tables } = await openServer();
  const create = async () => (await ramadan.createRamadanRequestAction(request())).dossierNum;
  assert.deepEqual(await Promise.all([create(), create(), create()]), ["RAM-0001", "RAM-0002", "RAM-0003"]);
  // Refused and deleted requests keep their number.
  await ramadan.updateRamadanRequestStatusAction(3, "rejected");
  await ramadan.deleteRamadanRequestAction(3);
  assert.equal(await create(), "RAM-0004");
  // A number drawn at random by the first version of the site may already be there.
  tables.ramadanRequest[1].dossierNum = "RAM-0005";
  assert.equal(await create(), "RAM-0006");
  assert.equal(await create(), "RAM-0007");
  assert.equal(new Set(tables.ramadanRequest.map((row) => row.dossierNum)).size, tables.ramadanRequest.length);
});

test("the waiting list keeps the order of arrival and moves on when a reservation is cancelled", async () => {
  const server = await openServer();
  const { ramadan } = server;
  const { getRamadanQueue } = server.load("lib/ramadan.ts");
  const evening = slot("2027-02-12");
  for (const organization of ["Premier", "Deuxième", "Troisième"]) await ramadan.createRamadanRequestAction(request({ organization }));
  await ramadan.createRamadanRequestAction(request({ organization: "Autre date", slots: [slot("2027-02-20")] }));
  const queue = async (slots = [evening]) => getRamadanQueue((await ramadan.getRamadanAdminDataAction()).data.requests, slots).map((item) => item.organization);
  assert.deepEqual(await queue(), ["Premier", "Deuxième", "Troisième"]);
  assert.deepEqual(await queue([evening, slot("2027-02-20")]), ["Premier", "Deuxième", "Troisième", "Autre date"]);

  // Confirmed, it still waits for the date: it stays in the list.
  await confirm(ramadan, 1, [evening], { organization: "Premier" });
  assert.deepEqual(await queue(), ["Premier", "Deuxième", "Troisième"]);
  await accept(ramadan, 1, [evening], { organization: "Premier" });
  assert.deepEqual(await queue(), ["Deuxième", "Troisième"]);
  // Writing a price on a waiting request must not make it lose its place.
  assert.equal((await save(ramadan, 2, { organization: "Deuxième", slots: [evening] })).success, true);
  assert.deepEqual(await queue(), ["Deuxième", "Troisième"]);
  assert.match((await accept(ramadan, 2, [evening])).error, /Déjà réservé/);

  await ramadan.updateRamadanRequestStatusAction(1, "rejected");
  assert.equal((await accept(ramadan, 2, [evening], { organization: "Deuxième" })).success, true);
  assert.deepEqual(await queue(), ["Troisième"]);
});

test("a screen left open cannot undo a confirmation nor take a date already given", async () => {
  const { ramadan, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  await ramadan.createRamadanRequestAction(request({ organization: "Autre club" }));
  await accept(ramadan, 1, [slot("2027-02-12")]);
  assert.match((await save(ramadan, 1, { totalPrice: 500 })).error, /déjà acceptée/);
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "booked");

  const before = structuredClone(tables.ramadanRequest[1]);
  assert.match((await accept(ramadan, 2, [slot("2027-02-12")], { totalPrice: 777 })).error, /Déjà réservé/);
  assert.deepEqual(tables.ramadanRequest[1], before);
});

test("a sheet opened before another change never overwrites it", async () => {
  const { ramadan, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  const first = await accept(ramadan, 1, [slot("2027-02-12")]);
  const { updatedAt } = first.data.requests[0];
  const other = await accept(ramadan, 1, [slot("2027-02-20")], { advancePayment: 900, privateNotes: "Reçu 118" });
  const before = structuredClone(tables.ramadanRequest[0]);
  const late = (status) => ramadan.saveRamadanRequestAction(1, sheet({ email: "club@example.com" }), status, updatedAt);
  assert.match((await late("confirmed")).error, /modifiée depuis l'ouverture/);
  assert.deepEqual(tables.ramadanRequest[0], before);
  assert.equal(await statusOf(ramadan, "2027-02-20", "soiree"), "booked");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.notEqual(other.data.requests[0].updatedAt, updatedAt);

  // Refused by someone else in the meantime: it must not come back by itself.
  await ramadan.updateRamadanRequestStatusAction(1, "rejected");
  assert.match((await late("confirmed")).error, /modifiée depuis l'ouverture/);
  assert.match((await late("pending")).error, /déjà refusée/);
  assert.equal(tables.ramadanRequest[0].status, "rejected");
});

test("only a refused request can be deleted, and its row stays in the database", async () => {
  const { ramadan, tables } = await openServer();
  await ramadan.createRamadanRequestAction(request());
  assert.match((await ramadan.deleteRamadanRequestAction(1)).error, /Seule une demande refusée/);
  await accept(ramadan, 1, [slot("2027-02-12")]);
  assert.match((await ramadan.deleteRamadanRequestAction(1)).error, /Seule une demande refusée/);

  await ramadan.updateRamadanRequestStatusAction(1, "rejected");
  assert.deepEqual((await ramadan.deleteRamadanRequestAction(1)).data.requests, []);
  assert.equal(tables.ramadanRequest[0].status, "deleted");
  assert.equal(await statusOf(ramadan, "2027-02-12", "soiree"), "available");
  assert.match((await ramadan.updateRamadanRequestStatusAction(1, "pending")).error, /introuvable/);
  assert.match((await accept(ramadan, 1, [slot("2027-02-12")])).error, /introuvable/);
});

test("manual blocks can be released, reservations of a request cannot be released that way", async () => {
  const { ramadan } = await openServer();
  const blocked = await ramadan.blockRamadanPeriodsAction("2027-02-15", ["matin", "soiree"], "Travaux");
  assert.deepEqual(blocked.data.reservations.map((item) => item.label), ["Travaux", "Travaux"]);
  assert.equal((await ramadan.unblockRamadanPeriodAction(blocked.data.reservations[0].id)).data.reservations.length, 1);

  await ramadan.createRamadanRequestAction(request());
  const accepted = await accept(ramadan, 1, [slot("2027-02-12")]);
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
    assert.equal((await accept(ramadan, 1, [slot("2027-02-12")])).sessionExpired, true);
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

/** Text of each page, drawn with the standard Latin fonts of a PDF made by react-pdf. */
function readPdfPages(buffer) {
  const pdf = buffer.toString("latin1");
  const pages = [];
  for (const { index, 0: marker } of pdf.matchAll(/stream\r?\n/g)) {
    const end = pdf.indexOf("endstream", index);
    let content;
    try { content = zlib.inflateSync(buffer.subarray(index + marker.length, end)).toString("latin1"); } catch { continue; }
    const texts = [];
    for (const [, array] of content.matchAll(/\[((?:<[0-9a-f]*>|[-\d.\s])+)\]\s*TJ/gi)) {
      texts.push([...array.matchAll(/<([0-9a-f]*)>/gi)].map(([, hex]) => Buffer.from(hex, "hex").toString("latin1")).join(""));
    }
    if (texts.length > 0) pages.push(texts.join(" ").replace(/\s+/g, " "));
  }
  return pages;
}
const readPdfText = (buffer) => readPdfPages(buffer).join(" ");
const openPdf = async (server, route, id) => {
  const response = await server.load(`app/api/admin/${route}/route.ts`).GET(new Request("http://localhost/"), { params: Promise.resolve({ id }) });
  return { response, buffer: Buffer.from(await response.arrayBuffer()) };
};
const useRamadanSession = async (server) => {
  server.cookieStore.delete("admin_session");
  assert.equal((await server.ramadan.loginRamadanAdminAction("admin", "test-password-only")).success, true);
};

test("the quote lists every date and is closed to anyone else", async () => {
  const server = await openServer({ bookings: [mainBooking({ date: 25, status: "confirmed" })] });
  const { ramadan } = server;
  await ramadan.createRamadanRequestAction(request());
  assert.equal((await openPdf(server, "ramadan/[id]/devis", "1")).response.status, 409); // No price yet.
  const slots = [slot("2027-02-12", "matin"), slot("2027-02-12"), slot("2027-03-01")];
  await save(ramadan, 1, { slots });

  await useRamadanSession(server);
  const { response, buffer } = await openPdf(server, "ramadan/[id]/devis", "1");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/pdf");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.match(response.headers.get("Content-Disposition"), /^attachment; filename="Devis_Ramadan_2027_RAM-\d{4}_Club_Test\.pdf"$/);
  const text = readPdfText(buffer);
  for (const expected of ["Spécial Ramadan 2027", "Responsable Test", "Club Test", "12 Février 2027 : Matin, Soirée", "1 Mars 2027 : Soirée", "Spectacle musical", "1 200 TND", "400 TND", "800 TND"]) {
    assert.ok(text.includes(expected), `${expected} should be printed in:\n${text}`);
  }
  // The options of the hall are only for the main bookings.
  assert.doesNotMatch(text, /option|prestation|décoration|photographe/i);

  // The Ramadan sign-in still opens nothing of the main bookings.
  assert.equal((await openPdf(server, "bookings/[id]/devis", "1")).response.status, 401);
  assert.equal((await openPdf(server, "bookings/[id]/contrat", "1")).response.status, 401);

  assert.equal((await openPdf(server, "ramadan/[id]/devis", "1x")).response.status, 400);
  assert.equal((await openPdf(server, "ramadan/[id]/devis", "99")).response.status, 404);
  server.tables.ramadanRequest[0].status = "deleted";
  assert.equal((await openPdf(server, "ramadan/[id]/devis", "1")).response.status, 404);
  server.cookieStore.clear();
  assert.equal((await openPdf(server, "ramadan/[id]/devis", "1")).response.status, 401);
});

test("the signatures of a long quote stay together on the same page", async () => {
  const server = await openServer();
  const { ramadan } = server;
  const { RAMADAN_DAYS } = server.load("lib/ramadan.ts");
  await ramadan.createRamadanRequestAction(request());
  for (const values of [{ slots: RAMADAN_DAYS.map((day) => slot(day)) }, { technicalNeeds: "Sonorisation et lumières. ".repeat(38) }]) {
    assert.equal((await save(ramadan, 1, values)).success, true);
    const pages = readPdfPages((await openPdf(server, "ramadan/[id]/devis", "1")).buffer);
    const signed = pages.find((page) => page.includes("Signature Client"));
    for (const expected of ["Ce devis prévaut", "Le Gérant (Cachet & Signature)", "Tél:"]) assert.ok(signed.includes(expected), `${expected} should be beside the signatures in:\n${pages.join("\n---\n")}`);
  }
});

test("the quote of a main booking keeps its single date, and Arabic names are readable", async () => {
  const server = await openServer({ bookings: [mainBooking({ status: "confirmed", specialNeeds: "Buffet" })] });
  const printed = (await openPdf(server, "bookings/[id]/devis", "1")).buffer;
  const text = readPdfText(printed);
  for (const expected of ["Client Privé", "Date de l'événement :", "12 Février 2027", "Créneau horaire :", "Soirée (20h-00h)", "Ce devis prévaut pour la date réservée", "Buffet", "OPTIONS & PRESTATIONS INCLUSES", "Décoration", "Photographe", "Prix Total Prestations :"]) {
    assert.ok(text.includes(expected), `${expected} should be printed in:\n${text}`);
  }
  assert.doesNotMatch(text, /Organisme|Ramadan/);

  // Helvetica has no Arabic letters: such a name needs the font of the contract.
  assert.ok(!printed.toString("latin1").includes("Tajawal"));
  Object.assign(server.tables.booking[0], { name: "محمد بن علي", specialNeeds: "إضاءة + son" });
  assert.ok((await openPdf(server, "bookings/[id]/devis", "1")).buffer.toString("latin1").includes("Tajawal"));
});

test("the contract needs a confirmed request and always carries its current dates", async () => {
  const server = await openServer({ bookings: [mainBooking({ date: 25, status: "confirmed" })] });
  const { ramadan, tables } = server;
  await useRamadanSession(server);
  const contracts = server.load("app/actions/contract.ts");
  const { createRamadanContractDraft } = server.load("lib/contracts.ts");
  await ramadan.createRamadanRequestAction(request({ slots: [slot("2027-02-12"), slot("2027-02-13", "matin")] }));
  const draft = async () => {
    const { data } = await ramadan.getRamadanAdminDataAction();
    return {
      ...createRamadanContractDraft(data.requests[0], data.requests[0].requestedSlots, "22 000 000"),
      ownerName: "محمد بن صالح", ownerCin: "01234567", renterCin: "12345678", renterAddress: "المنستير",
    };
  };
  assert.deepEqual(await contracts.getRamadanContractAction(1), { success: true, contract: null });
  assert.match((await contracts.saveRamadanContractAction(1, { ...await draft(), totalPrice: 1200, advancePayment: 400 })).error, /doit être confirmée/);

  await confirm(ramadan, 1, [slot("2027-02-12"), slot("2027-02-13", "matin")]);
  const first = await draft();
  assert.deepEqual([first.renterName, first.eventType, first.totalPrice, first.advancePayment], ["Responsable Test - Club Test", "عرض غنائي", 1200, 400]);
  // The dates come from the request, never from the browser.
  const saved = await contracts.saveRamadanContractAction(1, { ...first, slots: [slot("2027-03-05")] });
  assert.deepEqual(saved.contract.data.slots, [slot("2027-02-12"), slot("2027-02-13", "matin")]);
  assert.deepEqual(tables.appSetting.map((row) => row.key), ["site-settings", "ramadan-contract:1"]);

  await accept(ramadan, 1, [slot("2027-02-20")]);
  await contracts.saveRamadanContractAction(1, saved.contract.data);
  const { contract } = await contracts.getRamadanContractAction(1);
  assert.deepEqual([contract.data.slots, contract.data.startDate, contract.data.endDate], [[slot("2027-02-20")], "2027-02-20", "2027-02-20"]);

  const { response, buffer } = await openPdf(server, "ramadan/[id]/contrat", "1");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Disposition"), /^inline; filename="Contrat_RAM-\d{4}\.pdf"$/);
  assert.equal((buffer.toString("latin1").match(/\/Type \/Page\b/g) || []).length, 1);
  assert.equal((await openPdf(server, "ramadan/[id]/contrat", "2")).response.status, 404);
  assert.equal((await contracts.getBookingContractAction(1)).sessionExpired, true);
  server.cookieStore.clear();
  assert.equal((await contracts.getRamadanContractAction(1)).sessionExpired, true);
  assert.equal((await contracts.saveRamadanContractAction(1, first)).sessionExpired, true);
  assert.equal((await openPdf(server, "ramadan/[id]/contrat", "1")).response.status, 401);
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
