import { describe, expect, it } from "vitest";
import { safeNext, strong } from "../src/components/auth-form";
import { ringArea } from "../src/lib/geo";
import { expired } from "../src/lib/session";
import { mandiKey, netAt, rankMandis, type Costs, type Mandi } from "../src/lib/mandi";
import { sprayMath } from "../src/lib/spray";
import { en } from "../src/lib/i18n/en";
import { hi } from "../src/lib/i18n/hi";
import { kn } from "../src/lib/i18n/kn";

const slots = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
describe.each([["hi", hi], ["kn", kn]])("translation %s", (_, d) => {
  it("has every text with the same placeholders", () => {
    expect(Object.keys(d).sort()).toEqual(Object.keys(en).sort());
    expect(Object.entries(en).filter(([k, v]) => slots(v) !== slots(d[k as keyof typeof en])).map(([k]) => k)).toEqual([]);
    expect(Object.entries(d).filter(([, v]) => !v.trim())).toEqual([]);
  });
});
describe("redirect after sign-in stays on this site", () => {
  it.each(["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "", null])("rejects %s", (n) => expect(safeNext(n)).toBe("/dashboard"));
  it("keeps internal paths", () => expect(safeNext("/scan?point=1")).toBe("/scan?point=1"));
});
it("checks password strength", () => {
  expect(strong("abcd1234")).toBe(true);
  expect(strong("abc1234")).toBe(false);
  expect(strong("abcdefgh")).toBe(false);
});
it("measures a ring on the sphere, in either direction", () => {
  const d = 0.01, r: [number, number][] = [[77, 0], [77 + d, 0], [77 + d, d], [77, d]];
  const side = 6371008.8 * ((d * Math.PI) / 180);
  expect(ringArea(r) / side ** 2).toBeCloseTo(1, 4);
  expect(ringArea([...r].reverse())).toBeCloseTo(ringArea(r), 3);
  expect(ringArea(r.slice(0, 2))).toBe(0);
});

describe("a session's expiry is read from its token", () => {
  const tok = (payload: object) => `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;
  it("is current until it runs out", () => {
    expect(expired(tok({ exp: 2000 }), 1_999_000)).toBe(false);
    expect(expired(tok({ exp: 2000 }), 2_000_000)).toBe(true);
  });
  it("treats anything unreadable as signed out", () => {
    for (const t of ["", "abc", "x.!!!.y", tok({}), tok({ exp: "soon" })]) expect(expired(t)).toBe(true);
  });
});

describe("spray calculator", () => {
  const base = { acres: 2, yieldPerAcre: 100, pricePerQuintal: 1500, costPerAcre: 1200, sprays: 2, lossPercent: 20, effectPercent: 70 };
  it("works out the money by hand", () => {
    const r = sprayMath(base)!;
    expect(r.value).toBe(300000); // 2 acres x 100 q x 1500
    expect(r.harvest.full).toBe(200);
    expect(r.harvest.sprayed).toBeCloseTo(188); // 20 % loss, 70 % of it saved
    expect(r.harvest.unsprayed).toBeCloseTo(160);
    expect(r.loss).toBe(60000);
    expect(r.saved).toBeCloseTo(42000);
    expect(r.cost).toBe(4800);
    expect(r.net).toBeCloseTo(37200);
    expect(r.worth).toBe(true);
    expect(r.breakEvenLoss).toBeCloseTo(4800 / 2100); // 2.29 % of the harvest
    expect(r.returnPerRupee).toBeCloseTo(8.75);
  });
  it("says when spraying does not pay and needs the basic numbers", () => {
    expect(sprayMath({ ...base, lossPercent: 1 })!.worth).toBe(false);
    expect(sprayMath({ ...base, pricePerQuintal: 0 })).toBeNull();
    expect(sprayMath({ ...base, effectPercent: 0 })!.breakEvenLoss).toBeNull();
    expect(sprayMath({ ...base, lossPercent: 250 })!.loss).toBe(300000);
  });
});

describe("best mandi", () => {
  const c: Costs = { qty: 20, rentPerKm: 20, loadQ: 15, commissionPct: 5, loadingPerQ: 10, returnTrip: true, maxKm: 200 };
  const m = (market: string, price: number, km: number | null, state = "Karnataka"): Mandi => ({ market, district: "D", state, arrival_date: "2026-12-21", days_old: 0, modal_price: price, min_price: null, max_price: null, varieties: [], lat: null, lon: null, located: km == null ? null : "town", road_km: km });

  it("takes transport, commission and loading from the sale value", () => {
    const n = netAt(2000, 50, c)!;
    expect(n.trips).toBe(2); // 20 quintals in a 15-quintal vehicle
    expect(n.gross).toBe(40000);
    expect(n.transport).toBe(2 * 50 * 2 * 20); // trips x km x there and back x rent
    expect(n.commission).toBe(2000);
    expect(n.loading).toBe(200);
    expect(n.takeHome).toBe(40000 - 4000 - 2000 - 200);
    expect(n.perQ).toBe(n.takeHome / 20);
    expect(netAt(2000, 50, { ...c, returnTrip: false })!.transport).toBe(2000);
    expect(netAt(2000, null, c)).toBeNull();
    expect(netAt(2000, 50, { ...c, qty: 0 })).toBeNull();
  });

  it("ranks by money taken home, not by price, and keeps unknown distances apart", () => {
    const { ranked, unknown } = rankMandis([m("Near", 1800, 10), m("Far but dear", 2000, 190), m("Too far", 5000, 400), m("Lost", 3000, null)], c);
    // Far: 40000 - 2*190*2*20 (15200) - 2000 - 200 = 22600. Near: 36000 - 800 - 1800 - 200 = 33200.
    expect(ranked.map((x) => x.market)).toEqual(["Near", "Far but dear"]);
    expect(unknown.map((x) => x.market)).toEqual(["Lost"]);
  });

  it("uses a distance the farmer typed in", () => {
    const rows = [m("Lost", 3000, null)];
    const { ranked, unknown } = rankMandis(rows, c, { [mandiKey(rows[0])]: 30 });
    expect(ranked[0].net!.km).toBe(30);
    expect(unknown).toEqual([]);
  });
});
