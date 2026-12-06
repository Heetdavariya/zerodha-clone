const request = require("supertest");
const { INSTRUMENTS } = require("../data/instruments");
const { marketEngine } = require("../services/marketEngine");
const {
  connectTestDb,
  resetTestState,
  disconnectTestDb,
  buildTestApp,
} = require("./setup");

describe("Canonical Market Catalogue & Watchlist", () => {
  let app;
  let token;

  beforeAll(async () => {
    await connectTestDb();
    app = buildTestApp();
  });

  beforeEach(async () => {
    await resetTestState();
    const res = await request(app).post("/api/auth/signup").send({
      name: "Market User",
      email: "market@example.com",
      password: "Password1",
    });
    token = res.body.token;
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  it("exposes unique canonical instruments including LT, LTIM, M&M, BAJAJFINSV, BRITANNIA", async () => {
    const res = await request(app).get("/api/market/instruments");
    expect(res.status).toBe(200);
    expect(res.body.isSimulated).toBe(true);
    expect(res.body.count).toBe(INSTRUMENTS.length);

    const symbols = new Set(res.body.instruments.map((i) => i.symbol));
    expect(symbols.size).toBe(INSTRUMENTS.length);
    for (const expected of ["LT", "LTIM", "M&M", "BAJAJFINSV", "BRITANNIA", "RELIANCE"]) {
      expect(symbols.has(expected)).toBe(true);
    }

    const seqBefore = marketEngine.seq;
    const step = marketEngine.step();
    expect(step.seq).toBe(seqBefore + 1);
  });

  it("supports watchlist add, duplicate rejection, unknown symbol rejection, and live quote enrichment", async () => {
    const unknown = await request(app)
      .post("/api/dashboard/watchlist")
      .set("Authorization", `Bearer ${token}`)
      .send({ symbol: "NONEXISTENT" });
    expect(unknown.status).toBe(400);

    const added = await request(app)
      .post("/api/dashboard/watchlist")
      .set("Authorization", `Bearer ${token}`)
      .send({ symbol: "M&M" });
    expect(added.status).toBe(201);
    expect(added.body.name).toBe("M&M");
    expect(added.body.price).toBeGreaterThan(0);
    expect(added.body.isSimulated).toBe(true);

    const dup = await request(app)
      .post("/api/dashboard/watchlist")
      .set("Authorization", `Bearer ${token}`)
      .send({ symbol: "M&M" });
    expect(dup.status).toBe(409);

    const list = await request(app)
      .get("/api/dashboard/watchlist")
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);

    const del = await request(app)
      .delete(`/api/dashboard/watchlist/${added.body._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(del.status).toBe(200);
  });
});
