// Tests de la lecture des cours (lib/doli.ts), la source principale du site.
// Lancer : npm test (aucun appel réseau, fetch est remplacé).
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { doliToSession, fetchDoliSession } from "../lib/doli.ts";

const realFetch = globalThis.fetch;
const realError = console.error;

const stock = (over = {}) => ({
  ticker: "SNTS",
  name: "SONATEL",
  last_price: 25500,
  prev_close: 25000,
  variation_pct: 2,
  qty_total: 120,
  cmp: 3060000,
  scraped_at: "2026-12-24T15:05:00Z",
  ...over,
});

const page = (...lines) =>
  lines
    .map((l) => `<script>self.__next_f.push([1,${JSON.stringify(l)}])</script>`)
    .join("");

const answer = (body, status = 200) => {
  globalThis.fetch = async () => new Response(body, { status });
};

beforeEach(() => {
  console.error = () => {};
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

describe("fetchDoliSession", () => {
  it("retrouve les cours imbriqués dans la page", async () => {
    answer(page(`7:["$","div",null,${JSON.stringify({ data: [stock()] })}]\n`));
    const payload = await fetchDoliSession();
    assert.equal(payload?.data[0].ticker, "SNTS");
  });

  it("accepte guillemets et accolades dans le nom d'un titre", async () => {
    const line = `12:${JSON.stringify({ data: [stock({ name: 'BANQUE "A" {CI}' })] })}`;
    answer(page(`x\n${line}\n`, "8:null"));
    const payload = await fetchDoliSession();
    assert.equal(payload?.data[0].name, 'BANQUE "A" {CI}');
  });

  it("utilise la recherche directe si la ligne n'est pas du JSON", async () => {
    answer(page(`a:préfixe ${JSON.stringify({ data: [stock()] })} suffixe`));
    const payload = await fetchDoliSession();
    assert.equal(payload?.data.length, 1);
  });

  it("rend null si la source répond en erreur", async () => {
    answer("indisponible", 503);
    assert.equal(await fetchDoliSession(), null);
  });

  it("rend null si la page ne contient plus les cours", async () => {
    answer(page('1:{"data":[]}'));
    assert.equal(await fetchDoliSession(), null);
    answer("<html></html>");
    assert.equal(await fetchDoliSession(), null);
  });

  it("rend null si le réseau est coupé", async () => {
    globalThis.fetch = async () => {
      throw new TypeError("fetch failed");
    };
    assert.equal(await fetchDoliSession(), null);
  });
});

describe("doliToSession", () => {
  it("convertit un titre et compte hausses, baisses et stables", () => {
    const s = doliToSession({
      data: [
        stock(),
        stock({ ticker: "BOAB", variation_pct: -1 }),
        stock({ ticker: "ETIT", variation_pct: 0 }),
      ],
    });
    assert.deepEqual([s.advancing, s.declining, s.unchanged], [1, 1, 1]);
    assert.equal(s.stocks[0].symbol, "SNTS");
    assert.equal(s.stocks[0].close, 25500);
    assert.equal(s.stocks[0].volume, 120);
  });

  it("prend la date du résumé avant celle des titres", () => {
    const s = doliToSession({
      data: [stock()],
      initialSummary: { scraped_at: "2026-12-23T16:00:00Z" },
    });
    assert.equal(s.session_date, "2026-12-23");
    assert.equal(doliToSession({ data: [stock()] }).session_date, "2026-12-24");
  });

  it("garde le cours de la veille quand un titre n'a pas coté", () => {
    const s = doliToSession({ data: [stock({ last_price: null })] });
    assert.equal(s.stocks[0].close, 25000);
  });

  it("écarte les lignes sans cours exploitable", () => {
    const s = doliToSession({
      data: [stock(), stock({ ticker: "VIDE", last_price: null, prev_close: 0 })],
    });
    assert.deepEqual(s.stocks.map((x) => x.symbol), ["SNTS"]);
  });

  it("reprend indices, secteurs et capitalisation, avec des valeurs sûres sinon", () => {
    const full = doliToSession({
      data: [stock()],
      indices: { composite: { value: 310.5, variation_pct: 0.4 } },
      sectors: [{ name: "Finance", variation_pct: 1.2 }],
      market_cap: 42,
    });
    assert.equal(full.composite.value, 310.5);
    assert.equal(full.sectors[0].name, "Finance");
    assert.equal(full.market_cap, 42);

    const bare = doliToSession({ data: [stock()] });
    assert.equal(bare.composite.variation_pct, 2);
    assert.deepEqual(bare.sectors, []);
    assert.equal(bare.market_cap, 0);
  });
});
